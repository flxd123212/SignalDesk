import { AlignLeft, AlignCenter, AlignRight, Blocks, ArrowLeft, ArrowRight, Activity, BatteryMedium, BoxSelect, CheckSquare, CircleDot, Gauge, GlassWater, MinusSquare, RectangleHorizontal, SlidersHorizontal, Square, SquareMousePointer, Thermometer, ToggleRight, Type, Binary, Plus, Trash2 } from 'lucide-react';
import { dynamic } from '../../shared/display-scene.mjs';
import { layerNames, type Layer, type Scene, type Screen } from './scene';
import { scaled, type Readings } from './instruments';

type Kind = Layer['type'];
export const icons = {text:Type, button:SquareMousePointer, bar:RectangleHorizontal, box:Square, hotspot:BoxSelect, number:Binary,
  gauge:Gauge, trend:Activity, led:CircleDot, battery:BatteryMedium, tank:GlassWater, thermometer:Thermometer,
  slider:SlidersHorizontal, toggle:ToggleRight, check:CheckSquare, stepper:MinusSquare};
const groups: [string,Kind[]][] = [
  ['基础',['text','box','button','hotspot']],
  ['仪表',['number','gauge','trend','bar','led','battery','tank','thermometer']],
  ['交互',['toggle','slider','stepper','check']]
];

export function Library({add,disabled}:{add:(kind:Kind)=>void;disabled:boolean}) {
  return <fieldset disabled={disabled} className="hmi-library" aria-label="控件库">
    <h3><Blocks size={16}/>控件库<small>16</small></h3>
    {groups.map(([name,kinds])=><section key={name}>
      <h4>{name}</h4>
      {kinds.map(type=>{const Icon=icons[type];return <button key={type} type="button" title={'添加'+layerNames[type]} aria-label={'添加'+layerNames[type]} onClick={()=>add(type)}><Icon size={19} strokeWidth={1.7}/><span>{layerNames[type]}</span></button>;})}
    </section>)}
  </fieldset>;
}

export function Appearance({node,update}:{node:Layer;update:(patch:Partial<Layer>)=>void}) {
  if(!['text','button','box'].includes(node.type)) return null;
  return <section className="hmi-type">
    {node.type!=='box' && <div className="studio-fields">
      <label>字号 / px<input type="number" aria-label="字号" value={node.fontSize||''} placeholder="自动" min={1} max={96}
        onChange={e=>update({fontSize:Math.max(0,Math.min(96,Math.round(+e.target.value)))})}/></label>
      <div className="hmi-align" role="group" aria-label="文字对齐">
        {([AlignLeft,AlignCenter,AlignRight]).map((Icon,i)=>{
          const side=(['left','center','right'] as const)[i];
          return <button key={side} title={['左对齐','居中对齐','右对齐'][i]} aria-pressed={(node.align || (node.type==='button'?'center':'left'))===side} onClick={()=>update({align:side})}><Icon size={15}/></button>;
        })}
      </div>
    </div>}
    {node.type!=='text' && <label>圆角 · {node.radius??0}%<input type="range" min={0} max={50} value={node.radius??0} onChange={e=>update({radius:+e.target.value})}/></label>}
  </section>;
}

export function Binding({node,names,active,update}:{node:Layer;names:string[];active:number[];update:(part:Partial<Layer>)=>void}) {
  if(!dynamic(node) && node.type!=='bar') return null;
  const low=node.low??0, high=node.high??100;
  return <section className="hmi-binding">
    <label>数据源<select value={node.channel||0} onChange={e=>update({channel:+e.target.value})}>
      <option value="0">独立数值</option>
      {Array.from({length:32},(_,i)=><option value={i+1} key={i}>CH{i+1}{names[i] && names[i]!=='CH'+(i+1)?' · '+names[i]:''}{Number.isFinite(active[i])?' · 有数据':' · 无数据'}</option>)}
    </select></label>
    {dynamic(node) && <>
      <div className="studio-fields">
        {(['low','high'] as const).map(k=><label key={k}>{k==='low'?'量程下限':'量程上限'}
          <input type="number" min="-99999" max="99999" step="any" key={node.id+k+(node[k]??'')} defaultValue={k==='low'?low:high}
            onBlur={e=>{const value=e.target.valueAsNumber;
              if(!e.target.checkValidity() || !Number.isFinite(value) || (k==='low'?value>=high:value<=low)) { e.target.value=String(k==='low'?low:high); return; }
              if(value!==(k==='low'?low:high)) update({[k]:value});}}/></label>)}
      </div>
      <label>初始值 · {+scaled(node,node.value).toFixed(2)}<input type="range" value={node.value} step="0.1" onChange={e=>update({value:+e.target.value})}/></label>
      {['gauge','number','stepper'].includes(node.type) && <label>小数位<select value={node.digits??1} onChange={e=>update({digits:+e.target.value})}>{[0,1,2].map(n=><option key={n}>{n}</option>)}</select></label>}
      <div className="studio-fields"><label>仪表底色<input type="color" value={node.background||'#101b22'} onChange={e=>update({background:e.target.value})}/></label>
      <label>报警色<input type="color" value={node.alarmColor||'#ff735e'} onChange={e=>update({alarmColor:e.target.value})}/></label></div>
      <label className="checkbox"><input type="checkbox" checked={node.alarm!==undefined} onChange={e=>update({alarm:e.target.checked?high:undefined})}/>上限报警</label>
      {node.alarm!==undefined && <label>报警阈值<input type="number" min="-99999" max="99999" step="any" key={node.id+node.alarm} defaultValue={node.alarm} onBlur={e=>{if(!e.target.value || !e.target.checkValidity()) e.target.value=String(node.alarm);else if(+e.target.value!==node.alarm) update({alarm:+e.target.value});}}/></label>}
    </>}
  </section>;
}

