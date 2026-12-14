import { encodeRaster } from '../../shared/display-scene.mjs';
import { dataStore, api } from '../data';
import type { Panel } from './scene';

export function transmit(deviceId:string|undefined,text:string) {
  return api<{bytes:number}>('/send',{deviceId,format:'text',text,ending:'lf',checksum:'none'});
}

// Each row ends on a run boundary. The receiver only needs its existing scanline.
export function previewStream(bytes: Uint8Array,p:Panel) {
  const stride=p.mono?p.w/8:p.w*2, chunks:string[]=[];
  let hash=2166136261, block='';
  for(let i=0;i<bytes.length;i+=stride){
    const row=encodeRaster(bytes.subarray(i,i+stride),p.mono?1:2,'rle').bytes;
    for(const v of row){
      hash=Math.imul(hash^v,16777619)>>>0;
      block+=v.toString(16).padStart(2,'0');
    }
    if(block.length>=12000){chunks.push(block);block='';}
  }
  if(block) chunks.push(block);
  return {chunks,hash:hash.toString(16).toUpperCase()};
}

async function exchange(signal:AbortSignal, expected:string, send:()=>Promise<unknown>, timeout:number) {
  signal.throwIfAborted();
  let last=dataStore.packets.at(-1)?.id??0, text='', stop=()=>{};
  const reply=new Promise<string>(resolve=>{
    const timer=setTimeout(()=>resolve('设备应答超时'),timeout);
    const cancel=()=>resolve('传输中断');
    signal.addEventListener('abort',cancel,{once:true});
    const unsubscribe=dataStore.subscribe(()=>{
      const packets=dataStore.packets;
      let first=packets.length;
      while(first>0 && packets[first-1].id>last) --first;
      for(let i=first;i<packets.length;i++){
        const pkt=packets[i];last=pkt.id;
        if(pkt.dir==='RX') text=(text+atob(pkt.data)).slice(-1024);
      }
      for(const line of text.split('\n').slice(0,-1)){
        if(line.trim()===expected) resolve('');
        else if(line.startsWith('HMI:READY,') || line.startsWith('HMI:FAIL')) resolve('设备规格不匹配或传输校验失败');
      }
    });
    stop=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);unsubscribe();};
  });
  try {
    await send(); const error=await reply;
    if(error) throw new Error(error);
  } finally {stop();}
}

export async function mirror(deviceId:string|undefined,signal:AbortSignal, bytes:Uint8Array,p:Panel, report:(text:string)=>void) {
  const {chunks,hash}=previewStream(bytes,p);
  await exchange(signal,`HMI:READY,${p.w},${p.h},${p.mono?1:2}`,()=>transmit(deviceId,'@VIEW'),3500);
  await exchange(signal,'HMI:SHOWN,'+hash,async()=>{
    for(const [i,chunk] of chunks.entries()) {
      signal.throwIfAborted();
      report(`传输预览 · ${i+1} / ${chunks.length}`);
      await transmit(deviceId,(i===0?'@BLIT='+hash+'\n':'')+chunk);
    }
  },Math.max(8000,chunks.length*2500));
}

// Hex RLE keeps framing independent of CR/LF serial transports. A failed transfer restores the running page.
export function mirrorFirmware(mono:boolean) {
  return `
static bool previewing=false, receiving=false, rejectStream=false;
static uint32_t lastByte, expected, rolling;
static int px, py;
static uint8_t run, hi, phase;
static int8_t nibble;
static void leavePreview() {
  previewing=false; receiving=false; frameIndex=0; dirty=true;
}
static void failPreview() {
  leavePreview(); rejectStream=true;
  Serial.println(F("HMI:FAIL"));
}
static void receivePixel(char c) {
  lastByte=millis();
  if(c=='\\r' || c=='\\n') return;
  int digit=c>='0' && c<='9'?c-'0':c>='a' && c<='f'?c-'a'+10:-1;
  if(digit<0) { failPreview(); return; }
  if(nibble<0) { nibble=digit;return; }
  uint8_t b=(nibble<<4)|digit; nibble=-1;
  rolling=(rolling^b)*16777619UL;
  if(phase==0) {
    if(!b || px+b>${mono?'W/8':'W'}) {failPreview();return;}
    run=b;phase=1;return;
  }
  ${mono?'while(run) {scanline[px++]=b;--run;}':`if(phase==1){hi=b;phase=2;return;}
  while(run){scanline[px++]=((uint16_t)hi<<8)|b;--run;}`}
  phase=0;
  if(px<${mono?'W/8':'W'}) return;
  beginWindow(0,py,W,1);flushRow(0,py,W);endWindow();
  px=0;
  if(++py<H) return;
  if(rolling!=expected) {failPreview();return;}
  ${mono?'display.display();':''}
  receiving=false;previewing=true;
  Serial.print(F("HMI:SHOWN,"));Serial.println(rolling,HEX);
}
`;
}
