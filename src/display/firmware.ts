import { adjustable, changedTiles, defaultCalibration, encodeRaster, dynamic, interactive, ordered, panelFor, pixels, sceneSchema } from '../../shared/display-scene.mjs';
import { paint, type Layer, type Scene } from './scene';
import { mirrorFirmware } from './mirror';
import { widgetFirmware } from './widgetFirmware';

export async function firmware(input: Scene) {
  const s = sceneSchema.parse(input), p = panelFor(s.profile), frames: string[] = [], arrays: string[] = [], pages: string[] = [], actions: string[] = [];
  let total = 0;
  const sliderCases: string[]=[];
  const calibration = s.calibration || defaultCalibration;
  const widgets = widgetFirmware(s,p);
  for (const [pi,page] of s.pages.entries()) {
    const first = frames.length, count = Math.max(1,page.frames.length);
    let previous: Uint8Array | undefined;
    for (let i=0;i<count;i++) {
      const {bytes} = await paint(s,pi,i);
      const regions = !p.mono && previous ? changedTiles(previous,bytes,p.w,p.h) : [{x:0,y:0,w:p.w,h:p.h,bytes}];
      previous = bytes;
      if (!regions.length) regions.push({x:0,y:0,w:0,h:0,bytes:new Uint8Array()});
      for (const [r,tile] of regions.entries()) {
        const packed = encodeRaster(tile.bytes,p.mono?1:2,s.codec);
        const name = `img_${pi}_${i}`+(r?'_'+r:'');
        total += packed.bytes.length;
        if(total>4*1024*1024) throw new Error('素材超过 4 MiB 导出预算，请减少帧数或选择自动压缩');
        const lines = [];
        for(let j=0;j<packed.bytes.length;j+=64) lines.push(packed.bytes.subarray(j,j+64).join(','));
        arrays.push(`static const uint8_t ${name}[] PROGMEM = {\n${lines.join(',\n') || '0'}\n};`);
        frames.push(`{${name},${page.frames[i]?.ms || 1000},${packed.rle},${tile.x},${tile.y},${tile.w},${tile.h},${regions.length}}`);
      }
    }
    pages.push(`{${first},${frames.length-first}}`);
    for(const n of (ordered(page.layers) as Layer[]).reverse()) {
      const b = pixels(n,p), isInput = adjustable(n);
      if(!interactive(n)) {
        if(dynamic(n)) actions.push(`  if(pageIndex==${pi} && x>=${b.x} && y>=${b.y} && x<${b.x+b.w} && y<${b.y+b.h}) return;`);
        continue;
      }
      const kind = n.type==='slider'?1:n.type==='stepper'?2:3;
      const emit = n.event ? isInput ? `Serial.print(F("UI:${n.event}=")); Serial.println(value,2);` : `Serial.println(F("UI:${n.event}"));` : '';
      if(n.type==='slider') sliderCases.push(`(pageIndex==${pi} && x>=${b.x} && y>=${b.y} && x<${b.x+b.w} && y<${b.y+b.h})`);
      actions.push(`  if(pageIndex==${pi} && x>=${b.x} && y>=${b.y} && x<${b.x+b.w} && y<${b.y+b.h}) {
    ${isInput ? `float value=adjustValue(${widgets.ids.get(n)},${kind},x); (void)value;` : `uiShow(${n.target});`}
    ${emit} return;
  }`);
    }
  }
  const driver = p.driver === 'SH1106G' ? 'SH110X' : p.driver;
  const display = p.mono ? `Adafruit_${p.driver} display(${p.w}, ${p.h}, &Wire, -1);` : `Adafruit_${driver} display(${s.cs}, ${s.dc}, ${s.rst});`;
  const init = p.driver === 'SSD1306' ? `if (!display.begin(SSD1306_SWITCHCAPVCC, ${s.address})) return;` : p.driver === 'SH1106G' ? `if (!display.begin(${s.address}, true)) return;` : p.driver === 'ST7789' ? `display.init(W, H);` : 'display.begin();';
  const code = `// SignalDesk display sketch. Save as SignalDeskUI/SignalDeskUI.ino.
// Arduino Library Manager: Adafruit GFX Library, ${driver === 'ST7789' ? 'Adafruit ST7735 and ST7789 Library' : 'Adafruit ' + driver}${s.touch === 'xpt2046' ? ', XPT2046_Touchscreen' : ''}.
// ${p.driver}, ${p.w}x${p.h}, ${total} bytes of pixel assets. Hardware ${p.mono ? 'I2C (default SDA/SCL)' : 'SPI (default MOSI/SCK)'}.
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_${driver}.h>
${s.touch === 'xpt2046' ? `#include <XPT2046_Touchscreen.h>\nXPT2046_Touchscreen touch(${s.touchCs});\nconst int X_MIN=${calibration.x0}, X_MAX=${calibration.x1}, Y_MIN=${calibration.y0}, Y_MAX=${calibration.y1};` : ''}
${display}
static const uint16_t W=${p.w}, H=${p.h};
#if defined(__AVR__) && ${total}UL > 60000UL
#error This display design exceeds the near-flash asset budget on AVR. Reduce frames or use a 32-bit target.
#endif
${arrays.join('\n')}
#ifdef __AVR__
#define HMI_LOAD(out,src) memcpy_P(&(out),&(src),sizeof(out))
#else
#define HMI_LOAD(out,src) ((out)=(src))
#endif
typedef ${p.mono?'uint8_t':'uint16_t'} Pixel;
static Pixel scanline[${p.mono?'(W+7)/8':'W'}];
${p.mono?`static uint8_t pixelAt(int x) { return (scanline[x>>3]>>(7-(x&7)))&1; }
static void putPixel(int x,uint8_t value) {
  uint8_t mask=128>>(x&7);
  if(value) scanline[x>>3]|=mask; else scanline[x>>3]&=~mask;
}`:'#define putPixel(x,v) (scanline[x]=(v))'}

struct Frame { const uint8_t *data; uint16_t ms; bool rle; uint16_t x,y,w,h; uint8_t windows; };
struct Page { uint16_t first,count; };
static const Frame frames[] PROGMEM = {${frames.join(',')}};
static const Page pages[] PROGMEM = {${pages.join(',')}};
static uint8_t pageIndex=0;
static uint16_t frameIndex=0;
static uint32_t frameTime=0, lastDrawUs=0, updates=0, captureHash=0;
static bool dirty=true, ready=false, capture=false;
static void beginWindow(int x,int y,int w,int h) {
  ${p.mono?'':'display.startWrite(); display.setAddrWindow(x,y,w,h);'}
}
static void endWindow() { ${p.mono?'':'display.endWrite();'} }
static void captureByte(uint8_t b) {
  Serial.write(b);
  captureHash=(captureHash^b)*16777619UL;
}
static void flushRow(int x,int y,int width) {
  if(capture) {
    for(int j=x;j<x+width;++j) {
      ${p.mono?'captureByte(pixelAt(j));':'captureByte(scanline[j]>>8); captureByte(scanline[j]&255);'}
    }
  }
  ${p.mono?'for(int j=x;j<x+width;++j) display.drawPixel(j,y,pixelAt(j));':'display.writePixels(scanline+x,width);'}
}
${widgets.code}
void uiShow(uint8_t target) {
  if(target>=${pages.length}) return;
  pageIndex=target; frameIndex=0; dirty=true;
}
void uiTap(int x,int y) {
  if(x<0 || y<0 || x>=W || y>=H) return;
${actions.join('\n')}
}
static void renderWindow(uint16_t index) {
  Frame f; HMI_LOAD(f,frames[index]);
  if(!f.w || !f.h) return;
  const uint8_t *cursor=f.data;
  uint8_t remaining=0; uint16_t value=0;
  beginWindow(f.x,f.y,f.w,f.h);
  for(int y=f.y;y<f.y+f.h;++y) {
    for(int x=f.x;x<f.x+f.w;x+=${p.mono?8:1}) {
      if(!remaining) {
        remaining=f.rle ? pgm_read_byte(cursor++) : 1;
        value=pgm_read_byte(cursor++);
        ${p.mono?'':'value=(value<<8)|pgm_read_byte(cursor++);'}
      }
      --remaining;
      ${p.mono?'scanline[x>>3]=value;':'scanline[x]=value;'}
    }
    ${widgets.count?'drawRow(y,f.x,f.x+f.w);':''}
    flushRow(f.x,y,f.w);
  }
  endWindow();
}
${mirrorFirmware(p.mono)}
static void command(char *line) {
  if(!strcmp(line,"VIEW")) {
    Serial.println(F("HMI:READY,${p.w},${p.h},${p.mono?1:2}"));
    return;
  }
  if(!strncmp(line,"BLIT=",5)) {
    char *end; expected=strtoul(line+5,&end,16);
    if(end==line+5 || *end) {failPreview();return;}
    receiving=true; px=py=phase=0;nibble=-1;
    rolling=2166136261UL;lastByte=millis();return;
  }
  if(!strcmp(line,"RESUME")) {leavePreview();Serial.println(F("HMI:RESUMED"));return;}
  if(previewing) return;
  if(!strcmp(line,"SHOT")) {
    capture=true; captureHash=2166136261UL; uiShow(pageIndex);
  } else if(!strcmp(line,"STAT")) {
    Serial.print(F("HMI:STATS,")); Serial.print(updates); Serial.print(','); Serial.println(lastDrawUs);
  } else if(!strncmp(line,"TAP=",4)) {
    char *end; long x=strtol(line+4,&end,10);
    if(end==line+4 || *end!=',') return;
    char *second=end+1; long y=strtol(second,&end,10);
    if(end!=second && !*end && x>=0 && x<W && y>=0 && y<H) uiTap(x,y);
  }${widgets.count?` else {
    char *end; long ch=strtol(line,&end,10);
    if(*end!='=' || ch<1 || ch>32) return;
    char *start=end+1; float v=strtod(start,&end);
    if(end!=start && !*end) uiSet(ch,v);
  }`:''}
}
static void readInput() {
  static char line[36]; static int8_t pos=-1;
  for(uint8_t i=0;i<48 && Serial.available() && !capture;++i) {
    int c=Serial.read();
    if(receiving) {receivePixel(c);continue;}
    if(c=='@') {rejectStream=false;pos=0;}
    else if(rejectStream || (previewing && pos<0)) continue;
    else if(pos==-1) { if(c>='0' && c<='7') uiShow(c-'0'); }
    else if(c=='\\n' || c=='\\r') {
      if(pos>0) { line[pos]=0; command(line); }
      pos=-1;
    } else if(pos>=0 && pos<35) line[pos++]=c;
    else pos=-2;
  }
}
void setup() {
  Serial.begin(115200);
  ${init}
  ${s.touch==='xpt2046'?`touch.begin(); touch.setRotation(${calibration.rotation});`:''}
  ${widgets.count?`for(uint16_t i=0;i<${widgets.count};i++) {
    Instrument m; HMI_LOAD(m,instruments[i]);
    if(m.plot) pushPoint(i,m.plot);
  }`:''}
  ready=true;
}
void loop() {
  if(!ready) return;
  readInput();
  if(receiving && uint32_t(millis()-lastByte)>3500) failPreview();
  if(previewing || receiving) return;
  ${s.touch==='xpt2046'?`static bool down=false,drag=false; static uint32_t lastDrag=0;
  bool pressed=touch.touched();
  if(pressed && !capture && (!down || (drag && uint32_t(millis()-lastDrag)>=50))) {
    TS_Point pt=touch.getPoint();
    int x=map(pt.x,X_MIN,X_MAX,0,W-1),y=map(pt.y,Y_MIN,Y_MAX,0,H-1);
    bool slider=${sliderCases.join(' || ')||'false'};
    if(!down || slider) uiTap(x,y);
    drag=slider; lastDrag=millis();
  }
  down=pressed;`:''}
  Page page; HMI_LOAD(page,pages[pageIndex]);
  Frame f; HMI_LOAD(f,frames[page.first+frameIndex]);
  uint32_t now=millis();
  if(!dirty && page.count>1 && uint32_t(now-frameTime)>=f.ms) {
    frameIndex=(frameIndex+f.windows)%page.count;
    HMI_LOAD(f,frames[page.first+frameIndex]); dirty=true;
  }
  const uint32_t started=micros();
  if(capture) Serial.println(F("HMI:FRAME,${p.w},${p.h},${p.mono?1:2}"));
  if(dirty) {
    for(uint8_t j=0;j<f.windows;j++) renderWindow(page.first+frameIndex+j);
    frameTime=now;
  }
  bool update=${widgets.count?'refreshWidgets(dirty && !frameIndex) || ':''}dirty;
  if(update) {
    ${p.mono?'display.display();':''}
    if(!capture) { ++updates; lastDrawUs=micros()-started; }
    dirty=false;
  }
  if(capture) {
    Serial.print(F("HMI:END,")); Serial.println(captureHash,HEX);
    capture=false; frameTime=millis();
  }
}
`;
  return {code,total};
}
