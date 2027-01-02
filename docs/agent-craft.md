# Pixelbolt craft notes

Short checklists by subject, for the pixel art skill: read the one section the job needs. From a shell, `pixelbolt help craft "<section>"` prints one; over MCP, `pixel_help` with `topic: "craft"` and `name`. Each `help workflow "<section>"` named below is read the same way, with `topic: "workflow"`.

## Rules

- Art made with a recipe is edited through the recipe: keep the JSON file, and don't hand-edit exported files. Art you [draw freely](#drawing-freely) is edited through your script.
- An existing asset is edited through its recipe with patches. Rebuild from scratch only when the user asks.
- Change one pixel with a patch, not by rewriting the recipe. A patch preview lists the frames it changes and, for small edits, each pixel; read that list.
- Save edits to a new recipe (`--out`) rather than over the old one, and render each attempt into a new folder. Use `--force` only to replace output you made, and only when the user wants it replaced. A write to a file that exists is refused and leaves the old file as it was, so number your drafts (`sheet-1.png`, `sheet-2.png`) and read `ok` in the reply before opening an image: a sheet opened after a refused write is the earlier one.
- Validation and the render `check` show that a file matches the format and what was asked, not that the art works. Look at the inspect image at native size and enlarged, and at the animation in playback, before you say it is done.
- Stay in the palette: no gradients, anti-aliasing or subpixel positions. Export at scale 1 for game assets unless the user asks for enlarged pixels baked into the files.
- If the request leaves size or use open, pick a sensible default (for example 16 to 64 px for a game sprite, 4 to 16 colours), state it in one line, and build. Ask only when the answer changes the build.
- Words on screen (captions, labels, counters) use the `text` operation, not hand-drawn letters. A game's logo is the exception: it is drawn.
- Fix the first structural error at its path and validate again. Broken operations are grouped, up to ten, with paths such as `project.frames[1].ops[0].rows[2]`. Don't guess field names; check `help guide <word>` or `help schema` (a source format's fields: `help fluid`, `help bodies effects.bodies`).
- GIF keeps exact colours but drops partial transparency and rounds timing to 10 ms. Report the `notes` it returns.
- If asked to match a named game's quality, make original art and report what the visible evidence supports.

## Drawing freely

How to draw a character, a creature, a portrait, icons, a prop, a building, tiles, a scene or an effect when you can run a script. You draw it in code of your own, and Pixelbolt turns the frames into game files. In blind comparisons, drawings and effects made this way were preferred to ones made as recipes.

1. **Write your own drawing code**, Python with Pillow or Node, in a work folder. Build whatever the picture needs: shapes, shading, fur, cloth, faces, effects. Nothing in the other sections limits it. Aim for professional game art.
2. **Work at true pixel size**: no smoothing, no half-pixels, a chosen palette, clear pixels round a sprite.
3. **Look at every draft**, enlarged and at true size, and redraw what looks weakest. For an animation, look at its frames in a row and at a GIF.
4. **What people named when they said why they chose one**: clear outlines and definition, strong colour and contrast, a characterful build and face, shading that shows what a thing is made of, a full scene, and small movements such as plants in the wind. In an effect: the light it throws on a scene drawn round it, splash and foam, how it starts and how it ends.
5. **When it is finished, redraw its three weakest parts once.** Of four finished pictures, people preferred three after this pass and none before it. Look at it as another, senior artist who did not draw it, beside the best commercial pixel art of its kind that you know, and write down the three things that most separate them. Look in this order: the build, pose and silhouette (in a scene, the layout and what the eye goes to first); how it moves; who lives in it and what they are doing; the light; whether each thing's shape and material reads at a glance.
   - Draw those three again from nothing, not over the old drawing. When the build or the layout is one, start there and fit the rest to it.
   - Lay each frame over the one before and look at what moved, and how far. Redraw what moves all together or by the same amount every frame: weight shifts first, cloth, hair, tails and leaves follow late, and a flame, a puff of steam or an animal has uneven timing of its own.
   - Give a scene somebody at work or an animal about its business, and a figure who casts, strikes or lifts a different pose for the wind-up, the act and the hold.
   - Set old and new side by side, and take back what was better before.
6. **Save the frames as PNG**: `walk_00.png`, `walk_01.png` … for the animation `walk`, and a name with no number for a still. All frames in a folder are one size, so give an arrow, icons, buildings and tiles of other sizes a folder each and pack each one.
7. **Pack them**: `pixelbolt pack <folder> --out <new folder> --name hero` writes the sheet, atlas, single frames, Godot files, a preview page and a GIF of each animation, every visible pixel as you drew it. `--timing` takes milliseconds, `{"walk": 90, "attack": [80, 40, 120]}`, as a file or inline, and `--gif-scale 3` enlarges the GIFs.
8. **Deliver** the packed folder and your scripts, which are the source for later changes. Say what a game needs to know: which way a character faces, where its feet are in the frame, the ground speed that fits its walk, the frame and point where an arrow or a blow leaves, and whether an effect loops.

**A character that moves** goes wrong in one way more than any other: it looks put together from parts, and moves like a jointed paper doll. Three of four characters looked more professional when they were drawn again like this, for their build, pose and movement:

- **Silhouette first.** Draw the key poses of every animation as flat black shapes: a line of action through the whole body, the weight on one leg, large shapes against small ones, clear gaps between arms and body. They read at true size with nothing drawn inside. Change the proportions until the shape alone has character, then draw everything else within it.
- **Move by poses, not by turning parts.** The spine bends, shoulders and hips tilt against each other, the head leads or lags, the body squashes as it lands and stretches as it leaves. Cloth, hair, tail and weapon follow one to three frames late. An idle shifts its weight, not only up and down. An attack has a long wind-up held a beat, one or two very fast frames with a smear, the hit held, and a slow recovery. Time the frames unevenly.
- **One light over the whole figure**, not one on each part: the head, chest and near shoulder brightest, the far arm and leg darker. Where forms overlap, a step of tone parts them, and a dark line only where one lies well over another.
- **Keep it defined.** Do not simplify it into flat areas or let it sink into shadow: people found that less defined, and liked an older drawing better for its face, hair and colours. Crisp edges, bright clear colours, a face with readable eyes and an expression, shaped hair, and the few details that say who it is, such as trim, a crest or a buckle. Leave out what only fills space.

