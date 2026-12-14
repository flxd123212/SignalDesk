import { adjustable, dynamic, pixels } from '../../shared/display-scene.mjs';
import type { Layer, Panel, Scene } from './scene';

export type Readings = Record<string, number[]>;
export const signal = (n: Layer, page: number) => n.channel ? 'CH' + n.channel : page + '/' + n.id;
export const clamp = (x: number) => Math.min(100, Math.max(0, Math.round(x)));
export const scaled = (n: Layer, percent: number) => (n.low ?? 0) + ((n.high ?? 100) - (n.low ?? 0)) * percent / 100;
export const fraction = (n: Layer, raw: number) => clamp((raw - (n.low ?? 0)) * 100 / ((n.high ?? 100) - (n.low ?? 0)));

export function initialReadings(scene: Scene) {
  const values: Readings = {};
  scene.pages.forEach((page, i) => {
    for (const n of page.layers) if (dynamic(n)) values[signal(n,i)] ??= [scaled(n,n.value)];
  });
  return values;
}

export function sample(values: Readings, key: string, value: number): Readings {
  return {...values, [key]: [...(values[key] || []).slice(-31), value]};
}

export function actuate(n: Layer, page: number, panel: Panel, x: number, values: Readings) {
  if (!adjustable(n)) return {values, to:n.target, event:n.event || ''};
  const b = pixels(n,panel), key = signal(n,page);
  const old = fraction(n,values[key]?.at(-1) ?? scaled(n,n.value));
  const level = n.type === 'slider' ? clamp((Math.floor(x)-b.x)*100 / Math.max(1,b.w-1))
    : n.type === 'stepper' ? clamp(old + (Math.floor(x)-b.x < Math.floor(b.w/2) ? -1 : 1))
    : old >= 50 ? 0 : 100;
  const raw = scaled(n, level);
  return {values: sample(values,key,raw), to:page, event:n.event ? n.event+'='+raw.toFixed(2) : ''};
}

// This compact display list is consumed by both Canvas and the exported scanline renderer.
export const op = { rect:0, fillX:1, fillY:2, thumb:3, tick:4, number:5, plot:6, switch:7, dot:8, knob:9, toggleKnob:10 };
type Part = [number, number, number, number, number, number, number];
export const font = [0x7b6f,0x2492,0x73e7,0x73cf,0x5bc9,0x79cf,0x79ef,0x7249,0x7bef,0x7bcf,0x01c0,0x0002];

export function parts(n: Layer, w: number, h: number) {
  const list: Part[] = [];
  const add = (mode:number,x:number,y:number,width:number,height:number,color=1,arg=0) => {
    const ix = Math.max(0,Math.round(x)), iy = Math.max(0,Math.round(y));
    if(ix<w && iy<h) list.push([mode,ix,iy,Math.min(w-ix,Math.max(1,Math.round(width))),Math.min(h-iy,Math.max(1,Math.round(height))),color,arg]);
  };
  const rect = (x:number,y:number,width:number,height:number,color=1) => add(op.rect,x,y,width,height,color);
  const s = Math.min(w,h), pad = Math.max(1,Math.round(s*.08));
  const outline = (x:number,y:number,a:number,b:number) => {
    rect(x,y,a,b,2); if(a>2*pad && b>2*pad) rect(x+pad,y+pad,a-2*pad,b-2*pad,0);
  };
  const number = (x=0,y=0,a=w,b=h) => add(op.number,x,y,a,b,1,n.digits ?? 1);
  switch(n.type) {
    case 'bar': rect(0,0,w,h,3); add(op.fillX,0,0,w,h); break;
    case 'number': number(); break;
    case 'led':
      add(op.dot,(w-s)/2,(h-s)/2,s,s,1,50);
      break;
    case 'check':
      outline((w-s)/2,(h-s)/2,s,s);
      add(op.tick,(w-s)/2+pad*2,(h-s)/2+pad*2,s-4*pad,s-4*pad,1,50); break;
    case 'toggle': {
      const d=Math.max(1,Math.floor(s*.76));
      for(let i=0;i<s;i++){
        const dy=i+.5-s/2;
        const offset=Math.round(s/2-Math.sqrt(s*s/4-dy*dy));
        add(op.tick,offset,Math.floor((h-s)/2)+i,w-offset*2,1,1,50);
      }
      add(op.toggleKnob,0,Math.floor((h-d)/2),d,d,2,Math.floor((s-d)/2)); break;
    }
    case 'stepper':
      rect(0,h*.45,w*.14,h*.1); rect(w*.86,h*.45,w*.14,h*.1);
      rect(w*.92,h*.23,w*.025,h*.54); number(w*.18,h*.1,w*.64,h*.8); break;
    case 'slider':
      rect(0,h*.43,w,h*.14,3); add(op.fillX,0,h*.43,w,h*.14);
      add(op.knob,0,h*.24,Math.min(w,h*.54),Math.min(w,h*.54),2); break;
    case 'battery': {
      const body=Math.max(1,Math.floor(w*.91)), height=Math.min(h,Math.round(body*.54));
      const y=Math.floor((h-height)/2), edge=Math.max(1,Math.round(height*.1));
      rect(0,y,body,height,2);rect(edge,y+edge,body-edge*2,height-edge*2,0);
      rect(body,y+height*.3,w-body,height*.4,2);
      const inset=height<8?edge:edge*2;
      add(op.fillX,inset,y+inset,body-inset*2,height-inset*2); break;
    }
    case 'tank':
      outline(0,0,w,h); add(op.fillY,pad,pad,w-pad*2,h-pad*2);
      for(let i=1;i<=4;i++) rect(0,h*i/5,w*.23,1,2);
      break;
    case 'thermometer':
      outline(w*.32,0,w*.36,h*.79);
      add(op.fillY,w*.32+pad,pad,w*.36-2*pad,h*.79-pad);
      rect(w*.15,h*.76,w*.7,h*.24);
      for(let i=1;i<=5;i++) rect(w*.72,h*i/8,w*.24,1,2);
      break;
    case 'gauge': {
      const rx=w*.445, ry=h*.435;
      const count=Math.max(12,Math.min(45,Math.round((rx+ry)*.55)));
      const size=Math.max(1,Math.round(Math.min(rx,ry)*3.25/count));
      for(let i=0;i<count;i++) {
        const a=(0.78+i/(count-1)*1.44)*Math.PI;
        const cx=w/2+rx*Math.cos(a),cy=h*.52+ry*Math.sin(a);
        add(op.dot,cx-size/2,cy-size/2,size,size,1,Math.round((i+1)*100/count));
      }
      number(w*.18,h*.34,w*.64,h*.35); break;
    }
    case 'trend':
      for(let i=1;i<4;i++) for(let x=0;x<w;x+=Math.max(3,Math.round(w/14))) rect(x,h*i/4,1,1,3);
      add(op.plot,0,0,w,h); break;
  }
  return list;
}

