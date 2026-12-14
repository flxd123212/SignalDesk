import { dynamic, interactive, ordered, panelFor, pixels } from './display-scene.mjs';
import { appendBlueprint } from './display-blueprint.mjs';

export function inspect(scene,index) {
  const panel=panelFor(scene.profile);
  const layers=ordered(scene.pages[index].layers);
  const issues=[];
  for(const [i,n] of layers.entries()) {
    const b=pixels(n,panel);
    const warn=(s)=>issues.push({id:n.id,text:(n.text||n.type)+' · '+s});
    if(n.x+n.w>100.00001 || n.y+n.h>100.00001) warn('超出画布');
    if(dynamic(n) && (b.h<5 || b.w<5)) warn('小于 5 像素');
    if(['number','stepper','gauge'].includes(n.type)) {
      const width=Math.round(b.w*(n.type==='number'?1:.64));
      const height=Math.round(b.h*(n.type==='gauge' ? .35 : n.type==='stepper' ? .8 : 1));
      const len=Math.max(...[n.low??0,n.high??100].map(x=>x.toFixed(n.digits??1).length));
      if(width<len*4-1 || height<5) warn('量程端点可能裁字');
    }
    for (const other of layers.slice(i+1)){
      if(!((interactive(n) && interactive(other)) || (dynamic(other)&&n.type!=='box'))) continue;
      const r=pixels(other,panel);
      if(b.x<r.x+r.w && r.x<b.x+b.w && b.y<r.y+r.h && r.y<b.y+b.h){
        warn('与 '+(other.text||other.type)+' 重叠');break;
      }
    }
  }
  return issues;
}


export function checkScreen(profile, plan) {
  let id = 0;
  const scene = appendBlueprint({version:1,profile,codec:'auto',threshold:115,address:'0x3C',cs:5,dc:16,rst:-1,touch:'none',touchCs:4,pages:[]},plan,()=>String(++id));
  const panel=panelFor(profile);
  const reachable=new Set([0]);
  for (const i of reachable) for (const n of scene.pages[i].layers) if(n.type==='hotspot' || n.type==='button') reachable.add(n.target);
  return {panel, estimated:true, rawFrameBytes:panel.w*panel.h*(panel.mono?1/8:2),
    bufferBytes:panel.mono?(panel.h+1)*panel.w/8:panel.w*2,
    pages:scene.pages.map((pg,i)=>({name:pg.name,reachableByTap:reachable.has(i),controls:pg.layers.length,
      channels:[...new Set(pg.layers.filter(n=>dynamic(n)&&n.channel).map(n=>n.channel))],
      issues:inspect(scene,i).slice(0,20)}))};
}
