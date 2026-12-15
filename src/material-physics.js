// Optional object physics for painted layers. Read final protected silhouettes
// once, then simulate in playback order. A layer is one thermal body, never a
// rectangle collider. No persistent state, frame edits or wall clock.
import { erosionFront } from './finishes.js';
import { needsSupport, solidSurface, settle } from './material-support.js';

const clamp = x => Math.max(0,Math.min(1,x));
const brittle = {glass:36, crystal:72, ice:52};
const fuel = {fabric:.43, wood:.64, rubber:.8};


function body(name,rule) {
  const {type,physics:p}=rule;
  return {
    name,type,group:p.group,range:p.range ?? 12,power:p.power ?? 0,
    temperature:p.temperature ?? (type==='ice' ? -.75 : type==='water' ? -.18 : 0),
    breakSpeed:p.breakSpeed ?? brittle[type], wet:0, burn:0, melt:0, crack:0
  };
}

// Run endpoints are inclusive, in canvas coordinates. Save the uncut local
// box separately so a front follows a translated or partly clipped layer.
function shape(runs,box,opacity) {
  let size=0, x=0, y=0;
  for (let i=0;i<runs.length;i+=3) {
    const n=runs[i+2]-runs[i+1]+1;
    size+=n; x+=n*(runs[i+1]+runs[i+2])*.5; y+=n*runs[i];
  }
  if (size) return {runs,box,opacity,size,x:x/size,y:y/size};
}

function remaining(s,b,count) {
  const amount=b.melt || b.burn;
  if (!amount) return s;
  if (amount>=1) return;
  const front=erosionFront(s.box,b.origin,amount), runs=[];
  count(s.size);
  for (let i=0;i<s.runs.length;i+=3) {
    const y=s.runs[i], end=s.runs[i+2];
    let start=-1;
    for (let x=s.runs[i+1];x<=end;x++) {
      if (front(x,y)>=0) { if (start<0) start=x; }
      else if (start>=0) { runs.push(y,start,x-1); start=-1; }
    }
    if (start>=0) runs.push(y,start,end);
  }
  if (!runs.length && !s.clipped) {
    if (b.burn) b.burn=1;
    if (b.melt) b.melt=1;
  }
  return shape(runs,s.box,s.opacity);
}

// A nearest pair of real cells supplies the direction of transfer. In a
// collision choose a point inside the widest interval of shared paint.
function separation(a,b,count,dx=0,dy=0) {
  const u=a.runs, v=b.runs;
  count(u.length/3*v.length/3);
  let best=Infinity, area=0, widest=0, ax,ay,bx,by;
  for (let i=0;i<u.length;i+=3) {
    for (let j=0;j<v.length;j+=3) {
      const row=u[i]+dy-v[j];
      if (row*row>best) continue;
      const l=Math.max(u[i+1]+dx,v[j+1]), r=Math.min(u[i+2]+dx,v[j+2]);
      const gap=Math.max(0,l-r), d=row*row+gap*gap;
      if (!d) {
        area+=r-l+1;
        if (r-l+1<=widest) continue;
        widest=r-l+1;
      } else if (d>=best) continue;
      best=d; ay=u[i]; by=v[j];
      if (gap) {
        ax=u[i+2]+dx<v[j+1] ? u[i+2] : u[i+1];
        bx=u[i+2]+dx<v[j+1] ? v[j+1] : v[j+2];
      } else { bx=Math.floor((l+r)/2); ax=bx-dx; }
    }
  }
  return {gap:Math.sqrt(best),area,ax,ay,bx,by,nx:bx-ax-dx,ny:by-ay-dy};
}

function local(s,x,y) {
  const [l,t,r,b]=s.box;
  return [clamp((x-l)/Math.max(1,r-l)),clamp((y-t)/Math.max(1,b-t))];
}

function collide(a,b,point,speed) {
  if (!a.breakSpeed || speed<a.breakSpeed || a.hit) return;
  a.hit={by:b.name,speed,point};
  a.crack=.1;
}