**An effect** (fire, smoke, water, an explosion, a spell) is drawn this way too: give it a body, a start, a main action and an end, and show it lighting the ground and whoever stands near. Deliver it on a clear canvas for the game, and staged in its scene as well unless the request rules that out. A shipped preset or a simulation ([Effects](#effects)) is the quick way when one already shows what was asked, when plain smoke, fire or water will do, or when many colour variants are wanted. The two go well together: draw the house, and lay a preset's smoke over its chimney or its fire in the hearth, in your own scene or as a second sprite.

Take another route when you have only the MCP tools, or when the user wants an editable recipe or a change to one: then [Drawing by hand](#drawing-by-hand), [Characters](#characters) and [New effects](#new-effects).

## One preset clip

Search with `node bin/draw.mjs --find walking fox` or the offline launcher's `run.mjs --find walking fox`. Read the preset name and clip name, then the native size and timing. If you get `matches`, repeat the search with one of those names. For `clips` choose the action you need. An empty search result points to the drawing examples.

For a fireball or spell projectile you can search by direction. Try `node bin/draw.mjs --find fireball right` or `node bin/draw.mjs --find ice projectile down-left`. The angles run clockwise on screen, starting at zero for right. The launcher also takes these directions directly, as in `node bin/draw.mjs bolt.apng --preset fireball up-right` or `node bin/draw.mjs shard.gif --preset ice-spells projectile-left`. The Node API takes the measured clip names, here `fireball-315` and `projectile-180`.

Give the local drawing launcher a new path followed by `--preset`, the preset name and the animation if it has more than one. Use `--help preset` for the argument order. For a campfire the name alone works. For a fox choose an action like `walk` or `run`.

- For `out/fox.atlas.json --preset fox walk` use a fresh folder. The atlas has just the walk, its original anchor and point coordinates, and the time spent on each pose. It comes with a native sheet, separate numbered frames and one GIF.
- For `fire.gif --preset campfire --keyframes 8` the GIF plays at native resolution. The optional limit keeps up to eight representative poses with the combined time of each group. Use this for an atlas too. GIF delays round to 10 ms steps with a 20 ms floor.
- For `blast.apng --preset fireball-explosion` the APNG keeps partial transparency and exact millisecond timing. It also takes `--keyframes`.
- For `node bin/draw.mjs pendulum.apng --preset lantern --ping-pong --keyframes 32 --ms 75` the lamp swings out and back in 2.4 seconds. The return trip plays the interior poses backwards, without repeating either endpoint. The limit counts both legs. An odd limit can leave one slot unused.
- Choose one of `--loop`, `--once` or `--ping-pong` after the clip name to change playback. Looping repeats the existing clip. Check where its ends meet. Without a switch the original playback stays in place.
- For a smaller grid, `node bin/draw.mjs fox.apng --preset fox walk --fit 24` limits the longer side to 24 pixels. Use `node bin/draw.mjs square.apng --preset fox walk --fit 32x32` for an exact canvas. Extra space becomes clear margins. This keeps the same scale through the clip, including landmarks. It uses the original colours, but small details can disappear. Check the reduced animation. In a script use `fit:24` or `fit:[32,32]` on the preset. The separate `size` option crops or adds margins. Choose one.
- For an animation or atlas, `node bin/draw.mjs spin.apng --preset coin --ms 80` shows every output pose for 80 ms. A list like `node bin/draw.mjs spin.apng --preset coin --ms 90,80,70,80,90,100` sets the delays in playback order, one per output frame, from 1 to 60000 ms. GIF delays round to hundredths of a second.
- For `node bin/draw.mjs loot.gif --preset coin --once --scale 4` the coin plays once at four times its size. Use `--scale` from 1 to 16 on a GIF or atlas. In a game folder this enlarges just the GIF preview. The PNGs and the game coordinates stay at native size.
- If a search says `opaque`, the native clip has no transparency. Try `node bin/draw.mjs flag.apng --preset flag --transparent` or `await preset('flag',{transparent:true})`. A preloaded kit can read a prepared transparent version. This option omits the background of a body simulation, the empty space fill of a powder simulation, or a recipe's background and layers named `sky`, `background` or `backdrop`. It never erases by colour. A frame with no fully transparent pixel stops the export.
- To face the other way, try `node bin/draw.mjs left.gif --preset fox walk --flip-x`. This also reflects anchors and attachment points on a game sheet. In a script use `await preset('fox',{animation:'walk',flipX:true})`. Any measured travel changes sign.
- To change an effect's palette, try `node bin/draw.mjs frost.apng --preset fireball right --recolor frost`. In a preloaded kit this reuses the effect simulation. Use a theme or a six-digit hex colour with an effect, fluid, crystal or wave. Recolouring keeps the original clock.
- For `flash.png --preset fire-explosion` the PNG picks a bright pose. Use a [drawing script](#drawing-with-a-preset) to pick a specific frame or add custom details.

Tile sets are collections of tiles. Use the tile workflow for those. The compact atlas records playback and landmarks. For extra resources such as engine files use a full render.

## Drawing over a clip

Use `node bin/draw.mjs --help stamp` or the offline launcher's `run.mjs --help stamp`. Save the reply as a new `draw.mjs`. This pickup bobs over a shadow. A glint passes in front of the coin.

```js
export default ['loot.apng',24,32,{preset:'coin',animation:'spin'},(p,i)=>{
  p.oval('plum0',12,27,7,2)
  const b=p.stamp(0,2+Math.round(p.wave(2)),p.frame)
  if(b&&i===1)p.star('snow',b.cx+4,b.top,3,4)
}]
// Optional ms:[80,120], loop:false
```

In a launcher array for GIF or APNG, give the clock a `preset` and optionally an `animation`. Draw `p.frame` wherever it belongs. The launcher loads the clip once, keeps its playback mode and reports any notes. The stamp returns the edges of its visible pixels, or `null` when blank.

For new timing, set `ms:80` to show each pose for 80 ms. A list such as `ms:[90,120,90]` sets the exact frame count. Short lists select representative poses and long ones repeat poses in order. Add `loop:false` for one play or `loop:true` to repeat. Use `keyframes` to cap source poses, `flipX` to mirror, `transparent` for declared backgrounds or `recolor` for effects.

For independent clocks or multiple stamps use a function export. Load each clip with `await preset(name,options)` and sample `clip.frameAt(ms)` at the current time. See [Brushes](#brushes).

## Simple PNG

Give the checkout’s `bin/draw.mjs` or the offline skill’s `run.mjs` a fresh PNG path, width, height and one or more shapes. For a badge with a hole, pass `badge.png 16 16 box 2288ff 1 1 14 14 3 oval clear 7 7 3`. Use `--help glyph` for the argument order. This form only draws shapes. Use a [script](#local-drawing-scripts) for loops, layers, animation or fixed placement.

- Each shape takes an ink then numbers. Use six hex digits for a solid colour, eight for RGBA, a name from [Ink](#ink) for shading or a swatch like `gold2` for flat paint. Use `clear` to cut through earlier shapes.
- For `box`, give the top left, width, height and an optional corner radius. For `oval`, give the centre and radius, then an optional vertical radius and tilt in degrees.
- For `dot` or `poly`, give x,y pairs separated by spaces. For `line` or `curve`, give the width first. Each shape takes up to 8,192 numbers. `eye`, `orb`, `arc` and `star` take the same numbers as the [drawing tools](#drawing-tools).
- Leave one clear pixel around the art. As with [drawing by filename](#drawing-by-filename), check the notes for any shift or trim.

## Local drawing scripts

The checkout's `bin/draw.mjs` and the offline drawing skill's `run.mjs` load a local Node module. For an example, pass `--help` followed by `icon`, `png`, `gif`, `apng`, `stamp` or `sheet` to either launcher. Use `icon` for a small transparent PNG with mirrored details or holes. Use `png` for rounded panels or a tile. Save your edited script as a new `draw.mjs` and pass its path to the launcher. Resolve both script and artwork paths from the working directory. A script runs with the same access as any other Node program. Only run code you trust.

```js
export default ['coin.png',16,16,p=>p.layer('gold0',()=>p.oval('gold',7,7,5,3,-30))]
```

The array contains the arguments of the default drawing function below. Both launchers also take a function as the default export. It receives `{sprite,sheet,still,gif,apng,preset}` from the local engine. Return the result to print its notes.

## Drawing by filename

For a short Node script in a checkout or a local install, save one of these examples as `draw.mjs` and run `node draw.mjs`. Use a new path. The default import picks a writer from the filename and prints each adjustment once. The named writers below return notes for your own handling.

```js
import draw from 'pixelbolt/draw'
await draw('coin.png',16,16,p=>p.layer('gold0',()=>p.oval('gold',7,7,5,3,-30)))
```

```js
import draw from 'pixelbolt/draw'
await draw('sun.gif',16,16,[120,180],p=>p.layer(...p.orbit(1,2),'navy0',()=>p.oval('gold',7,7,4,3)))
```

```js
import draw from 'pixelbolt/draw'
await draw('ice.apng',16,16,[85,125],(p,i)=>{p.oval('#94eeff66',7,7,5+i);p.orb('ice',7,7,3)})
```

```js
import draw from 'pixelbolt/draw'
await draw('out/sun.atlas.json',24,24,{idle:[80,120]},(p,i,key)=>p.layer('navy0',()=>p.oval('gold',12,11+i,8,5)))
```

The short icon example starts from a polished gem.

```js
import draw from 'pixelbolt/draw'
await draw('gem.png',16,16,p=>p.orb('ice',7,7,5))
```

For a silhouette with no openings, use `seal` in place of `layer` for a one-pixel outline that fills enclosed gaps. For a mask, finish the rim first. Punch both eye holes through the finished paint with `cut(()=>mirror(16.5,()=>oval('coal',10,12,4,2,22)))` on a 34-pixel canvas. The left eye reflects across the gap between columns 16 and 17. For spots or seeds give `dot` several pairs, as in `dot('gold6',8,8,10,6,12,10)`.

A PNG takes the function right after the size. A GIF or APNG takes one clock before the function. Use `.apng` or the named `apng` writer for native size, exact timing and full alpha. Leave out the GIF settings `scale`, `background` and `dither`. An `.atlas.json` path takes named clips and also writes the sheet, native frames and GIFs in the same folder as `sheet`. The atlas suffix must be lower case. Use `{ms:[80,120],loop:false}` for one play. The callback receives `(brushes,index,clip,elapsedMs)` for animation.

The shortcut tries `contain:1`, which can shift a drawing, trim shared seams or fit individual poses. Check the notes and watch planted feet. The shortcut skips the inset below three pixels on either axis. Pass `{fit:0}` last for edge-to-edge art, `{fit:1}` for shared placement only or `{margin:1}` for translation alone. It also flags repeated poses within an animation. Pass `{distinct:false}` for intentional holds. Other options and the returned result are the same as for the named writer.

## Brushes

```js
import {sheet,still,gif} from 'pixelbolt/draw'
await sheet('out','sun',24,24,{idle:[80,120]},(p,i,key,ms)=>
  p.layer('navy0',()=>p.oval('gold',12,11+i,8,5)),{fit:1})
```

`still(file,w,h,fn) gif(file,w,h,ms,fn)`. Once `{ms,loop:false}`.
`dot(c,x,y) line(c,w,...xy) curve(c,w,...xy) poly(c,...xy) box(c,x,y,w,h) mirror(x,fn)`.
Ramps `gold copper ember ruby rose plum navy blue ice mint leaf steel wood slate coal snow`. 0–6 for solids. Fit can trim. See `notes`.

## Still

`node draw.mjs`

```js
import {still} from 'pixelbolt/draw'
await still('coin.png',16,16,p=>p.layer('gold0',()=>p.oval('gold',7,7,5,3,-30)),{fit:1}) // May trim
```

`dot(c,x,y) box(c,x,y,w,h) line/curve(c,w,...xy) poly(c,...xy)`. See `notes`.

## GIF

`node draw.mjs`

```js
import {gif} from 'pixelbolt/draw'
const r=await gif('sun.gif',16,16,[120,180],(p,i)=>
  p.layer(...p.orbit(1,2),'navy0',()=>p.oval('gold',7,7,4,3)),{fit:1})
console.log(r.notes)
```

Once `{ms,loop:false}`. Use `scale:4` for 4×.
`dot(c,x,y) line(c,w,...xy) curve(c,w,...xy) poly(c,...xy) mirror(x,fn)`.

## Footsteps

`node draw.mjs` makes a walker. The dots on the ground move left by 24 pixels per loop.

```js
import {gif} from 'pixelbolt/draw'
await gif('march.gif',32,28,Array(8).fill(90),({step,wave,travel,layer,oval,line,dot})=>{
  for(let x=4-travel(24);x<32;x+=8)dot('steel4',x,26)
  const y=11+wave(1,2)
  layer('navy0',()=>{
    for(const d of [.5,0]){
      const [x,b]=step(15,22,24,4,d)
      line(d?'steel2':'steel',3,15,y+4,x,b)
      oval(d?'wood':'gold',x+1,b,4,2)
    }
    line('steel',1,10,y-4,8,y-7)
    oval('ruby',8,y-7,1)
    oval('copper',15,y,9,6)
    oval('navy',18,y,5,4)
    for(const x of [17,21])line('ice5',1,x,y-1,x,y+1)
  })
})
```

- `step(x,y,distance,lift,offset=0,stance=.5)` returns a foot point. Use signed whole pixels of travel per cycle and a positive whole lift. Offset by half a turn for the other foot. Use a shorter stance for a run, as in `step(16,24,32,6,.5,.25)`. Stance is the fraction of the cycle spent on the ground, strictly between 0 and 1.
- Scroll scenery by `-travel(distance)` on each pose. The planted foot stays fixed against it. Check that the timeline samples both lifts. A long hold can skip one.
- `wave(amount=1,cycles=1,offset=0)` gives a sine wave. Offset by .25 turns to start at the crest. These tools follow elapsed milliseconds in the native clip, before GIF rounding.

## Sketch

`node draw.mjs` → PNGs, atlas, GIF. Mind outlines and motion.

```js
import {sprite} from 'pixelbolt/draw'
const r=await sprite('game','orb',16,16,{idle:[760,100]},({ink,layer,oval,stamp},i)=>{
  ink('krph','#214 #b15 #f47 #fed') // or 'rose'
  layer(0,i,'k',()=>{ //dx,dy,rim
    oval('rph',8,7,5) // dark,mid,light
    stamp(5,6,i?'. kk...kk':'k.....k k.....k ..k.k ...k')
  })
},{margin:1})
console.log(r.notes)
```

Once `{ms:[60,90],loop:false}`. `dot(c,x,y) box(c,x,y,w,h) line(c,w,...xy) poly(c,...xy) clip(fn) cut(fn) mirror(x,leftFn) glow(c,x,y,r)`.
`arc(c,x,y,r,w,a,b) polar(x,y,r,a)` clockwise degrees from right.

## Drawing in Node

Separate limbs in silhouette. Light the focal point. Vary poses, lag ears, hold hits. Check last-to-first.

Run `node draw.mjs` in a checkout or local install for PNGs, atlas, GIFs and Godot.

```js
import { sprite } from 'pixelbolt/draw'
const r=await sprite('game','wisp',32,32,{idle:[420,180,90,180]},({ink,layer,line,stamp},i,key)=>{
  ink('kslh','#1c163a #6433b0 #b17cff #fbd8ff') // or 'plum'
  layer(0,[0,-2,0,1][i],'k',()=>{ // dx,dy,outline|null
    line('slh',[19,2],14,16,27,17+i)
    stamp(9,14,i===2?'. kk.....kk':'hk.....hk kk.....kk kk.....kk ...k.k ....k')
  })
},{look:true,margin:1})
console.log(r.notes)
```

Use ms for a still, `{ms:[80,90],loop:false}` for one play. One ink or three keys (shadow, mid, light) for `line(c,width,...xy) oval(c,x,y,rx,ry) box(c,x,y,w,h) poly(c,...xy)`. Also `dot(c,x,y) glow(c,x,y,r,strength) mirror(x,drawLeft)`. `clip(fn)` paints inside marks. `cut(fn)` erases. Use degrees clockwise from the right for `arc(c,x,y,r,w,start,end)` and `polar(x,y,r,angle)`.

## Ink

Metals shine. Try `oval('gold',8,8,5)`. Add 0–6 for a solid (`gold0` dark, `gold6` light). Use `ink('abc','gold')` for `stamp(4,3,'..c .cb ba')`. Give 1–7 keys. Dots skip slots, as in `ink('kd.....','navy')`.

Choose gold, copper, ember, ruby, rose, plum, navy, blue, ice, mint, leaf, steel, wood, slate, coal or snow. For exact colours use `ink('abc','#613 #c62 #fea')`.

## Saving a drawing

Import `printNotes` from `pixelbolt/draw` to print adjustments and warnings. For example, `printNotes(await still('art.png',32,32,draw,{fit:1}))` is silent on a clean save. It returns the same result for further use.

For a single PNG, use `still(file,width,height,draw)` with a new path ending in `.png`. The callback gets the same drawing tools as `sprite`. An optional last argument `{margin:1}` can shift the drawing. The `notes` array is empty on a clean export, as with `sprite`. A still on its own can be up to 4096 pixels a side and 4,194,304 pixels in total. For a scene backdrop use smaller tiles with repeat or a tilemap.

For just one [GIF](#gif), use `gif(file,width,height,timing,draw,options)` with a new `.gif` path. Give a list of times in ms or `{ms:[80,90],loop:false}`. The callback gets `(p,i,"gif",elapsedMs)`. Options include `margin`, `fit`, `contain`, `distinct`, `scale`, `background` and `dither`. The result gives the file, scaled width and height, scale, frame count (`frames`), rounded duration in ms, loop flag and notes. GIF delays use 10 ms steps with a 20 ms minimum.

For a [compact sheet](#brushes) use `sheet(folder,name,width,height,timing,draw,options)`. It writes `<name>.png`, `<name>.atlas.json`, `frames/*.png` and `gifs/<clip>.gif` for clips with playback. The atlas uses the same format as `sprite`. PNGs can use a lossless indexed palette. A single frame with just a time is a still. Give it `{ms:90,loop:false}` for an explicit play. If any requested GIF fails, the group stays unwritten. Use `sprite` with the same arguments for extra files including a preview, engine resources and an editable copy when possible. Only `sprite` takes `look`.

## Drawing tools

For a sprite, use a new output folder each time. The callback receives a fresh transparent canvas, frame number, clip name and elapsed milliseconds. The first pose of each clip starts at zero. Coordinates round to native pixels. Destructure the other functions you need in the same way as `line`. Draw groups synchronously.

- To put flecks of light on a wing, use `dot('gold6',4,3,8,6,3,8)`. Give one or more x,y pairs. A repeated point paints again, including with a translucent ink.
- To keep a badge solid, use `seal('navy0',()=>{ /* draw the badge */ })`. It adds one pixel around the visible marks, then fills every enclosed transparent pocket with the same ink. A diagonal gap alone counts as closed. Apply `cut` afterwards to punch a handle or a window. Choose `layer` when gaps should stay clear.
- For a metal frame, `rim('gold',()=>box('plum',4,6,16,10,3))` adds two pixels around the group. The inner band catches light from the upper left. The outer band is dark. Leave room for both. Use a palette name or three shades from dark to light. For a flat outline use `layer('gold0',draw)`.
- For a rounded backpack or button, use `box('leaf',3,4,16,12,3)`. The last number rounds the corners inside the width and height. Omit it for square corners. Use 1 to trim just the four corner pixels on boxes at least 3×3. An oversized radius stops where a straight edge would disappear.
- For a shaded shape try `oval('gold',8,8,5)`. Each palette in [Ink](#ink) works directly on shapes and strokes. The metal paints `gold`, `copper` and `steel` have a narrow reflection. For three plain bands use `ink('abc','gold')` and paint with `'abc'`. A single colour such as a dot or a layer contour uses its midtone. Add a number for a solid swatch, from `gold0` to `gold6` in order of brightness. These use lowercase. Custom names take priority, followed by three custom keys on shaded brushes. For a stamp, assign your keys first.
- `ink({brass:'ffcc80'})` names a colour. For ready-made palettes see [Ink](#ink). Prefix short hex colours with `#`, as in `#fa8`. In a stamp use single-character keys, whitespace between rows, dots to skip. For a lit fill, arc or stroke, `'krh'` is short for `['k','r','h']` when all three keys exist. An exact name like `ink({red:'#c21'})` always wins over the single keys. The array also takes named and hex colours.
- `stamp(x,y,image)` places the top left of a native RGBA image. It takes `{width,height,data}` with four straight RGBA bytes per pixel in a `Uint8Array` or `Uint8ClampedArray`. Preset frames fit directly. Use a transparent stamp for an overlay.
- Attach a prop to the moving silhouette with `const b=p.stamp(x,y,frame)` and `if(b)p.orb('gold',b.cx,b.top-2,2)`. A stamp returns `left`, `top`, `right`, `bottom` (inclusive) and centre `cx`, `cy` in the current layer. The centre can fall between pixels. This measures the stamp's own nontransparent pixels on the canvas before masks, outlines or automatic framing. An empty or fully cropped stamp returns `null`. Stray sparks count, so use the frame's named points for a precise joint.
- `await preset('fire-spells:impact')` from `pixelbolt/draw` returns one compiled clip without writing files. It has `width`, `height`, `animation`, `duration` in ms, `timing` for `sprite`, `notes`, and `frames` in playback order. Treat image data as read-only because holds can share pixels. Use `frameAt(ms)` to sample a loop or hold the end of a single play. The `frames` option thins a longer clip, keeping its duration.
- Use `(p,i,key,ms)=>p.stamp(0,0,fire.frameAt(ms))` to play a fire on a different drawing clock. Some frames have `anchor` and named `points`, both in the final canvas coordinates. For `const fox=await preset('fox',{animation:'walk'})`, stamp every pose at the same height. The anchor bobs, the planted feet stay level.
- For an opening gate, use `const y=tween(36,7,'linear',3,8)`. The bar stays at 36 up to pose 3 and reaches 7 at pose 8. Pose numbers start at zero. The position in between follows elapsed milliseconds and can be fractional. `tween(a,b)` spans the clip. On a single play it lands on the last pose, so that pose's hold doesn't slow the move. A loop reaches the target at the wrap, useful for `tween(0,360)`. Use `tween()` for progress from 0 to 1. For easing, the third argument can be `in`, `out`, `inOut`, `overshoot`, `bounce` or `hold`. Try `tween(0,6,'out')` for a quick start.
- For a hover, use `layer(...orbit(1,2),'navy0',draw)`. `orbit(rx=1,ry=rx,cycles=1,offset=0)` returns whole [x,y] offsets along an ellipse. Start at the right and move clockwise. Use a negative cycle count to reverse or a quarter turn of offset to start at the bottom. The clock follows each clip as in [Footsteps](#footsteps). For an eight-pose loop, try two pixels of travel each way. Tiny orbits can repeat a pose.
- For a freehand walk use `step(x,y,distance,lift)` with `travel(distance)` for scrolling and `wave(1,2)` for two bobs per cycle. See [Footsteps](#footsteps).
- For the fox and other walks with measured foot contacts, `fox.travel[i]` gives horizontal distance in native pixels at each pose. Scroll the path by `-fox.travel[i]` to keep planted paws still. `fox.travel.at(-1)` is the distance over the whole loop, 12 pixels here. Leftward travel is negative. A shortened clip, or one without a reliable fit, has no `travel` array.
- `mirror(15.5,()=>stamp(8,9,'kh kh kk'))` draws the left half once and reflects it across the gap between columns 15 and 16. Use 16 to include a single centre column. For a stationary group, `layer('k',draw)` omits the two zero offsets. For a contour and aura, pass colours to `layer` from the inside out, as in `['k','r','h']`.
- `line('r',[5,3,1],9,8,6,12,3,11)` tapers a stroke. Replace `'r'` with `['k','r','h']` to light a rounded stroke from the top left. The three tones follow the bend. A stroke blends only once where it crosses itself.
- `curve('gold',[5,1],3,11,6,1,15,8)` draws a tapered Bézier from (3,11) to (15,8) bending towards (6,1). For an S bend use two controls, as in `curve('blue5',1,8,5,15,9,1,15,8,19)`. Give one width, two end widths or one per pair. The inner points steer the curve and its width without having to lie on it.
- Draw a small eye with `eye('coal0',9,8)`. The next two arguments are radii, defaulting to 1 across and one more down. Blink with `eye('blue',9,8,2,i===3?0:3)`. Zero height closes it. Leave room below hats and draw the visible eyes last. For a glass lens with no pupil use `orb('ice',9,8,4)` or add a vertical radius. Both brushes use a palette for the dark rim, lit base and reflection. A custom three-colour ramp keeps those three inks. A solid ink gets a white glint of the same opacity where it fits.
- Tilt a leaf with `oval('leaf',9,16,6,3,40)`. Give the centre, horizontal and vertical radii, then a clockwise angle in degrees. A circle looks the same at every angle. For an unlit solid use a numbered swatch or hex colour.
- `arc('a',12,10,8)` draws the inside rim of a circle one pixel wide. For a three-pixel band from the top to the right use `arc('a',12,10,8,3,270,360)`. Use one ink or the same three shades as an oval. A width greater than the radius fills the sector. The end can wrap past zero. Equal angles draw nothing, a difference of 360° or more draws a complete ring.
- `star('gold',12,12,8)` lights a five-point star. After the outer radius you can give the tip count (3–32), inner radius and angle of the first tip in clockwise degrees. Start at the top with −90. The inner radius defaults to 45% of the outer radius, or 25% for four tips. Try `star('#fff',9,6,2,4,0)` for a thin glint. A loop turning by one tip uses `star('ice',16,16,11,6,5,-90+60*i/n)` for frame `i` of `n`, starting at zero.
- To tilt a drawing, use `const tilt=rotate(12,15,10)` with a centre and clockwise degrees. Pass existing coordinates, as in `line('wood',2,...tilt(12,5,12,26))`. The centre stays at (12,15). For example `rotate(12,15,90)(12,5)` gives `[22,15]`.
- Keep the head of a hammer on its handle with `const at=turn(16,18,-30)`, then `line('wood',3,...at(0,0,10,0))` and `line('steel',5,...at(10,-4,10,4))`. Give the pivot and a clockwise angle in degrees. Each call to `at` takes local x,y pairs and returns a flat list of points. A single signed distance follows the local x axis. Use the same angle for a tilted oval at the tip, such as `oval('gold',...at(10),3,2,-30)`. For a loop use `turn(16,18,tween(0,360))`.
- Aim a hand with `line('k',1,12,10,...polar(12,10,6,angle))`. Zero degrees points right and 90 points down. A negative distance goes the other way. For example, `polar(9,8,-2,90)` gives `[9,6]`. The point keeps its fractions until drawn.
- Use `clip(()=>box('a',0,12,32,20))` after an oval to fill just its lower part. It keeps the alpha of every pixel in the current group. Use `cut(()=>oval('k',8,9,2))` to punch a hole, where the colour sets only the opacity. Both see marks made in this layer and leave its parent alone. Apply contours afterwards with the enclosing `layer`.
- Optional `margin:1` reserves a clear pixel on every side. It moves all clips together by the smallest whole-pixel shift that fits. It sees up to one margin beyond the canvas, including glows. A stroke reaching the next pixel or an oversized set keeps its original crop. Read `notes` for the shift or the three worst poses or ranges, numbered from zero. A range like `walk[2..5]` includes both ends. In `3+ px at the bottom in walk[2]`, the third pose needs at least three more pixels there. Marks wholly beyond the guard are invisible to this check. Omit this for fixed anchors or full backgrounds.
- For a tight sprite try `{fit:1}` in place of `{margin:1}`. It tries the same shift first. If necessary it can remove up to two one-pixel paths (seams) in each direction. Every removed pixel must match the same neighbour in all poses, including its alpha. This preserves the colours and distinct poses, but can change proportions and spacing. Check the result in motion. If the fit fails, all frames keep their original crop. Read `notes` either way. Both options work with `still` and `gif` too.
- For a jump or a floating icon, `{contain:1}` can catch marks up to three pixels beyond an edge. It tries `fit` first. If that fails, a shared seam can match the left neighbour in one pose and the right in another, or each pose can be shifted or trimmed separately. Distinct poses must stay distinct. An unsuccessful attempt keeps the original crop for every frame. Check `notes` and watch for jitter. Use `fit` for shared placement, `margin` for translation alone, and omit all three for fixed anchors.
- For a loop with a new pose on every frame, set `distinct:true` on `gif`, `sheet` or `sprite`. Read `notes` for repeats within each clip. For example, `idle[5] = [0]` means the sixth pose matches the first. The check compares visible pixels after framing, before GIF conversion. It keeps every frame and its time. For a bob that retraces the same pixels, try a sideways sway a quarter turn ahead with `wave(2,1,.25)`.
- `glow` paints soft bands (default strength 0.6). A transparent GIF can use a fixed 4×4 pattern with `dither:true`. For a known backdrop use `background:'181030'` instead. Use `scale` for GIF size (default up to 4×). PNGs retain partial alpha. `look:true` adds a separate review sheet.

Light surfaces facing the source. Keep glints short on metal. Make the brightest shape read at native size and leave gaps in trails so the action stays legible.

## Drawing with a preset

`node draw.mjs` → PNGs, atlas, GIF.

```js
import {preset,sprite} from 'pixelbolt/draw'
const fire=await preset('campfire',{keyframes:8})
const r=await sprite('game','rest',64,48,{idle:fire.timing},({ink,box,oval,stamp},i)=>{
  ink('kro','#214 #725 #e84')
  box('k',0,0,64,48)
  oval('kro',31,44,23,3)
  stamp(16,0,fire.frames[i])
})
console.log([...fire.notes,...r.notes])
```

For even steps use `frames`. Use `keyframes:4` for varied holds or `keyframes:1` for a highlight. Sample by `(p,i,key,ms)` and `fire.frameAt(ms)`. For `'fox'` use `{animation:'walk'}` and scroll by `-fox.travel[i]`. Effects take `recolor:'frost'`. `size:[32,32]` crops or pads.
`dot(c,x,y) poly(c,...xy) line(c,width,...xy) layer(dx,dy,outline,fn) mirror(x,leftFn) arc(c,x,y,r,width,start,end)`. Three keys shade.

## Packing drawings

Save same-size PNGs as `prism_00.png` and `prism_01.png`. Run `pixelbolt pack <folder> --brief --out game --name hero --gif-scale 4 --timing '{"prism":[80,100]}'` for native frames, sheet, atlas and looping GIF. For one play use `{"prism":{"ms":[80,100],"loop":false}}`. Read `notes`.

## A first recipe

A cat blinks and dips one pixel. Call this tool with the object below. For the CLI, save just the `project` object as a JSON file.

```text
pixel_render {"project":
{"version":1,"name":"pip","width":16,"height":16,
"palette":{"k":"#241733","r":"#ae4144","o":"#fa8236","y":"#ffc05c","w":"#fff2cc"},
"frames":[{"name":"up","duration":860,"ops":[{"op":"grid","x":1,"y":2,"rows":[
"..kk......kk..",".kyyk....kyyk.",".korkkkkkkrok.",".koyyorroyyok.",
"koyyyooyooyyok","koyyyyyyyyyyok","koowkooyowkook","kookkooookkook",
"krowwwkkwwwork",".krwwkwwkwwrk.","..kroowwoork..","...kkkkkkkk..."]}]},
{"name":"blink","from":"up","duration":110,"translate":[0,1],
"ops":[{"op":"grid","x":4,"y":9,"rows":["oooooooo","kk....kk"]}]}]},
"gif":{"scale":4},"brief":true}
```

Grid rows have equal widths. A letter paints one pixel, a dot skips it. Frames loop in order with durations in ms. Check the sheet, reuse the returned `revision` for edits. Ask for help with no arguments for the full quick start.

## Recipe starters

Use these with a checkout, a skill installed by Pixelbolt, or the corresponding files on GitHub. Copy a starter and its assets into your working folder. Use a new name for each edit and export.

- Start with `examples/tiny-dungeon.json` or `examples/rpg-interface.json` for stills. For poses use `help craft "Characters"` and `examples/hero.poses.json`, `examples/knight.poses.json`, `examples/fox.poses.json` or `examples/slime-idle.poses.json`. Compile sources first. For walks see `docs/animate-your-sprite.md`.
- For maps and scenes see `examples/meadow.autotile.json`, `examples/iso-tiles.json`, `examples/iso-glade.scene.json` and `examples/forest-spirit-lit.scene.json`.
- Use `import` for a PNG, `--pixelize` for enlarged art, `help guide cutout` for a supplied character. Use `patch <recipe> --changes <changes.json> --out <new.json>` for edits.
- On `render`, check the requested size and playback with `--expect '{"width":32,"height":32,"frames":8}'` using the requested values.

## Drawing by hand

- This is the recipe route, for a small sprite, a change to one, or work over MCP. With a script to run, draw larger art [freely](#drawing-freely).
- Before drawing, note the size, display scale, three silhouette landmarks, palette roles, light direction, outline treatment, the projection (side, 3/4 top-down, isometric 2:1 or top-down, one for the whole set) and the action. Keep the brief beside the recipe, not inside it.
- Work in this order: silhouette, then large connected colour shapes, then material accents, then key poses, then timing, then the scene. Don't make variants until the resting silhouette and one action read well.
- Noise and extra glow can't fix weak structure. Redraw the part.
- Shade along palette ramps (`ramps` with the `shade` operation) so light stays in the palette. Use dither for transitions and bands, not whole surfaces.
- Share a palette with `"palette": { "$ref": "palette.json" }`, cycle water or lights with frame or layer `palette` overrides, and use `remap` for colour variants and hit flashes.
- Water, fire and crystal need different behaviour, not the same shape recoloured.
- Inspect with `--native --diagnostics`, then `--view silhouette` and `--view grayscale`; use `--animation <name> --view onion` for the poses either side of each frame, and read exact pixels with `--grid --region x,y,w,h` before you change them. Diagnostics are advice: intentional eyes, sparks and holds are fine. Record what reads and what fails, so the next change is deliberate.
- To set one pixel, a patch file holds `[{"paint": "frames[blink]", "value": [{"x": 9, "y": 7, "color": "k"}]}]`; `"transparent"` erases. On paint, grid, move, recolor or cleanup changes, add `"scope": "frame"` when other frames must keep their pixels.
- A hold needs no second drawing: `{"name": "shut-2", "from": "shut", "duration": 900}` is the same frame held for its own time.
- **Four directions seen from above** (a top-down RPG walk): no rig turns a figure to face you, so draw three views by hand, down, up and one side, and make the other side a frame with `from` and `flipX`. Build each view from `symbols` for its parts (hat, head, body, each foot) and `stamp` them in every frame, so a step is an offset and not a grid typed again; name the animations `walk-down`, `walk-up`, `walk-left` and `walk-right`. Head, trunk and shield move by whole pixels, or their edges and faces flicker. One who holds a sword and a shield is not mirrored: the sword stays in the right hand, which is on the picture's left as he faces us and on its right from behind, so in one side view the shield covers him and in the other the sword arm does. A swing crosses the space in front of him: below his feet as he faces us, above his head from behind (the arm passes behind the head, not out of sight), overhead to ground from the side; eight frames, the wind-up and the end held, two or three fast ones with the trail between. Going down and up, a foot steps 2 or 3 pixels up or down the picture, and the two boots never merge.
- **At 16×16** (and up to about 24) start from the still `tiny-dungeon`, thirteen typed grids: a knight, a mage, monsters, things and tiles. Fill the square: 14 to 16 pixels either way, nothing floating in the middle. A figure is a head half its height, a body and two feet of 2 pixels each, seen from the front or three quarters; a creature keeps the one part that names it large (a bat's wings, a rat's ears and tail). One dark line round the whole and between big parts, three tones to a material with the light ones top left, and no single stray tone: a lone pixel is an eye, a glint or a tooth. Eyes are 1 by 1 or 1 by 2 in the strongest contrast. Give each one bright thing of its own (a plume, a gem, a flame) so it is known by colour before shape. A floor's tones lie close together and darker than all that stands on it; a wall is a step lighter. Judge the set at 1×, all of it on its own floor.
- **A big head on short legs, running.** Legs of 4 to 6 pixels cannot show a stride, so the whole body runs. In 8 frames each half of the cycle is four poses that differ as silhouettes: *reach*, the feet as far apart as the body is wide, the front heel about to land and the back foot lifted; *low*, the weight on one foot, the body 1 or 2 pixels lower and a pixel wider, the other foot tucked behind; *push*, up on the toe, the free knee forward; *air*, both feet 2 pixels off the ground and the body at its highest, about 3 above *low*. The torso leans a pixel or two ahead of the hips, and the head follows by a pixel at most, or the neck opens. A tail or a scarf travels 4 or 5 pixels at its tip, up as the body drops and down as it rises; ears 1 or 2. The arms swing opposite the legs on their own side, but a sword is carried, level ahead or trailing behind, and only dips 2 or 3 pixels: swung through, it tangles with the legs and the tail. The far leg is dark in every frame.
- **1-bit** (black and white, or any two colours). A thing is one solid light mass on the dark ground, and everything inside it is cut out in the dark: eyes and mouth 2 pixels or more across, a visor, one seam. No outline of its own, no line drawing, and no checks or stray pixels on a figure, since at 1× they turn to grey and the shape goes with them. Where an arm, a shield or a leg crosses the body, leave a dark gap of 1 pixel round the nearer one. Choose the view and pose whose silhouette alone says what it is: legs apart, wings spread, the weapon held clear of the head, a spider's legs fanned with 2 pixels between them. A wall is mostly light with dark joints, a floor nearly all dark with two or three marks, so figures stand out on it; texture belongs to the walls only.
- **Four colours or fewer** (an old handheld). Parts can't differ in hue, so they differ in where they sit between dark and light, and in markings: a pale bib, a dark shell, stripes, spots. Leave the ground and sky the lightest colour with a few marks of the next, dither at most one far band, and keep the darkest for outlines, eyes and the deepest shade, so the figures hold all the contrast. Where two figures cross, a line of the lightest goes round the nearer. A hit flash swaps the values in the frame's `palette`. `"expect": {"colors": 4}` counts values, not keys.
- **Crops and other things that grow.** One row to a crop and one column to a stage, `sheet.columns` the number of stages. Every stage stands on the same patch of soil at the same place, and each is taller or fuller than the last, so a field shows its age at a glance: seeds, two leaves, a young plant, flowers or green fruit, ripe. Only the ripe stage has the crop's full colour. Withered keeps the plant's shape, bent over and in browns.
- **A figure used in a larger scene** (a battle, a map, a title) is drawn once in a frame of the scene's own recipe that no animation plays, and laid into the scene with `copy` and `from`. Nothing needs exporting and typing in again, and a redrawn figure changes everywhere it stands.
- **UI pieces.** Start from the still `rpg-interface`: every piece is drawn once, small, as a symbol, and `panel` lays it at the size a use needs. A frame is rings: ink, metal lit from the top left (light top and left, dark right and bottom), ink, then a well with a shadow under its top edge. A button bulges, with a light line on top of its face and a dark one under it; hover lights the rim, and pressed goes dark, loses the light line and moves its label down a row. A panel that stretches as a 9-slice keeps everything that must not stretch (corners, rivets, a bevel's turn) inside its margins and makes each edge and the centre the same along the way they stretch; say the margins when you deliver. A button's or an icon's states (normal, hover, pressed; full, half, empty) are frames of one recipe, and a render writes each to `frames/<frame name>.png` as well as the sheet. An icon set, UI states or a 9-slice panel's pieces take `"animations": {}`: they are stills, so the export holds no looping animation, SpriteFrames or player.
- **Water that mirrors.** `{"op": "reflect", "y": <waterline>, "color": <the water>}` after everything that stands by it; a wet street takes `"smear": 6, "wave": 1` too. Made afresh each frame it is the dearest operation there is, so a reflection of what stands still belongs in a still frame that the others `copy`.
- **A sky or a landscape that drifts, in a loop.** Each layer moves by one whole repeat of itself while the loop plays, so choose the repeat from the frames: in 64 frames a layer that repeats every 64 pixels moves 1 a frame, one that repeats every 128 moves 2. Whole pixels only, near layers fastest. Draw the pieces one repeat past each side.
- **What a large animated scene may hold**, to plan by: 72 frames of 320×180 (18 of 640×360), 2,048 operations in one list (a frame's `ops` or one layer's) and 20,000 operations in the whole project, so about 270 a frame at 72 frames. Draw what stands still once, in the first frame, and let the others take it with `copy`, one operation for a whole backdrop; draw only what moves in each frame. Still parts in front of what moves are their own frame that no animation plays, copied on top. Lamplight is a `shade` of one step over an uneven patch of the ground's own ramp, not a see-through colour.
- A mirrored part keeps its light on one side with `flipX` and a `remap` that swaps its light and dark keys: `{"op": "stamp", "symbol": "leg", "x": 20, "y": 9, "flipX": true, "remap": {"L": "D", "D": "L"}}`.
- Read pacing with `inspect <recipe> --animation <name> --every 100`: one cell per 100 ms of playback, so holds and quick steps show as they play, and `timing.entries` count the pixels each step changes (0 is a hold).
- Judge motion in playback. A still sheet can't show weight. `pixelbolt preview <recipe> --open` plays it for the user in a local studio, on this machine only.

## Pixel faults

Run `inspect --diagnostics` or set `diagnostics: true` for [MCP inspection](#mcp). Each finding gives a count, a frame and a native pixel location. Use `--grid --region x,y,w,h` to read the cells around it. The measurements are advisory. They never apply `cleanup` or change the recipe.

| Finding | What was measured | Where to look |
|---|---|---|
| `off-grid` | Three or more matching square marks establish a grid. Another cell is displaced or missing a pixel. | The affected mark’s `x`, `y`, layer offset or imported grid. |
| `mixed-size` | Visible operations use different cell sizes, or a square differs in size from the repeated grid. | `scale` on `grid`, `text`, `stamp`, `copy` or a scene placement. A uniform `sheet.scale` enlarges all cells together. |
| `uneven-steps` | A thin line misses a sample in both directions of an ideal trace, or the matching sides of an outline reveal a gap. | Line endpoints, the bone angle, a turned part or the outline. |
| `line-weight` | Extra ink widens a trace or outline locally, including a doubled elbow or knot. | Stroke width, overlapping joins and `outline` placement. |
| `soft-ramp` | At least five changing samples in a row or column progress in small colour or alpha steps. Three alpha bands alone do not qualify. | Imported samples, light falloff, opacity and the thresholds in a look. |
| `flat-ramp` | Four or more shades follow a straight RGB blend, or two neighbours in a declared ramp are nearly identical. | `palette`, `ramps` and the shades selected by `shade`. |
| `dither` | A repeated two-colour pattern breaks phase or a checker uses cells larger than one pixel. A native pattern at one phase can fill the frame. | The `dither` region, pattern origin and scale of a repeated stamp. |

## Characters

- With a script to run, draw a character [freely](#drawing-freely), above all one 40 pixels tall or more. What follows is the recipe route: rigs, angles and motion templates.
- For small figures in motion, use a `pixelforge-poses` source: bones for limbs, masses for bodies, grid parts for heads, hands and props. Start from the example nearest in build: `examples/hero.poses.json` (slim, in cloth, a scarf that trails) or `examples/knight.poses.json` (stocky, in plate, a shield held still and a sword). A part without `attach` stands at the pose `origin` plus its `at`, an offset rather than a canvas position.
- A prop or creature made of drawn parts that move, appear or swap (a chest whose lid lifts, a door, a turret) is a poses source too, and needs no bones or rig: each pose lists the parts it shows, back to front, each a `part` at an `at` offset from the pose `origin`. Leave a part out of a pose to hide it, and name another `part` to swap its drawing. A part with `flipX` mirrors its anchor as well, so its `at` names the mirrored corner: add the part's width less one to keep a top-left anchor's place. `examples/hermit-chest.poses.json` is one: a chest that lifts its lid, looks about, grows legs and walks.
- **A new character is a redesign, not a recolour.** A recoloured hero with a new head reads as a thin column. First choose three blocks that read apart in colour and value (the knight: steel helmet, gold-rimmed shield, steel legs, with red between them), then set the build: at 32 pixels a head 9 or 10 wide, a chest 6 to 8, legs about 8 long. Change bone `length` and `width`, redraw the head and props as grids, move `origin` and `rig.ground` so the soles stand a row or two above the canvas bottom, and look at the sheet after each change.
- **Angles.** 0 points right, 90 down, 180 left, 270 up. An attached part's `angle` is added to its parent's: a chest stands at 270, so an upper arm at −175 hangs straight down beside it and one at −200 reaches forward and down; a forearm's angle is added to its upper arm's.
- **Order.** A pose's `parts` are drawn in the order listed, far side first: far arm, far leg, body, near leg, head, near arm, then what covers them (a shield, a pauldron).
- **Something carried still** (a shield, a lantern, a banner) hangs from an arm left out of `rig.arms`. No template swings that arm: in a walk it only gives a little under each step, and otherwise it stays as posed while the arms in `rig.arms` swing and strike (`motions.attack.arm` counts within `rig.arms`).
- **An archer.** No template draws a bow: pose about ten frames. The bow arm comes up straight and stays; the other hand meets it, takes the arrow and draws back to the jaw over three frames, elbow high and behind; full draw is held 200 to 300 ms; the release is one frame of 40 to 60, string straight, hand open behind the ear, arrow already clear of the bow; then a small sway back. The arrow in flight is its own small sprite.
- **Many legs** (a spider, a crab, a beetle) have no template: pose them. The knee is the highest point of a leg, above the back, and a long shin comes down from it to a pointed foot; far legs go behind the body, one shade darker. In the walk each leg is half a loop from its neighbour and from the one across from it. A foot stands for six tenths of the loop, sliding back at an even speed, then lifts and swings forward; the body dips a pixel or two twice a loop.
- **A rider** has no template either. The seat is a point of the mount's body, so the rider rises, sinks and tips with it, but leans back against the tilt and follows a beat late with head, plume and cloth. The mount is four fifths of the width and the rider half the height. A gallop is 8 frames of 60 to 70 ms: hind feet land, one just after the other, push, the long stretch, fore feet land, all four gathered under the belly off the ground; the back is highest there.
- **Thick limbs** of one colour merge into a block. End a shin with a `flat` cap no wider than its boot, so it does not poke under the sole, and hang the two thighs a pixel or two apart (`at` beside `attach`), so two legs show at rest.
- A cape, plume, scarf or ponytail is `rig.tail`: bones the templates leave alone and springs carry after the body. For a cape, coat tails or a long scarf add `"sway": 5` to the walk or run: without it they hang like a board, and from 8 they flap. Leave it out for an animal's tail.
- **An idle that lives**: `{"template": "idle", "frames": 8, "duration": 120, "dip": 1, "sway": 8, "blink": {"head": "headShut"}}`. `dip` sinks the body onto its bending knees and the head follows a beat later, `sway` swings the arms late, `blink` draws another part in place of one for a frame. `act` adds one act of its own after the breathing, poses shown once, each the rest pose with these changes: `"act": [{"dip": 1, "duration": 100}, {"dip": -1, "move": {"head": [1, 0]}, "duration": 90}, {"turn": {"chest": 5}, "swap": {"head": "smile"}, "duration": 500}]`. Keep it small and in character (a guard lifts his halberd and plants it), nothing a player could take for an attack.
- **A walking stick**: draw a cane, staff, broom or halberd down to the soles in the rest pose and leave its arm out of `rig.arms`. A walk then plants it with the opposite foot and an idle leaves it standing. One that ends higher is carried.
- **Knees that point back** (a bird, a satyr, a mech): draw both legs of the rest pose bent that way by a tenth of the leg or more, and the templates walk on them as drawn.
- **A combo and a death** have no template: pose them. In a combo each hit is a wind-up held 70–110 ms, one frame of 40 with the widest trail, the contact, and a recovery that is already the next wind-up. In a death things leave one at a time: the blow (60–80 ms), a stagger held 160, the fall at an even 70, one small bounce, and a last frame of 800.
- **A hit flash** is a pose's `palette`, which recolours its frame as a recipe frame's palette does and survives every recompile: map every key but the outline to white (`"palette": {"A": "#fff", "B": "#fff", ...}`) or to its ramp's lightest key. A motion's palette (`motions.hurt.palette`) flashes every pose the motion makes, both `hurt-recoil` and `hurt-recover`; to flash one frame, author a pose named `hurt-recoil` with its own palette, which replaces the generated one (`compile --expand` writes it out to start from). A mirror keeps its pose's palette and a tween keeps one only when both its poses have the same; `"palette": {}` gives either none.
- **Laying a figure down.** An attached part's `angle` adds to its parent's, and a grid part without `angle` stays upright whatever its parent does. So first give each grid part that should turn with the body the angle that cancels its parent's standing angle, summed down the chain (the knight's head on a chest at 270: `90`; a boot under a thigh at 90 and a shin at 0: `-90`), which draws the standing pose unchanged. Then turn the root, the part without `attach` (the knight's `hips`): `-90` lays a figure facing right on its back, head to the left; `90` lays it face down, head to the right.
- **Lying on the ground.** The root still stands at `origin` plus its `at`, so move the origin until the lowest pixel is on `rig.ground`, and turn a hanging `rig.tail` along the ground. The knight on its back lowers it from `[16, 31]` to `[16, 36]`. Face down, its arms and sword hang below the body: `[16, 30]` only brings the sword inside the canvas, its point two rows under the ground, and `[16, 28]` stands that point on ground row 29 with the body held up on it. To lie it flat, turn the arms along the body (upper arms `-180`, forearms and sword `0`); then `[16, 36]` rests it on row 29, as on its back. Lying, a figure is as long as it stood tall; a pose off the canvas says how far to move its origin to bring it inside. A tween falls only between poses that give the same parts an angle: give the standing pose `hips` angle `0` and the grid angles too.
- Compile with `pixelbolt compile <source.poses.json> --out <recipe.json> --metadata <new.json>` so review tools keep the pose data.
- Assign rig roles and use the idle, walk, run, jump, attack and hurt templates as starting points. Set speed, stride, lift and frame timing for the body, and fix compile warnings (a pose off the canvas, a foot out of reach) before adding detail.
- A prop held in a hand needs a relative `angle`, such as `-45`, so it turns with the arm. `rotate` is absolute: with it, or with neither, the blade keeps one angle through the attack. `examples/hero-sword.poses.json` is the hero holding a sword. Check on the sheet which way a held prop faces: a bow's string is on the archer's side.
- In a side view, draw far limbs a ramp step darker (not the darkest step, which merges with the outline) and give paired legs the same rest angles. Near limbs stay in front for the whole cycle.
- For a four-legged animal, start from `examples/fox.poses.json`: `rig.fore` and `rig.hind` take the place of `legs`, and the templates `walk`, `trot` and `run` set the gait.
- Start any turned part (boots, hands, held weapons, a tilted head) from a draft, never from nothing: `pixelbolt compile <source.poses.json> --draft-views boot:15,345 --preview <drafts.png>` (MCP `pixel_compile` with `draftViews`) prints the turned rows to correct by eye and paste into `parts.<name>.views`.
- Review the silhouette, the difference between key poses, planted contacts, the loop join and the gait with `pixelbolt inspect <source> --motion run --speed 48`, and in a run of its own `inspect <recipe> --view parts` to name the part behind a stray pixel. Don't infer contact quality from a still sheet. More in `help workflow "Authored poses, attachments and cues"`.

## Organic motion

**A fish, shark, eel or whale from the side** needs no rig: draw it once from points and pass every one through one bend, eight frames of 90 to 110 ms. The head stays; a point `d` behind it, on a fish that is `L` long from there to the tail, takes `u = d / L` and `p = 2π(t − 0.55u)`, with `t` the frame's share of the loop. It moves down by `0.1 · L · u^1.6 · sin(p)`, so the swing grows toward the tail and runs back along the body, and toward the head by `0.12 · d · u · cos(p)²`, so the tail fin narrows as it swings past. An eel takes twice the swing and `1.1u`; a whale or dolphin moves the same way, a ray by its wings. Side fins turn on their own by 10 to 15 degrees, a beat later. Keep the eye where it is, typed. In a set, each fish gets its own body (a torpedo, a disc, a ball, a ribbon), its own fins and its own tail before its own colours.

**A head that turns in a close-up** (a cutscene, someone looking round): write the head as one drawing whose features stand at an angle round it, and let `yaw` be the only number that changes: a feature at angle `a` and height `v` is drawn at `x = middle + half * sin(a + yaw)`, `half` the head's half width at that height, and gets narrower toward the edge. Nose, eyes, brows, mouth and ear all pass through it, so every frame is the same face; the ear goes behind the hair and the far eye comes round. Turn in 6 to 8 frames, the eyes closing as it starts and opening on us, then hold. Long hair in wind is six to ten tapering locks, each a line of points moved by one wave that travels from root to tip and grows toward it, a whole number of waves in the loop; the cloak takes the same wave, slower.

1. Draw at native scale. Mark a body reference, root, first bend, middle, fork and each tip. Read `help guide "Organic motion"` for the stroke template and review controls.
2. Block the timing with one silhouette and a fixed camera. Key an intentional power stroke, recovery and pause. Let a bend arrive later at each station. Vary the second beat. Keep the root attached.
3. Review one branch per chain. Include the last centerline station before the joint. A tip can cross its joint while the stem still points up. For a full reversal check `continuationY` at the joint, then watch both tips and the stem **on the same frames**. Use `headings` to set the direction through the whole bend. For two lobes turning edge-on together, give both children the same `edgeOn` angle and opposite spreads. Keep independent swings for a loose split ribbon.
4. Compare a keyed pass with a sprung one. Keep the quieter solution if it reads more clearly. Add paint after the silhouette works. Check highlights, fork overlap and attachment points through each turn, then review the seam at quarter speed and the whole scene at game size.

## Colour variants

A team colour, a season, an enemy version, an arctic fox: the same sprite or character with some colours changed, every frame and animation kept.

- An effect in another element's colours (a frost torch, a poison nova, a shadow portal) is one call, not a patch: `compile --preset wall-torch --recolor frost --out <recipe.json>` (MCP `recolor`; Effects has the rest). For a sprite or a character:
- Work on the compiled recipe (`compile <source or --preset name> --out <recipe.json>`), not the source: a variant is a `patch` of it.
- `inspect <recipe> --palette` says which keys colour which parts, a ramp's keys together dark to light, and lists the `layers` by name.
- Everything drawn with a key: `[{"set": "palette.o", "value": "#d8e0ea"}, ...]`. Change a whole ramp together, keeping it dark to light.
- One part and not another that shares its key (the plume, not the shield's emblem in the same red): recolour that part's layer in every frame, `{"set": "frames[*].layers[plume].palette", "value": {"s": "#6a2c91", "t": "#9b59d0"}}`.
- `inspect <recipe> --beside <variant.json>,<other.json> --animation run --out <compare.png>` shows the versions in one image, each under its file name.
- Parts drawn as separate frames for a game to stack (plates over a body, an item on a tile) are judged stacked: `inspect <recipe> --stack body,body+plate,body+plate+fin --out <look.png>`, and `--under <ground.json>:<tile>` to see them on their ground.
- Name the variant in the same patch, `{"set": "name", "value": "fox-arctic"}`, so its sheet and atlas carry the name, and render each into its own folder. The patch reply says how many frames and pixels changed and which colours.

## Effects

- **Which way.** With a script to run, draw a new effect [freely](#drawing-freely) and pack its frames: hand-drawn effects won three of four blind comparisons with ones made from these tools. What follows makes a quick effect that is ready to use: a preset as it ships, in another colour, or a source tuned to the request.
- **Presets.** A preset straight to a GIF is one call: `pixelbolt gif --preset campfire --size 32x32 --scale 8 --out <new.gif> --sheet <frames.png>` compiles it, puts it on the canvas asked for, writes the GIF and the frames as a contact sheet to look at, drawn as the GIF shows them and enlarged when they are small (`inspect --region` zooms into a big frame). A GIF has no see-through pixels, so a preset's thin smoke and firelight vanish from it unless `--background <colour>` blends them onto what it will be shown over (MCP `gif.background`); compile it to a recipe instead when you will edit it or need the sheet and atlas. For a bigger file, enlarge the GIF (`--scale`, MCP `gif.scale`); for another canvas size, compile with `--size 32x32` (MCP `size`): the drawing is cut to the window holding the most of it, or given margins, never scaled, and a warning says what share a cut left out, so look at it. For fewer frames, compile with `--frames 8` (MCP `frames`): each animation keeps that many frames and plays as long as before, a loop at an even step when 8 divides its frames (an fx source warns otherwise), where lowering `frames` in the source would stop the effect early. A preset that refuses (its operations read the whole canvas) or loses too much needs the size changed in its source, where obstacles and emitters use absolute coordinates. A preset is a first draft: deliver it as it ships when it shows what was asked, or when the user named it; otherwise edit its source. Don't build a new recipe around it.
- **Another element's colours.** `--recolor frost` on `compile` or `gif --preset` (MCP `recolor`) gives a fire, spell, fluid, wave or crystal effect a theme's colours and leaves every pixel, frame and light where it was: `fire`, `frost`, `water`, `lightning`, `earth`, `wind`, `poison`, `nature`, `holy`, `arcane`, `shadow`, `blood`, `spirit`, `rose` or `ash`, one colour (`--recolor 7a3fd6`) or colours from dark to light (`24123d,7a3fd6,f0d8ff`). Greys stay grey, so smoke and stone keep their look, and what is drawn rather than generated (a torch's bracket, a portal's arch, a hero) keeps its colours; the reply's `recolored.kept` names those, and `"frost sprites"` or `"frost +<name>"` recolours them too (an `ice-crystal` in amber is `"holy +ice"`). Where grey smoke or debris should take the element's cast (a magic comet's trail), `"arcane greys"` tints the keys the reply lists under `grey`, and `"arcane +s"` one of them; do not set them by hand. A family of spells is one preset compiled once per theme, each with `--name poison-nova` so its sheet, atlas, animation and frames carry the name (over MCP, `saveAs` names the files); to find the preset, search for the thing with its colour (`presets --find "poison nova"` names `frost-nova` and the call that recolours it); repainting a preset by hand, or drawing a variant from nothing, gives a flatter effect than the one that ships. Look at the result as at any other: a theme sets the hue, not the design.
- **Fluids** (`examples/*.fluid.json`): tune `viscosity` and `yield`; the `look` decides the colours. Draw steam, fog and smoke in flat bands (`dither: 0`, two or three colours in one density layer, as `hot-stone` and `dry-ice` do): dithered, thin vapour turns into specks. Check one-shots at 1× and that they end empty, and keep the loop boundary quiet (`help workflow "Fluid effects"`).
- **A figure that crumbles, turns to dust or vanishes.** An emitter's `release` takes a finished drawing apart: `"symbols": {"body": {"recipe": "king.json", "frame": "crack-3"}, "chip": ["11.", "122", ".23"], "bit": ["12", "23"], "dot": ["1"]}` and the emitter `{"sprite": {"symbol": "body"}, "at": [0, 0], "shapes": ["chip", "bit", "dot"], "release": {"sweep": 90, "jitter": 0.08, "share": 0.07}, "start": 1, "end": 15, "angle": [60, 120], "speed": [0.2, 1.4], "gravity": [0, 0.32], "life": [6, 9]}`. `sweep` 90 starts at the top, 270 at the feet. Above 60 pixels tall use such chips, a `share` near 0.07 and little jitter: single pixels look like static. A small sprite may go pixel by pixel (no `shapes`, `share` 1), and rise as light. Stage it: a blow or a crack of light, three or four drawn frames in which grey creeps out from the cracks, the release, and a low heap with the one thing that lasts (a crown, a sword) held for a second.
- **An effect on a character** (a boss that blows up, a spell that hits, a muzzle flash). In a game the two stay separate files and the effect plays over the figure. For one animation with both, time them in a scene and compile the scene: `{"format": "pixelforge-scene", "version": 1, "name": "boss-death", "width": 128, "height": 112, "duration": 2400, "assets": {"body": "boss.json", "boom": "boom.json"}, "instances": [{"name": "body", "asset": "body", "at": [40, 40], "animation": "idle"}, {"name": "boom", "asset": "boom", "at": [16, 8], "animation": "fireball-explosion", "hidden": true, "sequence": [{"time": 600, "animation": "fireball-explosion"}, {"time": 2250, "hide": true}]}]}`, then `pixelbolt compile boss.scene.json --out <recipe.json>` (MCP `pixel_compile` with the scene as `source`). The result is an ordinary recipe with a layer for each piece, whose animation is named `play`; nothing is copied by hand.
- **Show a spell, an attack or an explosion in its place.** The file for the game stays bare, on a clear canvas. With it, unless the request rules it out, deliver the same effect staged: someone casts it, it meets a target, and it lights the ground. Judged blind, two bare spells lost all 12 votes to staged ones. The stage is a second fx source, 320×180, whose symbols are finished recipes, each drawn by a sprite emitter in this order: `{"sky": {"recipe": "sky.json"}, "ground": {"recipe": "ground.json"}, "mage": {"recipe": "mage.json", "animation": "cast"}, "golem": {"recipe": "golem.json", "animation": "hit"}, "spell": {"recipe": "spell.json", "animation": "fireball"}}`, with `{"name": "sky", "at": [0, 0], "sprite": {"symbol": "sky", "draw": true}}` and so on; a `start` delays one (the golem's `hit` begins on the frame the ball lands). Its light is `"shine": {"keys": {"W": 2, "y": 1.6, "o": 1, "r": 0.3}, "reach": 70, "light": "o", "far": ["sky"], "floor": {"sprite": "ground", "row": 158}}`: the spell's bright colours shine, the figures and the ground take its hue, the sky does not. `row` is where the feet stand; leave it out for ground seen from above. Set `residue: true` and all four `edges`. Keep the place quiet and darker than the spell (night, stone, few accents), the figures clear of the canvas's edge with the target the larger, and let the target show it was hit: thrown back, scorched, cracked.
- **Light.** A fire's light is the effect's `shine` (`help workflow "Fluid looks"`; `wall-torch` and `campfire-stones` show it): it spreads from the flame, so it moves with it, shadows what is behind a solid and lights what is near. A particle effect has the same light from its brightest colours (`help workflow "Light in an effect"`; `stone-portal` shows it), on its sprites, its smoke and a wall behind it. A character drawn in or beside a spell takes it as `"light": "<the spell's colour>"`, in their own colours. When placing a fluid effect inside a lit `pixelforge-scene`, omit `shine` (especially a `dark` overlay) and let the scene's own flickering lights illuminate the clearing instead. Never draw a see-through disc, rings or a halo round a flame or a flash for its light: a fixed shape reads as an aura, and light needs something to fall on.
- **Particle effects and spells** (`pixelforge-fx`): fix every edge warning the compile gives unless the effect lists that side in `edges`. Make gas and mist see-through, not outlined. A one-shot that vanishes ends on an empty frame: the compile warns when its last frame still draws anything (its `residue`) and names what can reach it, so end that sooner or add frames; `residue: true` is only for an effect meant to stay on screen. The compile also warns when nothing an effect draws is more than a few pixels thick and much of it is hairlines and dots, and when a sixth or more of all it draws is loose bits of 6 pixels or fewer: give it a body (filled shapes 8 pixels or more across, with an outline) and fewer, bigger pieces; `specks: true` is only for small bits laid over art that has the body (rain across a scene). For an effect round a character, give what belongs behind it a `depth`, so the game draws `<effect>-back`, the character, then `<effect>-front`. In a spell file, change only what was asked (`help workflow "Particle effects"`).
- **Full-screen overlays** (rain, snow, fog, a vignette): at 320×180 or 640×360 the overlay is one fx source or one recipe, never pieces side by side with a seam. Its frames share the 4,194,304 pixels (72 of 320×180, 18 of 640×360), so for a longer loop use fewer frames held longer, or `sequence` to repeat it as video frames; over a still backdrop in a scene it gets one frame fewer (Limits). Keep a looping emitter's `life` within the loop's frames, or spawn over the full height with a short life: a particle that outlives the loop is drawn once per cycle, in columns. In a scene, `scene --out` exports the overlay animated for both engines: `scene.tscn` plays it on an `AnimatedSprite2D` over the backdrop's plane, and `scene.tmx` as a tile animation. Keep it still in the scene (no `trajectory`, `sequence` or attachment), or it is baked into a plane as it is at the start.
- **Rigid bodies** (`pixelforge-bodies`; `presets --find bodies`, `help workflow "Rigid bodies"`): balls, boxes and polygons that roll, stack, bounce and break, with `joints` (hinges, a ragdoll), `ropes` (a bridge, a wrecking ball) and `cloths` (a flag or a banner that waves in a loop, a cape). What hangs and swings (a lantern on a chain, a sign, a pendulum) is a body on a rope or a hinge, drawn from a `symbol` that turns with it: change `lantern`, don't turn a drawing by hand. A flag's or banner's design is its `mask` drawn with a character for each colour (`banner`). Start from the preset nearest in kind and change it: `crate-topple` is a ball thrown into a pyramid of crates, which knocks the upper ones off. Plan a knock-down as a stack or a wall of blocks about as wide as they are tall. A row of thin pieces standing on the floor (bowling pins) does not fall cleanly when a ball rolls into it, whatever the ball's size, weight, speed or bounce, the grip, the gravity or the spacing: the pieces are shoved along upright, lean on each other and stand up again, and fall only where a wall stops them. With an edge in `walls` a body rebounds from it; left out, bodies leave the picture there. Standing pieces are `asleep` until struck. Tune by looking a few frames at a time, `inspect <recipe> --step 5`, changing one number between looks. `subpixels` draws the bodies finer on a canvas that many times larger. For a video, `sequence <source> --out <new folder> --fps 30 --size vertical` draws them at the video's own pixels, so a character that swings or tumbles keeps its face; a ball's `symbol` stays upright unless the body `rolls`.
- **Waves and crystals:** keep a portal's rims in an overlay and use particle rings for one-shot impacts; draw a crystal's rock as the source's underlay and its front lip as the overlay (`help workflow "Crystal growth"`).
- **Falling sand:** `base: "sandbox"` gives the starter materials, and `pieces: "tumble"` lets loose pieces topple (`help workflow "Falling sand"`). The table's background is dark and opaque: a sprite sets `"background": "transparent"`. A starter material named again replaces the table's whole, so one given new colours repeats its `state` and the rest.

## New effects

With a script to run, draw a new effect [freely](#drawing-freely) instead. This is the recipe route.

Anything animated that no preset covers (a ground slam, a stun, a thing that breaks, and as much a pickup, a status icon, a piece of UI that moves, a prop or weather) is built from the shipped effects, not from nothing. Each of those was reviewed frame by frame, and what is taken whole keeps that. It is finished when it holds up beside them, not when it compiles, so every look at a draft is the look of step 7.

1. **Write the beats**: three to five, in time, each one thing drawn. *A flash at the feet (frames 0–3); a column of light stands and thins (1–11); stars rise and fade (8–19); empty on the last frame.* One strong shape opens for a frame or two, then the main action, then a settle longer than the opening. A loop has a pulse too: once a round something swells, sweeps or flashes. Write beside each how large its thing is drawn, so that the fullest frame fills a fifth of the canvas (step 6).
2. **Find what draws each beat.** `pixelbolt presets --find shards` lists the presets a word names and, under `parts`, the piece of a shipped effect that draws it, with what to copy; `help craft "Effect parts"` is the whole list. Search for the thing drawn, a word at a time (`ring`, `dome`, `puff`, `glow`), not for the request's name.
3. **Play a shipped effect inside yours** when a beat is one whole. Compile it in your colours, `pixelbolt compile --preset ice-spells --animation impact --recolor fire --out hit.json`; name it as a symbol, `"hit": { "recipe": "hit.json", "animation": "impact" }`; and draw it with an emitter, `{ "sprite": { "symbol": "hit", "draw": true }, "at": [16, 4], "start": 6 }`. `at` is its top-left corner, which may lie off the canvas, and it plays from its first frame on frame 6, pixel for pixel: over the shape layers and under the particles, or with `behind: true` under the layers too. Your effect's `duration` sets its pace.
4. **Copy a piece** when a beat is part of an effect. `pixelbolt presets ice-spells:impact --out <source.json>` saves one effect of a set as a small source (MCP: `pixel_help` with `topic: "preset"` and `name: "ice-spells:impact"`). Paste its emitters or layers into yours with the `looks`, `symbols` and palette keys they name, then move them (`at`, an emitter's `ring` or `area`), time them (a layer's `frames: [first, end]`, where `end` is the frame after its last; an emitter's `start`) and recolour them in the palette. Keep what makes the piece read: sprites drawn for eight directions with `face`, thrown `outward` from a `ring`; a look's `thresholds` and `outline`; `cleanup`.
5. **Draw what is left** as shape layers and sprites: `pixelbolt help fx effects.layers` and `pixelbolt help fx effects.emitters` say what every field is, and an effect holds 32 layers and 16 emitters at most. A shipped effect has these, and a draft lacks them:
   - **A body.** The main thing in every beat is a filled shape 8 pixels or more across with a light side, a dark side and an outline: a `burst`, a `ring` with `width`, a `stream`, an `aura`, `blob` particles that merge, a drawn sprite. A line one pixel wide (a ripple's outline, a crack, a streak) or a dot is an accent on a body, never the effect.
   - **Things big enough to read.** What the effect is about (a star, a drop, a rock, a plus sign) is a sprite 7 to 11 pixels across, filled, with a dark edge and a highlight, in two or three sizes. Bits of 1 to 3 pixels only trail behind those. Fewer and bigger beats many and small.
   - **One place to look.** A glow, a ring or a body stays through the main action, and the small things come from it or circle it.
   - **A clean end.** Sprites shrink through smaller symbols with `play`; `dissolve` turns small sprites to noise. A one-shot's last frame is empty, and a `life` never outlasts the effect.
   - **Contrast.** One colour ramp from dark to light, one accent at most, each part two steps of it from what it lies on and from a dark scene. A thing dark or see-through by nature (a shade, smoke, a vignette) keeps its colour, in one or two flat levels: a smooth fade, a blur or `dither` is mud there, and a line round it that the request does not name is in the way.
   - **Pace.** The opening frames are short and the settle long; every frame at one duration reads as a blur.

   How the common things are drawn:
   - **A thing that changes where it is** (a crack that opens, a splash crown and then its ripple, a sign that pops in and shrinks away): one emitter with `burst: 1` and `speed: 0` whose `shapes` is one sequence of drawn symbols, a frame each with `play: "once"` or spread over its `life`, their centre at its `at` (a `sprite` emitter's `at` is the corner). A list of names is one sequence; a list of lists is several, one picked for each particle.
   - **A thing that circles a point**: an emitter whose `path` rounds an ellipse, with `rate: 1` and `life: 1`, draws one sprite a frame where the path is then. Split the round into a back emitter and a front one, the back listed first with a smaller symbol.
   - **An explosion**: a `blast` layer with `fire-explosion`'s look. A `burst` is a flat ball.
   - **A ring or a glow lying on the ground**: a `ring` laid flat by `squash` is `width` times the squash thick at its front and back, so `width` 3 at `squash` 0.35 is a dashed hairline; give it 8 or more. A glow is a `burst` layer with `squash` and `noise: 0`, in a look whose first threshold is near 0.1.
   - **Things that rise in turn** (hearts, notes, signs): an emitter with a `rate` below 1 (0.125 is one every 8 frames, evenly), or one with `burst: 1` and its own `start` for each, sent up by `angle: 270` with a `sway`, whose `shapes` sequence grows through drawn sizes over the `life` and shrinks away at its end.
   - **Things thrown**: `speed` is pixels a frame and `gravity` is added to it each frame, so a particle travels about `speed` times `life` pixels. Throw them `outward` from a `ring`, not at `angle: [0, 360]` from one point.
   - **A thing that turns, sweeps, fills or points** (a fan, spokes, a clock hand, a needle, a radar, a cooldown wipe, a cone of light): a `sector` layer, a wedge between two angles (`arc`) that keys open or shut, turns by `spin`, and is a bar with `width`. The set `dials` has each: `presets --find fan`.
   - **A light that pulses or wanders** (a firefly, an orb, a wisp, a lamp): a `burst` layer with `noise: 0` whose `radius` and `power` are 2 to 8 keys spread over its frames, moved by a `path` that ends where it starts in a loop: a bright core over a wider, see-through glow.
   - **Many small things** (snow, hail, rain, fireflies, bubbles, glyphs, flies): few and drawn, not hundreds of dots. Sprites of 5 to 9 pixels with a core and an edge, in two or three sizes: the near ones larger, brighter and faster, the far ones smaller and dimmer. Specks read as noise at any count, and so do drawn things with nothing to belong to (judges marked such rows 4.6 of 10 against 6.7). So one of them leads: near, twice the others' size or more, in view through the whole action. What the request says they land on or come out of (hard ground, a pond, a mouth) is drawn too, lit and shaded, no deeper than a fifth of the frame; no ground, base, backdrop or line joining them that it does not name, least of all under an effect laid over the game's own art (a status over a character, rain over a screen). A streak is for the fast ones, no longer than the piece.
   - **A jet of gas going sideways** (a flamethrower, a blast of steam, a gun's smoke): a `pixelforge-fluid` source, not particles. A `wind` along it; a thin emitter at the mouth with a fast `velocity` the same way; a second, wider one a little further out with `expand` and `noise`, so the cone widens; `buoyancy` near 0. Keep it calm (`vorticity` under 0.7, an emitter's `noise` under 1.5, no `dither`: past those it is a ragged, speckled blob), and give a flame's `temperature` look four or five colours from a dark rim to a near-white core. Start from `presets cannon-smoke --out <source.json>`, and end the canvas well past where the gas fades: gas that reaches an edge is cut off there.
   - **Smoke, dust and steam**: a `blast` with `cool: 0`, in three tones (`help workflow Explosions`); a slow `drift` upward makes it rise. Dust kicked along the ground: `dust-puff`. Small `blob` puffs and one-sprite puffs read as rocks.
6. **Size it for where it is seen**: beside the shipped effects, at one scale. Theirs are 48 to 96 pixels a side, most draw 500 pixels or more in their fullest frame, and the body of most is 12 to 40 pixels thick. A subject that sounds small (a sign over a head, a wisp, a spark) is drawn as large as those: the main thing 24 pixels or more on its longer side, on a canvas of 64, and what goes with it (rays, a glow, a trail, a ring) reaching most of the way to the edges. A size the request names is the request's, and the drawing fills it as a shipped one fills its own: their fullest frame covers 8% to 48% of the canvas, a fifth in the middle. A key on a canvas of 32 is 14 pixels long, with a glint and a shadow, not 5 pixels in an empty square. The request's *small*, *tiny*, *faint* or *fine* describes the thing in its scene, not the drawing, and nobody who sees the drawing has the request: a tiny light is a core of 2 to 4 pixels inside a glow of 9 or more.
7. **Look at every draft beside the shipped ones.** It will be judged in a row with them by someone who is not told which is new, so look at it that way from the first draft on: `pixelbolt inspect <recipe.json> --beside shipped --out <look.png>` (over MCP, `beside: ["shipped"]`). The image is every frame of yours above a row each of the two shipped effects nearest it in colour, shape and how it plays, at one scale (a canvas smaller than theirs is shown larger, and judged at theirs), on a dark ground: most effects play over a scene darker than they are (`--background` gives another). They need not be of your subject: they are the size, weight and finish yours is held to. Others of its kind go in their place by name (`--beside coin-sparkle,holy-spells:impact`; `presets --find` lists them). Give each draft its own files (`v1.json` and `v1.look.png`, then `v2`): a name used again is refused, and the file there is then the draft before.

   The reply gives each row in numbers, and its `look` line says what each is. Where yours is the small, thin, brief, scattered, faint or dim one, the reply says so under `weak`, with what clears it: change that first (steps 5 and 6). A `weak` in any reply, a `render`'s or a plain `inspect`'s too, is cleared before anything is delivered. Under `edges` it says where yours draws along the canvas's top, left or right edge: cut off there, unless it is a beam or a jet meant to leave by that side. Then look at the image as that stranger would, and mark each out of 10 for: shapes that read at this size (not specks, hairlines or noise); each thing told for what it is by its shape alone (smoke drawn as one grey lump is a rock); beats (a start, a main action and a settle, or a loop with a pulse); colour (a ramp with contrast, no mud); finish (nothing cut off, a clean end). After each look write down one sentence, "The weakest part of my row is ..." (the part that stranger would point at first), and make the next draft fix that part; a beat that will not come right is replaced by the shipped effect nearest to it, played inside yours (step 3). Write three words too, what that stranger would call your row, and change the drawing until they are the request's subject. Make eight drafts or more this way (the shipped ones each took more): the look counts them, and its `weak` stays until the eighth, each time with a question about four of your frames enlarged. Deliver, with those sentences and words, when yours is not the weakest row there, or when you can no longer name such a part, and the request, read again beside the frames, is all there, with nothing added where the game's own art goes. Fix every warning the compile gives before the last look.

Then render and deliver it as any recipe (the skill's steps 4 to 7).

## Effect parts

Pieces of shipped effects that each draw one thing well, to build [a new effect](#new-effects) from. `pixelbolt presets ice-spells:impact --out <source.json>` saves the effect that holds a piece (a preset of one effect goes by its name alone), and `pixelbolt presets --find <word>` finds the pieces a word names.

| To draw | In | What to take, and what makes it read |
|---|---|---|
| a hit flash | `slash-hit` | the `star` layer over frames 1 to 6 and the `ring` after it, in the look `flash`: one strong shape at once, worn down by `power` and `width`, never dithered away. |
| a crescent slash | `slash-hit` | the `slash` layer in the look `steel`: a crescent revealed along its `arc`, leaning by `tilt` and `squash`. |
| a shockwave on the ground | `fire-explosion` | the `ring` layer in the look `shock`, laid on the ground by `squash`: its `width` ends at 4 and `noise` breaks it up, so it never thins to a bare outline. |
| a fireball that cools to smoke | `fire-explosion` | the `blast` layer in the look `fire`: puffs that swell, fly out and cool, each at its own time. The look has three smokes, then dark red to white from 0.2 up; a `star` is its flash, and `embers` fly out past it. |
| smoke after a fire | `fire-spells:impact` | emitter `smoke`: `blob` particles in the look `smoke` that rise, merge into one lit cloud and break into shrinking puffs. Its look comes after the fire's, so it swallows the dying fire. |
| flying shards | `ice-spells:impact` | emitters `shards` and `shards-low` with their symbols (`shard-*`, `chip-*`, `bit-*`): sprites drawn for eight directions and thrown `outward` from a `ring` with `face`, so each points the way it flies. |
| a block that cracks and shatters | `ice-shatter` | emitter `block` shows the drawing and then `block-cracked`; a `star` flashes; `shards-left`, `shards-right` and `shards-side` throw sprites in eight directions with `face` and a `kick`, landing with `bounce` and `rest`. |
| rocks that tumble and bounce | `meteor` | the emitter with `spin`: symbols `chip` and `chip-big` that turn as they fly, fall under `gravity` and `bounce` on a `floor`. |
| sparks that fall and bounce | `effects:sparks` | both emitters: bright symbols with a `trail`, thrown up and out, that fall, `bounce` on the `floor` and go out. Accents under a flash, a glow or a body that stays, not an effect alone: as shipped they fill under 2% of the canvas. |
| a dome that swells and pops | `lava-bubble` | the `burst` layers in the look `lava` cut by `floor` (the dome), a `star` where it pops, emitters `drop-left` to `drop-small` whose drops fall back and `rest`, and a `ring` in `ripple` laid flat. |
| a pool on the ground that bubbles | `toxic-pool` | the squashed `burst` layers in the looks `rim` and `body`, `stream` wisps in `fume`, and emitters `bubble-a` to `bubble-h`: symbols that swell and pop through `play`, timed so the loop closes. |
| a puff of dust along the ground | `dust-puff` | its `burst` layers in the look `dust` (two flat bands, `lit`, `shade`, an `outline`), each cut by `floor` and slid along the ground by `drift` while its `radius` keys swell and shrink: lobes, not particles. |
| a puffy cloud | `smoke-puff` | a fluid source, built on whole: its `look` of flat bands (`dither: 0`) with an `outline` and its five emitters set close together make one silhouette that swells, breaks into lobes and is gone. |
| see-through gas or mist | `poison-spells:area` | emitters `cloud-left` and `cloud-right`: `blob` particles in the look `gas`, whose colours carry alpha and no outline, so the cloud reads as vapour and not as rock. |
| a column of light on a magic circle | `healing-circle` | the `glyph` layer laid on the ground by `squash`, the `beam` standing on its centre with the same squash, and a sparkle emitter with `behind` for the far half. The floor's look is listed before the pillar's. |
| a level-up column with rising stars | `level-up` | the `beam` layers in the looks `glow` and `core` on squashed `ring` layers, then emitters `arrows`, `stars-left` and `stars-right` rising as the column thins. `depth` puts half of it behind the hero. |
| an effect in front of and behind a character | `holy-spells:buff` | emitters with `depth`: the effect compiles to a back and a front animation for the game to draw either side of its character, with a `stand-in` sprite to review it on. |
| a glow hugging a sprite | `hero-magic:aura` | the `aura` layer round the symbol `hero`: a banded glow that hugs the drawing and licks upward, in a loop. |
| a sprite that breaks up into its pixels | `hero-magic:teleport` | the emitter with `sprite` and `release`: every pixel of the drawing leaves once, swept over the frames, changing colour through `tint`. Played backwards, a sprite forms out of pixels. |
| twinkles thrown from a point | `coin-sparkle` | emitters `thrown` and `between`: twinkle symbols (`tw-*`) that grow and shrink through `play`, thrown `outward` from a `ring` with a `kick` upward; `glitter` fills the ring after them. |
| motes that float up | `effects:embers` | its emitter with `sway`: small symbols that rise in a wobble and thin out, in a seamless loop. Accents under a flash, a glow or a body that stays, not an effect alone: as shipped they fill under 2% of the canvas. |
| drifting leaves | `effects:leaves` | its emitter with `sway`: symbols that drift down in a wobble, in colour variants through `remaps`. Drawn small as shipped (under 2% of the canvas): give them symbols 7 to 11 pixels across. |
| motes that gather before a burst | `teleport-in` | emitter `gather`: motes on a `ring` pulled in by `attract` before the flash, then `rays` and `scatter` thrown out after it. |
| things circling a centre | `vortex` | the emitter with `attract` and its `swirl`: motes spawned on a `ring` that turn about the centre as they are drawn in, each with a `trail`. |
| a bubble shield | `shield` | the `ring` layer in the look `bubble`, whose rim boils, and the `slash` highlight in `shine`, in a loop. |
| a lightning bolt from the sky | `lightning-strike` | the `bolt` layer from the top edge to the ground, re-rolled as it flickers, a `star` where it lands and a scorch `ring` laid flat by `squash`. `edges` lists the top. |
| an electric arc between two points | `electric-arc` | the `bolt` layers between the prongs, re-rolled as they flicker, with a `star` at each end. |
| spikes rising from the ground | `ice-spells:area` | the `star` layers cut by `floor`: each a tall spike that grows from the ground line in turn, on a frost `ring` laid flat by `squash`. |
| a ring of things that rise as a wave passes | `frost-nova` | emitters `crown-far` and `crown-near`: symbols that grow through `play` on a squashed `ring`, each standing on its own `ground`, the far half listed first so the near half overlaps it. |
| a jet of water with a crown of drops | `water:geyser` | the `stream` layer, a tapered body along a curve, and emitters `crown` and `spray`: `blob` drops that merge with it and fall back to the `floor`. |
| flames licking up | `fire-spells:buff` | the `aura` layer cut by `floor` with `stream` tongues over it and emitter `embers` rising: a fire that loops. |
| a projectile in eight directions | `fire-spells:projectile` | the effect whole, with its `turn`: one drawing compiled for eight directions by turning its geometry, each a seamless loop. |
| a fluid simulation inside a particle effect | `fluid-blast` | symbol `blast` names a fluid source as its `recipe` with an `animation`, and an emitter with `sprite` and `draw` plays it under the `star` and `ring` layers and the embers. |
| sprites circling a flat ring, bigger in front | `stun-stars` | one star's emitters (`star1-back` to `star1-front`): each walks its stretch of the ellipse along a `path` with `rate: 1` and `life: 1`, in the size of symbol for that depth. The back ones are listed first, so the front ones draw over them. |
| a ring drawn by what circles it | `stun-stars` | the three `trail` layers in the look `ring-trail`, whose `points` are a star's place in each frame: a whole ellipse, brightest behind each star, where a thin squashed ring layer breaks into dashes. |
| chunky five-point stars | `stun-stars` | symbols `star-big`, `star-mid` and `star-small` (11, 9 and 7 pixels): outlined and lit from the upper left, the small one dimmer for what is behind. `glint-11` to `glint-3` are the glint that crosses one. |
| cracks that open along the ground | `ground-slam` | emitters `crack-left` and `crack-right`: each plays `crack-left-1` to `crack-left-5` once through `play`, a jagged crack with a dark core and a lit lip that opens, holds and closes. A bolt layer is too thin for one. |
| rocks that turn in the air, land and puff | `ground-slam` | emitters `rocks-big`, `rocks` and `rocks-small` with the `rock-*` symbols, eight lit turns in a loop so the light stays on top, and a child such as `rocks-big-puff`: a `blob` of dust where each comes to `rest`. |
| dust rolling out along the ground from a hit | `ground-slam` | the `burst` layers in the look `dust`: a heap in the middle and three lobes a side that `drift` outward, swell and shrink away by `radius` and `power`, outlined and lit from above, cut flat by `floor`. |
| a raindrop that lands, splashes and ripples | `rain-splash` | emitters `drop-c`, `splash-c` and `spray-c`: a streak falls for three frames, then one child plays `crown-mid`, `crown-mid-low` and the `ripple-mid-*` rings, one a frame, and another throws each `droplet` to arc and land. |
| a ripple ring on water | `rain-splash` | the `ripple-big-*` symbols (or `ripple-mid-*`, `ripple-small-*`), one a frame from an emitter that stays put (`speed: 0`, `play: "once"`): a ring 2 pixels thick with a highlight, which widens and fades without breaking into dots. |
| a puddle with a wet shine | `rain-splash` | the `burst` layers in the looks `puddle` and `puddle-shine` and the `slash` and `beam` glints in `puddle-glint`: a still, outlined pool for other things to land in, sized by `radius` and `squash`. |
| a glow on the ground that pulses | `regen-aura` | the `burst` layer in the look `ground-glow`, laid flat by `squash`, with `noise: 0` for clean bands: `radius` and `power` end where they start, and the brightest band shows only on the pulse. |
| plus signs that rise and shrink away | `regen-aura` | symbols `plus-9` to `plus-3` and an emitter such as `plus-left`: one sprite sent up (`angle: 270`) through a `shapes` sequence, with `play: "life"`, that pops in small, holds the big symbol and shrinks. |
| small bits left behind by a moving sprite | `regen-aura` | a child emitter such as `plus-left-motes`: `from` its parent, `when: "life"`, a low `rate` and a short `life`, so motes are shed along the way. |
| a pie that wipes a square slot | `dials:cooldown` | the `sector` layers in the looks `shade` and `hand`: `arc` keyed from a whole turn to nothing closes the pie clockwise, `box` cuts it to the slot, an `outline` keeps the dark see-through fill in view, and `width` makes the hand. |
| a needle that swings on a dial | `dials:gauge` | the `sector` in the look `needle`: two degrees of `arc` with a `width`, swung by `spin` keys that end where they start. The zones are sectors with `inner`, and the ticks one with `repeat`, cut by `floor`. |
| a radar sweep with a fading wake | `dials:radar` | the `sector` in the look `sweep`: `spin: 360` turns it once a loop, and `tail` dims it back from its leading edge through three bands. `burst` blips flare by `power` keys as it passes. |
| fan blades that turn | `dials:fan` | the `sector` in the look `blade`: `repeat: 4` and `spin: 90` turn four blades a quarter round, so the loop closes; `tail` and three `thresholds` give each a dark trailing edge and a light leading one. |
| a cone of light that swings | `dials:spotlight` | the `sector` in the look `cone`: `fade` and `soft` dim it toward its end and its sides, in two see-through bands; `spin` keys swing it, and a squashed `burst` in `pool` follows by `drift` where it lands. |

## Tiles and scenes

- **Tiles:** review `--view tile` (a 3×3 repeat) and set `wrap` on frames whose drawing crosses the edges. An autotile `terrain` compiles into 47 blob, 16 cardinal or 16 corner (dual-grid) tiles with `pixelbolt autotile <template.json> --out <recipe.json>`; check its test map and seam warnings. Tiles you draw by hand say which neighbours each is for, `"tile": {"mask": 23}`, or Godot and Tiled get no terrain to paint with. A side-view set takes `slopes`, and tilemap legends take `rules`, `weights` and variants (`help workflow "Autotile templates"`). For a picture of a level of your own, give the template `"preview": {"background": "#8fd3ff", "rows": ["....", "./#\\", "####"]}` (`#` terrain, `.` nothing, the set's slope characters) and `--preview <new.png>` draws that map in place of the test map, as large as a still may be (Limits).
- **One material over another** (snow over rock, grass over dirt, sand beside water): a `layers` set, bottom layer first. It makes each material's plain tile and every tile where they meet, 16 in all for two layers, with a Godot TileSet and a Tiled tileset that have a terrain per layer. To start from: `{"format": "pixelforge-autotile", "version": 1, "name": "snow", "tile": 16, "palette": {"r": "#6b7280", "R": "#565d6b", "w": "#f4f8ff", "b": "#c5d8f0", "B": "#9db8dc"}, "frame": "snow-{corners}", "layers": [{"name": "rock", "key": "r", "terrain": {"seed": 3, "fill": {"color": "r", "speckle": [{"color": "R", "amount": 0.18, "size": 4}]}}}, {"name": "snow", "key": "s", "terrain": {"seed": 7, "fill": {"color": "w", "speckle": [{"color": "b", "amount": 0.06, "size": 3}]}, "edges": {"all": {"depth": 2, "jitter": 1, "size": 5, "bands": ["B", "b"]}}, "round": 3, "inner": 2}}]}`. An upper layer's `edges` are drawn where it ends over the layer below, `bands` from the rim inward. `"preview": {"rows": ["rrrrrr", "rrssrr", "rssssr", "rrrrrr"]}` draws a map of your own with `--preview`, a layer's key in each cell, and the compile reply's `tilemap` has the legend a scene needs. A single `terrain`, as in `examples/meadow.autotile.json`, is one material that is clear outside itself, for a map that draws something else on a layer beneath (`preview.background` stands in for it on the test map).
- **Animated tiles** (water that shimmers, lava, a conveyor): one terrain whose `variants` are the frames, each a `palette` that moves the highlight on and a `duration`, with `"animation": "pond-{mask}"` and `{variant}` in `frame`: `"variants": [{"name": "a", "palette": {"h": "#8fd0ee"}, "duration": 180}, {"name": "b", "palette": {"i": "#8fd0ee"}, "duration": 180}]`. Every tile then plays them, as an animated tile in the Godot TileSet and in Tiled; without `animation` the variants are scattered at random and never change. A `layers` set does not animate, so a pond in grass is the animated water painted on a layer of its own over a plain grass layer.
- **A top-down village or map** (seen from above and in front, as most role-playing games are). Whatever faces the player is upright, whatever faces up is seen from above. A house is mostly roof: half its height or more, wider than the walls, its ridge level, a gable or a porch over the door to break the eave, and under it a short wall with a door about 24 pixels high for a 16-pixel tile. A tree is a crown of overlapping lobes, dark below and light at the upper left, on a short trunk. A cliff shows its rock only on the side toward us, two tiles high: grass hangs ragged over its top edge, the rock is a step darker just under it, and tufts stand at its foot. Water shows its earth bank only along the far shore. Keep the ground quiet, one marked tile among several plain ones, with rounded and slightly uneven path edges, and lead the paths to doors, bridges and stairs. Everything that stands gets a `shade` on the ground at its foot and a `ground` row, in a layer with `sort: "ground"`. Bend rivers and paths now and then and let trees overlap in groups: a straight strip looks like a test map.
- **A room from above** (a kitchen, a shop, a bedroom) uses the same view as the village. The back wall is upright and takes about a third of the height, with paper, a window and shelves on it. The side and front walls are only a thin edge, with a gap for the door. What stands against the back wall shows its whole front and a strip of its top; a table shows mostly its top, and its front edge and legs below. A chair beside the table is seen from the side, its seat and back as thick as the rest, and one in front shows its back. The floor is quiet: long boards in two close tones with thin seams. Give each large thing one clear colour of its own that the floor lacks. Sunlight is a slanted patch on the floor in the window's shape, bars included, a ramp step lighter; it lights whatever it crosses, and everything else drops a short shadow away from it. Small used things (a towel over a door, notes on the fridge, a bowl by the wall) make it lived in. Leave a walkable way from the door to each thing a player uses.
- **A parallax background:** a scene whose placements each have `parallax` (how far it moves for each pixel the camera does: 0.25 for mountains, 0.5 for trees, 1 for the ground) and the far ones `haze` (0–1, toward `"haze": {"color": "#cfe6f5"}` on the scene), with a `camera` keyed over time to look at it scrolled: `"camera": [{"time": 0, "at": [0, 0]}, {"time": 1000, "at": [80, 0]}]`, then `scene <scene.json> --image <start.png>` and `scene <scene.json> --time 1000 --image <end.png>`. Draw each layer wider than the view by what it scrolls. `scene <scene.json> --out <new folder>` writes `scene.tscn` for Godot (a Camera2D and a Parallax2D for each plane, with `planes/*.png`) and `scene.tmx` for Tiled.
- **A scene from pieces:** a `pixelforge-scene` places recipes as `instances` and `pixelbolt scene <scene.json> --image <view.png> --scale 4` draws it (`--out <new folder>` exports it; MCP `pixel_scene`), and `pixelbolt gif <scene.json> --out <new.gif> --scale 4` (MCP `pixel_scene` with `gif`) writes the whole scene as one looping GIF, through its `duration` once; `--background <colour>` blends a see-through scene onto a colour (MCP `gif.background`) and `--sheet <frames.png>` writes its frames as the GIF shows them. To start from: `{"format": "pixelforge-scene", "version": 1, "name": "camp", "width": 96, "height": 64, "background": "#0b1020", "assets": {"grass": "meadow.json", "fire": "campfire.json", "spirit": {"recipe": "spirit.json", "normal": "spirit-normal.json"}}, "instances": [{"name": "floor", "asset": "grass", "at": [0, 32], "tilemap": {"tile": [16, 16], "rows": ["gggggg", "gggggg"], "outside": "match", "legend": {"g": {"frames": ["meadow-{mask}-a", "meadow-{mask}-b"], "autotile": "blob"}}}}, {"name": "fire", "asset": "fire", "at": [56, 14], "animation": "campfire", "lit": false}, {"name": "spirit", "asset": "spirit", "at": [34, 34], "animation": "idle"}], "lighting": {"ambient": 0.3, "scope": "all", "lights": [{"at": [68, 50], "height": 14, "radius": 60, "color": "#ffb05a"}]}}`. Assets are compiled recipes or source files (`.fluid.json`, `.fx.json`, `.poses.json`, `.autotile.json`, `.stack.json`, etc., resolved and compiled by the CLI and MCP; `{recipe, normal}` also takes a `.normals.json` or inline `pixelforge-normals` pass); a tile set's compile reply gives the `tilemap` to paste, its cell size and `legend` with `#` for the terrain (a set with `slopes` adds a character per slope and sample `rows`), and `outside: "match"` runs the floor on past the map's edge instead of rounding it off there. `scope: "all"` lights assets that have no normal pass too, so a night darkens the ground, `dither: 0.5–1` softens band rings without adding colours (useful for staying under GIF's 256-colour limit), and `lit: false` leaves a fire or a lamp its own colours.
- **Scenes:** put things that stand on the ground in one layer or group with `sort: "ground"`, and give scene placements `anchor: "frame"`. Use `lift` for jumps, `shadow: true` with a light or a `sun`, `haze` for far planes, `box` and `layout: "iso"` for isometric art (`help craft "Isometric"`), and a `camera` with `parallax` to pan. Inspect a 2–4× `region` where different things meet, and check who covers whom with `pixel_scene` `view: "depth"` and `guides` (`help workflow "Depth and perspective"`, `help workflow "Scene and tile review"`).
- **Lit scenes:** derive normal passes with a `pixelforge-normals` source rather than painting them, light the result from both sides, and tell the user Godot and Unity read +Y up (`help workflow "Aligned material passes"`).

## Isometric

For a prop, a building or a turning vehicle, use a [sprite stack](agent-guide.md#sprite-stacks) with `projection: "iso"`, and start from the nearest preset: `iso-crate`, `iso-barrel`, `iso-pine`, `iso-cottage`, `iso-tower`, `iso-wall`, or `copper-rally` for a vehicle. For something that moves, a part on a socket and an animation baked at every heading (`help guide "Parts and animations"`), start from `iso-windmill`, `iso-chest`, `iso-cannon`, or `iso-villager` for a character that walks in eight directions.

- **On a map, model at the map's pixel size.** `"cell": 1` makes sixteen slice cells one 32×16 tile and a slice one pixel high (`help guide "On a map's grid"`). Decide the size in tiles first: a crate is about half a tile, a door six cells wide and ten high, a cottage two tiles long. A piece meant to join its neighbours (a wall, a fence, a bridge) fills its tile from edge to edge.
- **Place by cell, not by pixel.** Give the ground map a name and stand each thing `"on"` it at a `"cell"`; `heights` on the map raises terraces and what stands on them (`help workflow "Tilemaps"`). Placed `on` a cell a building is drawn with the cells under it, so a sorted ground never covers its near half as it does one placed by `at`. `examples/iso-hamlet.scene.json` is the scene to start from.

- **Form comes from `ramps`.** Draw each material in one key from the middle of a ramp and declare the ramps: the roof of every cell then draws a key lighter and the sides turned from the light a key darker (`help guide "Light and shade"`). A stack without ramps is a flat silhouette unless every slice is shaded by hand.
- **Draw the shape, then the marks.** Slices give the silhouette. A second key from the same ramp gives planks, courses of stone or tiles. `paint` gives what sits on a side: a door, a window, lettering, a wheel hub, at depth zero.
- **Round things** come from a whole-number rule per slice (a cell is in when `x² + y²` is under a limit), wider in the middle slices for a barrel and narrower by the slice for a tree.
- **Look from three headings:** side-on, a grazing angle and end-on. A thin feature should narrow with its face and disappear at the edge, and each heading should hold a lit tone, a tone as drawn and a shaded one.

Start from `examples/iso-tiles.json` (the tile set) and `examples/iso-glade.scene.json` (the scene that lays it out), and change them: `pixelbolt presets iso-glade --out <new.scene.json>` and `presets iso-tiles --out iso-tiles.json` save both to edit.

- **Frames:** one canvas for the whole set, 32×64 on a `tile: [32, 16]` grid, each frame's cell in its last 16 rows. A ground tile is the cell's diamond 10 pixels up, over 10 pixels of earth. Draw one base tile and start the others `from` it, with every detail inside the diamond, so nothing crosses a seam or hangs off the map's edge.
- **Proportions first:** set heights against each other before any detail. In the example a wall block is 12 pixels high, a step 6, a sapling 29 and a pine 48, and stone is an accent on the grass, not the ground.
- **Drawing:** `box` operations of one footprint drawn over each other, each with a smaller `h`, leave exact 2:1 lines (a dark foot, a cap, mortar). Terrain that joins its neighbours has no outline; a prop that stands alone has one in a dark tone of its own material.
- **Layers:** the ground map, then a map of shadow ellipses with `shade: -1` (the recipe needs `ramps`), then a map of what stands on the ground, placed 10 pixels higher than the ground map, with `sort: "ground"`. Without the shadows, props float.
- **Placing:** something in cell [x, y] stands at `[(x - y + rows) * 16, (x + y + 1) * 8]` from that map's point. Anchor it at the middle of its drawn bottom row, measured in its canvas (a canvas has padding round the drawing), give it the same `sort`, and `lift` it to hover.
- **Layout:** a low block behind a tall one looks the same height, so put the low one in front. Cells on the x = y diagonal stack in a column on screen, so spread props off it. Make every loop's length divide the scene's `duration`, or the scene jumps where it repeats.
- **Legends:** variants, `weights`, `rules` and blob or cardinal masks work in iso; only `autotile: "corner"` is refused (`help workflow "Scene and tile review"`).

## Lit sprites

Keep the generated maps with substantial work unless the user asks for a plain export. Use them during drawing, too. Check the same pose under light from opposite sides in Studio's **Relight** view. If the outline dents, reduce `detail`. If separate plates look like one pillow, give them separate named layers. Check a moving part against a solid backdrop. For a subject seen through water, glass, smoke or fog, set up the medium first (see `help guide "Materials and interactions"`).

- `render` includes both normal orientations, a Godot CanvasTexture and, for animations, `.lit.tres` alongside the usual `.tres`. `--plain` (MCP `plain:true`) omits these additions. Keep a specific PNG or GIF delivery to the requested files.

- To direct the normals by hand, finish the colour recipe and write an override beside it, `{ "format": "pixelforge-normals", "version": 1, "recipe": "barrel.json" }`, which derives the normal pass from the drawing: each shape rounded like a cushion.
- Say what the form is, since a silhouette can't: `"axis": "vertical"` for a barrel, a pillar or a trunk standing up (a cylinder: it leans left and right, never up or down; `"horizontal"` for a log lying down), `"faces": {"t": "w", "f": "5"}` for a crate or a wall (each palette key's pixels face one way), `"bevel": 2` for a slab with a flat top, `"detail": 0.5` to emboss brick or bark (or `{"amount": 0.5, "ignore": ["k", "d"]}` so dark outlines, eyes or markings stay flush on the curved surface instead of cratering). They combine: a pillar whose top is drawn in its own keys takes `"axis": "vertical"` with `"faces": {"m": "8", "M": "8"}`, so the shaft is a cylinder and the top faces up to catch a light from above. A scene asset's `normal` also accepts a `pixelforge-normals` file or inline source directly (omitting `recipe` derives it from the asset's colour recipe), so editing the sprite needs no separate normal recompile.
- `pixelbolt render barrel.json --normal barrel.normals.json --out <new folder>` (MCP `pixel_render` with `normal`) writes the sheet, `barrel.normal.png`, `barrel.normal_y_up.png` and `barrel.canvas.tres` in one go. In Godot 4 keep them together: an `AnimatedSprite2D` takes `barrel.tres`, a `Sprite2D` takes `barrel.canvas.tres` as its texture, and a `PointLight2D` then shades it with no import setting to change. Unity takes `barrel.normal_y_up.png` as the sprite's `_NormalMap` secondary texture.
- Look before you deliver: compile the source (`compile barrel.normals.json --out <new.json>`) and read `inspect <it> --grid`, where `5` faces you, the digits round it lean 30° the way they sit on a keypad and `q w e a d z x c` lean 60°. A lit scene shows it under a light you can move (`help workflow "Aligned material passes"`).

### Check the cause of a motion cue

Move one object and replay the same rule. A good glass burst follows the new collision in both space and time. Compare source-only, overlay-only and combined views on a light and a dark background at native size. Scrub backwards through the break, including its last visible hold and the next exposure. Check the edge of the canvas. Use the binding's `behind` option when particles belong behind a silhouette.

For a fire, separate newly lit fuel from embers drifting into new cells. View the gas alone and above the fire. If smoke hides the source, move its outlet up in gas cells or soften the density ramp. For footsteps, compare a frame held at one root position with a root sliding smoothly underneath it. Read horizontal drift, vertical pivot change and held travel separately. A zero at pose changes can still hide sliding feet. Check both sides of a wrap. Use `sequence --events` to catch flashes that disappear between samples. Change the artwork or the requested cadence deliberately.

## Exports and delivery

- Put in `--expect` (MCP `expect`) what the user asked for, such as `{"width":24,"height":24,"frames":6}`, or frame counts per animation, `{"frames": {"idle": 4, "walk": 8}}`. Read the `check`, fix every mismatch it lists, and render again.
- To post or embed: `--gif` on the render (`--gif-scale 4` enlarges it; MCP `gif`), or on its own `pixelbolt gif <recipe> --out <new.gif>` (`--preset <name>` in place of the recipe for a shipped preset; `--sheet <frames.png>` also writes the frames to look at). Options include `--animation <name>`, `--scale <1-16>` (use it only to enlarge for posting) and `--background "#17191d"`, which blends transparent pixels onto a colour.
- Files under the names asked for ("save it as `land_dust_sheet.png` with its JSON beside it"): `render --name land_dust_sheet` exports the sheet as `land_dust_sheet.png` with an atlas, `land_dust_sheet.atlas.json`, that names it as its image, and leaves frame and animation names as they are (MCP: `saveAs`). Never rename the PNG afterwards: the atlas would still name the old file. Asked for another atlas name, hand over a copy of the atlas: nothing inside it names itself.
- Enlarged files ("a PNG at 4x"): `render --scale 4` (MCP `scale`) enlarges every exported pixel, the sheet, the frames and the atlas with it; it is the recipe's `sheet.scale` for that export.
- A one-row strip ("a single horizontal strip of 12 frames"): `render --columns 12 --expect '{"sheet":{"rows":1}}'`, the frame count as `--columns` (MCP `columns`, with `expect` `{"sheet": {"rows": 1}}`); it is the recipe's `sheet.columns` for that export.
- One frame as a picture (an icon of an effect's last frame): a render writes every frame to `frames/<frame name>.png` at the sheet's scale. Hand over that file, or write it straight to the path asked for with `pixelbolt still` (`--frame`, `--scale`); don't cut the recipe down to one frame.
- For a video editor: `pixelbolt validate <recipe> --fps 30` checks the timing, then `pixelbolt sequence <recipe> --out <new folder> --fps 30 --size 1080p` writes numbered PNG frames. Pass on the ffmpeg command it prints; Pixelbolt does not encode video.
- From a folder of numbered PNG frames: `pixelbolt gif-frames <folder> --fps 25 --out <new.gif>`.
- An existing PNG becomes a recipe with `pixelbolt import <image.png> --out <recipe.json>` (any PNG colour type up to 8 bits per channel, indexed and greyscale included; not 16-bit, interlaced or animated). A picture from an image model, or pixel art saved enlarged, takes `--pixelize`: the one lossy import, which finds the pixel grid, keeps 16 colours and makes each sprite a frame (`help guide "Enlarged or generated pixel art"`). Read its `notes` and inspect the frames before building on them.
- Phaser 3: `this.load.atlas(key, '<name>.png', '<name>.atlas.json')` loads the sheet and the atlas (a JSON hash: `frames` keyed by name, each with its `frame` `{x, y, w, h}` and its `duration` in ms), so frames keep their recipe names. The loader keeps the atlas's other keys in the texture's `customData`, so `const {animations} = this.textures.get(key).customData` gives Pixelbolt's animations, which Phaser does not play by itself. Build each with its frames' durations and its loop: `this.anims.create({key: 'idle', frames: animations.idle.frames.map(frame => ({key, frame, duration: this.textures.getFrame(key, frame).customData.duration})), repeat: animations.idle.loop ? -1 : 0})`. A frame's `duration` replaces the animation's rate in Phaser 3.60 and later.
- A project with more than one recipe (a game's sprites, a site's icons): list them in `pixelbolt.build.json` beside them and run `pixelbolt build` after every change, rather than writing a render script. It renders only what changed and never replaces a file changed by hand without `--force` (read what it refused before passing it). `pixelbolt build --init` starts the manifest from the recipes already there; `pixelbolt build --check` is the CI step. Commit the manifest, its record `pixelbolt.build.lock.json` and the outputs. The format is in [Build every asset from a manifest](game-integration.md#build-every-asset-from-a-manifest).
- Give the user the paths to the source recipe, the sprite sheet, the atlas JSON, the preview and any GIF, plus a short note on how to use them: Godot 4 (the `.tres` beside the sheet is an `AnimatedSprite2D`'s SpriteFrames, and an autotile set's `.tileset.tres` is a `TileMapLayer`'s TileSet with a terrain to paint), Tiled (the `.tsx` has a terrain set for the Terrain Brush), Phaser (atlas JSON), CSS, or the bundled `player.js` (`docs/game-integration.md`). Mention any `notes` and limits that apply.

## MCP

| Task | CLI | MCP tool |
|---|---|---|
| Learn the format | `help quickstart`, `help guide`, `help schema` | `pixel_help` (topics such as `guide`, `workflow`, `craft`, `schema`, `example`, `presets`) |
| Check a recipe | `validate` | `pixel_validate` |
| See the frames | `inspect` | `pixel_inspect` |
| Edit | `patch` | `pixel_patch` |
| Export | `render`, `gif`, `sequence` | `pixel_render`, with the `gif` or `sequence` option |
| Compile a source or preset | `compile` | `pixel_compile` |
| Scenes | `scene` | `pixel_scene` |
| Import a PNG | `import` | `pixel_import` |

Tools that take `project` return a recipe `revision` to reuse in later recipe calls. Pass `pixel_scene` the scene manifest each time. Its assets can reference saved recipes with `{"revision": id}`. Revisions are saved in the output directory the server was started with (`--out`), so keep using the same absolute path. When the user named files, add `saveAs` to `pixel_render`, such as `{ "sheet": "assets/hero.png", "gif": "assets/hero.gif" }`. Pass `listFiles: true` to see every exported file. Requests are capped at 16 MiB: send a large recipe once and reuse its revision.

## Limits

- Imports: PNG of any colour type up to 8 bits per channel (RGB, RGBA, greyscale, indexed); 16-bit, interlaced and animated PNGs are refused. GIF import, reading Aseprite files and colour reduction in a plain import are not supported; `import --pixelize` reduces a generated or enlarged picture's colours, and `pixelbolt build` writes editable `.aseprite` files.
- An animation frame is at most 1024 pixels a side and 262,144 in all (320×180, 480×270, 640×360, 512×512 and 1024×256 fit); a project has at most 256 frames, and its frames together hold at most 4,194,304 pixels: 72 frames of 320×180, 18 of 640×360, 16 of 512×512. Pose, bodies, crystal, normals and compiled powder sources stay at 256 a side, fluid and wave sources at 128. A backdrop or mural rendered on its own, outside a scene, may be a single-frame still up to 4096 pixels a side; draw it at one pixel per screen pixel, with no enlarged stamps or text. A scene is one view the size of an animation frame, and each of its assets is at most one frame's size, so a level sixty tiles long is one picture; tile a backdrop larger than that with `repeat` or a `tilemap`. A scene's assets together hold 4,194,304 pixels, every frame of every pass, so an overlay over a still backdrop of its size gets one frame fewer: 71 of 320×180, 31 of 480×270.
- Pixelbolt does not encode video. `sequence` writes the PNG frames and the command.
- Not for vector drawing (a build's `svg` output is pixel squares), photographs, painted images or making pictures with an image model, though it can redraw a logo or icon as pixel art and bring pixel art from an image model in as true pixels. For that other work, say so and suggest a tool.
- Advisory diagnostics and review notes are prompts to look, not commands to delete pixels. Keep the original assets and any failed comparisons.
