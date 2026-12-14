import { appendBlueprint, blueprint, designPreset } from '../../shared/display-blueprint.mjs';
import type { z } from 'zod';
import { drawInstrument, font, initialReadings, signal, type Readings } from './instruments';
import { panelFor, pixels, raster, sceneSchema, ordered, dynamic } from '../../shared/display-scene.mjs';

export type Scene = z.infer<typeof sceneSchema>;
export type Screen = Scene['pages'][number];
export type Layer = Screen['layers'][number];
export type Panel = ReturnType<typeof panelFor>;
export const layerNames = { text: '文字', button: '按钮', bar: '进度条', box: '色块', hotspot: '触摸热区', number:'数字表', gauge:'弧形仪表', trend:'趋势图', led:'指示灯', battery:'电池', tank:'液位计', thermometer:'温度计', slider:'滑块', toggle:'开关', check:'复选框', stepper:'步进器' };
export function makeLayer(type: Layer['type'], extra: Partial<Layer> = {}): Layer {
  return { id: crypto.randomUUID(), type, text: type === 'button' ? 'NEXT' : 'Label', x: 7, y: 10, w: 48, h: 24, ink: '#ffffff', color: '#399d98', value: 65, target: 0, ...extra };
}
export function template(): Scene {
  const base: Scene = { version:1, profile:'oled96', codec:'auto', threshold:115, address:'0x3C', cs:5, dc:16, rst:-1, touch:'none', touchCs:4, pages:[] };
  const plan = designPreset('dashboard','');
  plan.pages[0].name = '仪表';
  plan.pages[1].name = '设置';
  return appendBlueprint(base,plan,()=>crypto.randomUUID());
}

export function importDesign(input: unknown): Scene {
  if (input && typeof input === 'object' && 'profile' in input && !('version' in input)) {
    const {profile, ...plan} = input;
    return appendBlueprint({...template(),profile,pages:[]},blueprint.parse(plan),()=>crypto.randomUUID());
  }
  return sceneSchema.parse(input);
}
const bitmapCache = new Map<string, Promise<HTMLImageElement>>();
export function image(src: string) {
  let pending = bitmapCache.get(src);
  if (!pending) {
    const bitmap = new Image(); bitmap.src = src; pending = bitmap.decode().then(() => bitmap);
    if (bitmapCache.size >= 50) bitmapCache.delete(bitmapCache.keys().next().value!);
    bitmapCache.set(src, pending);
  }
  return pending;
}
function surface(p: Panel) { const c = document.createElement('canvas'); c.width = p.w; c.height = p.h; return c; }
// 3 x 5 pixel fallback avoids thresholding away thin OLED strokes.
const micro: Record<string,number> = {
  A:0x2bed,B:0x6bae,C:0x7927,D:0x6b6e,E:0x79a7,F:0x79a4,G:0x396b,H:0x5bed,
  I:0x7497,J:0x124a,K:0x5bad,L:0x4927,M:0x5fed,N:0x5f6d,O:0x2b6a,P:0x6ba4,
  Q:0x2b7b,R:0x6bad,S:0x79cf,T:0x7492,U:0x5b6f,V:0x5b6a,W:0x5bfd,X:0x5aad,
  Y:0x5a92,Z:0x72a7,'/':0x12a4,':':0x0410,' ':0,'-':font[10],'.':font[11],
  ...Object.fromEntries(font.slice(0,10).map((bits,i)=>[i,bits]))
};