export function palette(n:Layer,bg:string,mono:boolean) {
  return [n.background || bg, n.color, n.ink, mono ? '#000000' : '#344858', n.alarmColor || '#ff735e'];
}

export function drawInstrument(ctx: CanvasRenderingContext2D, panel:Panel, n:Layer, bg:string, history:number[]) {
  const {x,y,w,h} = pixels(n,panel), raw = history.at(-1), colors = palette(n,bg,panel.mono);
  const pen = (i:number) => {
    ctx.fillStyle = colors[i===1 && raw!==undefined && n.alarm!==undefined && raw>=n.alarm ? 4 : i];
  };
  ctx.save(); ctx.translate(x,y); ctx.beginPath(); ctx.rect(0,0,w,h); ctx.clip();
  pen(0); ctx.fillRect(0,0,w,h);
  if(raw===undefined) {
    pen(2); ctx.fillRect(Math.floor(w/4),Math.floor(h/2),Math.max(1,Math.floor(w/2)),1);
    ctx.restore(); return;
  }
  const v = fraction(n,raw);
  for (let [mode,left,top,a,b,color,arg] of parts(n,w,h)) {
    if((mode===op.tick || mode===op.dot) && v<arg) color=3;
    if(mode===op.toggleKnob && v>=50) color=0;
    pen(color);
    if(mode===op.fillX) a=Math.round(a*v/100);
    if(mode===op.fillY) { const filled=Math.round(b*v/100); top+=b-filled; b=filled; }
    if(mode===op.thumb || mode===op.switch) left=Math.round((w-a)*(mode===op.thumb?v:v>=50?100:0)/100);
    if(mode===op.dot || mode===op.knob || mode===op.toggleKnob) {
      if(mode===op.knob) left=Math.round((w-a)*v/100);
      if(mode===op.toggleKnob) left=v>=50?w-a-arg:arg;
      for(let y=0;y<b;++y) {
        const inset=Math.round((a-Math.sqrt(Math.max(0,b*b-(2*y+1-b)**2)))/2);
        ctx.fillRect(left+inset,top+y,a-2*inset,1);
      }
    } else if(mode===op.number) {
      const rounded = Math.round(Math.abs(raw)*10**arg);
      const str = (raw<0 && rounded?'-':'') + (rounded/10**arg).toFixed(arg);
      const scale = Math.max(1,Math.floor(Math.min(a/(str.length*4-1),b/5)));
      ctx.save();ctx.beginPath();ctx.rect(left,top,a,b);ctx.clip();
      const dx = left+Math.floor((a-(str.length*4-1)*scale)/2), dy = top+Math.floor((b-5*scale)/2);
      for(let i=0;i<str.length;i++) {
        const mask=font[str[i]==='-'?10:str[i]==='.'?11:Number(str[i])];
        for(let bit=0;bit<15;bit++) if(mask & (1<<(14-bit))) ctx.fillRect(dx+(i*4+bit%3)*scale,dy+Math.floor(bit/3)*scale,scale,scale);
      }
      ctx.restore();
    } else if(mode===op.plot) {
      const steps=history.map(p=>fraction(n,p));
      let prev=-1;
      for(let i=0;i<a;i++){
        const span=Math.max(1,a-1), u=i*(steps.length-1), j=Math.floor(u/span);
        const level=Math.round((steps[j]*(span-u%span)+(steps[j+1]??steps[j])*(u%span))/span);
        const row=b-1-Math.round((b-1)*level/100);
        if(prev<0) prev=row;
        ctx.fillRect(i,Math.min(prev,row),1,Math.abs(row-prev)+Math.max(1,Math.floor(b/28))); prev=row;
      }
    } else ctx.fillRect(left,top,a,b);
  }
  ctx.restore();
}
