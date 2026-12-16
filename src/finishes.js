// Object surfaces use the same cropped height field as automatic normals.
// Patterns follow the drawing, highlights follow the light. Never scatter
// random pixels between frames. Only explicit state changes can remove ink.
import { sinDeg, cosDeg, atan2Deg } from './craft.js';
import { reliefField } from './materials.js';

export const FINISHES = ['metal','wood','fabric','rubber','scales','wet','crystal','ice'];
export const STATES = ['wet','heat','melt','burn','crack'];
const clamp = n => Math.min(1,Math.max(0,n));
const steps = (n,count) => Math.round(n*count)/count;
const mod = (x,n) => x-Math.floor(x/n)*n;

// A bounded lookup table avoids a palette search per pixel. Use the centre
// of each bin, independent of the order the frames happen to be rendered.
export function paletteLock(colours) {
  const table = new Array(32768);
  const exact = new Set(colours.map(c => c[0]*65536+c[1]*256+c[2]));
  return (pixels,width,[x0,y0,x1,y1]) => {
    for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
      const at=(y*width+x)*4;
      if (!pixels[at+3]) continue;
      const r=pixels[at], g=pixels[at+1], b=pixels[at+2];
      if (exact.has(r*65536+g*256+b)) continue;
      const id=((r>>3)<<10)+((g>>3)<<5)+(b>>3);
      if (!table[id]) {
        let best=Infinity;
        for (const c of colours) {
          const d=2*((r&248)+4-c[0])**2+3*((g&248)+4-c[1])**2+((b&248)+4-c[2])**2;
          if (d<best) { best=d; table[id]=c; }
        }
      }
      for (let k=0;k<3;k++) pixels[at+k]=table[id][k];
    }
  };
}

export function stateAmount(state,time,clock) {
  if (!state) return 0;
  const {start=0, duration=clock.duration, from=0, to=1, repeat=false} = state;
  const t=Math.max(0,time-start)/duration;
  const fraction=repeat ? (1-cosDeg(t*360))*.5 : clamp(t);
  return from+(to-from)*fraction;
}

