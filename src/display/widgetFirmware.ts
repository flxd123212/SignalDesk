import { dynamic, ordered, pixels, raster } from '../../shared/display-scene.mjs';
import { font, initialReadings, op, palette, parts, signal } from './instruments';
import type { Scene, Panel, Layer } from './scene';

export function widgetFirmware(scene: Scene, p: Panel) {
  const values = initialReadings(scene), widgets: string[] = [], cmds: string[] = [], initial: number[] = [];
  const ids = new Map<Layer,number>();
  let plots = 0;
  function color(hex: string) {
    const bytes = raster(Uint8ClampedArray.from([...hex.slice(1).match(/../g)!.map(x=>parseInt(x,16)),255]),1,1,p.mono,scene.threshold);
    return p.mono ? bytes[0] >> 7 : bytes[0]*256 + bytes[1];
  }
  scene.pages.forEach((page,i) => {
    for(const n of ordered(page.layers) as Layer[]) {
      if(!dynamic(n)) continue;
      const {x,y,w,h} = pixels(n,p), list = parts(n,w,h);
      const colors = palette(n,page.bg,p.mono).map(color);
      initial.push(values[signal(n,i)][0]);
      ids.set(n,widgets.length);
      widgets.push(`{${i},${n.channel||0},${list.length},${cmds.length},${n.type==='trend'?++plots:0},${x},${y},${w},${h},${n.low??0},${n.high??100},${n.alarm??100000},{${colors.join(',')}}}`);
      cmds.push(...list.map(c=>'{'+c.join(',')+'}'));
    }
  });
  const count = widgets.length;
  if (!count) return {ids, code:'', count};
  const code = `
// SignalDesk HMI. Shared display lists live in flash. Each trend keeps 32 samples.
struct Instrument {
  uint8_t page, channel, count;
  uint16_t first, plot, x,y,w,h;
  float low,high,alarm;
  Pixel colors[5];
};
struct Shape { uint16_t mode,x,y,w,h,pen,arg; };
static const Instrument instruments[] PROGMEM = {
  ${widgets.join(',\n  ')}
};
static const Shape shapes[] PROGMEM = {
  ${cmds.join(',\n  ')}
};
static const uint16_t digitMasks[] PROGMEM = {${font.join(',')}};
static float readings[] = {${initial.join(',')}};
static bool changed[${count}] = {};
static uint8_t trends[${Math.max(1,plots)}][33] = {};
static uint8_t percentOf(uint16_t i) {
  Instrument m; HMI_LOAD(m,instruments[i]);
  float level = (readings[i]-m.low)*100.0f/(m.high-m.low);
  return (uint8_t)(constrain(level,0.0f,100.0f)+0.5f);
}
static void pushPoint(uint16_t i, uint16_t plot) {
  uint8_t *t=trends[plot-1];
  if(t[0]==32) memmove(t+1,t+2,31); else ++t[0];
  t[t[0]]=percentOf(i);
}
static void updateValue(uint16_t index, uint8_t channel, float value) {
  if(!isfinite(value) || fabs(value)>99999) return;
  for(uint16_t i=0;i<${count};++i) {
    Instrument m; HMI_LOAD(m,instruments[i]);
    if(channel ? m.channel!=channel : i!=index) continue;
    if(m.plot || readings[i]!=value) {
      readings[i]=value; changed[i]=true;
      if(m.plot) pushPoint(i,m.plot);
    }
  }
}
// Call uiSet(1, temperature) from the application loop, or send @1=23.5 followed by LF.
void uiSet(uint8_t channel,float value) {
  if(channel && channel<=32) updateValue(0,channel,value);
}
static float adjustValue(uint16_t i, uint8_t kind, int x) {
  Instrument m; HMI_LOAD(m,instruments[i]);
  int v=percentOf(i);
  if(kind==1) v=(int)(((long)(x-m.x)*100L+((m.w-1)/2))/(m.w>1?m.w-1:1));
  else if(kind==2) v+=(x-m.x < m.w/2 ? -1 : 1);
  else v=(v>=50 ? 0 : 100);
  float result=m.low+(m.high-m.low)*constrain(v,0,100)/100.0f;
  updateValue(i,m.channel,result);
  return result;
}
static uint16_t scale100(uint16_t width,uint8_t v) { return ((uint32_t)width*v+50)/100; }
static void span(int x, int w, Pixel color) {
  int limit=x+w;
  if(limit>W) limit=W;
  for(int j=x<0?0:x;j<limit;++j) putPixel(j,color);
}
static void drawDigits(int x,int y,int w,int h,Pixel color,float raw,uint8_t decimals) {
  uint8_t digits[10],len=0;
  uint32_t v=(uint32_t)(fabs(raw)*(decimals==2?100:decimals==1?10:1)+0.5f);
  bool minus=raw<0 && v;
  do {
    if(decimals && len==decimals) digits[len++]=11;
    digits[len++]=v%10; v/=10;
  } while(v || len<=decimals || (decimals && len==decimals+1));
  if(minus) digits[len++]=10;
  int sx=w/(4*len-1), sy=h/5, k=sx<sy?sx:sy;
  if(k<1) k=1;
  int dy=y-(int)floor((h-5*k)/2.0f);
  if(dy<0 || dy>=5*k) return;
  int left=x+(int)floor((w-(len*4-1)*k)/2.0f);
  for(int j=len-1;j>=0;--j) {
    uint16_t bits=pgm_read_word(digitMasks+digits[j]);
    for(int col=0;col<3;++col,left+=k) {
      if(!(bits & (1U<<(14-dy/k*3-col)))) continue;
      int a=left<x?x:left, b=left+k>x+w?x+w:left+k;
      if(b>a) span(a,b-a,color);
    }
    left+=k;
  }
}
static void drawRow(int row, int firstX, int lastX) {
  for(uint16_t i=0;i<${count};++i) {
    Instrument m; HMI_LOAD(m,instruments[i]);
    if(pageIndex!=m.page || row<m.y || row>=m.y+m.h || firstX>=m.x+m.w || lastX<=m.x) continue;
    span(m.x,m.w,m.colors[0]);
    uint8_t v=percentOf(i);
    for(uint16_t j=m.first;j<m.first+m.count;++j) {
      Shape s; HMI_LOAD(s,shapes[j]);
      int y=row-m.y-s.y;
      if(y<0 || y>=s.h) continue;
      int x=m.x+s.x;
      if((s.mode==${op.tick} || s.mode==${op.dot}) && v<s.arg) s.pen=3;
      if(s.mode==${op.toggleKnob} && v>=50) s.pen=0;
      if(s.pen==1 && readings[i]>=m.alarm) s.pen=4;
      Pixel color=m.colors[s.pen];
      switch(s.mode) {
        case ${op.fillX}: s.w=scale100(s.w,v); break;
        case ${op.fillY}: if(y<s.h-scale100(s.h,v)) continue; break;
        case ${op.thumb}: x+=scale100(m.w-s.w,v); break;
        case ${op.switch}: if(v>=50) x+=m.w-s.w; break;
        case ${op.dot}:
        case ${op.knob}:
        case ${op.toggleKnob}: {
          if(s.mode==${op.knob}) x+=scale100(m.w-s.w,v);
          if(s.mode==${op.toggleKnob}) x+=v>=50?m.w-s.w-s.arg:s.arg;
          int32_t delta=2L*y+1-s.h;
          int inset=(int)floor((s.w-sqrt((int32_t)s.h*s.h-delta*delta))/2.0f+.5f);
          span(x+inset,s.w-2*inset,color);continue;
        }
        case ${op.number}: drawDigits(x,y,s.w,s.h,color,readings[i],s.arg); continue;
        case ${op.plot}: {
          uint8_t *t=trends[m.plot-1]; int prev=-1;
          for(uint16_t col=0;col<s.w;++col) {
            uint16_t spanX=s.w>1?s.w-1:1, u=col*(t[0]-1), j=1+u/spanX, frac=u%spanX;
            uint16_t next=j<t[0]?t[j+1]:t[j];
            int level=(t[j]*(spanX-frac)+next*frac+spanX/2)/spanX;
            int point=s.h-1-scale100(s.h-1,level);
            if(prev<0) prev=point;
            if(y>=min(prev,point) && y<max(prev,point)+(s.h<56?1:s.h/28)) span(x+col,1,color);
            prev=point;
          }
          continue;
        }
      }
      span(x,s.w,color);
    }
  }
}
static bool refreshWidgets(bool full) {
  bool refreshed=false;
  for(uint16_t i=0;i<${count};++i) {
    if(!changed[i]) continue;
    changed[i]=false;
    Instrument m; HMI_LOAD(m,instruments[i]);
    if(full || pageIndex!=m.page) continue;
    beginWindow(m.x,m.y,m.w,m.h);
    for(int y=m.y;y<m.y+m.h;++y) {
      drawRow(y,m.x,m.x+m.w);
      flushRow(m.x,y,m.w);
    }
    endWindow(); refreshed=true;
  }
  return refreshed;
}
`;
  return {ids,code,count};
}
