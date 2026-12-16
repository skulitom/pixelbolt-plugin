// Surface responses on the painted grid. Keep a medium's own coverage, never
// sample other actors or change ownership. Reuse the unshaded source for
// the optional surface pattern and its subjects. The normal pass follows
// the same layer order, straight alpha and placement as the colour pass.
import { sinDeg } from './craft.js';

const defaults = {
  water: { tint: [23, 83, 115], strength: .72, refraction: 1, period: 3000 },
  glass: { tint: [181, 224, 246], strength: .46, refraction: 0, period: 0 },
  fog:   { tint: [210, 219, 232], strength: .62, refraction: 0, period: 4800 },
  smoke: { tint: [58, 50, 67], strength: .64, refraction: 0, period: 1800 }
};

// Isolating layers or thinning frames can remove either end of a link.
export function retainedMaterials(materials, frames) {
  const names = new Set(frames.flatMap(frame => (frame.layers ?? []).map(layer => layer.name)));
  const result = structuredClone(materials);
  for (const [key,rule] of Object.entries(result)) {
    if (!names.has(key)) delete result[key];
    else if (typeof rule.physics?.support==='string' && !names.has(rule.physics.support)) {
      rule.physics.support=false;
    } else if (rule.affects) {
      rule.affects = rule.affects.filter(other => names.has(other));
      if (!rule.affects.length) delete rule.affects;
    }
  }
  return result;
}

export function surfaceSettings(rule) {
  const solid = rule.type === 'solid';
  return { bevel: solid ? 5 : 0, detail: solid ? .32 : rule.type === 'water' ? .18 : 0,
    ...defaults[rule.type], ...rule };
}

// Store the original paint once. Both the surface itself and all actors in
// it sample the same pattern in medium coordinates, including across cutouts.
export function surfacePatch(rule, pixels, width, bounds, lx, ly, opacity) {
  const [x,y,right,bottom] = bounds, w = right-x+1, h = bottom-y+1;
  const data = new Uint8ClampedArray(w*h*4);
  for (let j = 0; j < h; j++) {
    const start = ((y+j)*width+x)*4;
    data.set(pixels.subarray(start,start+w*4), j*w*4);
  }
  // If glass already has a painted reflection, carry its actual shape
  // over the subject instead of imposing a second set of stripes.
  let low = 255, high = 0;
  if (rule.type === 'glass') {
    for (let s = 0; s < data.length; s += 4) if (data[s+3]) {
      const light = luma(data,s);
      low = Math.min(low,light);
      high = Math.max(high,light);
    }
  }
  return { rule, data, x:x+lx, y:y+ly, w, h, opacity, low, high };
}

const luma = (data,i) => (data[i]+2*data[i+1]+data[i+2])/4;
const clamp = v => Math.min(1,Math.max(0,v));
const repeat = (x,span) => x-Math.floor(x/span)*span;

// Reflect the sky along the contact line. Short glints travel separately
// from the longer submerged ripples. Keep all ramps in discrete bands.
function wave(x,y,phase) {
  if (y < 2) {
    const chop = sinDeg(x*25-phase)+.38*sinDeg(x*11+phase);
    if (!y) return chop > .5 ? 1.29 : chop < -.46 ? .47 : .96;
    return chop < -.74 ? .84 : -.28;
  }
  const ripple = sinDeg(y*81+phase+26*sinDeg(x*9-phase));
  const light = ripple+.42*sinDeg(x*16+y*41-phase);
  return light > 1.23 ? .84 : light > .96 ? .39 : light < -1.15 ? -.22 : 0;
}

// Crisp specular pair across a clear pane, with a bevel around real holes.
// A stationary window keeps the highlights fixed as objects move behind it.
function pane(surface,x,y,s,phase) {
  const { w, h, data, low, high } = surface;
  if (!x || !y || !data[s-1] || !data[s-4*w+3]) return 1.18;
  if (x === w-1 || y === h-1 || !data[s+7] || !data[s+4*w+3]) return -.55;
  if (high-low >= 48 && (!surface.rule.state || high>=155)) return (luma(data,s)-low)/(high-low) > .68 ? 1.24 : 0;
  const pitch=surface.style?.pitch ?? 1;
  x=Math.floor(x/pitch); y=Math.floor(y/pitch);
  const span = Math.max(14,Math.min(48,w/pitch));
  const u = repeat(x+.75*y-(w+.75*h)*.5/pitch+sinDeg(phase)*span*.25+3,span);
  if (u < 1.15) return 1.65;
  if (u < span*.12) return .83;
  if (u > span*.18 && u < span*.18+1.2) return .98;
  return u > span*.64 && u < span*.75 ? .28 : 0;
}