// Translation can carry a small object right through a one-cell pane in
// one hold. Sweep in relative coordinates only for unchanged silhouettes.
// For deformations, rely on the two actual poses without inventing motion.
function translated(s,previous,count) {
  const u=s.runs,v=previous.runs;
  if (u.length!==v.length || s.size!==previous.size) return false;
  const x=u[1]-v[1],y=u[0]-v[0];
  count(u.length);
  for (let i=0;i<u.length;i+=3) {
    if (u[i]-v[i]!==y || u[i+1]-v[i+1]!==x || u[i+2]-v[i+2]!==x) return false;
  }
  return true;
}

function impact(a,b,u,v,ms,contact,count) {
  const s=a.shape,t=b.shape;
  const dx=(s.x-u.x)-(t.x-v.x), dy=(s.y-u.y)-(t.y-v.y);
  const threshold=Math.min(a.breakSpeed ?? Infinity,b.breakSpeed ?? Infinity);
  if ((dx*dx+dy*dy)*1e6<(ms*threshold)**2) return;
  const steps=Math.round(Math.max(Math.abs(dx),Math.abs(dy)));
  if (!contact.area && (steps<2 || contact.gap>Math.abs(dx)+Math.abs(dy)+1)) return;
  let last=separation(u,v,count);
  if (last.area) return;
  if (steps>1 && translated(s,u,count) && translated(t,v,count)) {
    for (let i=1;i<steps;i++) {
      const sample=separation(s,t,count,Math.round(dx*(i-steps)/steps),Math.round(dy*(i-steps)/steps));
      if (sample.area) { contact=sample; break; }
      last=sample;
    }
  }
  if (!contact.area) return;
  const speed=(last.nx*dx+last.ny*dy)*1000/(ms*last.gap);
  collide(a,b,local(s,contact.ax,contact.ay),speed);
  collide(b,a,local(t,contact.bx,contact.by),speed);
}

// Use the normal component of relative approach at contact entry. A static
// stack, a co-moving pair or a tangential slide does not deliver a blow.
function connect(a,b,prev,ms,count) {
  const s=a.shape,t=b.shape;
  const contact=separation(s,t,count);
  const {gap,area,ax,ay,bx,by}=contact;
  const opacity=s.opacity*t.opacity;
  if (area) {
    if (a.type==='water') b.soak=Math.max(b.soak,clamp(3*area/t.size)*opacity);
    if (b.type==='water') a.soak=Math.max(a.soak,clamp(3*area/s.size)*opacity);
  }
  const u=prev.get(a.name), v=prev.get(b.name);
  if ((a.breakSpeed || b.breakSpeed) && u && v && ms) impact(a,b,u,v,ms,contact,count);
  // Only a source's own reach carries its excess heat (or cold).
  // Contact conducts across the whole temperature difference.
  const rate=r=>opacity*(area ? 2.5 : r>gap ? 1.4*(1-gap/r)**2 : 0);
  const ka=rate(a.range), kb=rate(b.range);
  if (!ka && !kb) return;
  const coupling=Math.max(ka,kb);
  return {a,b,ka,kb,coupling,pa:local(s,ax,ay),pb:local(t,bx,by)};
}