// A small number of quantised tonal bands leave outlines and hand-painted
// shading legible. The incident direction is shared by connected parts.
export function shadeObject(m,ctx,wet=0,amount=0,heat=0) {
  const {style,clock,bounds,width,pixels,spend,origins,lx,ly,time} = ctx;
  const {type='solid',strength=1,state} = m ?? {};
  if (state?.kind==='wet') wet=Math.max(wet,amount);
  const finish=FINISHES.includes(type);
  if (state?.kind==='heat') heat=amount;
  if (!(finish && strength) && !wet && !heat) return false;
  const [x0,y0,right,bottom]=bounds, w=right-x0+1, h=bottom-y0+1;
  spend(w*h);
  // Ink already supplies high-frequency detail. A polished highlight
  // follows broad curvature rather than every palette boundary.
  const field=reliefField(pixels,width,bounds,{...m,detail:(m?.detail ?? .32)*.12}), stride=w+2;
  const {light,sun,bounce,pitch}=style;
  const period=m?.period ?? clock.duration, phase=period ? 360*(time%period)/period : 0;
  const fine=style.resolution==='high' || (style.resolution==='auto' && Math.min(w,h)>=12*pitch);
  const ramp=fine ? 6 : 3;
  const ax=light ? light[0]-lx-x0-w*.5 : -64;
  const ay=light ? light[1]-ly-y0-h*.5 : -100;
  const distance=Math.max(1,Math.sqrt(ax*ax+ay*ay)), ux=ax/distance, uy=ay/distance;
  const swing=sinDeg(phase)*.115, keyX=ux*.52+swing, keyY=uy*.52;

  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const at=((y0+y)*width+x0+x)*4;
    if (!pixels[at+3]) continue;
    const i=(y+1)*stride+x+1;
    const nx=(field[i-1]-field[i+1])*.5, ny=(field[i-stride]-field[i+stride])*.5;
    const diffuse=nx*ux+ny*uy, rim=clamp((diffuse-.19)*2.4);
    const u=Math.floor(x/pitch), v=Math.floor(y/pitch);
    const value=(pixels[at]+pixels[at+1]*2+pixels[at+2])/4;
    const edge=clamp((value-42)/57);
    if (!edge && !heat) continue;
    const a=x/Math.max(1,w-1)-.5, b=y/Math.max(1,h-1)-.5;
    const rx=nx+a*.57-keyX, ry=ny+b*.57-keyY, dist=rx*rx+ry*ry;
    const band=b*.79-a*.43+ny*.13-nx*.08+keyX*.46+swing;
    let sheen=0, gain=0, reflected=0, refract=0;
    switch (type) {
      case 'metal': {
        const stripe=Math.abs(band+.16);
        gain=band>.1 ? -.12 : band>-.03 ? -.06 : .07;
        if (band>.24) reflected=.17;
        sheen=(stripe<.042 ? .8 : stripe<.093 ? .26 : stripe>.33 && stripe<.37 && fine ? .14 : 0)+rim*.65;
        break;
      }
      case 'wood': {
        const grain=v+.62*sinDeg(u*18+v*8)+.45*sinDeg(u*7-v*12);
        const line=mod(grain, fine ? 4 : 6);
        gain=.18*diffuse+(line<.82 ? -.24 : line<1.63 ? .11 : -.04);
        sheen=.13*rim;
        break;
      }
      case 'fabric': {
        const fold=sinDeg(u*(fine ? 32 : 21)+32*sinDeg(v*12)+v*6);
        gain=diffuse*.18+fold*.15-.07;
        sheen=clamp(diffuse+.12)*.14;
        break;
      }
      case 'rubber':
        gain=-.22+.12*diffuse;
        sheen=clamp(1-dist*.96)*.32;
        break;
      case 'scales': {
        const n=fine ? 4 : 5, row=Math.floor(v/3);
        const dx=mod(u+(row%2)*2,n)-n*.5;
        const shell=mod(v,3)+Math.abs(dx)*.52;
        const reflection=clamp(1-Math.abs(band+.08)*3.2);
        gain=shell>=2.8 ? -.22 : diffuse*.23;
        sheen=rim*.39+(shell<1 && dx*ux>=0 ? .24+.63*reflection : .05*reflection);
        reflected=clamp(b)*.32;
        break;
      }
      case 'wet': {
        const dx=mod(u+Math.floor(v/9)*5,11)-5;
        const dy=mod(v+Math.floor(u/8)*2,9)-4;
        const bead=fine && dx*dx+dy*dy<=2;
        gain=-.23;
        if (bead && dy>0) gain-=.32;
        sheen=clamp(1-dist*10)*.7+rim*.41+(bead && dy<=0 && dx<=0 ? .72 : 0);
        reflected=.12;
        break;
      }
      case 'ice': {
        const depth=Math.abs(b+sinDeg(phase)*.075+a*.36);
        const frost=mod(u*11+v*7,43)<2 && mod(v+3*u,10)<4;
        gain=depth<.13 ? .12 : -.04;
        reflected=.5;
        sheen=.2+rim*.6+clamp((a*a+b*b-.13)*3.8)+
          (depth<.05 ? .25 : 0)+(fine && frost ? .56 : 0);
        refract=fine && depth<.2 ? .64 : 0;
        break;
      }
      case 'crystal': {
        const dx=a+.08,dy=b-.06;
        const face=Math.abs(dx)*.75+Math.abs(dy);
        const side=Math.abs(dx)>.68*Math.abs(dy);
        const facet=side ? Math.sign(dx)*ux : Math.sign(dy)*uy;
        const outer=face>.29;
        gain=outer ? facet*.48 : -.26*Math.sign(dx+dy);
        reflected=outer ? .27 : .13;
        const glint=Math.abs(face-.29+swing*.42);
        sheen=(glint<.025 ? .78 : 0)+rim*.35+clamp(facet+swing*3)*(outer ? .38 : .19);
        refract=fine && facet<0 ? .46 : 0;
        break;
      }
    }
    const shine=steps(clamp(sheen*strength+wet*(rim*.35+clamp(1-dist*13)*.67)),ramp);
    const shade=steps(gain*strength+wet*(-.23+.08*diffuse),ramp*3);
    const ambient=steps(clamp((reflected+.16*ny)*(finish ? strength : 0)+.08*wet),ramp*2);
    const glow=steps(heat*clamp(.81+.17*sinDeg(phase*2+u*31+v*14)-b*.24),ramp);
    const src=x+pitch<w && pixels[at+4*pitch+3] ? at+4*pitch : at;
    for (let k=0;k<3;k++) {
      const c=pixels[at+k], base=c+(pixels[src+k]-c)*refract*strength;
      const bounceMix=ambient*(1-.63*clamp((value-141)/88));
      const lit=base*(1+shade)*(1-bounceMix)+bounce[k]*bounceMix;
      const specular=lit+(sun[k]-lit)*shine;
      const warm=k===0 ? 294 : k===1 ? 70+glow*152 : 5+glow*74;
      pixels[at+k]=Math.round(c+(specular-c)*edge*(1-glow)+(warm-c)*glow);
    }
    origins.set(at/4,true);
  }
  return true;
}

