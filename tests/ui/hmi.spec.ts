import { test, expect } from '@playwright/test';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../server/index.mjs';

test('HMI input state, live channels, recording, bindings and both sketch targets',async({page,request})=>{
  await request.post('/api/connect',{data:{path:'demo'}});
  await page.route('**/api/display/design?*',route=>route.fulfill({json:null}));
  await page.goto('/?view=display');
  const studio=page.locator('.display-studio'), canvas=studio.getByLabel('屏幕像素画布');
  await expect(studio.getByLabel('屏幕型号')).toBeEnabled();
  for (const id of ['oled96','tft154']) {
    await studio.getByLabel('屏幕型号').selectOption(id);
    const [file]=await Promise.all([page.waitForEvent('download'),studio.getByText('导出固件源码').click()]);
    const sketch='artifacts/hmi/'+id+'/'+id+'.ino';
    await file.saveAs(sketch);
    const capture=async()=>canvas.evaluate((el:HTMLCanvasElement)=>{
      const rgba=el.getContext('2d')!.getImageData(0,0,el.width,el.height).data;
      let result='';
      for(let i=0;i<rgba.length;i+=4) {
        const v=((rgba[i]>>3)<<11)|((rgba[i+1]>>2)<<5)|(rgba[i+2]>>3);
        result+=el.width===128?String.fromCharCode(v?1:0):String.fromCharCode(v>>8,v&255);
      }
      return btoa(result);
    });
    await fs.writeFile('artifacts/hmi/'+id+'.pixels',Buffer.from(await capture(),'base64'));
    await studio.getByText('交互预览',{exact:true}).click();
    const range=studio.getByLabel('调节 CH1');
    await range.fill('87');
    await expect(studio.locator('.hmi-signals label').filter({hasText:'CH1'}).locator('b')).toHaveText('87');
    await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    await fs.writeFile('artifacts/hmi/'+id+'-87.pixels',Buffer.from(await capture(),'base64'));
    await studio.getByText('返回设计',{exact:true}).click();
    const code=await fs.readFile(sketch,'utf8');
    for(const token of ['void uiSet(', 'HMI:FRAME,', 'UI:SET=', 'drawRow(', 'pushPoint(']) expect(code).toContain(token);
  }
  await studio.getByTitle('多屏对照').click();
  await expect(page.locator('.hmi-variants canvas')).toHaveCount(7);
  await page.getByTitle('关闭多屏对照').click();
  const regression=studio.locator('.screen-regression');
  await regression.locator('summary').click();
  await regression.getByText('录制点击').click();
  const click=async(x:number,y:number)=>{
    const b=(await canvas.boundingBox())!;
    await canvas.click({position:{x:x*b.width,y:y*b.height}});
  };
  await click(0.16,0.8);
  await expect(studio.locator('output')).toContainText('UI:SET=');
  const value=await studio.getByLabel('调节 CH1').inputValue();
  expect(+value).toBeLessThan(30);
  await click(.8,.79);
  await click(.83,.11);
  await expect(studio.locator('output')).toContainText('UI:MODE=0.00');
  await click(.85,.4);
  expect(+(await studio.getByLabel('调节 CH1').inputValue())).toBe(+value+1);
  await regression.getByText('保存录制').click();
  await regression.getByRole('button',{name:'重放',exact:true}).click();
  await expect(regression).toContainText('设计器回放通过 · 4 步');
  await studio.getByLabel('预览数据源').selectOption('live');
  await expect(studio.locator('.hmi-signals b').first()).not.toHaveText('--');
  const first=await studio.locator('.hmi-signals b').first().innerText();
  await expect(studio.locator('.hmi-signals b').first()).not.toHaveText(first);
  await studio.getByText('返回设计').click();
  await studio.getByTitle('添加温度计').click();
  await studio.getByRole('combobox',{name:'数据源',exact:true}).selectOption('2');
  await studio.getByLabel('量程下限').fill('-20');
  await studio.getByLabel('量程下限').press('Tab');
  await studio.getByLabel('上限报警').check();
  await expect(studio.getByLabel('报警阈值')).toHaveValue('100');
  await page.screenshot({path:'artifacts/hmi-inspector.png'});
  await page.setViewportSize({width:390,height:844});
  await expect(canvas).toBeVisible();
  expect(await studio.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
  await page.screenshot({path:'artifacts/hmi-mobile.png'});
});

test('HMI device panel reads fragmented pixels and timings over the connected transport',async({page})=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'signaldesk-hmi-'));
  const requests:string[]=[];
  const device=net.createServer(socket=>{
    let buf='', hash=0, claimed='',received=0;
    socket.on('data',bytes=>{
      const lines=(buf+bytes).split('\n');buf=lines.pop()!;
      for(const cmd of lines) {
        if(cmd==='@VIEW') socket.write('HMI:READY,128,64,1\r\n');
        if(cmd.startsWith('@BLIT=')) { claimed=cmd.slice(6);hash=2166136261;continue; }
        if(claimed) {
          const data=Buffer.from(cmd,'hex');
          for(const v of data) hash=Math.imul(hash^v,16777619)>>>0;
          for(let i=0;i<data.length;i+=2) received+=data[i];
          if(received===1024) {
            socket.write('HMI:SHOWN,'+hash.toString(16).toUpperCase()+'\r\n');claimed='';
          }
          continue;
        }
        requests.push(cmd);
        if(cmd==='@STAT') socket.write('HMI:STATS,5,1289\r\n');
        if(cmd==='@SHOT') {
          const data=Buffer.alloc(128*64,1);
          let hash=2166136261;
          for(const v of data) hash=Math.imul(hash^v,16777619)>>>0;
          socket.write('HMI:FRAME,128,64,1\r\n');
          socket.write(data);
          socket.write('HMI:END,'+hash.toString(16)+'\r\n');
        }
      }
    });
  });
  await new Promise<void>(resolve=>device.listen(0,'127.0.0.1',resolve));
  const runtime=await startServer({port:0,directory:path.join(dir,'sessions'),listPorts:async()=>[]});
  try {
    const port=(device.address() as net.AddressInfo).port;
    await runtime.engine.connect({...runtime.engine.state().config,path:'tcp://127.0.0.1:'+port,protocol:'raw'});
    await page.goto(runtime.address+'/?view=display');
    const panel=page.locator('.hmi-device');
    await panel.locator('summary').click();
    await expect(panel.getByText('回读画面')).toBeDisabled();
    await panel.getByRole('checkbox').check();
    await panel.getByText('刷新耗时').click();
    await expect(panel).toContainText('1289 µs');
    await panel.getByText('回读画面').click();
    await expect(panel.getByAltText('固件输出像素')).toBeVisible();
    await panel.getByText('临时上屏').click();
    await expect(panel).toContainText('临时画面已显示');
    await panel.getByRole('button',{name:'恢复运行'}).click();
    await panel.getByText('发送数值').click();
    await expect.poll(()=>requests).toEqual(['@STAT','@SHOT','@VIEW','@RESUME','@1=62.0000']);
  } finally {
    await runtime.close();device.close();
    await fs.rm(dir,{recursive:true,force:true});
  }
});
test('Agent draft import, typography, compact view and all seven native screen previews',async({page})=>{
  await page.route('**/api/display/design?*',route=>route.fulfill({json:null}));
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/?view=display');
  const studio=page.locator('.display-studio');
  const canvas=studio.getByLabel('屏幕像素画布');
  await expect(studio.getByLabel('屏幕型号')).toBeEnabled();
  const importJson=async (data:unknown)=>studio.locator('input[accept=".json"]').setInputFiles({
    name:'panel.screen.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))
  });
  await importJson({profile:'tft154',pages:[{name:'Agent 面板',layers:[
    {kind:'button',label:'POWER',x:8,y:12,w:84,h:30,fill:'#5599ff',event:'POWER',radius:12},
    {kind:'toggle',label:'输出',x:6,y:57,w:45,h:20,channel:32,event:'SW'}
  ]}]});
  await expect(studio.locator('.studio-pages .current')).toHaveText('Agent 面板');
  await expect(canvas).toHaveAttribute('width','240');
  await studio.locator('.studio-list button').filter({hasText:'POWER'}).click();
  const before=await canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  await studio.getByLabel('字号',{exact:true}).fill('25');
  await studio.getByTitle('右对齐').click();
  await expect.poll(()=>canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL())).not.toBe(before);
  const [file]=await Promise.all([page.waitForEvent('download'),studio.getByText('导出设计',{exact:true}).click()]);
  const scene=JSON.parse(await fs.readFile((await file.path())!,'utf8'));
  expect(scene.pages[0].layers[0]).toMatchObject({align:'right',fontSize:25,radius:12});
  await importJson(scene);
  await studio.getByTitle('专注视图').click();
  await expect(studio.locator('.hmi-library')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(studio.locator('.hmi-library')).toBeVisible();
  const profile=studio.getByLabel('屏幕型号');
  for(const id of ['oled96','oled91','oled130','tft114','tft154','tft20','tft28']){
    await profile.selectOption(id);
    await expect.poll(()=>canvas.evaluate((c:HTMLCanvasElement)=>{
      const b=c.getBoundingClientRect(),wrap=c.closest('.studio-bed')!.getBoundingClientRect();
      return {inside:b.top>=wrap.top && b.left>=wrap.left && b.bottom<=wrap.bottom && b.right<=wrap.right,
        viewport:b.bottom<=innerHeight, visible:b.width>0 && b.height>0,
        pixels:c.getContext('2d')!.getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4!==3 && v>200)};
    }),{message:id,timeout:2500}).toEqual({inside:true,viewport:true,visible:true,pixels:true});
  }
  await page.setViewportSize({width:390,height:844});
  await expect(studio.locator('.hmi-library button')).toHaveCount(16);
  expect(await studio.locator('.hmi-library').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
