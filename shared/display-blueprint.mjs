import { z } from 'zod';
import { eventName, sceneSchema, kind, widgetOptions, validRange, ordered } from './display-scene.mjs';

export const widgetGuide = `Kinds: ${kind.options.join(', ')}. Static labels use text. Dynamic instruments and inputs are opaque above static art. For text and buttons use optional align (left/center/right), fontSize in px (0 for auto), radius (0..50 percent). Use separate non-overlapping labels for units. Optional channel is 1..32 (omit for local), low and high define range, value is initial percent, digits is 0..2, alarm is a high threshold. Bind widgets to the same channel for shared readings. Use event for buttons, hotspots, slider, toggle, check and stepper. Never invent device measurements.`;
const coord = z.number().min(0).max(100);
const shortText = z.string().max(48);
const item = z.object({ kind, ...widgetOptions, label: shortText,
  x: coord, y: coord, w: coord.positive(), h: coord.positive(), to: z.number().int().min(0).max(3).optional(),
  event: eventName.optional(), fill: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), ink: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), value: coord.optional(),
}).strict().refine(validRange).refine(n => n.x + n.w <= 100.00001 && n.y + n.h <= 100.00001, '控件超出屏幕');
export const blueprint = z.object({ pages: z.array(z.object({ name: shortText.min(1), layers: z.array(item).min(1).max(20) }).strict()).min(1).max(4) }).strict()
  .refine(plan => plan.pages.every(page => page.layers.every(n => n.to === undefined || n.to < plan.pages.length)), '草案引用了不存在的页面');

const title = label => ({ kind: 'text', label, x: 6, y: 7, w: 88, h: 20 });
const value = label => ({ kind: 'text', label, x: 6, y: 30, w: 88, h: 30 });
const key = (label, to, x = 6, event = undefined) => ({ kind: 'button', label, x, y: 68, w: 40, h: 24, to, event });
export function designPreset(kind, name) {
  const caption = name.trim().slice(0, 40);
  if (kind === 'dashboard') return {pages: [
    {name: caption || '监控台', layers: [
      {kind:'text',label:caption || 'CH 01', x:5,y:3,w:53,h:16,ink:'#edf5ff'},
      {kind:'led',label:'状态',x:70,y:3,w:5,h:16,channel:2,value:100,fill:'#6df4b5'},
      {kind:'battery',label:'电量',x:79,y:3,w:16,h:16,channel:3,value:83,fill:'#87edbd'},
      {kind:'gauge',label:'主仪表',x:2,y:20,w:51,h:48,channel:1,value:62,alarm:80,fill:'#70e6ce'},
      {kind:'text',label:'TREND',x:57,y:20,w:38,h:16,ink:'#a7c6db'},
      {kind:'trend',label:'趋势',x:57,y:36,w:38,h:25,channel:1,value:62,fill:'#f7bd69'},
      {kind:'slider',label:'设定',event:'SET',x:5,y:74,w:56,h:18,channel:1,value:62,fill:'#70e6ce'},
      {...key('SET',1,68),w:27,y:72,h:21,radius:22,fill:'#80e8d2'},
    ]},
    {name:'参数',layers:[
      {kind:'text',label:'SETPOINT',x:5,y:3,w:62,h:16},
      {kind:'toggle',label:'状态',x:73,y:3,w:22,h:16,channel:2,value:100,event:'MODE'},
      {kind:'stepper',label:'设定',x:5,y:27,w:90,h:33,channel:1,value:62,event:'SET'},
      {...key('BACK',0,5),w:36,radius:22,y:72,h:21}, {kind:'battery',label:'电量',x:60,y:73,w:35,h:17,channel:3,value:83}
    ]}
  ]};
  if (kind === 'switch') return { pages: [
    {name: caption || '控制台', layers: [title(caption || '控制台'), value('待机'), key('启动', 1, 6, 'START')]},
    {name:'运行中', layers:[title(caption || '控制台'), value('运行中'), key('停止', 0, 6, 'STOP')]},
  ] };
  return { pages: [
    {name:caption || '菜单', layers:[title(caption || '设备菜单'), value('选择功能'), key('状态',1), key('设置',2,54)]},
    {name:'状态', layers:[title('设备状态'), { kind:'bar', label:'电量', value:72, x:6, y:36, w:88, h:14 }, key('返回',0)]},
    {name:'设置', layers:[title('设置'), value('默认模式'), key('返回',0)]},
  ] };
}

export function appendBlueprint(scene, proposal, makeId) {
  const plan = blueprint.parse(proposal), start = scene.pages.length;
  if (start + plan.pages.length > 8) throw new Error(`还可添加 ${8 - start} 页，此草案需要 ${plan.pages.length} 页`);
  const generated = plan.pages.map((page, i) => ({ name: page.name, bg: '#101c26', frames: [], layers: ordered(page.layers.map(n => ({
    id: makeId(), type: n.kind, text: n.label, x: n.x, y: n.y, w: n.w, h: n.h, target: start + (n.to ?? i),
    color: n.fill || '#8ae4ce', ink: n.ink || (n.kind === 'button' ? '#071410' : '#f5f9f8'), value: n.value ?? 50, event: n.event,
    ...Object.fromEntries(Object.keys(widgetOptions).filter(k => n[k] !== undefined).map(k => [k,n[k]])),
  }))) }));
  return sceneSchema.parse({ ...scene, pages: [...scene.pages, ...generated] });
}