// Fog pools low. Layer broad banks of different wavelengths so the edge
// moves sideways slowly and the distant contours disappear in the troughs.
function mist(x,y,height,phase) {
  const d = (y+.5)/height;
  const a = d+.065*sinDeg(x*10-phase)+.035*sinDeg(x*23+phase);
  const b = d+.075*sinDeg(x*15+phase)+.025*sinDeg(x*32-phase);
  return .19 + (a>.22 ? .18 : 0) + (b>.39 ? .23 : 0) +
    (a>.52 ? .31 : 0) + (b>.63 ? .39 : 0) + (a>.76 ? .32 : 0);
}

// Roll a broad base up into broken wisps. Two banks rise at different
// speeds. Smaller lobes move with the same circulation as their parent.
function puff(x,y,r) {
  const dx = repeat(x+20,40)-20, dy = repeat(y+16,32)-16;
  return r*r-dx*dx-dy*dy;
}

function plume(x,y) {
  return Math.max(puff(x-7,y-6,5), puff(x-13,y-9,4), puff(x-3,y-10,5),
    puff(x-9,y-12,7), puff(x-30,y-22,6), puff(x-23,y-24,6),
    puff(x-34,y-26,4), puff(x-18,y-14,3), puff(x-16,y-20,2));
}
function billow(x,y,height,phase) {
  const level = (y+.5)/height, rise = y+phase*32/360;
  const u = x+2*sinDeg(11.25*rise)+1.6*sinDeg(y*16-phase);
  const v = rise+1.4*sinDeg(x*15-phase);
  const base = y-height*(.71+.08*sinDeg(phase+x*12)+.06*sinDeg(phase*2-x*27));
  const edge = (level-.5)*42;
  const front = Math.max(plume(u,v)+edge,base*6);
  if (front < 0) {
    const back = plume(x-13+2*sinDeg(phase+12*y),rise+y+3*sinDeg(phase+15*x));
    return back+edge < -10 ? 0 : back+edge < 14 ? 1 : 2;
  }
  if (front < 8) return 3;
  if (front < 20) return 4;
  return front < 38 ? 5 : 6;
}

const foam = [187,249,255], shine = [234,254,255];
const smokeCover = [.12,.49,.77,.9,1.07,1.22,1.4], smokeLight = [0,60,9,61,25,-1,-19];

