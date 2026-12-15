// The art grid belongs to the painted cel. Only its placement uses display
// pixels. Retain uncomposited native colours, never refit the outlines or
// interpolate between palette entries. No playback state or browser APIs.
import { sinDeg, cosDeg } from './craft.js';

const drawings = new WeakMap();
export const DISPLAY_SCALE = 4;
export const hasDrawing = data => drawings.has(data);
export function rememberDrawing(data, width, height, layers, corrections) {
  drawings.set(data, { width, height, layers, corrections });
}

// Snapshot only the dirty rectangle before the renderer reuses the buffer.
export function texture(data, width, [x, y, right, bottom], dx = 0, dy = 0, opacity = 1) {
  const w = right - x + 1, h = bottom - y + 1, pixels = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    const i = ((y + j) * width + x) * 4;
    pixels.set(data.subarray(i, i + w * 4), j * w * 4);
  }
  return { pixels, w, h, x: x + dx, y: y + dy, opacity };
}

// Match all vertices, including interior marks. Require the very same rigid
// motion throughout. Blinks, morphs, stretched parts and edited colours keep
// their authored cels. Reference points and pivots are pixel centres.
export function rigidMotion(first, ops) {
  if (!first?.length || first.length !== ops?.length) return;
  let ax, ay, bx, by, c, t;
  function match(x,y,u,v) {
    if (ax === undefined) { ax=x; ay=y; bx=u; by=v; return true; }
    x-=ax; y-=ay; u-=bx; v-=by;
    const l=x*x+y*y;
    if (c === undefined && l>1e-6) {
      c=(x*u+y*v)/l; t=(x*v-y*u)/l;
      if (Math.abs(c*c+t*t-1)>1e-7) return false;
    }
    return Math.abs((c??1)*x-(t??0)*y-u)<1e-5 && Math.abs((t??0)*x+(c??1)*y-v)<1e-5;
  }
  for (let i=0; i<first.length; i++) {
    const a=first[i], b=ops[i];
    if (!a || !b || a.op!==b.op || a.color!==b.color || a.filled!==b.filled) return;
    const x=a.x??0, y=a.y??0, u=b.x??0, v=b.y??0;
    if (a.op==='polygon') {
      if (!a.points || a.points.length!==b.points?.length) return;
      for (let j=0; j<a.points.length; j++) {
        const p=a.points[j], q=b.points[j];
        if (!match(x+p[0],y+p[1],u+q[0],v+q[1])) return;
      }
    } else if (a.op==='line') {
      if (!match(x,y,u,v) || !match(a.x2,a.y2,b.x2,b.y2)) return;
    } else if (a.op==='pixel' || (a.op==='ellipse' && a.w===a.h && a.w===b.w && a.h===b.h)) {
      const center = ((a.w ?? 1) - 1) / 2;
      if (!match(x+center,y+center,u+center,v+center)) return;
    } else return;
  }
  if (c === undefined || (Math.abs(t)<1e-7 && c>0 && Number.isInteger(bx-ax) && Number.isInteger(by-ay))) return;
  // A staircase already painted into an oblique edge turns into a sawtooth
  // if rotated a second time. Only infer a turn from an axis-aligned source.
  if (Math.abs(t)>1e-7 && first.some(op => {
    if (op.op==='line') return op.x!==op.x2 && op.y!==op.y2;
    return op.points?.some(([x,y],i,p)=>x!==p[(i+1)%p.length][0] && y!==p[(i+1)%p.length][1]);
  })) return;
  return { ax,ay,bx,by,c,t };
}

// A named point exactly on a vertex or the centre of a mark gives a
// deforming drawing a moving origin. Rasterize on its local grid once and
// give the fractional remainder to the compositor.
export function localGrid(ops, points) {
  if (!points || !ops?.length) return;
  const marks = new Set();
  for (const op of ops) {
    const {x=0,y=0}=op;
    if (op.op==='polygon') {
      for (const [u,v] of op.points) marks.add([x+u,y+v].join());
    } else if (op.op==='line') {
      marks.add([x,y].join()); marks.add([op.x2,op.y2].join());
    } else if (op.op==='ellipse' || op.op==='rect') marks.add([x+(op.w-1)/2,y+(op.h-1)/2].join());
    else if (op.op==='pixel') marks.add([x,y].join());
    else return;
  }
  const origin=Object.values(points).find(p => marks.has(p.join()));
  if (!origin) return;
  const [dx,dy]=origin.map(x=>x-Math.round(x));
  if (!dx && !dy) return;
  return {dx,dy,ops:ops.map(op=>({...op,x:(op.x??0)-dx,y:(op.y??0)-dy,
    ...(op.op==='line' && {x2:op.x2-dx,y2:op.y2-dy})}))};
}

export function turnTexture(pixels,w,h,x,y,turn,opacity) {
  const [ax,ay] = turn.pivot, [u,v] = turn.at;
  return {pixels,w,h,x:0,y:0,opacity, motion:{ax,ay,bx:x+u,by:y+v,c:cosDeg(turn.angle),t:sinDeg(turn.angle)}};
}

// Sample at the centres of destination pixels. Only the moving part turns.
// Clip in screen space after placement, including a pivot outside the crop.
export function drawDetail(data,width,height,s,blend) {
  const drawing=drawings.get(data);
  if (!drawing || drawing.width!==width || drawing.height!==height) return;
  const stride=width*s, result=new Uint8ClampedArray(stride*height*s*4);
  const out=new Uint32Array(result.buffer), color=new Uint8ClampedArray(4);
  for (const layer of drawing.layers) {
    const {pixels,w,h,x,y,opacity,motion,background} = typeof layer === 'function' ? layer() : layer;
    const src=new Uint32Array(pixels.buffer,pixels.byteOffset,pixels.length/4);
    if (background) { out.fill(src[0]); continue; }
    const {ax,ay,bx,by,c,t}=motion ?? {ax:0,ay:0,bx:x,by:y,c:1,t:0};
    const ox=motion ? x : 0, oy=motion ? y : 0;
    const cx=w/2+ox-ax-.5, cy=h/2+oy-ay-.5;
    const mx=bx+.5+c*cx-t*cy, my=by+.5+t*cx+c*cy;
    const rx=(Math.abs(c)*w+Math.abs(t)*h)/2, ry=(Math.abs(t)*w+Math.abs(c)*h)/2;
    const left=Math.max(0, Math.floor((mx-rx)*s)), right=Math.min(stride, Math.ceil((mx+rx)*s));
    const top=Math.max(0, Math.floor((my-ry)*s)), bottom=Math.min(height*s, Math.ceil((my+ry)*s));
    for (let j=top; j<bottom; j++) {
      const dy=(j+.5)/s-by-.5;
      for (let i=left; i<right; i++) {
        const dx=(i+.5)/s-bx-.5;
        const u=Math.floor(ax+.5-ox+c*dx+t*dy), v=Math.floor(ay+.5-oy-t*dx+c*dy);
        if (u<0 || u>=w || v<0 || v>=h) continue;
        const k=v*w+u;
        if (!pixels[4*k+3]) continue;
        if (pixels[4*k+3]===255 && opacity===1) out[j*stride+i]=src[k];
        else {
          color.set(pixels.subarray(k*4,k*4+4));
          blend(result,4*(j*stride+i),color,opacity);
        }
      }
    }
  }
  for (const {x,y,color} of drawing.corrections)
    for (let j=y*s; j<(y+1)*s; j++) for (let i=x*s; i<(x+1)*s; i++) result.set(color,4*(j*stride+i));
  return result;
}
