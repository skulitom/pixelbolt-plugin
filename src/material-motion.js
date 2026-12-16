// Measure moving silhouettes on a dry pass, after depth protection. Keep only
// contact samples between frames. Replay finite trails in clip time so seeking,
// export order and wrapping a loop never depend on the previous render call.
import { sinDeg, cosDeg } from './craft.js';

const clamp = x => Math.min(1, Math.max(0,x));

// A single atlas cell can have only one history. First playback occurrence
// wins. Unplayed frames and stills have no implicit neighbours.
export function materialClocks(animations, frames) {
  const result = frames.map((f,i) => ({ i, time:0, duration:f.duration, loop:false }));
  for (const clip of Object.values(animations)) {
    const path = [];
    let time = 0;
    for (const i of clip.frames) {
      const first = !result[i].path;
      const sample = { i, time, duration:clip.duration, loop:clip.loop, path, at:path.length };
      path.push(sample);
      if (first) result[i] = sample;
      time += frames[i].duration;
    }
  }
  return result;
}

// Snapshot only the medium's alpha during the dry pass. A single translated
// layer may participate in several media. Never sample beyond either mask.
export function contactProbe(materials, width, height, fail) {
  const tracks = new Map(), live = new Map();
  const targets = new Set();
  for (const [key,m] of materials) if (m.react && m.strength && m.affects) {
    tracks.set(key,{m,frames:[]});
    for (const name of m.affects) targets.add(name);
  }
  if (!tracks.size) return;
  let current, retained=0, work=0;
  function count(cost) {
    work += cost;
    if (work > 67108864) fail('project.materials','contact work exceeds 67 million samples');
  }
  function record(index, name, px, bounds, lx, ly, opacity) {
    if (index !== current) { live.clear(); current=index; retained=0; }
    const [x0,y0,right,bottom] = bounds, x = x0+lx, y = y0+ly;
    const w = right-x0+1, h = bottom-y0+1;
    const track = tracks.get(name);
    if (track) {
      count(w*h);
      retained+=w*h;
      if (retained>4194304) fail('project.materials','medium masks exceed 4,194,304 pixels in this frame');
      const mask = new Uint8Array(w*h);
      const level = Math.max(y,track.m.surfaceY ?? y);
      for (let j=0; j<h; j++) for (let i=0; i<w; i++) {
        if (j+y >= level) mask[j*w+i] = px[((j+y0)*width+i+x0)*4+3];
      }
      const contacts = new Map();
      track.frames[index] = contacts;
      live.set(name,{mask,x,y,w,h,level,contacts,opacity});
    }
    if (!targets.has(name)) return;
    for (const [key,medium] of live) {
      if (!tracks.get(key).m.affects.includes(name)) continue;
      count(w*h);
      let sx=0, sy=0, mass=0, wet=0, wx=0, wy=0, edge=0, ex=0;
      let l=width,r=0,t=height,b=0;
      const columns=new Float32Array(w), depth=new Float32Array(w);
      for (let j=0; j<h; j++) for (let i=0; i<w; i++) {
        const a = px[((j+y0)*width+i+x0)*4+3]/255;
        if (!a) continue;
        const u=x+i, v=y+j;
        if (u<0 || v<0 || u>=width || v>=height) continue;
        mass+=a; sx+=a*u; sy+=a*v;
        l=Math.min(l,u); r=Math.max(r,u); t=Math.min(t,v); b=Math.max(b,v);
        const dx=u-medium.x, dy=v-medium.y;
        if (dx<0 || dy<0 || dx>=medium.w || dy>=medium.h) continue;
        const q = a*medium.mask[dy*medium.w+dx]/255;
        wet+=q; wx+=q*u; wy+=q*v;
        columns[i]+=q; depth[i]+=q*v;
        if (v === medium.level) { ex+=u*q; edge+=q; }
      }
      // Two feet on one layer have two contact shadows. A gap of one
      // pixel within a tail or a fin still belongs to the same footprint.
      const feet=[];
      for (let i=0; i<w && feet.length<8; i++) if (columns[i]) {
        const start=i;
        let m=0, u=0, v=0;
        while (i<w && (columns[i] || columns[i+1])) {
          m+=columns[i]; u+=(x+i)*columns[i]; v+=depth[i]; i++;
        }
        feet.push({x:u/m,y:v/m,w:i-start,m});
      }
      if (mass) count(256+feet.length*64);
      if (mass) medium.contacts.set(name,{ feet,
        x:sx/mass, y:sy/mass, level:medium.level, fraction:wet/mass,
        cx:edge ? ex/edge : wet ? wx/wet : sx/mass, cy:wet ? wy/wet : sy/mass,
        w:r-l+1, h:b-t+1, opacity, coverage:medium.opacity, edge, top:t, bottom:b
      });
    }
  }

  function finish(clocks) {
    live.clear();
    const plan = clocks.map(()=>({media:new Map(),wet:new Map()}));
    for (const [key,{m,frames}] of tracks) {
      for (const clock of clocks) {
        const {i,path,at,loop} = clock, sample = frames[i];
        if (!sample) continue;
        const prev = path?.[at-1] ?? (loop ? path.at(-1) : null);
        for (const [name,c] of sample) {
          const p = prev && frames[prev.i]?.get(name);
          if (!p) continue;
          const dt = clock.time-prev.time+(at ? 0 : clock.duration);
          const dx=c.x-p.x, dy=c.y-p.y-(c.level-p.level);
          // Never turn a cut or wrap across the stage into an impact.
          if (Math.abs(dx)>Math.max(6,c.w*1.75,p.w*1.75) || Math.abs(dy)>Math.max(6,c.h*2,p.h*2)) continue;
          c.vx=dx*80/dt; c.vy=dy*80/dt;
          const crossing = c.fraction-p.fraction;
          const line = c.edge || p.edge || (c.bottom-c.level)*(p.bottom-p.level)<0;
          if (line && Math.abs(crossing)>.12 && Math.abs(c.vy)>.45 && crossing*dy>0) {
            const speed = Math.abs(c.vy)/Math.max(2,Math.sqrt(c.h));
            c.interval=dt;
            c.previous=p;
            c.impact = clamp((.3+Math.abs(crossing))*speed*.62);
            c.entry = crossing>0;
            c.hit = c.edge ? c.cx : p.edge ? p.cx : (p.x+c.x)/2;
          }
        }
      }
      for (const clock of clocks) {
        const {i,path,at,loop} = clock;
        if (!frames[i]) continue;
        const events = [], {wet,media} = plan[i];
        media.set(key,events);
        for (let k=0; k<(path?.length ?? 1); k++) {
          if (k>at && !loop) break;
          const then = path ? path[(at-k+path.length)%path.length] : clock;
          const age = clock.time-then.time+(k>at ? clock.duration : 0);
          count(1);
          if (age>1300 || !frames[then.i]) break;
          for (const [name,c] of frames[then.i]) {
            count(64);
            if (m.type==='water' && c.fraction && age && !frames[i].get(name)?.fraction) {
              const film = clamp(c.fraction*1.65)*clamp(1-age/1300)*c.coverage*m.strength;
              wet.set(name,Math.max(wet.get(name) ?? 0,film));
            }
            if (age>950) continue;
            const speed = Math.sqrt((c.vx??0)**2+(c.vy??0)**2);
            if (m.type!=='water') {
              if (c.fraction && speed>.1 && age<=420) events.push({c,age,speed});
              continue;
            }
            if (c.impact && !(c.interval<160 && c.previous.impact && c.entry===c.previous.entry)) {
              // One impulse per continuous crossing, the earliest owns it.
              events.push({c,age,impact:true});
            }
            if (c.fraction && (!age || (speed>.15 && age<380))) events.push({c,age,speed});
          }
        }
      }
    }
    return plan;
  }
  return { record, finish };
}