// Fixed short steps in seconds, using the shared art heat scale. Both ends
// see the same flux before any temperatures change. Bound total coupling
// in a crowd. Water has more thermal inertia. Ice spends incoming heat on
// latent melt before warming further. Burning fuel becomes a heat source.
function advance(active,pairs,ms,count) {
  const steps=Math.ceil(ms/40), dt=ms/(1000*steps);
  count(steps*(active.length+pairs.length));
  for (let step=0;step<steps;step++) {
    for (const b of active) {
      b.flux=0; b.strongest=0;
      b.wet=Math.max(b.soak,b.wet-dt*(.8+Math.max(0,b.temperature)));
    }
    for (const {a,b,ka,kb,pa,pb} of pairs) {
      if (a.burn>=1 || b.burn>=1 || a.melt>=1 || b.melt>=1) continue;
      const warm=Math.max(0,b.temperature)-Math.max(0,a.temperature);
      const cold=Math.min(0,b.temperature)-Math.min(0,a.temperature);
      const flow=warm*(warm>0 ? kb : ka)+cold*(cold>0 ? ka : kb);
      const flux=flow*6/Math.max(6,a.links,b.links);
      a.flux+=flux; b.flux-=flux;
      if (flux>a.strongest) { a.strongest=flux; a.near=pa; a.source=b.name; }
      if (-flux>b.strongest) { b.strongest=-flux; b.near=pb; b.source=a.name; }
    }
    for (const b of active) {
      if (b.hit) b.crack=Math.min(1,b.crack+dt*(.65+.33*b.hit.speed/b.breakSpeed));
      if (b.burn>=1 || b.melt>=1) continue;
      const burning=b.burn>0 && b.wet<.15 && b.temperature>.25;
      const loss=.06*b.temperature+2*b.wet*Math.max(0,b.temperature);
      const rate=b.power+(burning ? .85 : 0)+b.flux/(b.type==='water' ? 5 : 1)-loss;
      b.temperature=Math.max(-1,Math.min(4,b.temperature+rate*dt));
      if (b.type==='ice' && b.temperature>-.5) {
        b.melt=clamp(b.melt+(b.temperature+.5)/.65);
        b.temperature=-.5;
      }
      if (fuel[b.type] && b.wet<.15 && (burning || b.temperature>=fuel[b.type])) {
        b.burn=clamp(b.burn+dt*(.24+.28*b.temperature));
      }
      if ((b.burn || b.melt) && !b.origin) {
        b.origin=b.near ?? [.5,.5];
        b.trigger=b.source;
      }
    }
  }
}

function snapshot(b) {
  const t=b.temperature;
  return {temperature:t,heat:b.type==='water'||b.type==='glass' ? 0 : clamp((t-.2)/.9),
    wet:b.wet,melt:b.melt,burn:b.burn,crack:b.crack,
    ...(b.origin && {origin:b.origin,source:b.trigger}), ...(b.hit && {hit:b.hit}),
    ...(b.support && {support:b.support})};
}