export function PreviewSignals({scene,values,live,apply,example}:{scene:Scene;values:Readings;live:boolean;example:()=>void;apply:(key:string,value:number)=>void}) {
  const channels = new Map<number,Layer>();
  for(const page of scene.pages) for(const n of page.layers) if(dynamic(n) && n.channel && !channels.has(n.channel)) channels.set(n.channel,n);
  return <div className="hmi-signals" aria-label="预览信号">
    <h3><Activity size={15}/>信号监视</h3>
    {!live && scene.pages.some(pg=>pg.layers.some(n=>n.type==='trend')) && <button className="quiet-button" onClick={example}><Activity size={14}/>载入示例曲线</button>}
    {!channels.size && <p className="muted">无绑定通道</p>}
    {[...channels].sort(([a],[b])=>a-b).map(([ch,n])=>{
      const key='CH'+ch, value=values[key]?.at(-1);
      return <label key={key}><span>{key} · {n.text}<b>{value===undefined?'--':+value.toFixed(3)}</b></span>
        {!live && <input type="range" min={n.low??0} max={n.high??100} step="any" aria-label={'调节 '+key} value={value??0} onChange={e=>apply(key,+e.target.value)}/>}</label>;
    })}
  </div>;
}

export function PageActions({scene,index,apply}:{scene:Scene;index:number;apply:(s:Scene,i:number)=>void}){
  function makeHome(){
    const order=[index,...scene.pages.map((_,i)=>i).filter(i=>i!==index)];
    const pages=order.map(i=>({...scene.pages[i],layers:scene.pages[i].layers.map(n=>({...n,target:order.indexOf(n.target)}))}));
    apply({...scene,pages},0);
  }
  function change(remove:boolean){
    const next = scene.pages.slice();
    if(remove) {
      next.splice(index,1);
      const pages=next.map((p,i)=>({...p,layers:p.layers.map(n=>({...n,target:n.target===index?i:n.target>index?n.target-1:n.target}))}));
      apply({...scene,pages},Math.min(index,pages.length-1));
    } else {
      const page=scene.pages[index];
      next.push({...page,name:page.name.slice(0,56)+' 副本',layers:page.layers.map(n=>({...n,id:crypto.randomUUID(),target:n.target===index?next.length:n.target}))});
      apply({...scene,pages:next},next.length-1);
    }
  }
  return <div className="studio-buttons"><button onClick={makeHome} disabled={index===0}>{index===0?'开机页':'设为开机页'}</button><button disabled={scene.pages.length>=8} onClick={()=>change(false)}><Plus size={14}/>复制页面</button>
    <button disabled={scene.pages.length<2} onClick={()=>change(true)}><Trash2 size={14}/>删除页面</button></div>;
}

export function Timeline({page,frame,seek,update}:{page:Screen;frame:number;seek:(n:number)=>void;update:(p:Partial<Screen>)=>void}) {
  const count=page.frames.length;
  if(!count) return null;
  const at=frame%count;
  function alter(direction:number){
    const frames=page.frames.slice();
    const [item]=frames.splice(at,1);
    if(direction) frames.splice(at+direction,0,item);
    update({frames});seek(Math.max(0,Math.min(frames.length-1,at+direction)));
  }
  return <section className="hmi-timeline" aria-label="动画时间轴">
    <div>{page.frames.map((f,i)=><button key={i} title={'第 '+(i+1)+' 帧'} aria-pressed={i===at} onClick={()=>seek(i)}>
      <img alt={'帧 '+(i+1)} src={f.png}/><small>{i+1}</small></button>)}</div>
    <label>帧时长 / ms<input type="number" key={at+'-'+page.frames[at].ms} defaultValue={page.frames[at].ms} min={20} max={60000}
      onBlur={e=>{const ms=e.target.valueAsNumber;if(!Number.isInteger(ms)||ms<20||ms>60000){e.target.value=String(page.frames[at].ms);return;}
        if(ms!==page.frames[at].ms) update({frames:page.frames.map((f,i)=>i===at?{...f,ms}:f)});}}/></label>
    <div className="studio-buttons">
      <button title="帧前移" disabled={!at} onClick={()=>alter(-1)}><ArrowLeft size={14}/></button>
      <button title="帧后移" disabled={at===count-1} onClick={()=>alter(1)}><ArrowRight size={14}/></button>
      <button title="删除当前帧" onClick={()=>alter(0)}><Trash2 size={14}/></button>
      <small>{page.frames.reduce((t,f)=>t+f.ms,0)} ms</small>
    </div>
  </section>;
}