// A layer drawn at local y=0 and translated down on the canvas still
// has room above it for spray. Rebase its scratch rectangle without
// changing world coordinates. Copy in the safe direction on overlapping rows.
export function makeRoom(pixels,origins,bounds,width,height,lx,ly) {
  const [left,top,right,bottom]=bounds;
  const dx=Math.max(-left,Math.min(lx,width-1-right));
  const dy=Math.max(-top,Math.min(ly,height-1-bottom));
  if (!dx && !dy) return;
  function move(buffer,channels) {
    if (!buffer) return;
    for (let y=top;y<=bottom;y++) {
      const row=dy>0 ? bottom-y+top : y;
      const from=(row*width+left)*channels, to=from+(dy*width+dx)*channels;
      const n=(right-left+1)*channels;
      buffer.copyWithin(to,from,from+n);
      if (to>from) buffer.fill(0,from,Math.min(from+n,to));
      else buffer.fill(0,Math.max(from,to+n),from+n);
    }
  }
  move(pixels,4); move(origins.mask,1); move(origins.sizes,1);
  bounds[0]+=dx; bounds[2]+=dx;
  bounds[1]+=dy; bounds[3]+=dy;
  return [dx,dy];
}

// Deposit in the medium's own layer. Rings and shadows require existing
// paint. Only airborne drops can extend its bounds, never its liquid mask.
export function respond(surface, events, ctx) {
  const {pixels,width,height,lx,ly,bounds,origins,spend,style} = ctx;
  const {x,y,w,h,rule,data} = surface;
  if (!events?.length) return false;
  const level = Math.max(y,rule.surfaceY ?? y);
  const pitch=style.pitch;
  const foam=style.sun, blue=style.bounce;
  let changed=false;
  function dot(u,v,colour,weight,drop=false) {
    const i=Math.round(u)-lx, j=Math.round(v)-ly;
    if (i<0 || j<0 || i>=width || j>=height || i+lx<0 || j+ly<0 || i+lx>=width || j+ly>=height) return;
    const at=4*(j*width+i);
    if (!pixels[at+3] && !drop) return;
    const a=clamp(weight*rule.strength);
    if (a<.045) return;
    if (!pixels[at+3]) {
      for (let k=0;k<3;k++) pixels[at+k]=colour[k];
      pixels[at+3]=Math.round(a*255);
      bounds[0]=Math.min(bounds[0],i); bounds[1]=Math.min(bounds[1],j);
      bounds[2]=Math.max(bounds[2],i); bounds[3]=Math.max(bounds[3],j);
    } else for (let k=0;k<3;k++) pixels[at+k]+=Math.round((colour[k]-pixels[at+k])*a);
    origins.set(at/4,true);
    changed=true;
  }
  function oval(cx,cy,rx,ry,weight,trail=0,displace=false) {
    const r=Math.ceil(rx), d=Math.ceil(ry);
    spend(12*(r+d+2));
    // Two spans per axis close the steep ends without a supersampled fringe.
    function point(u,v) {
      if (trail && u*trail>rx*.16) return;
      const bright = v>=0;
      if (displace) {
        // A wave bends the painted reflection into a dark trough under
        // the crest. Read the original mask so crossing waves stay stable.
        const sx=Math.round(cx+u)-x, sy=Math.round(cy+v)-y;
        const row=sy+(bright ? -2 : 2);
        if (sx>=0 && sx<w && row>=0 && row<h) {
          const tap=(row*w+sx)*4;
          if (data[tap+3]) dot(cx+u,cy+v+1,data.subarray(tap,tap+3),weight*.88);
        }
        dot(cx+u,cy+v+1,rule.tint,weight*.61);
      }
      dot(cx+u,cy+v,bright ? foam : blue,weight*(bright ? 1 : .8));
    }
    for (let i=-r;i<=r;i++) {
      const j=ry*Math.sqrt(Math.max(0,1-(i/r)**2));
      point(i,-j); point(i,j);
    }
    for (let j=1-d;j<d;j++) {
      const i=rx*Math.sqrt(1-(j/d)**2);
      if (i<rx*.8) { point(-i,j); point(i,j); }
    }
  }
  // Old paint underneath new foam.
  for (let n=events.length-1;n>=0;n--) {
    const {c,age,impact,speed}=events[n];
    const weight=c.opacity, size=Math.max(2,Math.min(32,Math.sqrt(c.w*c.h)));
    if (rule.type!=='water') {
      const life=1-age/450;
      const r=Math.min(64,c.w*.57+age/60), d=Math.min(64,c.h*.56+age/90);
      const cx=c.cx+(c.vx||0)*age/520, cy=c.cy-age/44;
      const k=weight*life*clamp(speed*.42)*rule.strength;
      const left=Math.max(0,Math.floor(cx-x-r)), top=Math.max(level-y,Math.floor(cy-y-d));
      const right=Math.min(w-1,Math.ceil(cx-x+r)), bottom=Math.min(h-1,Math.ceil(cy-y+d));
      spend(Math.max(0,right-left+1)*Math.max(0,bottom-top+1));
      for (let j=top;j<=bottom;j++) for (let i=left;i<=right;i++) {
        const s=4*(j*w+i);
        if (!data[s+3]) continue;
        const dist=((i+x-cx)/r)**2+((j+y-cy)/d)**2;
        if (dist>1) continue;
        const at=4*((j+y-ly)*width+i+x-lx);
        const gain=dist>.73 ? 1+.42*k : 1-(dist>.5 ? .45 : .87)*k;
        pixels[at+3]=data[s+3]=Math.max(1,Math.round(data[s+3]*gain));
        if (dist>.73) dot(i+x,j+y,rule.tint,k*.5);
        origins.set(at/4,true);
        changed=true;
      }
    } else if (impact) {
      const force=c.impact*(c.entry ? 1 : .75);
      const r=size*(.14+age/460)*(.55+force), cy=c.level+Math.max(1,size*.18);
      const a=weight*(1-age/960)*(.36+1.2*force);
      oval(c.hit,cy,r,Math.max(1,r*.205),a,0,true);
      if (age>120 && force>.45) oval(c.hit,cy,r*.57,Math.max(1,r*.11),a*.52);
      // The displaced sheet spreads before it falls. Taper each side
      // into fingers of spray. Resolve short contacts to a single crest.
      const lift=(age+24)/(155+force*250);
      if (lift<1 && force>.18) {
        const radius=Math.ceil(size*(.22+.78*lift)*(.62+.48*force));
        const rise=4*lift*(1-lift)*size*force*.81;
        spend((radius+1)*(Math.ceil(rise)+2)*6);
        for (const sign of [-1,1]) for (let i=0;i<=radius;i++) {
          const q=i/radius;
          const base=c.level+Math.round(size*.1+radius*.18*(1-q*q));
          const fold=.59+.24*sinDeg(q*845+sign*48)+.16*sinDeg(q*517-sign*38);
          const reach=Math.round(rise*fold*(.24+q*.76));
          const px=c.hit+sign*i+c.vx*lift*.23;
          for (let j=0;j<=reach;j++) {
            const u=px+sign*j*.28;
            const tone=j===reach ? foam : j>=reach*.62 ? blue : rule.tint;
            const strength=j===reach ? 1.58 : j>=reach*.62 ? 1.33 : 1.15;
            dot(u,base-j,tone,weight*strength*(1-lift*.54),base-j<c.level);
          }
        }
      }
      // Ballistic arcs return to the original contact, with separate jets
      // on either side of the body. Slow grazes shed no high droplets.
      const hang=170+force*360;
      if (age<hang && force>.16) {
        const count=style.resolution==='low' ? 2 : Math.min(8,2+Math.round(force*size/3));
        spend(32*count*pitch*pitch);
        for (const sign of [-1,1]) for (let i=0;i<count;i++) {
          const q=(i+.5)/count, t=(age+22)/(hang*(.68+.32*sinDeg(i*137+60)));
          if (t>=1) continue;
          const dx=sign*size*(.09+(.38+q*.88)*t)+c.vx*t*.56;
          const peak=(2+size*force*(1.14-q*.7))*(.68+.31*cosDeg(i*98+sign*22));
          const dy=4*peak*t*(1-t);
          const streak=t<.38 ? Math.min(6,Math.round((.38-t)*peak)) : 0;
          for (let j=0;j<=streak;j++) for (let k=0;k<pitch;k++) for (let b=0;b<pitch;b++)
            dot(c.hit+dx-sign*j*.45+k,c.level-dy+j+b,j ? blue : foam,weight*(j ? 1.27 : 1.6),true);
        }
      }
    } else {
      const cy=Math.max(c.level+1,c.cy), shallow=clamp(1-(c.top-c.level)/Math.max(4,c.h));
      const a=weight*shallow*clamp(3*c.fraction);
      if (!a) continue;
      if (!age) {
        for (const foot of c.feet) {
          const radius=Math.min(40,Math.ceil(.63*foot.w));
          spend(radius*6+3);
          for (let i=-radius;i<=radius;i++) for (let j=0;j<3;j++)
            dot(foot.x+i,foot.y+1+j,[12,17,41],weight*shallow*(1-Math.abs(i/radius))*(j===1 ? .95 : .61));
          if (c.edge && c.top<c.level && foot.m>1 && speed<.8)
            oval(foot.x,foot.y,Math.max(3,radius+2),Math.max(1,radius*.23),weight*.65);
        }
      }
      if (speed>.15 && age<380) {
        const r=size*(.42+age/550);
        oval(c.cx,cy,r,Math.max(1,r*.19),a*clamp(.12+speed*.23)*(1-age/380),Math.sign(c.vx));
      }
    }
  }
  return changed;
}