// The shared field can extend onto the medium's own paint. In that case
// its alpha and opacity are applied by the compositor, exactly once.
export function throughSurface(surface, pixels, width, bounds, lx, ly, time, origins, cover, painting = false) {
  const { rule, data, x, y, w, h, opacity } = surface;
  const level = Math.max(y,rule.surfaceY ?? y);
  const pitch = surface.style?.pitch ?? 1;
  const bands = surface.style?.resolution;
  const left = Math.max(bounds[0],x-lx), top = Math.max(bounds[1],level-ly);
  const right = Math.min(bounds[2],x+w-1-lx), bottom = Math.min(bounds[3],y+h-1-ly);
  if (left > right || top > bottom || !rule.strength) return false;
  const { tint, type, period, refraction } = rule;
  const phase = period ? (time % period)*360/period : 0;
  const stride = bounds[2]-bounds[0]+1;
  let changed = false;
  for (let j = top; j <= bottom; j++) {
    const row = j+ly-y, depth = j+ly-level, offset = j*width;
    // Traverse towards the source so even a two-pixel bend reads fresh paint.
    const v=Math.floor(depth/pitch);
    const bend = sinDeg(44*v+phase)+.28*sinDeg(71*v-phase);
    const shift = painting || !depth ? 0 : bend > .85 ? refraction : bend < -.85 ? -refraction : 0;
    const step = shift < 0 ? -1 : 1;
    for (let i = step > 0 ? left : right; i >= left && i <= right; i += step) {
      const col = i+lx-x, at = (offset+i)*4, s = (row*w+col)*4;
      if (!pixels[at+3] || !data[s+3]) continue;
      const k = rule.strength*(painting ? 1 : opacity*data[s+3]/255);
      let src = at;
      for (let d = 1; d <= Math.abs(shift); d++) {
        const next = step*d;
        if (i+next < left || i+next > right || !data[s+next*4+3] || !pixels[at+next*4+3]) break;
        src = at+next*4;
      }
      let absorption = 0, reflection = 0, highlight = 0, shade = 0, rim = 0, light = shine;
      if (type === 'water') {
        const u=Math.floor(col/pitch);
        const crest = wave(u,v,phase);
        const brightness = luma(data,s);
        // Bright paint already contains sky reflections. Let these show
        // through, reserving added foam for darker, flatter water.
        const sun = brightness > 185;
        absorption = v < 4 ? .24 : v < 12 ? .46 : .65;
        reflection = sun ? (crest > 0 ? 1.18 : .24) : .16;
        highlight = sun && depth ? 0 : Math.max(0,crest)*(!depth && !painting ? .8 : 1);
        shade = Math.min(0,crest);
        light = foam;
        if (rule.react && v>1) {
          // Narrow converging light bands below the surface. Both the
          // submerged subject and the lake use the same water coordinates.
          const focus=sinDeg(22*u+v*9+phase+29*sinDeg(v*17-phase))+
            .67*sinDeg(13*u-23*v-phase+16*sinDeg(u*16+phase));
          if (focus>1.26 && bands!=='low') {
            light=surface.style.sun;
            highlight=Math.max(highlight,(focus>1.52 ? .64 : .34)*clamp(1-v/48));
          }
        }
      } else if (type === 'glass') {
        const glint = pane(surface,col,row,s,phase);
        absorption = .1;
        reflection = .065;
        highlight = Math.max(0,glint);
        shade = Math.min(0,glint);
      } else if (type === 'fog') {
        absorption = mist(Math.floor(col/pitch),v,(y+h-level)/pitch,phase);
        reflection = .16;
      } else {
        const band = billow(Math.floor(col/pitch),v,(y+h-level)/pitch,phase);
        absorption = smokeCover[band];
        rim = smokeLight[band];
      }
      const a = clamp(k*absorption), r = clamp(k*reflection), g = clamp(k*highlight), dark = 1+k*shade;
      for (let c = 0; c < 3; c++) {
        const sample = pixels[at+c]+(pixels[src+c]-pixels[at+c])*Math.min(1,k*1.5);
        const target = Math.min(255,Math.max(0,tint[c]+rim));
        // Red light is absorbed fastest underwater.
        const density = type === 'water' ? clamp(a*(c === 0 ? 1.6 : c === 1 ? .81 : .42)) : a;
        const body = sample+(target-sample)*density;
        const bounced = body+(data[s+c]-body)*r;
        pixels[at+c] = Math.round((bounced*(1-g)+light[c]*g)*dark);
      }
      if (cover) {
        // Dense vapour and reflected light obscure relief as well as colour.
        const index = (j-bounds[1])*stride+i-bounds[0];
        const visible = (1-g)*(1-r)*(1-a*(type === 'water' ? .5 : 1));
        cover[index] = 255-Math.round((255-cover[index])*visible);
      }
      origins.set(offset+i,true);
      changed = true;
    }
  }
  return changed;
}

