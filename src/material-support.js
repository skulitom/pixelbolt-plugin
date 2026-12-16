// Resolve vertical support on the same clipped, protected pixels used for
// heat and impact. Track offsets in the drawing's local grid across holds.
// Only solid cells feed the next contact calculation. Streams are a thin
// visible film, one per column, and have no collision or thermal mass.

const media=new Set(['water','glass','fog','smoke']);
export const solidSurface=m=>m && !media.has(m.type);
export const needsSupport=m=>m.type==='ice' || (m.physics && solidSurface(m));
const automatic=new Set(['ice','wood','fabric','rubber']);

// Runs are in scan order. A backdrop painted through an object isn't a
// floor. An explicit mount may intentionally share pixels with the object.
function overlaps(a,b) {
  let i=0,j=0;
  while (i<a.length && j<b.length) {
    if (a[i]<b[j] || (a[i]===b[j] && a[i+2]<b[j+1])) i+=3;
    else if (a[i]>b[j] || b[j+2]<a[i+1]) j+=3;
    else return true;
  }
  return false;
}

function surfaces(name,source,world,materials,count) {
  const rule=materials.get(name), mount=rule.physics?.support;
  const [left,,right]=source.box, columns=new Map();
  for (const [other,s] of world) {
    if (!s || other===name || s.box[0]>right+1 || s.box[2]<left-1) continue;
    const m=materials.get(other);
    if (other!==mount && (!solidSurface(m) || m.physics===false || m.physics?.group!==rule.physics?.group)) continue;
    const rows=s.runs;
    count(rows.length+source.runs.length);
    if (mount!==other && overlaps(source.runs,rows)) continue;
    // Keep exposed tops only. A named wall also needs side and underside contact.
    const last=new Map();
    for (let j=0;j<rows.length;j+=3) {
      const y=rows[j],end=Math.min(right+1,rows[j+2]);
      const start=Math.max(left-1,rows[j+1]);
      if (start>end) continue;
      count(end-start+1);
      for (let x=start;x<=end;x++) {
        if (other===mount || last.get(x)!==y-1) {
          if (!columns.has(x)) columns.set(x,new Map());
          const col=columns.get(x), old=col.get(y);
          if (!old || other===mount || (old!==mount && other<old)) col.set(y,other);
        }
        last.set(x,y);
      }
    }
  }
  const floors=new Map();
  for (const [x,col] of columns) floors.set(x,[...col.keys()].sort((a,b)=>a-b));
  function below(x,y) {
    const rows=floors.get(x);
    if (!rows) return Infinity;
    let lo=0,hi=rows.length;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (rows[mid]<=y) lo=mid+1;
      else hi=mid;
    }
    return rows[lo] ?? Infinity;
  }
  const at=(x,y)=>columns.get(x)?.get(y);
  const attached=(x,y)=>typeof mount==='string' && (at(x,y)===mount || at(x,y-1)===mount ||
    at(x-1,y)===mount || at(x+1,y)===mount || at(x,y+1)===mount);
  return {below,at,attached,mount};
}

// Don't pull a jumping sprite onto the ground as it flies by. Require a
// repeated pose and a broad ledge for a one-cell correction. Larger gaps
// are advisory only. Even one real contact supports a connected overhang.
function initial(name,s,floor,stationary,warn,physical) {
  const {mount,attached,below,at}=floor;
  if (mount===false || (!stationary && mount===undefined)) return false;
  let gap=Infinity, target, contacts=0;
  const rows=s.runs;
  for (let j=0;j<rows.length;j+=3) for (let x=rows[j+1];x<=rows[j+2];x++) {
    const y=rows[j];
    if (attached(x,y)) return true;
    const top=below(x,y), d=top-y-1;
    if (d>gap || d>3) continue;
    const key=at(x,top);
    if (d<gap) { gap=d; target=key; contacts=0; }
    if (key===target) contacts++;
  }
  if (typeof mount==='string' && target!==mount) {
    warn(`"${name}" does not touch its named support "${mount}". Check its placement or the support's visibility.`);
  }
  if (!gap) return physical;
  const broad=contacts*3>=s.box[2]-s.box[0]+1;
  const snap=gap===1 && broad && physical;
  if (gap<=3 && broad && mount!==true) {
    const action=snap ? 'Gravity closed the gap. Set physics.support to false to keep the drawn position.' : 'Check whether this gap is intentional.';
    warn(`"${name}" starts ${gap} px above "${target}". ${action}`);
  }
  return snap || mount!==undefined;
}

function eachCell(s,width,visit) {
  if (!s) return;
  const r=s.runs;
  for (let j=0;j<r.length;j+=3) for (let x=r[j+1];x<=r[j+2];x++) visit(r[j]*width+x);
}

