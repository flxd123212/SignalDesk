import test from 'node:test';
import assert from 'node:assert/strict';
import { changedTiles, panels, pixels, panelFor, sceneSchema, hit, ordered } from '../shared/display-scene.mjs';
import { appendBlueprint, blueprint, designPreset } from '../shared/display-blueprint.mjs';
import { checkScreen } from '../shared/hmi-check.mjs';
import { captureReader } from '../shared/hmi-capture.mjs';

test('split sparse windows reconstruct every RGB565 byte and adjacent edits stay together',()=>{
  const prev=new Uint8Array(240*240*2), next=prev.slice();
  function fill(x,y){ for(let i=y;i<y+16;++i) next.fill(255,(i*240+x)*2,(i*240+x+16)*2); }
  assert.deepEqual(changedTiles(prev,next,240,240),[]);
  fill(8,8);fill(216,216);
  const tiles=changedTiles(prev,next,240,240);
  assert.equal(tiles.reduce((s,t)=>s+t.bytes.length,0),1024);
  for(const t of tiles) for(let y=0;y<t.h;y++) prev.set(t.bytes.subarray(y*t.w*2,(y+1)*t.w*2),((y+t.y)*240+t.x)*2);
  assert.deepEqual(prev,next);
  fill(40,40);fill(56,40);
  assert.equal(changedTiles(prev,next,240,240).length,1);
});

test('HMI bindings and drawing order survive project schema validation',()=>{
  const plan=designPreset('dashboard','Home');
  const report=checkScreen('oled96',plan);
  assert.equal(report.bufferBytes,1040);
  assert.ok(report.pages.every(p=>p.reachableByTap));
  assert.deepEqual(report.pages[1].channels.sort(),[1,2,3]);
  let i=0;
  const scene=appendBlueprint({pages:[],version:1,profile:'oled96',codec:'auto',threshold:115,address:'0x3C',cs:5,dc:16,rst:-1,touch:'none',touchCs:4},plan,()=>String(++i));
  const slider=scene.pages[0].layers.find(n=>n.type==='slider');
  assert.equal(slider.channel,1);
  assert.equal(slider.event,'SET');
  const button={...slider,type:'button'};
  assert.equal(hit([slider,button],panelFor('oled96'),10,50),slider);
  const hot={...button,type:'hotspot'};
  assert.equal(ordered([hot,slider,button]).at(-1),hot);
  slider.channel=33;
  assert.equal(sceneSchema.safeParse(scene).success,false);
  plan.pages[0].layers[1].low=100;
  assert.equal(blueprint.safeParse(plan).success,false);
});

test('binary frame parser accepts split packets including newlines and fails closed on corruption',()=>{
  const bytes=Buffer.from([248,0,7,224,0,31,13,10]);
  let hash=2166136261;
  for(const b of bytes) hash=Math.imul(hash^b,16777619)>>>0;
  const data=Buffer.concat([Buffer.from('log\nHMI:FRAME,4,1,2\r\n'),bytes,Buffer.from('HMI:END,'+hash.toString(16)+'\r\n')]);
  const panel={w:4,h:1,mono:false}, feed=captureReader(panel);
  let output;
  for(const b of data) output=feed([b]);
  assert.deepEqual([...output.rgba.slice(0,12)],[255,0,0,255,0,255,0,255,0,0,255,255]);
  assert.throws(()=>captureReader({...panel,w:3})(data),/分辨率/);
  data[data.indexOf(bytes)]^=4;
  assert.throws(()=>captureReader(panel)(data),/校验/);
});
test('default HMI passes all panel layouts and keeps the framebuffer coordinates inside each screen',()=>{
  for(const p of panels) {
    const report=checkScreen(p.id,designPreset('dashboard',''));
    for(const page of report.pages) assert.deepEqual(page.issues,[],p.id+' '+page.name);
    assert.deepEqual(pixels({x:100,y:100,w:20,h:20},p),{x:p.w-1,y:p.h-1,w:1,h:1});
  }
});

test('opaque instruments intercept covered buttons, independent hotspots still have priority',()=>{
  const rect={x:0,y:0,w:50,h:50}, panel=panelFor('oled96');
  const items=[{...rect,type:'button'},{...rect,type:'number'}];
  assert.equal(hit(items,panel,10,10),undefined);
  assert.equal(hit(items,panel,10,10,false),items[1]);
  const hotspot={...rect,type:'hotspot'};
  assert.equal(hit([hotspot,...items],panel,10,10),hotspot);
});
