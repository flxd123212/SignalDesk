import { useEffect, useRef, useState } from 'react';
import { Camera, Download, Gauge, Send } from 'lucide-react';
import { mirror, transmit } from './mirror';
import { dataStore } from '../data';
import type { AppState } from '../types';
import { panelFor } from '../../shared/display-scene.mjs';
import { captureReader } from '../../shared/hmi-capture.mjs';
import { paint, type Scene } from './scene';
import type { Readings } from './instruments';

export function DevicePanel({state,online,scene,index,readings}:{state:AppState;online:boolean;scene:Scene;index:number;readings:Readings}) {
  const p=panelFor(scene.profile), [busy,setBusy]=useState(false), [status,setStatus]=useState(''), [image,setImage]=useState('');
  const [key,setKey]=useState('CH1'), [armed,arm]=useState(false);
  const active=online && state.connected && !['demo','replay'].includes(state.source);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    setStatus('');setImage('');arm(false);
    return ()=>pending.current?.abort();
  },[state.activeDevice,active,state.config.path,scene.profile]);
  const channels=Object.keys(readings).filter(k=>k.startsWith('CH')).sort((a,b)=>Number(a.slice(2))-Number(b.slice(2)));
  const chosen=channels.includes(key)?key:channels[0], value=readings[chosen]?.at(-1);
  async function request(cmd:string) {
    if(!active || !armed || pending.current) return;
    const controller=new AbortController();
    pending.current=controller;
    const {signal}=controller;
    setBusy(true);setStatus('正在发送 '+cmd);
    let dispose=()=>{};
    try {
      if(cmd==='@VIEW') {
        const {bytes}=await paint(scene,index,0,readings);
        await mirror(state.activeDevice,signal,bytes,p,setStatus);
        if(!signal.aborted) setStatus('临时画面已显示 · 恢复运行后退出');return;
      }
      const read=cmd==='@SHOT' || cmd==='@STAT';
      if(cmd==='@SHOT') setImage('');
      const parse=captureReader(p,cmd==='@STAT');
      let result: ReturnType<typeof parse>=null;
      let failure: Error|undefined;
      let last=dataStore.packets.at(-1)?.id??0;
      const finished=new Promise<void>(resolve=>{
        const stop=dataStore.subscribe(()=>{
          const packets=dataStore.packets;
          let i=packets.length;
          while(i && packets[i-1].id>last) i--;
          try {
            for(;i<packets.length;i++){
              const pkt=packets[i];last=pkt.id;
              if(pkt.dir!=='RX') continue;
              result=parse(Uint8Array.from(atob(pkt.data),c=>c.charCodeAt(0)));
              if(result){resolve();return;}
            }
          } catch(error) {failure=error as Error;resolve();}
        });
        const timeout=setTimeout(()=>{failure=new Error('等待 HMI 响应超时，检查固件与波特率');resolve();},cmd==='@SHOT'?30000:4000);
        signal.addEventListener('abort',()=>resolve(),{once:true});
        dispose=()=>{stop();clearTimeout(timeout);};
      });
      await transmit(state.activeDevice,cmd);
      if(signal.aborted) return;
      if(!read) {setStatus(cmd+' 已发送，未确认设备状态');return;}
      setStatus('等待设备返回…'); await finished;
      if(signal.aborted) return;
      if(failure) throw failure;
      const response=result as ReturnType<typeof parse>;
      if(!response) return;
      if('micros' in response) {setStatus(`累计刷新 ${response.updates} 次 · 最近 ${response.micros} µs`);return;}
      const frame=await paint(scene,index,0,readings);
      const ctx=frame.canvas.getContext('2d')!, data=ctx.getImageData(0,0,p.w,p.h);
      let changed=0;
      for(let i=0;i<data.data.length;i+=4)
        if(data.data[i]!==response.rgba[i] || data.data[i+1]!==response.rgba[i+1] || data.data[i+2]!==response.rgba[i+2]) changed++;
      data.data.set(response.rgba);ctx.putImageData(data,0,0);
      if(!signal.aborted) {setImage(frame.canvas.toDataURL());setStatus('固件输出与当前设计首帧相差 '+changed+' 像素');}
    } catch(error) {if(!signal.aborted)setStatus((error as Error).message);}
    finally {dispose();pending.current=null;setBusy(false);}
  }
  return <details className="hmi-device"><summary>设备联调</summary>
    <label className="checkbox"><input type="checkbox" disabled={!active || busy} checked={armed} onChange={e=>arm(e.target.checked)}/>已运行 SignalDesk HMI 固件</label>
    <div className="studio-buttons">
      <button disabled={!armed || busy} onClick={()=>request('@VIEW')} title="发送当前页首帧并暂停设备上的界面交互"><Send size={14}/>临时上屏</button>
      <button disabled={!armed || busy} onClick={()=>request('@RESUME')}>恢复运行</button>
      <button disabled={!armed || busy} onClick={()=>request('@SHOT')} title="读取设备当前页的首帧像素"><Camera size={14}/>回读画面</button>
      <button disabled={!armed || busy} onClick={()=>request('@STAT')}><Gauge size={14}/>刷新耗时</button>
    </div>
    {!!channels.length && <div className="studio-fields">
      <select aria-label="下发通道" value={chosen} onChange={e=>setKey(e.target.value)}>{channels.map(k=><option key={k}>{k}</option>)}</select>
      <button disabled={!armed || busy || value===undefined || Math.abs(value)>99999} title={'发送 '+chosen+' = '+value} onClick={()=>request('@'+chosen.slice(2)+'='+value?.toFixed(4))}><Send size={13}/>发送数值</button>
    </div>}
    {status && <p role="status">{status}</p>}
    {image && <a href={image} download="HMI.png" title="下载回读图像"><img src={image} alt="固件输出像素"/><Download size={14}/></a>}
  </details>;
}
