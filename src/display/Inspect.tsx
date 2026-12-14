import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Monitor, X } from 'lucide-react';
import { panels, panelFor } from '../../shared/display-scene.mjs';
import { inspect } from '../../shared/hmi-check.mjs';
import { paint, type Scene } from './scene';
import type { Readings } from './instruments';

const themes=[
  ['海松','#101b22','#81e8cc','#f3fbff'],
  ['琥珀','#1f1a14','#ffbd55','#ffefcd'],
  ['冰蓝','#0b1322','#71bdff','#d1edff'],
  ['白昼','#edf3f7','#135581','#152634'],
  ['单色','#000000','#ffffff','#ffffff']
];

export function ThemeBar({scene,edit}:{scene:Scene;edit:(s:Scene)=>void}) {
  const current=themes.find(([,bg,color])=>scene.pages.every(p=>p.bg===bg && p.layers.every(n=>n.color===color)));
  return <section className="hmi-theme">
    <div>工程配色<span>{current?.[0]??'自定义'}</span></div>
    <div role="group" aria-label="工程配色">
      {themes.map(([name,bg,color,ink])=><button key={name} title={'应用主题 · '+name} aria-label={'应用主题 · '+name} aria-pressed={name===current?.[0]}
        style={{backgroundColor:bg,color}} onClick={()=>edit({...scene,pages:scene.pages.map(page=>({...page,bg,
          layers:page.layers.map(n=>({...n,background:bg,color,ink:n.type==='button'?bg:ink}))}))})}>
        <span/>{name===current?.[0] && <Check size={12}/>}</button>)}
    </div>
  </section>;
}

function Variant({scene,index,readings,apply}:{scene:Scene;index:number;readings:Readings;apply:()=>void}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const p=panelFor(scene.profile), issues=inspect(scene,index);
  const [size,setSize]=useState(0);
  useEffect(()=>{
    let mounted=true;
    paint(scene,index,0,readings).then(({canvas,bytes})=>{
      if(mounted) {ref.current?.getContext('2d')?.drawImage(canvas,0,0);setSize(bytes.length);}
    }).catch(()=>{if(mounted)setSize(0);});
    return ()=>{mounted=false;};
  },[scene,index,readings]);
  return <button onClick={apply} aria-label={'切换至 '+p.label}>
    <span>{p.label} · {p.driver}</span>
    <canvas ref={ref} width={p.w} height={p.h}/>
    <small>{p.w} × {p.h} · {size.toLocaleString()} B {issues.length>0 && <><AlertTriangle size={12}/>{issues.length}</>}</small>
  </button>;
}

export function Variants({scene,index,readings,close,choose}:{scene:Scene;index:number;readings:Readings;close:()=>void;choose:(profile:string)=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog className="hmi-assistant hmi-variants" ref={ref} aria-label="多屏对照" onCancel={close}>
    <header><Monitor size={16}/><h2>多屏对照 · {scene.pages[index].name}</h2><button title="关闭多屏对照" onClick={close}><X size={16}/></button></header>
    <div>{panels.map(p=><Variant key={p.id} scene={{...scene,profile:p.id}} index={index} readings={readings} apply={()=>choose(p.id)}/>)}</div>
  </dialog>;
}