// Preserve the fine placement and turning of unoccluded source texels.
// Map the world light into the texture before the display compositor turns it.
export function finishTexture(source,finish) {
  let cached;
  return () => {
    if (cached) return cached;
    const cel=typeof source==='function' ? source() : source;
    if (typeof source==='function' && cel===finish.fallback) return cel;
    const {w,h,motion,x,y}=cel, pixels=cel.pixels.slice(), style={...finish.style};
    if (motion) {
      const {ax,ay,bx,by,c,t}=motion;
      const [u,v]=style.light ?? [bx-64,by-100];
      style.light=[ax+c*(u-bx)+t*(v-by),ay-t*(u-bx)+c*(v-by)];
    }
    const bounds=[0,0,w-1,h-1];
    shadeObject(finish.material,{...finish,style,bounds,width:w,height:h,pixels,lx:x,ly:y,
      origins:{set(){}},spend(){}},finish.wet,finish.amount,finish.heat);
    style.lock?.(pixels,w,bounds);
    cached={...cel,pixels};
    return cached;
  };
}

// A fracture propagates outward from a fixed point in the object's local
// grid. Short forks split off the main arms. The pane can carry this mask
// over any number of objects behind it without generating a second crack.
export function fracture(w,h,amount,pitch,point) {
  const mask=new Uint8Array(w*h);
  const cx=point ? point[0]*(w-1) : w*.43, cy=point ? point[1]*(h-1) : h*.41;
  const reach=Math.sqrt(w*w+h*h)*(point ? 1 : .7)*amount;
  function branch(x,y,angle,length,fork) {
    const c=cosDeg(angle), s=sinDeg(angle);
    for (let i=0;i<length;i+=.7) {
      const jog=sinDeg(42*i/pitch+angle)*Math.min(i*.2,1.2*pitch);
      const u=Math.round(x+c*i+s*jog), v=Math.round(y+s*i-c*jog);
      if (u<0 || u>=w || v<0 || v>=h) break;
      for (let d=0;d<pitch && u+d<w;d++) mask[v*w+u+d]=1;
      if (u+pitch<w && !mask[v*w+u+pitch]) mask[v*w+u+pitch]=2;
      if (fork && i>=Math.min(w,h)*.21) {
        branch(u,v,angle+39,(length-i)*.56,false);
        fork=false;
      }
    }
  }
  // Near an edge the long arms fan into the pane instead of escaping it.
  if (point && Math.max(Math.abs(point[0]-.5),Math.abs(point[1]-.5))>.31) {
    const inward=atan2Deg(h*.5-cy,w*.5-cx);
    for (const angle of [-67,-37,-12,13,36,65]) branch(cx,cy,inward+angle,reach,true);
  } else for (const angle of [8,78,132,198,234,296]) branch(cx,cy,angle,reach,true);
  return mask;
}