export function physicsProbe(materials,width,height,fail) {
  const rules=new Map([...materials].filter(([,m])=>m.physics));
  const subjects=new Set([...materials].filter(([,m])=>needsSupport(m)).map(([k])=>k));
  if (!rules.size && (!subjects.size || [...materials.values()].filter(solidSurface).length<2)) return;
  const mounts=new Set([...rules.values()].map(m=>m.physics.support).filter(v=>typeof v==='string'));
  const frames=[];
  let work=0, retained=0;
  function count(n) {
    work+=n;
    if (work>67108864) fail('project.materials','physical interaction work exceeds 67 million samples');
  }
  function record(i,name,pixels,bounds,lx,ly,opacity) {
    const rule=materials.get(name);
    if (!rules.has(name) && !mounts.has(name) && !(subjects.size && solidSurface(rule))) return;
    const [x,y,r,b]=bounds, runs=[];
    count((r-x+1)*(b-y+1));
    const end=Math.min(width-1,r+lx);
    const top=Math.max(0,y+ly,rule?.type==='water' ? rule.surfaceY ?? 0 : 0);
    for (let v=top;v<=Math.min(height-1,b+ly);v++) {
      let start=-1;
      for (let u=Math.max(0,x+lx);u<=end;u++) {
        const ink=pixels[((v-ly)*width+u-lx)*4+3];
        if (ink && start<0) start=u;
        if (start>=0 && (!ink || u===end)) {
          if (++retained>1048576) fail('project.materials','physical silhouettes exceed 1,048,576 runs');
          runs.push(v,start,ink ? u : u-1);
          start=-1;
        }
      }
    }
    if (runs.length) {
      const s=shape(Int32Array.from(runs),[x+lx,y+ly,r+lx,b+ly],opacity);
      s.clipped=x+lx<0 || y+ly<0 || r+lx>=width || b+ly>=height;
      (frames[i] ??= new Map()).set(name,s);
    }
  }

  function finish(clocks,track) {
    const samples=[], placements=[], visited=new Set(), warnings=[], warned=new Set();
    for (const clock of clocks) {
      if (visited.has(clock.path ?? clock)) continue;
      visited.add(clock.path ?? clock);
      const bodies=new Map(), states=new Map(), moving=new Set(), first=new Map();
      const path=clock.path ?? [clock];
      for (const tick of path) for (const name of subjects) {
        const s=frames[tick.i]?.get(name);
        if (!s) continue;
        const start=first.get(name);
        if (!start) first.set(name,s.box);
        else if (start.some((v,i)=>v!==s.box[i])) moving.add(name);
      }
      let prev=new Map(), ms=0;
      for (const tick of path) {
        const i=tick.i, active=[], pairs=[];
        const shapes=frames[i], world=new Map(shapes);
        const names=[...world.keys()].sort().filter(key=>rules.has(key));
        count(1+world.size);
        for (const name of names) {
          if (!bodies.has(name)) bodies.set(name,body(name,rules.get(name)));
          const b=bodies.get(name);
          b.shape=remaining(shapes.get(name),b,count);
          world.set(name,b.shape);
          b.links=0; b.soak=0;
        }
        // Lower layers settle first, independently of paint order. Passive
        // material surfaces receive deposits without joining heat exchange.
        const environment={materials,width,height,ms,count,still:path.length===1};
        const order=[...subjects].filter(k=>shapes?.has(k)).sort();
        order.sort((a,b)=>shapes.get(b).box[3]-shapes.get(a).box[3]);
        for (const name of order) {
          const raw=shapes.get(name), b=bodies.get(name);
          if (!states.has(name)) states.set(name,{});
          const warn=message=>{
            if (warned.has(name) || warnings.length>=4) return;
            warned.add(name);
            warnings.push(`Placement in frame "${track[i].name}" — ${message}`);
          };
          const result=settle(states.get(name),name,raw,world,!moving.has(name) && !raw.clipped,warn,environment);
          if (!b || !result) continue;
          b.support=result.status;
          if (result.runs) {
            const [x,y,r,bottom]=raw.box,dy=result.shiftY;
            b.shape=shape(result.runs,[x,y+dy,r,bottom+dy],raw.opacity);
            world.set(name,b.shape);
          }
          if (tick===clocks[i] && result.placement) (placements[i] ??= new Map()).set(name,result.placement);
        }
        for (const name of names) if (bodies.get(name).shape) active.push(bodies.get(name));
        count(active.length*active.length);
        for (let j=0;j<active.length;j++) for (let k=0;k<j;k++) {
          const a=active[j], b=active[k];
          if (a.group!==b.group) continue;
          const pair=connect(a,b,prev,ms,count);
          if (!pair) continue;
          a.links+=pair.coupling; b.links+=pair.coupling;
          pairs.push(pair);
        }
        for (const b of active) b.wet=Math.max(b.wet,b.soak);
        // Only the first occurrence owns the exported atlas cell. Replay
        // repeated poses anyway, since later poses depend on their holds.
        if (tick===clocks[i]) samples[i]=Object.fromEntries(names.map(name=>[name,snapshot(bodies.get(name))]));
        prev=new Map(active.map(b=>[b.name,b.shape]));
        const next=tick.path?.[tick.at+1];
        ms=next ? next.time-tick.time : 0;
        if (next) advance(active,pairs,ms,count);
      }
    }
    return {samples:rules.size ? samples : undefined,placements,warnings};
  }
  return {record,finish};
}