// Diagonal chains are intentional in pixel art. A split is irreversible
// while its pieces have different displacements. The bottommost piece gets
// the first chance to land, so broken tips can rest on the remaining base.
function components(s,width,previous,base) {
  const cells=new Set(), pieces=[];
  eachCell(s,width,i=>cells.add(i));
  for (const i of cells) {
    const motion=previous?.get(i-base);
    const dy=motion?.dy ?? 0, age=motion?.age ?? 0;
    const piece={cells:[i],dy,age,bottom:i};
    cells.delete(i);
    for (let k=0;k<piece.cells.length;k++) {
      const a=piece.cells[k], x=a%width;
      piece.bottom=Math.max(piece.bottom,a);
      for (let row=a-width;row<=a+width;row+=width) {
        for (let j=row-(x>0?1:0);j<=row+(x+1<width?1:0);j++) {
          if (!cells.has(j) || (previous?.get(j-base)?.dy ?? 0)!==dy) continue;
          cells.delete(j);
          piece.cells.push(j);
        }
      }
    }
    pieces.push(piece);
  }
  return pieces.sort((a,b)=>b.bottom-a.bottom+(b.dy-a.dy)*width);
}

// 400 px/s², sampled at the actual elapsed hold time. Sweeping to the
// nearest occupied row keeps even a long hold from tunnelling through it.
const distance=ms=>Math.round(ms*ms*.0002);
function fall(age,ms,gap) {
  const travel=distance(age+ms)-distance(age);
  return {step:Math.min(gap,travel),age:travel>=gap ? 0 : age+ms};
}

function silhouette(ids,width) {
  const runs=[];
  let prev=-2;
  for (const i of ids.sort((a,b)=>a-b)) {
    const x=i%width;
    if (i===prev+1 && x) runs[runs.length-1]=x;
    else runs.push(Math.floor(i/width),x,x);
    prev=i;
  }
  return runs;
}

// Follow the newly melted cells to the first actual receiving surface.
// Water drains down the face of its own column and coalesces on contact.
// A pool loses its footing immediately if its platform disappears.
function runoff(state,source,solid,base,width,height,ms,floor) {
  const live=new Set(), streams=state.streams ??= new Map();
  eachCell(solid,width,i=>live.add(i-base));
  // A pose change or a newly masked pixel isn't a melt event.
  if (solid!==source && state.live) eachCell(source,width,i=>{
    const id=i-base, x=i%width;
    if (live.has(id) || !state.live.has(id)) return;
    const y=Math.floor(i/width)+(state.motion?.get(id)?.dy ?? 0);
    if (y>=height || y<0 || y<=(streams.get(x)?.y ?? -1)) return;
    streams.set(x,{y,age:0});
  });
  state.live=live;
  const water=[];
  let pools=0;
  for (const [x,stream] of streams) {
    const stop=floor.below(x,stream.y)-1;
    const {step,age}=fall(stream.age,ms,stop-stream.y);
    stream.y+=step;
    stream.age=age;
    if (stream.y>=height) { streams.delete(x); continue; }
    if (!age) pools++;
    water.push(stream.y*width+x,age ? 1 : 0);
  }
  return {water,pools};
}

