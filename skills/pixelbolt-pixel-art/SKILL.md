---
name: pixelbolt-pixel-art
description: Draw and animate pixel art, pack PNGs, export game assets or edit recipes. Pixelbolt can redraw a logo or icon as pixel art.
---

# Pixelbolt pixel art

Pixelbolt lives at the project root two directories above this skill's directory. Use `node bin/pixelbolt.js <command>` (Node 20+) or MCP.

In a copy of this file alone, as `npx skills add skulitom/Pixelbolt` installs it, use `npx -y pixelbolt@latest <command>` and https://raw.githubusercontent.com/skulitom/Pixelbolt/main/. That copy comes from Pixelbolt's main branch and may lead npm. Check `<command> --help`. For `pixelbolt/draw`, run `npm install --prefix . --no-save pixelbolt@latest` in a fresh folder. Before 0.28.0 use `pack` on PNGs. Skip this paragraph where `bin/pixelbolt.js` is two directories above this file.

In the portable Pixelbolt Studio build, use `.\pixelbolt` or `./pixelbolt`.

## Original art with a shell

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

For a PNG, import `still` and call `await still('art.png',32,32,draw)`. For a GIF, see `help craft GIF`.

Or pack same-size PNGs (`run_00.png`, `run_01.png`) with `pack <folder> --out game --brief --look` and `--timing '{"run":[80,60,120]}'` or `--fps 12`, optionally `--gif-scale 4`. Use fresh folders. Review playback, redraw the three weakest parts and deliver script, files and warnings.

## Presets

`presets --find <word> --brief`, then `render --preset campfire --out game --look --gif --brief`. A preset is a first draft. Tune what differs from the request. A named preset as shipped needs one look. See `help craft "Drawing with a preset"`.

`presets <name>` shows the source. `compile --preset <name> --out <recipe.json>` makes a recipe. Try `--recolor frost`, `--size 32x32` or `--frames 8` down to 8 frames (an even step when 8 divides a loop's frames).

## Recipes and MCP

See `help quickstart` and `help craft "Recipe starters"`. MCP uses `pixel_help` with `topic` and `name`. Send `project` once and reuse `revision`. Check `look.png` against the brief, fix the worst difference and look again, at least twice for a tuned preset and four drafts for a still.

1. `node bin/pixelbolt.js validate <recipe>`. Fix the first structural error or up to ten operation errors.
2. `node bin/pixelbolt.js inspect <recipe> --out <frames.png> --native --diagnostics`. `--region` zooms by itself for a small region of a few frames, otherwise use `--scale 4`.
3. `node bin/pixelbolt.js render <recipe> --out <directory> --look --expect '{"width":24,"height":24,"frames":6}'` (adjust values). `node bin/pixelbolt.js gif <recipe> --out <new.gif>`. Read `check` and `notes`. Deliver recipe and files.

### A new animation

For a new recipe animation, including UI, status icons, pickups, props, weather and effects, read `help craft "New effects"`. This includes repurposed presets. Packed drawings, character poses, tiles, stills, moving details of a picture and presets that already cover the request are exempt.

1. After every draft run `node bin/pixelbolt.js inspect <recipe> --beside shipped --out <look.png>` or `pixel_inspect` with `beside: ["shipped"]`. Look at the rows together.
2. Follow any `weak` advice first.
3. Record the weakest part in one sentence and what a stranger would call the subject in three words. Fix that weakness and any mismatch next.
4. Make eight drafts or more, each with its own recipe and look image. The look counts those images. Until the eighth it names frames to enlarge. An earlier or unseen draft fails `--expect`.
5. Deliver only once the look has no `weak` line, the row holds up beside the others and the brief is met. Keep game overlays clear of unrequested scenery. Include those sentences and words and any remaining weakness.

`help craft` lists the checklists, including `Drawing tools` and `Drawing freely`.