function label(ctx:CanvasRenderingContext2D,n:Layer,x:number,y:number,w:number,h:number,mono:boolean) {
  const button=n.type==='button', align=n.align??(button?'center':'left');
  const pad=button?Math.round(w*.09):0, available=Math.max(1,w-pad*2);
  const size=n.fontSize || Math.max(5,Math.round(h*(button?.43:.68)));
  ctx.fillStyle=n.ink;
  if(mono && size<=10 && h>=5 && n.text.length*4-1<=available && [...n.text].every(c=>Object.hasOwn(micro,c))) {
    const left=align==='left'?pad:align==='right'?w-pad-n.text.length*4+1:Math.round((w-n.text.length*4+1)/2);
    const top=Math.round((h-5)/2);
    for(let i=0;i<n.text.length;i++) {
      const bits=micro[n.text[i]];
      for(let j=0;j<15;j++) if(bits & (1<<(14-j))) ctx.fillRect(x+left+i*4+j%3,y+top+Math.floor(j/3),1,1);
    }
    return;
  }
  ctx.font=`600 ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline='middle';ctx.textAlign=align;
  ctx.fillText(n.text,x+(align==='center'?w/2:align==='left'?pad:w-pad),y+h/2,available);
}

export async function paint(scene: Scene, index: number, frame = 0, values: Readings | null = initialReadings(scene)) {
  const p = panelFor(scene.profile), page = scene.pages[index], c = surface(p), ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = page.bg; ctx.fillRect(0, 0, p.w, p.h);
  if (page.frames.length) ctx.drawImage(await image(page.frames[frame % page.frames.length].png), 0, 0, p.w, p.h);
  let dynamicPass = false;
  for (const n of ordered(page.layers) as Layer[]) {
    if (dynamic(n)) {
      // Dither only the static artwork. The MCU uses solid instrument palette entries.
      if (!dynamicPass && p.mono && scene.dither) {
        const art=ctx.getImageData(0,0,p.w,p.h);
        raster(art.data,p.w,p.h,true,scene.threshold,true);
        ctx.putImageData(art,0,0);
      }
      dynamicPass=true;
      if (values) drawInstrument(ctx,p,n,page.bg,values[signal(n,index)] || []);
      continue;
    }
    if (n.type === 'hotspot') continue;
    const { x, y, w, h } = pixels(n, p);
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.fillStyle = n.color;
    if (n.type === 'bar') {
      ctx.fillRect(x, y, Math.round(w * n.value / 100), h); ctx.strokeStyle = n.color; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    } else {
      if(n.type!=='text') {
        ctx.beginPath();ctx.roundRect(x,y,w,h,Math.min(w,h)*(n.radius??0)/100);ctx.fill();
      }
      if(n.type!=='box') label(ctx,n,x,y,w,h,p.mono);
    }
    ctx.restore();
  }
  const data = ctx.getImageData(0, 0, p.w, p.h), bytes = raster(data.data, p.w, p.h, p.mono, scene.threshold, scene.dither && !dynamicPass);
  ctx.putImageData(data, 0, 0); return { canvas: c, bytes };
}

interface Decoder { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } }; completed: Promise<void>; decode(args: { frameIndex: number }): Promise<{ image: VideoFrame }>; close(): void }
export async function importArt(file: File, p: Panel): Promise<Screen['frames']> {
  if (file.size > 8 * 1024 * 1024) throw new Error('素材文件超过 8 MiB');
  const c = surface(p), ctx = c.getContext('2d')!;
  const capture = (source: CanvasImageSource, ms = 1000) => { ctx.clearRect(0, 0, p.w, p.h); ctx.drawImage(source, 0, 0, p.w, p.h); return { png: c.toDataURL('image/png'), ms }; };
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) {
    const DecoderClass = (window as unknown as { ImageDecoder?: new (options: unknown) => Decoder }).ImageDecoder;
    if (!DecoderClass) throw new Error('当前浏览器无法解码 GIF，请使用桌面版或 Chromium');
    const decoder = new DecoderClass({ data: await file.arrayBuffer(), type: 'image/gif', desiredWidth: p.w, desiredHeight: p.h });
    try {
      await decoder.tracks.ready; await decoder.completed;
      const count = decoder.tracks.selectedTrack.frameCount;
      if (count < 1 || count > 48) throw new Error('GIF 支持 1 至 48 帧');
      const frames = [];
      for (let i = 0; i < count; i++) { const { image } = await decoder.decode({ frameIndex: i }); try { frames.push(capture(image, Math.min(60000, Math.max(20, Math.round((image.duration || 100000) / 1000))))); } finally { image.close(); } }
      return frames;
    } finally { decoder.close(); }
  }
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('请选择 PNG、JPEG 或 GIF 素材');
  const bitmap = await createImageBitmap(file, { resizeWidth: p.w, resizeHeight: p.h });
  try { return [capture(bitmap)]; } finally { bitmap.close(); }
}

// Find bounded flat-color regions in a downsampled mockup. Users can move or remove every candidate.
export async function hotspots(png: string, target: number) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 48;
  const ctx = c.getContext('2d')!; ctx.drawImage(await image(png), 0, 0, 64, 48);
  const data = ctx.getImageData(0, 0, 64, 48).data, seen = new Uint8Array(3072);
  const key = (i: number) => ((data[i * 4] >> 5) << 6) | ((data[i * 4 + 1] >> 5) << 3) | (data[i * 4 + 2] >> 5);
  const found: { x: number; y: number; w: number; h: number; area: number }[] = [];
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) continue;
    const queue = [i], color = key(i); seen[i] = 1;
    let l = 64, t = 48, r = 0, b = 0;
    for (let j = 0; j < queue.length; j++) { const k = queue[j], x = k % 64, y = Math.floor(k / 64); l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
      for (const n of [x ? k - 1 : -1, x < 63 ? k + 1 : -1, k - 64, k + 64]) if (n >= 0 && n < seen.length && !seen[n] && key(n) === color) { seen[n] = 1; queue.push(n); }
    }
    const w = r - l + 1, h = b - t + 1, area = w * h;
    if (w >= 6 && h >= 4 && area <= 1024 && queue.length / area > .68) found.push({ x: l / 64 * 100, y: t / 48 * 100, w: w / 64 * 100, h: h / 48 * 100, area });
  }
  return found.sort((a, b) => b.area - a.area).slice(0, 8).map(({ x, y, w, h }, i) => makeLayer('hotspot', { x, y, w, h, text: `热区 ${i + 1}`, target }));
}
