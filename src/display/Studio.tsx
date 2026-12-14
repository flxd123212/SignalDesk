import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, BoxSelect, Download, FileInput, ImagePlus, Layers, MousePointer2, Play, Plus, Save, Scan, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react';
import { api, download, dataStore } from '../data';
import { panels, panelFor, hit, pixels, sceneSchema, encodeRaster, ordered, plane, dynamic, adjustable, interactive, changedTiles } from '../../shared/display-scene.mjs';
import { hotspots, importArt, importDesign, layerNames, makeLayer, paint, template, type Scene, type Layer, type Screen } from './scene';
import { firmware } from './firmware';
import { DesignAssistant } from './DesignAssistant';
import { defaultCalibration } from '../../shared/display-scene.mjs';
import { AlignHorizontalJustifyCenter, ArrowDown, ArrowUp, CopyPlus, Grid2X2, Redo2, Sparkles } from 'lucide-react';
import './studio.css';
import './designer-layout.css';
import { ScreenRegression, type TapListener } from './ScreenRegression';

import type { AppState } from '../types';
import { Appearance, Binding, icons, Library, PageActions, PreviewSignals, Timeline } from './Controls';
import { actuate, initialReadings, scaled, signal, sample, type Readings } from './instruments';
import { DevicePanel } from './DevicePanel';
import { inspect } from '../../shared/hmi-check.mjs';
import { Variants, ThemeBar } from './Inspect';
import { Monitor, AlertTriangle, Hammer, Check, Dot, Expand, Shrink, Home, ScanLine } from 'lucide-react';
import './hmi.css';

