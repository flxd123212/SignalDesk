// Payload has a fixed length. Never look for a delimiter inside binary pixels.
export function captureReader(panel, stats=false) {
  const length = stats?0:panel.w*panel.h*(panel.mono?1:2);
  const header = stats?'HMI:STATS,':`HMI:FRAME,${panel.w},${panel.h},${panel.mono?1:2}`;
  const pixels = new Uint8Array(length);
  let active=false, offset=0, line='', hash=2166136261;
  return function feed(packet) {
    for (const byte of packet) {
      if(active && offset<length) {
        pixels[offset++]=byte;
        hash=Math.imul(hash^byte,16777619)>>>0;
        continue;
      }
      if(byte!==10) {
        line=(line+String.fromCharCode(byte)).slice(-128);
        continue;
      }
      const text=line.trimEnd(); line='';
      if(stats) {
        const found=/HMI:STATS,(\d+),(\d+)$/.exec(text);
        if(found) return {updates:Number(found[1]),micros:Number(found[2])};
      } else if(!active) {
        if(text.includes('HMI:FRAME,') && !text.endsWith(header)) throw new Error('设备返回的分辨率或像素格式与设计不符');
        active=text.endsWith(header);
      } else {
        const end=/^HMI:END,([a-fA-F0-9]{1,8})$/.exec(text);
        if(!end || parseInt(end[1],16)!==hash) throw new Error('帧回读校验失败，请检查串口速率或采集丢包');
        const rgba=new Uint8ClampedArray(panel.w*panel.h*4);
        for(let i=0;i<panel.w*panel.h;++i) {
          const rgb=panel.mono?(pixels[i]?65535:0):(pixels[i*2]<<8)|pixels[i*2+1];
          const r=rgb>>11,g=(rgb>>5)&63,b=rgb&31;
          rgba[i*4]=(r<<3)|(r>>2); rgba[i*4+1]=(g<<2)|(g>>4); rgba[i*4+2]=(b<<3)|(b>>2); rgba[i*4+3]=255;
        }
        return {rgba};
      }
    }
    return null;
  };
}