export function settle(state,name,source,world,stationary,warn,{materials,width,height,ms,count,still}) {
  const rule=materials.get(name), p=rule.physics;
  const solid=world.get(name);
  const physical=p && (automatic.has(rule.type) || p.support!==undefined);
  if (!physical && (state.checked || !stationary)) return;
  if (state.checked && !state.gravity && solid===source && !state.motion && stationary) return;
  count(source.size+(solid?.size ?? 0));
  const floor=surfaces(name,source,world,materials,count);
  const first=!state.checked;
  if (first) {
    state.checked=true;
    state.gravity=initial(name,source,floor,stationary,warn,physical);
  }
  if (!physical) return;
  const [left,top]=source.box, base=top*width+left;
  if (!state.gravity && solid===source && !state.motion) {
    if (rule.type==='ice' && !still) {
      state.live=new Set();
      eachCell(source,width,i=>state.live.add(i-base));
    }
    return;
  }
  // Charge neighbour visits, falling and remapping before allocating
  // the component queue and persistent offsets.
  count(10*(solid?.size ?? 0));
  const pieces=components(solid,width,state.motion,base);
  // Unmounted animated drawings keep their main mass on the authored path.
  // Once erosion splits them, only the largest original piece is carried.
  const carried=!state.gravity && pieces.reduce((a,b)=>!b.dy && (!a || b.cells.length>a.cells.length) ? b : a,null);
  const motion=new Map(), moves=[], settled=[], pile=new Map(), on=new Set();
  let falling=0, moved=false, largest=0, shiftY=0;
  for (const piece of pieces) {
    const {cells,dy}=piece;
    let gap=Infinity, contact;
    if (piece===carried || floor.mount===false) gap=0;
    else for (const i of cells) {
      const x=i%width,y=Math.floor(i/width)+dy;
      if (floor.attached(x,y)) { gap=0; contact=floor.mount; break; }
      const top=floor.below(x,y), below=pile.get(x);
      const stop=below>y ? Math.min(top,below) : top;
      if (stop-y-1<gap) {
        gap=stop-y-1;
        contact=stop===top ? floor.at(x,top) : undefined;
      }
    }
    const {step,age}=first && gap===1 ? {step:1,age:0} : fall(piece.age,first ? 0 : ms,gap);
    const offset=dy+step;
    if (cells.length>largest) { largest=cells.length; shiftY=offset; }
    if (contact && step===gap) on.add(contact);
    if (offset) moved=true;
    const shift={dy:offset,age};
    for (const i of cells) {
      const j=i+offset*width, x=j%width,y=Math.floor(j/width);
      if (offset || age) motion.set(i-base,shift);
      if (y>=height) continue;
      if (age || step<gap) falling++;
      pile.set(x,Math.min(pile.get(x) ?? Infinity,y));
      moves.push(i,j);
      settled.push(j);
    }
  }
  const {water,pools}=rule.type==='ice' ?
    runoff(state,source,solid,base,width,height,first ? 0 : ms,floor) : {water:[],pools:0};
  state.motion=motion;
  const status={on:[...on].sort(),cells:settled.length,falling,drops:water.length/2-pools,pools};
  return {status,shiftY,runs:moved ? silhouette(settled,width) : undefined,
    placement:moved || water.length ? {moves:Int32Array.from(moves),water} : undefined};
}

// Sample before writing so overlapping moves preserve every colour. Rebase
// to the canvas, including translated drawings, before shading, depth,
// reacting media and the normal pass. No extrapolated pixels past the edge.
export function placeMaterial({moves,water},ctx) {
  const {pixels,origins,bounds,width,lx,ly,spend}=ctx;
  const delta=ly*width+lx;
  spend(moves.length+water.length);
  const colours=new Uint8ClampedArray(moves.length*2);
  const mixed=new Uint8Array(moves.length/2);
  const sizes=origins.sizes && new Uint8Array(moves.length/2);
  for (let i=0;i<moves.length;i+=2) {
    const src=moves[i]-delta;
    colours.set(pixels.subarray(src*4,src*4+4),i*2);
    mixed[i/2]=origins.mask?.[src] ?? 0;
    if (sizes) sizes[i/2]=origins.sizes[src];
  }
  for (let y=bounds[1];y<=bounds[3];y++) {
    const a=y*width+bounds[0],end=y*width+bounds[2]+1;
    pixels.fill(0,a*4,end*4);
    origins.mask?.fill(0,a,end);
    origins.sizes?.fill(0,a,end);
  }
  let l=width,t=ctx.height,r=-1,b=-1;
  function include(j) {
    const x=j%width,y=Math.floor(j/width);
    l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
  }
  for (let i=0;i<moves.length;i+=2) {
    const j=moves[i+1];
    pixels.set(colours.subarray(i*2,i*2+4),j*4);
    origins.set(j,mixed[i/2]);
    if (sizes) origins.sizes[j]=sizes[i/2];
    include(j);
  }
  // Keep an empty, valid scratch rectangle after the last cell falls out.
  if (r<0) l=t=r=b=0;
  bounds[0]=l; bounds[1]=t; bounds[2]=r; bounds[3]=b;
}

// Light a film separately. Including a distant drop in the ice's shading
// rectangle would make highlights jump even on a stationary fragment.
export function paintRunoff({moves,water},{pixels,origins,bounds,width}) {
  if (!moves.length && water.length) {
    bounds[0]=bounds[2]=water[0]%width;
    bounds[1]=bounds[3]=Math.floor(water[0]/width);
  }
  for (let i=0;i<water.length;i+=2) {
    const j=water[i];
    if (pixels[j*4+3]) continue;
    const x=j%width,y=Math.floor(j/width);
    const glint=(x+3*y)%11<3;
    pixels.set(water[i+1] ? [174,236,255,255] : glint ? [115,202,224,255] : [61,138,177,255],j*4);
    origins.set(j,true);
    bounds[0]=Math.min(bounds[0],x); bounds[2]=Math.max(bounds[2],x);
    bounds[1]=Math.min(bounds[1],y); bounds[3]=Math.max(bounds[3],y);
  }
}