export function crackPaint(mask,ctx,strength=1,patch) {
  const {pixels,width,lx,ly,origins,bounds,style}=ctx;
  const x=patch ? patch.x-lx : bounds[0], y=patch ? patch.y-ly : bounds[1];
  const w=patch?.w ?? bounds[2]-x+1, h=mask.length/w;
  for (let j=Math.max(y,bounds[1]);j<=Math.min(y+h-1,bounds[3]);j++) {
    if (patch && j+ly<patch.rule.surfaceY) continue;
    for (let i=Math.max(x,bounds[0]);i<=Math.min(x+w-1,bounds[2]);i++) {
      const at=(j*width+i)*4, s=(j-y)*w+i-x, ink=mask[s];
      if (!ink || !pixels[at+3]) continue;
      const a=strength*(patch ? patch.opacity*patch.data[4*s+3]/255 : 1);
      if (!a) continue;
      for (let k=0;k<3;k++) pixels[at+k]+=Math.round(((ink===1 ? style.sun[k] : 28)-pixels[at+k])*a*(ink===1 ? .96 : .61));
      origins.set(at/4,true);
    }
  }
}

// Physical fronts advance from the local point nearest the heat source.
// The next contact pass sees the same remaining body, excluding loose sparks.
export function erosionFront([l,t,r,b],point,amount) {
  const x=l+(r-l)*point[0], y=t+(b-t)*point[1];
  const dx=Math.max(x-l,r-x), dy=Math.max(y-t,b-y);
  const reach=(Math.sqrt(dx*dx+dy*dy)+1)*amount;
  const ripple=Math.min(2,reach*.24)*sinDeg(180*amount);
  return (u,v)=>Math.sqrt((u-x)**2+(v-y)**2)-reach+ripple*sinDeg((u-l)*47+(v-t)*31);
}

// Burn and melt change the silhouette before contact and lighting. Embers
// and drops travel from the actual erosion front, inside the canvas.
export function erode(kind,amount,ctx,point) {
  const {bounds,pixels,width,height,origins,style,spend,lx,ly}=ctx;
  const [left,top,right,bottom]=bounds, h=bottom-top+1;
  const burn=kind==='burn', n=style.pitch;
  const front=point && erosionFront(bounds,point,amount);
  spend((h+32)*(right-left+1));
  const mark=(x,y,c)=>{
    if (y<0 || y>=height || y+ly<0 || y+ly>=height || x+lx<0 || x+lx>=width) return;
    const at=(y*width+x)*4;
    pixels.set(c,at);
    origins.set(at/4,true);
    bounds[1]=Math.min(bounds[1],y);
    bounds[3]=Math.max(bounds[3],y);
  };
  for (let x=left;x<=right;x++) {
    const u=Math.floor((x-left)/n), wave=sinDeg(u*47)+.46*sinDeg(u*83);
    const edge=amount*h+wave*Math.min(6*n,h*.28)*sinDeg(amount*180);
    let last=-1;
    for (let j=0;j<h;j++) {
      const y=top+j, at=(y*width+x)*4;
      if (!pixels[at+3]) continue;
      const delta=front ? front(x,y) : j-edge;
      if (front ? delta<0 : j<edge-.01) {
        pixels.fill(0,at,at+4);
        origins.set(at/4,false);
        last=y;
      } else if (delta<2*n && burn) {
        mark(x,y,delta<n ? [255,138,41,pixels[at+3]] : [94,38,33,pixels[at+3]]);
      }
    }
    if (last<0) continue;
    const t=mod(amount*4+u*.382,1);
    if (burn) {
      if (amount<1 && u%3===0) mark(x,last-Math.round(14*n*t),[255,192,73,255]);
    } else if (!point) {
      // Timed transitions have no scene history. Physical ice instead
      // releases water at the moving front and uses real receiving surfaces.
      if (amount<1 && u%4===1) mark(x,bottom+Math.round(8*n*t),[174,236,255,255]);
      mark(x,bottom+1,[74,158,204,255]);
      if (amount>.45 && wave>-.3) mark(x,bottom,[168,227,242,255]);
    }
  }
}