// A bounded chamfer distance approximates a rounded cross section. A
// separate low-amplitude luminance gradient keeps relief on opaque artwork.
// Work and storage are linear in the dirty rectangle, independent of bevel.
export function reliefField(pixels, width, bounds, material) {
  const { bevel = 5, detail = .32 } = material ?? {};
  const [x0,y0,x1,y1] = bounds, stride = x1-x0+3;
  const z = new Float32Array(stride*(y1-y0+3));
  // An unbroken edge across the whole picture is usually the crop of a
  // background plane. Treat it as continuous, even with margins or an
  // irregular horizon. A named solid can explicitly ask for a raised edge.
  const fullRow = y => {
    for (let x = 0; x < width; x++) if (!pixels[(y*width+x)*4+3]) return false;
    return true;
  };
  const canvas = !material && x0 === 0 && x1 === width-1 && (fullRow(y0) || fullRow(y1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const at = (y*width+x)*4, i = (y-y0+1)*stride+x-x0+1;
    if (!pixels[at+3]) continue;
    z[i] = Math.min(bevel, z[i-1]+1, z[i-stride]+1, z[i-stride-1]+1.414, z[i-stride+1]+1.414);
  }

  for (let y = y1; y >= y0; y--) for (let x = x1; x >= x0; x--) {
    const i = (y-y0+1)*stride+x-x0+1;
    if (z[i]) z[i] = canvas ? 0 : Math.min(z[i], z[i+1]+1, z[i+stride]+1, z[i+stride+1]+1.414, z[i+stride-1]+1.414);
  }
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const at = (y*width+x)*4, i = (y-y0+1)*stride+x-x0+1;
    if (!pixels[at+3]) continue;
    const d = z[i];
    z[i] = d*(1-.5*d/(bevel || 1)) + detail*(pixels[at]+2*pixels[at+1]+pixels[at+2])/510;
    // Full-width layers carry paint right to the edge.
    if (canvas || !bevel) {
      if (x === x0) z[i-1] = z[i];
      if (x === x1) z[i+1] = z[i];
      if (y === y0) z[i-stride] = z[i];
      if (y === y1) z[i+stride] = z[i];
    }
  }
  return z;
}

export function paintNormals(out, pixels, width, bounds, lx = 0, ly = 0, opacity = 1, material, cover) {
  const [x0,y0,x1,y1] = bounds, stride = x1-x0+3, height = out.length/(4*width);
  const z = reliefField(pixels,width,bounds,material);
  for (let y = Math.max(y0,-ly); y <= Math.min(y1,height-1-ly); y++) {
    for (let x = Math.max(x0,-lx); x <= Math.min(x1,width-1-lx); x++) {
      const at = (y*width+x)*4, i = (y-y0+1)*stride+x-x0+1;
      if (!pixels[at+3]) continue;
      const to = ((y+ly)*width+x+lx)*4;
      const slope = cover ? .5*(1-cover[(y-y0)*(stride-2)+x-x0]/255) : .5;
      const nx = (z[i-1]-z[i+1])*slope, ny = (z[i-stride]-z[i+stride])*slope;
      const alpha = pixels[at+3]*opacity, old = out[to+3]*(1-alpha/255);
      const s = alpha/Math.sqrt(1+nx*nx+ny*ny);
      const u = nx*s + old*(out[to]-128)/127, v = ny*s + old*(out[to+1]-128)/127;
      const w = s + old*(out[to+2]-128)/127, unit = 127/Math.sqrt(u*u+v*v+w*w);
      out[to] = Math.round(128+u*unit);
      out[to+1] = Math.round(128+v*unit);
      out[to+2] = Math.round(128+w*unit);
      out[to+3] = Math.round(alpha+old);
    }
  }
}

// A movable white key for reviewing volume at native resolution. Keep the
// front-facing plane at the painted value and step the light in small bands.
export function relight(data, normals, x = -.8, y = -.65) {
  const result = data.slice(), length = Math.sqrt(x*x+y*y+.49);
  for (let i = 0; i < result.length; i += 4) {
    if (!data[i+3] || !normals[i+3]) continue;
    const slope = (normals[i]-128)*x+(normals[i+1]-128)*y+(normals[i+2]-255)*.7;
    const gain = 1 + Math.max(-5, Math.round(8*slope/(127*length)))/10;
    for (let c = 0; c < 3; c++) result[i+c] = Math.min(255,Math.round(data[i+c]*gain));
  }
  return result;
}

// The atlas shares cells for identical trimmed paint. Keep the first
// surface at a shared cell, even when a later frame split that paint up.
export function normalProject(project, share = true) {
  const first = new Map();
  const frames = project.frames.map((frame,i) => {
    let data = frame.normals;
    const cell = project.sheet.layout?.[i];
    if (share && cell && !cell.empty) {
      const key = cell.y+','+cell.x, source = first.get(key);
      if (source) {
        data = data.slice();
        for (let y = 0; y < cell.h; y++) {
          const at = ((source.cell.sy+y)*project.width+source.cell.sx)*4;
          data.set(source.data.subarray(at,at+cell.w*4), ((cell.sy+y)*project.width+cell.sx)*4);
        }
      } else first.set(key,{ cell, data });
    }
    return { name:frame.name, duration:frame.duration, data };
  });
  return { ...project, frames };
}