type Props = { state: AppState; online: boolean; deviceId: string; root: string; launch: number; consumeLaunch: () => void; review: (prompt: string) => void; tools: () => void; openProject: (root: string) => void };
const bounded = (n: number, max: number) => Math.max(0, Math.min(max, n));
export default function Studio({ state, online, deviceId, root, review, tools, openProject, launch, consumeLaunch }: Props) {
  const [scene, setScene] = useState(template), [index, setIndex] = useState(0), [selected, select] = useState(''), [play, setPlay] = useState(false), [frame, setFrame] = useState(0);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, report] = useState(''), [size, setSize] = useState(0), [saved, setSaved] = useState(true);
  const history = useRef<Scene[]>([]), canvas = useRef<HTMLCanvasElement>(null), asset = useRef<HTMLInputElement>(null), project = useRef<HTMLInputElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean; before: Scene } | null>(null);
  const p = panelFor(scene.profile), page = scene.pages[index], node = page.layers.find(n => n.id === selected);
  const appendFrames=useRef(false);
  const inspector = useRef<HTMLElement>(null);
  useEffect(()=>{
    if (inspector.current) inspector.current.scrollTop=0;
  },[selected,index,play]);
  const [values,setValues] = useState<Readings>({}), [liveMode,setLiveMode] = useState(false);
  const [stats,setStats]=useState({bytes:0,areas:0,ms:0}), [showRegions,setShowRegions]=useState(false);
  const lastFrame=useRef<{bytes:Uint8Array; profile:string; index:number} | null>(null);
  const [regions,setRegions]=useState<{x:number;y:number;w:number;h:number}[]>([]);
  const slide=useRef<Layer|null>(null);
  const [focus,setFocus]=useState(false);
  useEffect(()=>{
    if(!focus) return;
    function leave(e:KeyboardEvent){
      if(e.key==='Escape' && !e.isComposing && !document.querySelector('dialog[open]')) setFocus(false);
    }
    window.addEventListener('keydown',leave);
    return ()=>window.removeEventListener('keydown',leave);
  },[focus]);
  const [variants,compare]=useState(false);
  const warnings=useMemo(()=>inspect(scene,index),[scene,index]);
  const initial=useMemo(()=>initialReadings(scene),[scene]);
  const live=play && liveMode;
  const [stale,markStale]=useState(false);
  useEffect(()=>{
    markStale(false);
    if(!state.connected || !state.lastSampleAt) return;
    const timer=setTimeout(()=>markStale(true),Math.max(0,3000-(Date.now()-state.lastSampleAt)));
    return ()=>clearTimeout(timer);
  },[state.lastSampleAt,state.connected]);
  const readings=useMemo(()=>{
    if(!play) return initial;
    if(!live) return values;
    const next={...values}, available=online && !stale && (state.connected || state.source==='replay');
    for (const key of Object.keys(initial)) if(key.startsWith('CH')){
      const col=Number(key.slice(2))-1;
      next[key]=available && Number.isFinite(state.latest[col])
        ? [...dataStore.samples.slice(-32,-1).map(s=>s.values[col]).filter(Number.isFinite),state.latest[col]] : [];
    }
    return next;
  },[play,live,values,initial,online,stale,live?state.latest:null,live?state.connected:null,live?state.source:null]);
  function exampleCurve() {
    const next={...values};
    const series=[16,21,26,23,31,47,45,36,39,42,52,73,87,85,79,67,64,54,53,45,38,36,42,51,57,70,72,65,59,52,56,62];
    scene.pages.forEach((pg,i)=>pg.layers.filter(n=>n.type==='trend').forEach(n=>{
      next[signal(n,i)]=series.map(v=>scaled(n,v));
    }));
    setValues(next);
    report('手动测试 · 示例曲线');
  }
  function preview(on:boolean) {
    setValues(initial);setLiveMode(false);setPlay(on);setFrame(0);select('');report('');
  }
  function tap(n:Layer,x:number,y:number) {
    if(live && adjustable(n) && n.channel) {report('采集通道只读，切换到手动测试可调节');return;}
    const next=actuate(n,index,p,x,readings);
    tapListener.current?.({x,y,from:index,to:next.to,event:next.event, id:n.id});
    setValues(next.values); report(next.event?'触摸事件 · UI:'+next.event:'');
    if(!adjustable(n)) goto(next.to);
  }
  const tapListener=useRef<TapListener>(null);
  const rect = node && pixels(node, p);
  const stack=useMemo(()=>ordered(page.layers) as Layer[],[page]);
  const canShift=(by:number)=>node && stack[stack.indexOf(node)+by] && plane(node)===plane(stack[stack.indexOf(node)+by]);
  const [assistant,setAssistant] = useState(false), [grid,setGrid] = useState(true), [zoom,setZoom] = useState(100);
  const bed=useRef<HTMLDivElement>(null);
  const [available,setAvailable]=useState({w:320,h:256});
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>{
      const {width:w,height:h}=entry.contentRect;
      if(w>0 && h>0) setAvailable({w,h});
    });
    observer.observe(bed.current!);
    return ()=>observer.disconnect();
  },[]);
  const fit=Math.min(available.w*.86/p.w,available.h*.81/p.h,5.5);
  const scale=Math.min(fit*zoom/100,available.w/p.w,available.h/p.h);
  const redoStack = useRef<Scene[]>([]);
  const touchMap = scene.calibration || defaultCalibration;
  useEffect(()=>{if(ready && launch){setAssistant(true);consumeLaunch();}},[ready,launch,consumeLaunch]);
  const resize = useRef<{left:number; top:number; width:number; height:number; id:string} | null>(null);
  useEffect(() => {
    let live = true; if (!deviceId) return;
    api<Scene | null>('/display/design?' + new URLSearchParams({ deviceId, root })).then(value => { if (live) { if (value) setScene(sceneSchema.parse(value)); setReady(true); } }).catch(e => { if (live) {report('无法载入工程设计 · '+e.message);setReady(true);setSaved(false);} });
    return () => { live = false; };
  }, [deviceId, root]);
  useEffect(() => {
    let live = true;
    const started=performance.now();
    paint(scene, index, frame, readings).then(result => {
      if (!live || !canvas.current) return;
      canvas.current.getContext('2d')!.drawImage(result.canvas, 0, 0);
      const old=lastFrame.current;
      const tiles: {x:number;y:number;w:number;h:number;bytes:Uint8Array}[]=old && !p.mono && old.profile===scene.profile && old.index===index
        ? changedTiles(old.bytes,result.bytes,p.w,p.h) : [{x:0,y:0,w:p.w,h:p.h,bytes:result.bytes}];
      lastFrame.current={bytes:result.bytes,profile:scene.profile,index};
      setSize(encodeRaster(result.bytes, p.mono ? 1 : 2, scene.codec).bytes.length);
      setRegions(tiles);
      setStats({areas:tiles.length,bytes:tiles.reduce((v,t)=>v+t.bytes.length,0),ms:performance.now()-started});
    }).catch(e => { if (live) report(e.message); });
    return () => { live = false; };
  }, [scene, index, frame, p, readings]);
  useEffect(() => {
    if (!play || page.frames.length < 2) return;
    const timer = setTimeout(() => setFrame((frame + 1) % page.frames.length), page.frames[frame % page.frames.length].ms); return () => clearTimeout(timer);
  }, [play, page, frame]);
  function remember(s: Scene) { history.current = [...history.current.slice(-15), s]; redoStack.current=[]; }
  function edit(s: Scene) {
    if(s.pages.reduce((total,pg)=>total+pg.frames.reduce((a,f)=>a+f.png.length,0),0)>8*1024*1024) {report('设计素材合计超过 8 MiB');return false;}
    remember(scene); setScene(s); setSaved(false);return true;
  }
  function updatePage(part: Partial<Screen>) { edit({ ...scene, pages: scene.pages.map((a, i) => i === index ? { ...a, ...part } : a) }); }
  function updateLayer(part: Partial<Layer>) {
    if(!node) return;
    const merged={...node,...part};
    edit({...scene,pages:scene.pages.map((pg,i)=>({...pg,layers:ordered(pg.layers.map(n=>{
      if(i===index && n.id===selected) return merged;
      if(part.value!==undefined && node.channel && n.channel===node.channel) return {...n,value:part.value};
      return n;
    }))}))});
  }
  function goto(i: number) { setIndex(i); setFrame(0); select(''); }
  function add(type: Layer['type']) {
    if (page.layers.length >= 64) return report('每页最多 64 个图层');
    const vertical=['tank','thermometer'].includes(type), tiny=['led','check'].includes(type);
    const n=makeLayer(type,{x:15,y:25,w:vertical?16:tiny?17:48,h:vertical?58:type==='gauge'?42:22,color:'#67dfbf',
      text: type==='button'?'NEXT':type==='text'?'Label':layerNames[type],
      target: (index+1)%scene.pages.length});
    if(adjustable(n)) n.event='INPUT_'+(page.layers.length+1);
    // Prefer a free region when possible. Keep the requested size on a crowded page.
    if(type!=='hotspot') {
      outer: for(let y=2;y+n.h<=100;y+=2) for(let x=2;x+n.w<=100;x+=2) {
        if(page.layers.every(l=>l.type==='box'||l.type==='hotspot'||x>=l.x+l.w||y>=l.y+l.h||x+n.w<=l.x||y+n.h<=l.y)) {
          n.x=x;n.y=y;break outer;
        }
      }
    }
    updatePage({ layers: ordered([...page.layers,n]) }); select(n.id);
  }
  function undo() { const last = history.current.pop(); if (!last) return; redoStack.current.push(scene); setScene(last); setSaved(false); goto(Math.min(index, last.pages.length - 1)); }
  function redo() { const next=redoStack.current.pop(); if (!next) return; history.current.push(scene); setScene(next); setSaved(false); goto(Math.min(index,next.pages.length-1)); }
  function shiftLayer(direction: number) {
    const layers=ordered(page.layers) as Layer[], from=layers.findIndex(n=>n.id===selected), to=from+direction;
    if (from<0 || to<0 || to>=layers.length || plane(layers[from])!==plane(layers[to])) return;
    [layers[from],layers[to]]=[layers[to],layers[from]]; updatePage({layers});
  }
  async function action(fn: () => Promise<void>) { setBusy(true); report(''); try { await fn(); } catch (e) { report((e as Error).message); } finally { setBusy(false); } }
  const point = (event: React.PointerEvent) => { const b = event.currentTarget.getBoundingClientRect(); return { x: (event.clientX - b.left) * p.w / b.width, y: (event.clientY - b.top) * p.h / b.height }; };
  const save = () => action(async () => { await api('/display/design', { deviceId, root, scene }); setSaved(true); report('设计已保存到当前设备工程'); });
  const assist = () => review(`请按显示驱动、显存/Flash、总线预算、触控与实板验证步骤审查此屏幕设计。结合工程读取相关源码。将估计和实测分开。\n${JSON.stringify({ panel: p, codec: scene.codec, touch: scene.touch, pins: { cs: scene.cs, dc: scene.dc, rst: scene.rst, touchCs: scene.touchCs }, address: scene.address, pages: scene.pages.map(pg => ({ name: pg.name, frames: pg.frames.length, controls: pg.layers.map(n => ({ type: n.type, label: n.text, channel:n.channel, low:n.low, high:n.high, alarm:n.alarm, event:n.event, ...pixels(n, p), target: n.target })) })), warnings:warnings.slice(0,12),currentFrameBytes: size }).slice(0, 5800)}`);
  return <fieldset className="display-studio" data-play={play} data-focus={focus} onKeyDown={e=>{
    if(e.nativeEvent.isComposing || busy || assistant || variants || !ready) return;
    if(e.key==='Escape' && focus){e.preventDefault();setFocus(false);return;}
    if(e.key==='Escape' && play) {e.preventDefault();preview(false);return;}
    if(e.ctrlKey||e.metaKey){
      const k=e.key.toLowerCase();
      if(k==='s'){e.preventDefault();e.stopPropagation();void save();return;}
      if(play || (e.target as HTMLElement).matches('input,textarea,select')) return;
      if(k==='z'||k==='y'){e.preventDefault();e.stopPropagation();if(k==='y'||e.shiftKey)redo();else undo();}
    }
  }} disabled={!ready || busy}><div className="studio-bar"><div className="hmi-target"><Monitor size={16}/><select aria-label="屏幕型号" value={scene.profile} disabled={play} onChange={e => edit({ ...scene, profile: e.target.value })}>{panels.map(a => <option key={a.id} value={a.id}>{a.label} · {a.driver} · {a.w}×{a.h}</option>)}</select></div>
    <div className="studio-spacer"/>
    <div className="hmi-history" hidden={play}>
      <button title="撤销设计修改" disabled={!history.current.length} onClick={undo}><Undo2 size={16}/></button>
      <button title="重做设计修改" disabled={!redoStack.current.length} onClick={redo}><Redo2 size={16}/></button>
    </div>
    <button className="quiet-button hmi-magic" hidden={play} onClick={()=>setAssistant(true)}><Sparkles size={15}/>设计助手</button>
    <button className="quiet-button hmi-play" aria-pressed={play} onClick={() => { preview(!play); }}>{play ? <MousePointer2 size={14}/> : <Play size={14}/>} {play ? '返回设计' : '交互预览'}</button><button title="保存" aria-label="保存" className="quiet-button hmi-save" onClick={save}><Save size={15}/></button>
    <button className="quiet-button hmi-build" title="生成并打开编译工程" aria-label="生成并打开编译工程" onClick={() => action(async () => {
      const { code } = await firmware(scene);
      await api('/display/design', {deviceId, root, scene}); setSaved(true);
      const project = await api<{root: string}>('/display/sketch', {deviceId, root, code}); openProject(project.root);
    })}><Hammer size={15}/></button>
    <button className="primary" onClick={() => action(async () => { const result = await firmware(scene); download('SignalDeskUI.ino', result.code); report(`已导出 Arduino 草图 · 像素资源 ${result.total.toLocaleString()} B`); })}><Download size={14}/>导出固件源码</button></div>
    {variants && <Variants scene={scene} index={index} readings={readings} close={()=>compare(false)} choose={profile=>{edit({...scene,profile});compare(false);}}/>}
    <div className="studio-layout">{!play && <Library disabled={!ready} add={add}/>}<div className="studio-artboard"><div className="studio-pages">{scene.pages.map((pg, i) => <button key={i} className={index === i ? 'current' : ''} onClick={() => goto(i)}>{!i && <Home size={13}/>}<span>{pg.name}</span></button>)}<button title="添加屏幕页面" disabled={play || scene.pages.length >= 8} onClick={() => { edit({ ...scene, pages: [...scene.pages, { name: `页面 ${scene.pages.length + 1}`, bg: '#101820', layers: [], frames: [] }] }); goto(scene.pages.length); }}><Plus size={14}/></button></div>
      <div ref={bed} className="studio-bed" data-grid={grid}>
        <div className="hmi-board-label"><ScanLine size={13}/>{p.driver}<span>{p.w} × {p.h} px</span></div>
        <div className="studio-glass" style={{ width:p.w*scale, height:p.h*scale }}><canvas ref={canvas} width={p.w} height={p.h} aria-label="屏幕像素画布" tabIndex={0} onKeyDown={e => { if (play || !node || e.nativeEvent.isComposing) return; const speed=e.shiftKey?8:1; const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); updateLayer({ x: bounded(node.x + d[0] * speed * 100 / p.w, 100 - node.w), y: bounded(node.y + d[1] * speed * 100 / p.h, 100 - node.h) }); } if (e.key === 'Delete') updatePage({ layers: page.layers.filter(n => n.id !== selected) }); }} onPointerDown={e => {
        const pt = point(e), n = hit(page.layers, p, pt.x, pt.y, play) as Layer | undefined;
        if (play) {
          if(n) {
            tap(n,pt.x,pt.y);
            if(n.type==='slider' && !(live && n.channel)) { slide.current=n; e.currentTarget.setPointerCapture(e.pointerId); }
          }
          return;
        } select(n?.id || ''); if (!n) return;
        e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { id: n.id, dx: pt.x * 100 / p.w - n.x, dy: pt.y * 100 / p.h - n.y, moved: false, before: scene };
      }} onPointerMove={e => {
        if(play && slide.current) {
          const b=pixels(slide.current,p), pos=point(e);
          tap(slide.current,Math.max(b.x,Math.min(b.x+b.w-1,pos.x)),b.y+b.h/2);return;
        }
        const d = drag.current; if (!d || !node || d.id !== node.id) return; const pt = point(e); if (!d.moved) { remember(d.before); d.moved = true; } setSaved(false); setScene({ ...scene, pages: scene.pages.map((pg, i) => i !== index ? pg : { ...pg, layers: pg.layers.map(n => n.id !== d.id ? n : { ...n, x: bounded(pt.x * 100 / p.w - d.dx, 100 - n.w), y: bounded(pt.y * 100 / p.h - d.dy, 100 - n.h) }) }) }); }} onLostPointerCapture={() => { drag.current = null; slide.current=null; }} />
      {showRegions && regions.map((r,i)=><i key={'r'+i} className="hmi-region" style={{left:r.x*100/p.w+'%',top:r.y*100/p.h+'%',width:r.w*100/p.w+'%',height:r.h*100/p.h+'%'}}/>)}
      {!play && page.layers.filter(n => n.type === 'hotspot' || n.id === selected).map(n => <i key={n.id} className={n.id === selected ? 'chosen' : ''} style={{ left: `${n.x}%`, top: `${n.y}%`, width: `${n.w}%`, height: `${n.h}%` }}/>) }
      {!play && node && <button className="hmi-resize" title="拖动调整控件尺寸" aria-label="拖动调整控件尺寸" style={{left:`${node.x+node.w}%`,top:`${node.y+node.h}%`}} onPointerDown={e=>{
        const bounds=canvas.current!.getBoundingClientRect(); remember(scene); resize.current={left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height,id:node.id}; e.currentTarget.setPointerCapture(e.pointerId);
      }} onLostPointerCapture={()=>{resize.current=null;}} onPointerMove={e=>{
        const handle=resize.current; if(!handle || handle.id!==node.id) return;
        const w=Math.max(100/p.w,bounded((e.clientX-handle.left)*100/handle.width-node.x,100-node.x));
        const h=Math.max(100/p.h,bounded((e.clientY-handle.top)*100/handle.height-node.y,100-node.y));
        setScene(old=>({...old,pages:old.pages.map((pg,i)=>i!==index?pg:{...pg,layers:pg.layers.map(n=>n.id===handle.id?{...n,w,h}:n)})}));setSaved(false);
      }}/>}</div></div>
      <div className="hmi-viewbar">{play?<select className="hmi-mode" aria-label="预览数据源" value={live?'live':'manual'} onChange={e=>{setLiveMode(e.target.value==='live');setValues(initial);report('');}}>
        <option value="manual">手动测试</option><option value="live">{state.source==='demo'?'演示通道':state.source==='replay'?'录制回放':'采集通道'}</option>
      </select>:null}
      <button disabled={play} title="多屏对照" onClick={()=>compare(true)}><Monitor size={15}/></button>
      <button title={focus?'退出专注视图':'专注视图'} aria-pressed={focus} onClick={()=>setFocus(!focus)}>{focus?<Shrink size={15}/>:<Expand size={15}/>}</button>
      <button title="显示刷新区域" aria-pressed={showRegions} onClick={()=>setShowRegions(v=>!v)}><BoxSelect size={15}/></button><button title="画布网格" aria-pressed={grid} onClick={()=>setGrid(!grid)}><Grid2X2 size={14}/></button><select aria-label="画布缩放" value={zoom} onChange={e=>setZoom(+e.target.value)}>{[60,80,100,120].map(n=><option key={n} value={n}>{n===100?'适配':n+'%'}</option>)}</select></div>
      <div className="studio-status"><span>{p.mono ? 'MONO · 1 bit' : 'RGB565'}</span><span>{size.toLocaleString()} B / 当前帧</span><span>{page.frames.length || 1} 帧</span><span title="预览变化区域的像素字节估计">变化 {stats.areas} 区 · {stats.bytes.toLocaleString()} B</span><span>预览 {stats.ms.toFixed(1)} ms</span><span className="hmi-save-state" data-saved={saved}>{saved?<Check size={13}/>:<Dot size={16}/>}{saved?'已载入':'未保存'}</span></div></div>
    <aside ref={inspector} className="studio-inspector">
    {play && stale && <p role="status">通道数据已超时</p>}
    {play && <PreviewSignals scene={scene} values={readings} live={live} example={exampleCurve} apply={(key,v)=>setValues(sample(values,key,v))}/>}
    <fieldset hidden={play} disabled={play}><h3><Layers size={15}/>图层 <small>{page.layers.length}</small></h3>

    {warnings.length>0 && <details className="hmi-warnings"><summary><AlertTriangle size={13}/> 布局检查 · {warnings.length}</summary>{warnings.map((issue,i)=><button key={i} onClick={()=>select(issue.id)}>{issue.text}</button>)}</details>}
    <div className="studio-list">{stack.slice().reverse().map(n => {
      const Icon=icons[n.type];
      return <button key={n.id} title={layerNames[n.type]+' · '+n.text} aria-pressed={selected===n.id} className={selected===n.id?'current':''} onClick={()=>select(selected===n.id?'':n.id)}>
        <Icon size={14}/><span>{n.text || layerNames[n.type]}</span><small>{n.channel?'CH'+n.channel:layerNames[n.type]}</small>
      </button>;
    })}</div>
    <div className="hmi-layer-tools" hidden={!node}><button title="复制图层" disabled={!node || page.layers.length>=64} onClick={()=>{if(!node)return;const copy={...node,id:crypto.randomUUID(),x:bounded(node.x+2,100-node.w),y:bounded(node.y+2,100-node.h)};updatePage({layers:[...page.layers,copy]});select(copy.id);}}><CopyPlus size={15}/></button><button title="水平居中" disabled={!node} onClick={()=>node && updateLayer({x:(100-node.w)/2})}><AlignHorizontalJustifyCenter size={15}/></button><button title="向上一层" disabled={!canShift(1)} onClick={()=>shiftLayer(1)}><ArrowUp size={15}/></button><button title="向下一层" disabled={!canShift(-1)} onClick={()=>shiftLayer(-1)}><ArrowDown size={15}/></button></div>
    {node && rect && <div className="studio-props"><h3><SlidersHorizontal size={14}/>{layerNames[node.type]}属性</h3><Appearance node={node} update={updateLayer}/><Binding node={node} names={state.names} active={online && !stale && (state.connected || state.source==='replay') ? state.latest : []} update={updateLayer}/><label>图层名称 / 文案<input value={node.text} maxLength={80} onChange={e => updateLayer({ text: e.target.value })}/></label><div className="studio-fields">{(['x','y','w','h'] as const).map(key => <label key={key}>{key.toUpperCase()} / px<input type="number" value={rect[key]} min={key === 'w' || key === 'h' ? 1 : 0} onChange={e => { const extent = key === 'x' || key === 'w' ? p.w : p.h; const limit = { x: 100-node.w, y: 100-node.h, w: 100-node.x, h: 100-node.y }[key]; updateLayer({ [key]: Math.max(key === 'w' || key === 'h' ? 100 / extent : 0, bounded(e.target.valueAsNumber * 100 / extent || 0, limit)) }); }}/></label>)}</div>
    <div className="studio-fields">{(['color','ink'] as const).map(k => <label key={k}>{k === 'ink' ? '文字色' : '填充色'}<input type="color" value={node[k]} onChange={e => updateLayer({ [k]: e.target.value })}/></label>)}</div>{node.type === 'bar' && !dynamic(node) && <label>进度 {node.value}%<input type="range" value={node.value} onChange={e => updateLayer({ value: +e.target.value })}/></label>}
    {interactive(node) && <>{!adjustable(node) && <label>点击跳转<select value={node.target} onChange={e => updateLayer({ target: +e.target.value })}>{scene.pages.map((pg,i) => <option value={i} key={i}>{pg.name}</option>)}</select></label>}<label>串口事件标识<input key={node.id+String(node.event)} defaultValue={node.event || ''} maxLength={32} placeholder="START" onBlur={e=>{const v=e.target.value.trim();if(v && !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(v)){report('事件名以英文字母开头，可包含字母、数字和下划线');e.target.value=node.event || '';return;}if(v!==(node.event || '')) updateLayer({event:v || undefined});}}/></label></>}<button className="quiet-button" onClick={() => { updatePage({ layers: page.layers.filter(n => n.id !== selected) }); select(''); }}><Trash2 size={14}/>删除图层</button></div>}
    <details open={!node} className="hmi-media"><summary>页面与素材</summary><ThemeBar scene={scene} edit={edit}/><PageActions scene={scene} index={index} apply={(s,i)=>{if(edit(s))goto(i);}}/><label>页面名称<input value={page.name} maxLength={60} onChange={e => updatePage({ name: e.target.value || `页面 ${index+1}` })}/></label><label>画布底色<input type="color" value={page.bg} onChange={e => updatePage({ bg: e.target.value })}/></label><div className="studio-buttons"><button onClick={() => {appendFrames.current=false;asset.current?.click();}}><ImagePlus size={14}/>导入图像 / GIF</button>{!!page.frames.length && <button disabled={page.frames.length>=48} onClick={()=>{appendFrames.current=true;asset.current?.click();}}><Plus size={14}/>追加帧</button>}<button disabled={!page.frames.length} onClick={() => action(async () => { const found = await hotspots(page.frames[0].png, (index+1)%scene.pages.length); const added = found.slice(0, 64-page.layers.length); updatePage({ layers: [...page.layers,...added] }); report(`已提取 ${added.length} 个候选热区，请核对位置和跳转目标`); })}><Scan size={14}/>识别热区</button>{!!page.frames.length && <button onClick={() => updatePage({frames: []})}>移除底图</button>}</div><Timeline page={page} frame={frame} seek={setFrame} update={updatePage}/></details>
    <details><summary>屏幕接口与编码</summary><p className="muted">{p.mono ? `显示与行缓冲 ${Math.ceil(p.w/8)*(p.h+1)} B` : `扫描行缓冲 ${p.w*2} B`} · 全屏传输 {p.mono ? Math.ceil(p.w/8)*p.h : p.w*p.h*2} B</p><label>像素压缩<select value={scene.codec} onChange={e => edit({...scene, codec: e.target.value as Scene['codec']})}><option value="auto">逐帧择小</option><option value="raw">原始像素</option><option value="rle">游程编码 RLE</option></select></label>{p.mono ? <><label>二值化阈值 {scene.threshold}<input type="range" min="1" max="254" value={scene.threshold} onChange={e => edit({...scene,threshold: +e.target.value})}/></label><label>I²C 地址<select value={scene.address} onChange={e => edit({...scene,address: e.target.value as Scene['address']})}><option>0x3C</option><option>0x3D</option></select></label></> : null}
    {p.mono && <label className="checkbox"><input type="checkbox" checked={!!scene.dither} onChange={e=>edit({...scene,dither:e.target.checked})}/>灰阶有序抖动</label>}
    <label>触摸控制器<select value={scene.touch} onChange={e => edit({...scene,touch: e.target.value as Scene['touch']})}><option value="none">无 / 外部调用 uiTap</option><option value="xpt2046">XPT2046 · SPI</option></select></label><div className="studio-fields">{(['cs','dc','rst','touchCs'] as const).filter(k => k==='touchCs' ? scene.touch==='xpt2046' : !p.mono).map(k => <label key={k}>{k.toUpperCase()} / GPIO<input type="number" value={scene[k]} onChange={e => edit({...scene,[k]: Math.max(k==='rst' ? -1 : 0, Math.min(127, +e.target.value || 0))})}/></label>)}</div>
    {scene.touch==='xpt2046' && <><label>触摸轴旋转<select value={touchMap.rotation} onChange={e=>edit({...scene,calibration:{...touchMap,rotation:+e.target.value}})}>{[0,1,2,3].map(n=><option key={n} value={n}>{n*90}°</option>)}</select></label><div className="studio-fields">{(['x0','x1','y0','y1'] as const).map(k=><label key={k}>{k.toUpperCase()} 原始值<input type="number" min={0} max={4095} value={touchMap[k]} onChange={e=>edit({...scene,calibration:{...touchMap,[k]:bounded(Math.round(+e.target.value),4095)}})}/></label>)}</div></>}</details></fieldset>
    <DevicePanel state={state} online={online} scene={scene} index={index} readings={readings}/>
    <ScreenRegression scene={scene} index={index} scope={deviceId+':'+root} listener={tapListener} preview={()=>preview(true)} go={(i,v)=>{preview(true);goto(i);setValues(v);}}/>
    <div className="studio-buttons hmi-project-actions"><button onClick={assist}><Bot size={15}/>Agent 设计审查</button><button onClick={tools}><SlidersHorizontal size={14}/>工具链</button><button onClick={() => download('screen.design.json', JSON.stringify(scene), 'application/json')}><Download size={14}/>导出设计</button><button disabled={play} onClick={() => project.current?.click()}><FileInput size={14}/>打开设计</button></div></aside></div>
    <input ref={asset} type="file" hidden accept="image/png,image/jpeg,image/gif" onChange={e => { const f=e.target.files?.[0]; e.target.value=''; if (f) void action(async () => { const added=await importArt(f,p); const frames=appendFrames.current?[...page.frames,...added]:added; if(frames.length>48) throw new Error('动画最多 48 帧'); const next={...scene,pages:scene.pages.map((pg,i)=>i===index ? {...pg,frames} : pg)}; sceneSchema.parse(next); edit(next); setFrame(appendFrames.current?page.frames.length:0); }); }}/><input ref={project} hidden type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if (f) void action(async()=>{ if(f.size>10*1024*1024) throw new Error('设计文件超过 10 MiB'); if(edit(importDesign(JSON.parse(await f.text())))) {goto(0); report('已导入设计 · 尚未保存');} }); }}/>

    {(message || busy) && <output aria-live="polite">{busy ? '正在处理…' : message}</output>}
    {assistant && <DesignAssistant scene={scene} current={index} deviceId={deviceId} root={root} close={()=>setAssistant(false)} apply={(next,start)=>{edit(next);goto(start);setAssistant(false);report('已应用设计草案');}}/>}
  </fieldset>;
}
