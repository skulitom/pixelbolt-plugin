# Pixelbolt agent authoring guide

Create a small, editable JSON recipe; validate it; render it; inspect the PNG preview; revise the source. Use compact palette grids for silhouettes, symbols for repeated objects and inherited frames for small pose changes. The renderer is deterministic. It does not use an image model.

For visual quality decisions, regional corrections, pose compilation, scenes, material passes and PNG interchange, follow the [art workflow](art-workflow.md). These are supported extensions around version-1 recipes, not permission prompts or aesthetic guarantees.

For looping interference and portal interiors, see [baked wave effects](wave-effects.md). `pixel_compile` accepts `pixelforge-wave` sources, and `pixel_help` with `topic: "wave"` and `name: "all"` returns the JSON schema. The topic alone gives an outline. The studio preserves the editable source while exports contain ordinary sprite frames.

## Project

Required: `version: 1`, `name`, `width`, `height`, `frames`.

- `name`: starts with a letter, then letters, numbers, hyphens or underscores; at most 64 characters. Frame, symbol and animation names follow the same convention. Windows device names (CON, PRN, AUX, NUL, COM1–9, LPT1–9) are reserved. Frame and animation names must also be unique ignoring case so bundles work on case-insensitive filesystems.
- `width`, `height`: integers from 1 to 1024, and an animation frame holds at most 262,144 pixels (320 × 180, 480 × 270, 640 × 360, 512 × 512 and 1024 × 256 fit). A still, a recipe with exactly one frame, may be up to 4096 a side and 4,194,304 pixels in all (1920 × 1080 and 2560 × 1440 fit), for a backdrop or mural drawn at one screen pixel per art pixel. A scene's view, each scene asset, an effect source and an `import`ed frame have the animation frame's limit; pose, bodies, crystal, normals and compiled powder sources keep 256 a side, and fluid and wave sources 128.
- `palette`: map names to literal `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA` or `transparent`. Single-character keys are usable in grids. Palette values cannot reference other palette entries. `.` and space are reserved for skipping pixels; `transparent` is reserved. Grid characters must be single UTF-16 code units (letters such as `À` work; emoji do not).
- Shared palettes: `"palette": { "$ref": "../palette.json", "x": "#fff" }` loads a palette file (a flat map, or any JSON with a `palette` map) relative to this recipe; local entries add to or override it. A file with a `palette` map may also list `ramps`, which a recipe or pose source without ramps of its own takes. The CLI and MCP resolve references before rendering (MCP only inside its `--root`). The pure renderer rejects unresolved references. `patch --out` keeps the reference and writes only new or changed entries locally; `preview` opens the recipe as written, so the studio's Save JSON keeps it too.
- `background`: palette name or color; defaults to transparent.
- `ramps`: optional lists of palette keys from dark to light, one per material: `[["k", "s", "t", "u"], ["f", "g", "h"]]`. `shade` and scene ramp lighting move a colour along its ramp instead of inventing a darker one, so shading keeps the palette. A key belongs to one ramp; a colour shared by keys in two ramps follows the first. A shared palette file written as `{ "palette": {...}, "ramps": [...] }` supplies ramps to every recipe that links it and declares none of its own.
- `anchor`: optional `[x, y]` pivot shared by every frame (frames may override it). The atlas exports it as `anchorPx` in exported pixels, and as `anchor` and `pivot`, both anchor ÷ source size: the TexturePacker convention Phaser and PixiJS read as a sprite's origin. `[x, y]` names the top-left corner of that pixel.
- `symbols`: map names to equal-width string arrays. A symbol is a reusable palette grid.
- `frames`: 1–256 frames. At most 4,194,304 total source pixels: 72 frames of 320 × 180, 18 of 640 × 360, 16 of 512 × 512. Frame order sets atlas order; when a script generates frames from an object, remember that JavaScript lists integer-like keys (`"0"`, `"7"`) before all others, so build the list from an array when order matters.
- `animations`: map names to `{frames: [frame names], direction?, loop?}`. Omit for a default animation using all frames. `{}` (an empty map) says the frames are stills (icons, UI states, tiles): the export writes the sheet, an atlas of the frames alone (no animations or frame tags), `frames/` and the source, with no SpriteFrames, CSS, animated PNGs, player or GIF, and the render check counts them as `stills`. `direction` is `forward` (default), `reverse` or `pingpong`. Pingpong excludes repeated endpoints: a,b,c becomes a,b,c,b. `loop` defaults to true; false plays once and holds the last frame.
  ZIP32 bundles require animation count + frame count + 10 support files ≤ 65,535 (the ninth and tenth are the Godot TileSet and Tiled tileset a tile set gets). Validation rejects overflow before rasterizing frames; at most 65,524 animations fit with one frame. Each input sequence has at most 1,024 references before pingpong expansion.
- `headings`: optional. Says which frames and animations show the subject at which heading, in whole degrees from 0 to 359, for something drawn facing several ways: `{"frames": {"0": "south", "90": "west"}, "animations": {"walk": {"0": "walk-south", "90": "walk-west"}}, "toward": {"0": [0, 1], "90": [-1, 0]}}`. `frames` gives the frame that stands at each heading, `animations` the animation that plays a name at each, and `toward` the direction on screen the subject faces there (`[x, y]`, y down). Give `frames`, `animations` or both. The atlas carries it as `meta.headings`, and a game picks the nearest heading from it ([game integration](game-integration.md#facing-and-headings)). A compiled sprite stack has it already.
- `sheet`: `{columns, padding, scale, trim}`. Defaults: up to 8 columns, 0 padding, scale 1, untrimmed. Padding surrounds **each** cell on every side, so the distance between adjacent contents is twice the padding. Padding and dimensions are multiplied by the integer scale. Scale 1–16; columns 1–256; padding 0–16. Atlas area must be at most 16,777,216 pixels. `trim: true` packs each frame by its visible bounds (deterministic shelf packing; `columns` is ignored); atlas entries report `trimmed: true` with `spriteSourceSize` offsets inside the unchanged `sourceSize`. Frames whose visible pictures are the same share one rectangle of the sheet, each with its own name, duration and offset: a hold made with `from`, or a frame moved whole with `translate`, costs no sheet space. The default grid keeps a cell per frame, since grid importers find a frame by its position. Individual frame PNGs and APNGs stay full-canvas, and the CSS export switches between `frames/*.png` instead of sliding an atlas background.

Use `node bin/pixelbolt.js schema` for the complete JSON Schema. The schema checks field shapes and ranges. Validation also resolves names against the same document, including animation frames, pose parts and scene assets, and checks combined pixel budgets. Unknown fields are errors so misspelled instructions do not disappear silently. Omit optional fields to use defaults; null is not accepted.

In the portable Pixelbolt Studio build, run `.\pixelbolt` on Windows or `./pixelbolt` elsewhere from the build folder instead of `node bin/pixelbolt.js`.

## Frames and layers

A frame is `{name, duration?, time?, from?, translate?, wrap?, flipX?, flipY?, palette?, anchor?, points?, groups?, tile?, ops?, layers?, pixels?}`.

`duration` is 1–60000 milliseconds, default 100. `from` copies an **earlier** frame; otherwise the frame starts with the project background. Whole-frame flips happen first, then `translate: [dx, dy]`, then `ops`, then layers in array order unless the project sets depth constraints, then final `pixels` corrections. Translation leaves newly exposed pixels transparent and clips at the canvas boundary; with `wrap: true` pixels scroll around the canvas instead (animated water, conveyors, clouds).

`palette` recolors project palette keys for this frame's own drawing: `{"!": "w", "@": "tint2"}`. Keys must exist in the project palette; values are colors or project palette names. This is palette cycling: stamp the same symbol in every frame and give each frame a different mapping, with no marker colors or `replace` passes. `anchor` overrides the project anchor; `points` names up to 64 positions (`{"hand": [12, 9], "advance": [6, 0]}`) exported per frame in the atlas, in exported pixels. `tile` describes the frame as a tile for the Godot TileSet: `terrain` (the autotile set it belongs to; default the recipe name, so two sets in one recipe need their own) or `corners` (a layered set's tile: the terrain names at its NW, NE, SW and SE corners; the recipe's layered tiles make one terrain set whose first terrain is the ground under the others), `weight` (1–1000, how often it is picked against the other frames for the same cell), `collision` (3–32 points `[x, y]` around its solid part, in canvas pixels from `[0, 0]` to `[width, height]`, in order around the shape, or a list of up to 8 such polygons for separate parts) and `oneWay` (bodies pass up through it and land on top). The autotile compiler writes them from `variants[].weight` and `collision`; any frame with `tile` makes the export write a TileSet. Inherited frames do not copy their source frame's anchor, points, tile or palette.

Ordinary drawing layers are `{name?, group?, visible?, opacity?, x?, y?, palette?, sort?, ops?}`. They render to a transparent buffer of the **canvas size**, then translate by x/y, then composite in order with source-over alpha. `opacity` is 0–1, applied once to the flattened layer. Hidden layers are validated but not composited. Drawing outside an ordinary layer's own canvas is clipped **before** the layer is translated.

Use a frame's `groups` to move several layers together. With `"groups": {"swimmer": [2, -1]}`, each layer with `"group": "swimmer"` moves two pixels right and one up. Its own `x` and `y` add to that translation, so a fin can also move locally. The layers keep their draw order, clipping, opacity and names for inspection. Declare up to 64 named offsets per frame. A frame continued with `from` declares its own groups for its new layers.

A layer `palette` recolors project palette keys for that layer's own drawing, on top of the frame's `palette`: `{"layers": [{"name": "panel", "ops": [...]}, {"name": "glow", "palette": {"r": "#ffffff"}, "ops": [...]}]}` flashes the glow white while the panel, drawn with the same key `r`, keeps its colour. Keys must exist in the project palette; values are colors or project palette names (resolved against the project palette, not the frame's). Use it for a strobe, a hit flash or a cycle on one part of a frame; the frame's `ops`, other layers and `pixels` corrections keep the frame's colours. Diagnostics count the colours it introduces as declared.

`sort: "ground"` draws a layer's operations far to near by the row each stands on instead of in list order, operations on the same row keeping list order, as a game draws actors and props (scene placements take the same `sort`, and a sorted scene tilemap joins tile by tile, each tile standing on the bottom row of its frame). An operation stands on its `ground`, or by default on the lowest row it draws: the bottom row of a stamp, grid or copy after scale and rotation, a line's lower end, a polygon's lowest vertex plus its y offset, the bottom edge of a rectangle, ellipse, box or autotile tile, a pixel's own row. A `text` operation in a sorted layer has no lowest row of its own, so it needs `ground` there. Area operations (`dither`, `shade`, `fill`, `replace`, `clear`, `outline`, `rewrite`, `tilemap`) are refused in a sorted layer, and `ground` outside one is an error. Error and clipping paths keep list positions. Put everything that stands on the ground (trees, grass blades, rocks, figures) in one sorted layer rather than a layer per kind: a later layer always draws over an earlier one, so grass in a layer after the trees covers the trees that stand in front of it.

Transparent drawing skips pixels. Use `clear` to erase. Clearing a layer erases only that layer's own pixels; it does not erase underlying layers. A `from` frame is already flattened, so later operations can edit or erase its pixels.

`pixels` is an optional list of `{x, y, color}` corrections in **final canvas coordinates** (top-left origin). Each entry replaces the exact RGBA after all operations and layers: `transparent` erases even underlying layers; a semi-transparent color sets that exact alpha instead of blending. Coordinates are required integers inside the canvas, colors use palette names or hex, and later entries at the same coordinate win. At most 262,144 entries are allowed per frame, a whole 512 × 512 frame. Original layer operations are preserved. Frames that inherit this frame also inherit its corrections before applying their own transforms. Remove a correction to reveal the original drawing beneath it. Use `pixel_patch`'s `paint` change to manage these corrections without knowing the layer structure.

### Polygon parts and scale tracks

Draw a wing once in project `parts`, including its outline, veins and eyespots. Put its `pivot` on the shoulder. Each instance places that pixel at layer `[x, y]` plus its frame group offset. Coordinates on either side of the pivot may be negative. The renderer scales vertices around the pivot, rounds to integer pixels, reflects the raster with `flipX` or `flipY`, then clips at the destination canvas. The pivot stays fixed through every pose.

```json
{
  "version": 1, "name": "wingbeat", "width": 24, "height": 16,
  "parts": {
    "wing": {"pivot": [1, 0], "ops": [
      {"op": "polygon", "points": [[1,0],[-7,-4],[-5,2]], "color": "#65b6a0"},
      {"op": "line", "x": 1, "y": 0, "x2": -5, "y2": -2, "color": "#ffe39c"}
    ]}
  },
  "scaleTracks": {"beat": {"loop": true, "ease": "inOut", "keys": [
    {"at": 0, "scale": 1}, {"at": 100, "scale": [0.3, 1]}, {"at": 200, "scale": 1}
  ]}},
  "frames": [
    {"name": "open", "layers": [
      {"part": "wing", "x": 10, "y": 8, "scale": "beat"},
      {"part": "wing", "x": 13, "y": 8, "scale": "beat", "flipX": true}
    ]},
    {"name": "fold", "layers": [
      {"part": "wing", "x": 10, "y": 8, "scale": "beat"},
      {"part": "wing", "x": 13, "y": 8, "scale": "beat", "flipX": true}
    ]}
  ]
}
```

- Define up to 64 parts. Each draws up to 2,048 `polygon`, `line` or `pixel` operations in order with their usual coordinates and colours. `pivot` defaults to `[0,0]`. Layer `palette`, `opacity`, visibility and drawing order apply to the instance. Optional layer `ops` draw over the part in canvas coordinates before compositing.
- Layer `scale` accepts a number for both axes, `[xScale,yScale]`, or a named track. Each axis ranges from 0 to 16. Zero collapses that axis to the pivot, which can leave a one-pixel edge. Use `visible: false` to hide it.
- Define up to 64 `scaleTracks` with 1–256 keys in increasing milliseconds. The frame samples the total duration of preceding frames in recipe order. `frame.time` overrides that frame’s sample. Layer `delay` subtracts milliseconds from that sample, so a positive value makes the part follow later. Reversing an animation plays its sampled poses in reverse.
- Between keys, each axis interpolates with `linear` (default), `hold`, `in`, `out` or `inOut` easing. A one-shot holds the nearest endpoint outside its keys. A loop starts at 0, needs at least two keys, and wraps at the last key’s time, including for a delayed instance. Give the first and last keys the same scale for a continuous seam.

### Motion stability

Studio and animated bundle previews can place moving parts between art pixels. The drawing keeps its original pixel size and palette. A display GIF defaults to 4× when a finer placement is available, reduced to fit the pixel limit. Plain cels keep their original size. Use `--scale 1` for a native GIF or `--gif-scale 1` with render. The sheet, frame PNGs, animation PNGs and engine metadata keep the specified sheet scale.

- Use an original painted part and a pivot for rotation. The pose compiler keeps the source symbol in `stamp.turn`, along with the clockwise `angle`, source `pivot` and the pivot’s `at` position in the native stamp. The optional `flipX` mirrors the source before turning. Keep this stamp alone on its layer. Removing `turn` displays the native rows exactly, useful after editing them.
- For a drawing that bends, give its layer a name and place a named frame point at a shared vertex or the centre of a mark that should hold steady. Keep the coordinates fractional through animation. Baked frames can move together, but no renderer can recover motion already lost inside a flat image.
- In JavaScript, `displayPixels(frame.data, project.width, project.height)` renders at 4× by default. Pass the original frame buffer so it can find the moving parts. `scalePixels` always enlarges the supplied pixels exactly.

Set `"stableMotion": true` on a recipe or pose source to retain fractional placement until drawing. Give the renderer the original motion values. A group at 0.3, a layer at 0.3 and a point at 0.6 on the same axis land at pixel 1 because their sum is 1.2. Rounding each independently can make a moving detail jump back and forth. A saved integer recipe has already lost the fractions. For example, a line from `[1, 1.4]` to `[9, 3.4]` crosses column 2 at y = 1.65. Pixelbolt draws that column at row 2. Rounding the endpoints first would put it on row 1. Keep the fractions for moving highlights, polygon edges and scaled parts.

- Use fractional coordinates for frame `groups` and named `points`, layer `x` and `y`, and positions in `pixel`, `line`, `polygon`, `rect`, `ellipse`, `grid`, `stamp` and `copy` operations. This includes polygon vertices and both ends of lines. Keep part definitions, dimensions, crops, palette grids and final `pixels` on the integer grid. In drawn poses, `origin` and instance `at` can carry fractions through tweens and attachments. Exported anchors and markers stay on pixels.
- Keep a narrow stripe and the filled polygons on either side in one drawing. With `stableMotion`, Pixelbolt checks where the underlying opaque paint still shows between the edges, even in a single cel. If the gap falls between pixel centres, it can keep one pixel of the original colour. A fully covered stripe stays hidden. This works in unsorted lists of polygons, pixels, lines, rectangles and ellipses. A baked stamp has lost the underlying geometry, so regenerate it from the drawing to recover a missing detail.
- Give moving layers unique names and keep the same operation and vertex order across frames. The renderer can settle a repeated one-pixel backtrack and swap adjacent opaque colours when the surrounding drawings agree on both positions. In layered polygon paint, it can also move an interior colour boundary by one pixel when the frames on both sides agree and both colours form continuous runs around it. This can change the area of a colour. It keeps the palette and silhouette intact. Stamped cels keep their colour counts. Use `stableRims` alongside it for contour consistency.
- Check **Reversals** in Studio’s layer review. Step through neighbouring frames or preview **Stabilize motion** and save a copy. Inspection with diagnostics reports `jitter` when it finds a reversal. Counts describe single-axis returns by one pixel, including named points. A deliberate turn can also register. The renderer leaves isolated turns, held frames, ambiguous playback and explicit changes in timing alone. Leave the setting off for intentional vibration.

### Materials and interactions

Give each surface a unique layer name, then put `materials` on the recipe. A lake can be behind the fish in the drawing order and still cast reflections across it. Draw the lake first, the fish next and foreground reeds last. One rule works for the whole animation.

```json
{
  "materials": {
    "lake": { "type": "water", "affects": ["fish"], "surfaceY": 28, "period": 2000 },
    "fish": { "type": "solid", "bevel": 4, "detail": 0.2 }
  }
}
```

- `affects` names the subjects to see through a medium. Paint the medium before those layers, using `depth` if needed. Each medium samples its own painted colours and alpha at the overlapping canvas pixels. Transparent holes, hidden layers and pixels above the optional `surfaceY` row stay clear. Moving the subject out of the mask removes the effect. Later foreground paint covers it normally. Several media apply in drawing order. Isolating a subject alone shows its dry paint.
- For a painted background, leave `paintSurface` off. Only the subjects change. For a flat mask, set `"paintSurface": true` and the pattern continues across the whole medium. For instance, `"window": {"type":"glass","paintSurface":true,"affects":["hero"]}` turns a rectangle on the `window` layer into a pane. Omit `affects` for a standalone surface.
- **Water** brightens at the waterline, bends details by whole pixels and absorbs reds faster with depth. **Glass** keeps a clear centre with sharp diagonal reflections and a bevel. A high-contrast painted pane supplies its own reflections. **Fog** drifts sideways and hides more detail near the bottom. **Smoke** rises in irregular puffs with clear pockets. Dense coverage and bright reflections also reduce the relief visible in generated normal maps.
- Adjust `tint` (opaque palette key or hex), `strength` (0–1), `refraction` (0–2 pixels inside the subject) and `period` (0–60000 ms, zero holds the phase). Defaults are 3000 ms for water, 0 for glass, 4800 for fog and 1800 for smoke. Choose a period that divides the loop duration. The clock uses `frame.time` or elapsed source milliseconds. Colour mixes can add palette colours. Check the GIF colour count.
- Control the relief on any material with `bevel` (0–32 native pixels) and `detail` (0–1, height from paint brightness). A `solid` defaults to 5 and 0.32. Set both to zero for a flat sky. Untagged layers receive solid relief. In Studio choose **Normals** or **Relight** and move over the picture. The review uses native pixels. Lighting leaves the exported colour sheet unchanged. The medium's effect on the subject is part of the colour sheet.
- Full sprite bundles include `.normal.png` (+Y down), `.normal_y_up.png`, `.canvas.tres` and an animated `.lit.tres` where applicable. The usual `.tres` still works with just the colour sheet. A deliberate `--plain` export (MCP, JavaScript or manifest bundle `plain:true`, or clear **Normals** in Studio) skips generated lighting files. Explicit `normal` overrides the automatic pass and cannot be combined with `plain:true`. If a trimmed sheet shares identical colour cells, it uses the first generated relief there. Disable trim for independent maps.
- In a scene, assets with `materials` generate a pass automatically. Set `lighting.normals` to `true` to derive all missing passes or `false` to skip generation. Authored passes take priority. The scene's pixel budget counts every pass. Material links operate within one recipe. Use named layers for a subject and its medium.

### Object materials and contact

Put the light at the sunset, give the heron a polished surface and let the fish disturb the lake. This example uses a lake, fish and wing drawn on separate named layers. Apply the same rule to each metal part.

```json
{
  "materialStyle": { "light": [205,51], "sun": "#fff0b6", "bounce": "#62cddd", "palette": true },
  "materials": {
    "lake": { "type": "water", "affects": ["fish"], "surfaceY": 122, "react": true },
    "fish": { "type": "scales", "bevel": 4 },
    "wing": { "type": "metal", "strength": 0.65 }
  }
}
```

- `react` defaults to false. Enable it on water, smoke or fog and list the moving actors in `affects`. Use a unique name for each actor. Water casts contact shadows and refracted light. Swimming leaves a wake. Crossings launch rings and drops according to the change in submerged area and vertical speed. Emerging paint dries over 1300 ms. A moving silhouette parts smoke or fog. The field closes behind it. Reactions belong to the medium, so later foreground layers cover them. Spray can travel above `surfaceY`. Omit pre-drawn ripples when testing automatic contact.
- `metal` has a narrow highlight and reflected colour, `wood` follows horizontal grain, `fabric` has diffuse folds, `rubber` gives a broad soft sheen, `scales` catches light in staggered rows, `wet` adds beads and sheen, `crystal` has angular facets and `ice` has a frosted rim. Each accepts `strength` (0–1, default 1), `period`, `bevel` and `detail`. The colour sheet includes the finish. The lighting preview can still use the exported normals.
- `materialStyle.light` is a canvas point in native pixels. By default light comes from upper left. Use opaque palette keys or hex for `sun` and `bounce`. `pitch` (1–8, default 1) groups texture samples into larger cells. `resolution` is `auto` (fine detail from 12 cells on the shorter side), `low` or `high`. `palette: true` matches material paint to opaque project colours before layer blending. Transparency and later lighting can still mix colours. Leave it off for continuous colour.
- Give a finish a `state` such as `{"kind":"heat","start":200,"duration":800}`. `wet` darkens and shines, `heat` brightens to orange, `melt` recedes into drops and a pool, `burn` leaves a glowing edge and embers, and `crack` grows a branching fracture. Glass also takes `crack` and carries it across objects behind the pane. `from` and `to` set the amounts (0–1, default 0 to 1). `start` defaults to 0 ms, `duration` to the clip length. Set `repeat: true` for a smooth out-and-back cycle. For irreversible changes use a non-looping animation and reach the end amount by the last frame's start.
- New finishes and reactive media follow the animation clock. An explicit `frame.time` sets the shading and state clock. With `react` or `materialStyle` the default moving pattern fits the clip. An explicit `period` overrides it and zero freezes that pattern. Contact comes from actual neighbouring poses and frame holds, including the wrap on a looping clip. Reusing a frame shares its first playback occurrence. Give poses distinct names when their histories differ. Thinning or rearranging frames recomputes contact.

### Automatic heat and impact

Give each participating layer a material with `physics: true` or a `physics` object. Leave it off for scenery. Here a powered metal element can ignite the cloth and melt the ice. A fast moving sensor can break the pane. Use distinct layer names throughout the clip.

```json
{
  "materials": {
    "coil": { "type": "metal", "physics": { "power": 1.2, "range": 24 } },
    "cloth": { "type": "fabric", "physics": true },
    "frost": { "type": "ice", "physics": true },
    "sensor": { "type": "metal", "physics": true },
    "pane": { "type": "glass", "affects": ["picture"], "physics": { "breakSpeed": 36 } }
  }
}
```

- `solid`, all eight finishes, glass and water can participate. Use either physics or a timed `state` on a layer. Use `group` inside `physics` to separate objects on different planes. Only matching groups interact, with ungrouped objects sharing their own group. Overlap uses occupied pixels after depth protection and canvas clipping. Ordinary draw order alone does not block heat or impact.
- Each layer has one `temperature` (−1 to 4). It starts at 0 for room air, −0.75 for ice or −0.18 for water. `power` (−4 to 4, default 0) adds heat per second. Negative values cool. Excess heat or cold travels up to `range` pixels (0–1024, default 12) with quadratic falloff from the nearest paint. Overlap conducts even at zero range. There is no ray tracing or insulation through intervening layers.
- Hot objects glow. Ice absorbs heat at −0.5 while melting. Fabric, wood and rubber ignite at 0.43, 0.64 and 0.8 respectively. The disappearing front starts near the heat source and burning material can heat its neighbours. Water exchanges heat and wets objects on contact at or below `surfaceY` on screen. Use `react` and `affects` as before for wakes, spray and vapour displacement.
- `breakSpeed` is the minimum closing speed in pixels per second (1–4096). Glass defaults to 36, ice to 52 and crystal to 72. A new impact anchors the fracture to the point of contact. Translation sweeps across gaps between frames when the shape stays the same. Deforming silhouettes use the sampled poses. Initial overlap causes no blow. A painted crack alone leaves the object intact.
- Use `loop: false` for lasting damage. Simulation starts fresh for each animation and follows its frame order and holds. `frame.time` still controls shading. Reused cells show their first playback occurrence, so use distinct frames for distinct histories. In JavaScript, `renderProject(recipe, {stats:true}).physics` gives one record per source frame, keyed by layer. Inspect `temperature`, `heat`, `wet`, `burn`, `melt`, `crack` and any `hit` (other layer, speed and normalized local point). Remove power, change distance or slow the motion to test the cause.

### Support, falling pieces and placement warnings

Give a ledge a material such as `"shelf":{"type":"solid"}`. This lets it catch objects and water without heating up. Use a separate layer for each surface. The engine ignores overlapping backdrops, hidden and protected paint, other physics groups, media and layers with `physics:false` when looking for a floor. A ledge with a hole lets drops through.

- **Check the starting pose.** Validation and rendering flag a 1–3 px gap where a stationary ice layer or physical solid starts above a ledge spanning at least a third of its width. The warning gives the frame, both names and the gap. One point of contact can hold a connected overhang. Moving drawings and isolated views without the shelf skip automatic gap correction.
- **Use automatic support.** Ice, fabric, rubber and wood with physics enabled settle across a 1 px gap and the warning says when that happened. Larger gaps remain for review. A body already resting on a surface responds if that surface disappears. Without a likely floor the main piece follows the drawing. Timed states keep their authored motion.
- **Choose deliberately.** On any solid, `"physics":{"support":true}` enables a drop even from high above a surface. Use `"physics":{"support":"pipe"}` for a wall or ceiling mount. Each connected piece must touch or overlap that layer to stick. Check the warning if it starts detached. A named mount can be ordinary paint. Give both layers matching groups if both simulate heat. Use `"physics":{"support":false}` to pin the drawing and suppress gap advice.
- **Review the break.** Heat can cut a piece loose. Diagonal pixels hold together. Pieces fall vertically in elapsed time, can land on surviving material, and leave the canvas through open space. Meltwater runs down in thin streams and coalesces into a one-pixel film on receiving surfaces. The film drains when its support goes away. Pieces share the parent temperature and horizontal motion. The model omits tumbling and fluid volume simulation.

In `renderProject(recipe,{stats:true}).physics[frame][layer].support`, when present, inspect `on` (support names), `cells` (remaining solid cells before foreground cover), `falling` (how many of those are in flight), `drops` and `pools` (stream counts in flight and at rest, including water behind ice).

### Layer depth and visibility

Open **Layers** beside Frames in Studio. Select the part you care about and click a pixel to see the layers under it, front first. Higher numbers draw later. The two tracks count covered paint and clipping separately. Click a bar or choose **Next issue**. The inspector follows the selected overlap until you click a pixel. **Follow** resumes tracking. **Mark overlap** shows the affected pixels in orange. Hide and solo change only the preview. The stack and counts always describe the complete render. Solo reveals the layer before selective masking. Disabled source layers have no paint to inspect.

Add `depth` at the top of an ordinary recipe to keep rules across the whole animation. This example allows the body to cover the tail at their joint. The foreground clouds leave the solid tail silhouette clear.

```json
{
  "depth": {
    "tail": {
      "requireVisible": true,
      "allowCoverBy": ["body"],
      "protectFrom": ["clouds"]
    }
  }
}
```

- `inFrontOf` and `behind` take lists of layer names. For example, `"behind": ["body", "tail"]` on the clouds places them behind both. A prerequisite is drawn just before its first dependent if necessary. Constraints apply in frames where both layers occur. Cycles in a frame are errors.
- `protectFrom` skips paint from the listed layers where this layer is already the nearest opaque surface. An intervening solid object takes its place. This keeps unrelated overlaps intact. Protection does not move any layer.
- `requireVisible` warns if a layer is missing, disabled, empty, masked, clipped or covered by opaque paint. `allowCoverBy` permits named overlaps during this check. A translucent overlay can tint the part without fully hiding it. Final `frame.pixels` writes replace the entire pixel, even when erasing. Check the visible part in every frame where the rule applies.
- Give every referenced layer a unique name in each frame. Each name must occur somewhere in the recipe. Use up to 64 rules and up to 64 distinct names per list. The base contains the flattened background or inherited image and frame operations. A `from` frame inherits flattened pixels. Give its new layers their own names. For generated poses, preview the rule in Studio and save a separate compiled recipe copy.

CLI and MCP validation replies include the number of visibility issues, affected frame counts and bounded examples with pixel coordinates. Local clipping counts drawing samples lost in the layer buffer before translation. Canvas clipping counts solid or translucent pixels lost when placing that buffer. Moving a layer cannot recover samples already cut from the buffer. For example, move an overhanging stamp into the buffer and offset the layer in the opposite direction to keep the same placement.

In JavaScript use `renderProject(recipe, { depth: true })`, then `depthPixel(project.frames[i].depth, x, y)` for the full stack or `previewDepth(project.frames[i].depth, { solo: 2 })` for the second layer in draw order. The original layer index is zero-based. The displayed draw order is one-based. `project.visibility` lists every warning when a visibility rule is enabled.

## Operations

Coordinates are integers; origin is the top-left; positive y points down. x/y default to 0. Coordinates are limited to -4096–4096. Shapes with positive w/h extend w/h pixels including their origin. Out-of-bounds drawing is clipped with a warning that names the first location; `clipping` (validate, inspect, patch and render results) lists every operation, translation or layer offset that clipped, with a pixel count, e.g. `{"path": "project.frames[2].ops[0]", "pixels": 3}`. Explicit false/zero values are honored.

| op | Properties | Behavior |
| --- | --- | --- |
| `pixel` | x, y, color | One pixel, source-over alpha |
| `rect` | x, y, w, h, color, filled? | Filled by default; false draws a 1px outline |
| `ellipse` | x, y, w, h, color, filled? | Pixel-center ellipse inside the bounding box |
| `polygon` | points, color, x?, y?, filled? | Closed outline of 3–256 integer pixel vertices relative to x/y, filled by default |
| `line` | x, y, x2, y2, color | 1px integer line; both endpoints included |
| `clear` | x, y, w, h | Set a rectangle to fully transparent black |
| `fill` | x, y, color | Four-connected flood fill matching the seed's exact RGBA; replaces RGBA |
| `replace` | from, to | Replace every exact RGBA match in the current buffer |
| `grid` | x, y, rows, scale?, flipX?, flipY?, rotate?, remap? | Draw palette rows; dot and space skip |
| `stamp` | x, y, symbol, scale?, flipX?, flipY?, rotate?, remap? | Place a named symbol |
| `panel` | x, y, symbol, slice, w?, h?, scale?, flipX?, flipY?, rotate?, remap? | A symbol at any size, as a 9-slice: `slice` is the margin that stays as drawn (or `[top, right, bottom, left]`) and what lies between repeats. Draw a frame, a button or a bar once, small, and lay it as large as each use needs |
| `text` | x, y, text, color, align?, spacing?, lineHeight?, scale?, flipX?, flipY?, rotate? | Text in the built-in pixel font |
| `copy` | x, y, symbol \| from, sx?, sy?, w?, h?, scale?, flipX?, flipY?, rotate?, remap? | Copy a rectangle of a symbol (palette characters) or an earlier frame (exact RGBA, optionally swapped) |
| `autotile` | x?, y?, symbol, mask, mode?, remap? | One autotile tile: the four quarters of a template symbol that a neighbour mask selects |
| `box` | x?, y?, w, d, h?, top?, left?, right?, edge? | An isometric box: a 2:1 top face over a left and a right face, each pixel in the face its centre lies in |
| `tilemap` | x?, y?, tile, rows, legend, outside?, empty?, classes?, seed?, layout? | A character map drawn from this recipe's symbols and autotile templates, with variants, weights and neighbour rules; `layout: "iso"` lays it on a 2:1 diamond grid |
| `outline` | color, diagonal?, position?, width?, directions? | Outline every visible pixel in this buffer: outside rings, inside edge rings or both, in chosen directions |
| `dither` | x?, y?, w?, h?, color \| erase, density?, direction?, pattern?, offset?, seed?, scale?, over? | Ordered, noise or value-noise dither: draw (or erase) where a canvas-anchored threshold pattern is below the density |
| `shade` | x?, y?, w?, h?, points?, steps?, onto?, below?, shape?, density?, direction?, pattern?, offset?, seed?, scale?, over? | Move pixels along their colour's ramp: shadows and light that keep the palette on any surface |
| `reflect` | x?, y, w?, h?, or line, h?; color, own?, reach?, strength?, wave?, gap?, streaks?, smear?, phase?, seed?, over?, skip? | Mirror what stands above row `y` into the water below it, broken into strokes on ripples |
| `rewrite` | x?, y?, w?, h?, rules, empty?, steps?, chance?, limit?, seed?, rotate?, mirror? | Markov-style rewrite rules: small match grids replaced wherever they occur, in a seeded order |

Rectangle/ellipse/clear w/h are integers 1–512 (on a canvas wider or taller than 256, up to twice that side; dither and shade regions alike). Grid and symbol rows must be rectangular, at most 1024 rows of 1024 characters and 262,144 characters in all (256×256 in pose, crystal and wave sources), and use defined palette keys. Grid/stamp/copy scale is 1–16. Flip X/Y before rotation; rotation is 0, 90, 180 or 270 degrees clockwise; then scale. x/y locates the transformed grid's upper-left corner. Geometry is never anti-aliased.

A fin can be drawn with `{"op":"polygon","points":[[0,0],[7,2],[3,3],[1,6]],"color":"teal"}`. The last vertex connects to the first. The boundary includes its vertex pixels. The interior covers pixel centres between pairs of edge crossings (even-odd), including for concave or self-crossing outlines. Either winding draws the same pixels. Each covered pixel receives the colour once. Set `filled: false` to draw only the boundary.

### Font text and recoloured grids

`text` draws the built-in font: printable ASCII, western European accented letters (À–ÿ, including ß, æ, ø, ñ and ç, and Œ œ Š š Ž ž Ÿ), Cyrillic (Russian & Ukrainian, plus № and ₽), Japanese Hiragana & Katakana (including dakuten/handakuten and small kana), all 11,172 modern Korean Hangul syllables (`U+AC00..U+D7A3`), 165 ideographs of game menus (numbers, directions, elements and RPG words such as 開始, 終了, 設定, 魔法, 回復; no others, so most Chinese or Japanese sentences need characters it lacks), and symbols ¡ ¿ « » ‹ › ° © ® £ € ¥ ¢ · × ÷ ± – — … ‘ ’ ‚ “ ” „ •. Capitals are 7 pixels tall, lowercase 5, descenders 1 below the baseline, so a line is 8 rows and `y` is the top of the capitals; the accent of a capital (É, Ñ, Ü, Ё, Й) reaches 2 rows above `y`, so leave that room above the first line; on later lines the accent uses the gap between lines. A Hangul syllable or an ideograph is drawn in a 9×9 cell that starts one row above `y` and ends on the descender row, always 9 wide, so they line up in columns; at the default `lineHeight` of 10, lines of them are one row apart, and 12 reads better. Kana are 7 rows on the Latin rows, a little smaller than the ideographs beside them, as in print. Latin glyphs are as wide as their ink (1 to 5 pixels; kana up to 8), digits are always 5 so counters do not jitter, and a space is 3; with the default `spacing` of 1 a line of n Latin characters is about 6n pixels wide, so 40 characters fit a 240-pixel canvas. `\n` starts a new line (default `lineHeight` 10). `align` says what `x` is: the `left` edge (default), the `center` or the `right` edge of the text, and lines align the same way. `scale`, flips and rotation work as for grids. A character the font lacks (rare ideographs, emoji) is an error that names it; draw those yourself with `grid`. Text that overhangs the canvas is clipped and reported like any other drawing. `measureText(text, { spacing, lineHeight })` from `src/font.js` returns the width, the height and `top` (0, -2 when an accented capital on the first line needs the rows above, or -1 for a Hangul syllable or an ideograph) before you draw, and `hasGlyph(ch)` tests support. An outlined title with a drop shadow is two layers, the shadow first and a pixel down and right of the other, each a `text` followed by an `outline`. Use `outline` after it for a readable edge on busy backgrounds.

`remap` recolors grid characters for one operation only, `{"1": "4", "2": "#ffffff"}`: one authored shape, several color variants. `copy` takes `sx, sy, w, h` from its source (defaults: the whole source) and draws it like a stamp; it is what lets one template symbol hold every autotile quarter. Frame copies keep exact RGBA; their `remap` swaps exact colours instead of characters, with keys that name a colour by project palette key (any length) or hex: `{"op": "copy", "from": "walk-1", "remap": {"k": "r", "#ffffff80": "glow"}}` recolors a copied pose for a hit flash. Keys resolve against the project palette, so they match a pose drawn with it; values resolve like any other colour in the frame. A key cannot be transparent (frame copies skip transparent pixels), and two keys cannot name the same colour. `outline` works on the buffer it is in: frame `ops` outline everything drawn so far (including an opaque background, which leaves nothing to outline), layer `ops` outline only that layer. The default is 4-connected; `diagonal: true` also fills corners. Stamp clusters in a layer and finish with `outline` to get one silhouette around their union.

### Edges and shading: autotile, outline, dither, shade

`autotile` draws one tile of an autotile set from a template symbol two tiles wide and three tall (see [autotile templates](art-workflow.md#autotile-templates)): the four quarters that `mask` selects. `mode` is `blob` (default; N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128, reduced so a diagonal counts only when both of its sides match), `cardinal` (N=1, E=2, S=4, W=8) or `corner` (a tile that sits where four cells meet; its mask names the cells around that point that are terrain, NW=1, NE=2, SW=4, SE=8, and each of its quarters is the inner quarter of one of them). The autotile compiler emits one per frame, so a compiled frame reads as its mask and editing the template redraws every tile.

`outline` options: `position` is `outside` (default), `inside` (recolor the shape's own edge pixels) or `middle` (split the width; an odd pixel goes outside). `width` (1–8) adds rings. `directions` is a 3×3 grid centred on a visible pixel, with a dot in the centre, whose `x` marks the sides that get the line: `["...", "...", "..x"]` outside is a drop shadow (with `width: 2`, a longer one), and `[".x.", "...", "..."]` inside recolors only edges whose upper neighbour is transparent, a top rim light. It replaces `diagonal`. The canvas edge does not count as transparent, so a shape cut by the canvas gets no inside line there.

Set `"stableRims": true` on a recipe or pass `--stable-rims` to `render` (MCP option `stableRims`) for moving edges. This makes a line and its reverse cover the same pixels. Wide outlines mix four- and eight-neighbour rings for a rounder pen unless you specify `directions` or `diagonal`. A one-pixel diagonal still follows the pixel grid. For layered polygon paint and changing stamps the renderer learns the dark edge and common fill colours over each animation. A thin pose can keep the same outline as a broad one. Where ink consistently surrounds a part, the renderer follows the connected edge to repair gaps, including places where bright fill reaches the rim. Detached marks and unlined holes keep their colours. It preserves the silhouette and works before compositing. Animations that share a frame share the same evidence. Give separate moving parts distinct layer names. On diagonal stairs a lit face protects the corner even when the other exposed side usually takes ink. Check intentional shadow bands and highlights with this option off and on. It is off by default. Set the same field on a pose source before compiling to protect thin colours during rotation cleanup. The resulting recipe carries the setting.

`dither` draws `color` (or clears, with `erase: true`) where an ordered threshold pattern is below `density`. x/y default to 0 and w/h run to the canvas edge. `density` is 0–1 (default 0.5) or `[from, to]`, ramping along `direction`: `down` (default), `up`, `right`, `left` or `radial` (centre to edge). `pattern` is `bayer2`, `bayer4` (default), `bayer8`, `noise`, `value` or a custom matrix of ranks; low ranks turn on first, and a highest rank n gives n + 1 levels, so `[[0, 1], [1, 0]]` is a checkerboard at 0.5 and `[[0], [1]]` gives stripes. `noise` is seeded white noise with no period, for large areas, fades and dissolves where a Bayer grid would show; `seed` (0–2147483647, default 0, only with `noise` or `value`) chooses its order. `value` is seeded smooth noise: neighbouring thresholds are close, so a density draws connected clumps about `scale` pixels across (1–64, default 4) instead of speckle, for moss, rubble or grass patches. Its thresholds are equalized, so density is still the share of a large area that is drawn; `{"op": "dither", "x": 8, "y": 40, "w": 44, "h": 30, "color": "n", "density": [0.9, 0], "direction": "radial", "pattern": "value", "scale": 5, "seed": 3, "over": "g"}` grows a moss patch on the floor colour that thins toward its edge. Each pixel keeps its threshold for a seed, so raising `density` frame by frame dissolves pixels in one fixed order with no flicker, and a new seed per frame makes the noise boil. The noise is a seeded integer hash, the same on every engine. Patterns follow canvas coordinates, so neighbouring dithered areas line up; `offset: [dx, dy]` shifts the pattern (crawl it between frames). `over` limits the change to pixels of listed exact colors, so `{"op": "dither", "x": 24, "w": 8, "color": "S", "density": [0, 1], "direction": "right", "over": "s"}` is a shading band that never spills outside the stone color. Use dithering for transitions and bands, not for whole surfaces.

`shade` moves every pixel of its region `steps` along its colour's ramp (see `ramps`): −1 (the default) is one step darker, positive steps lighten, and the ends of a ramp clamp. A shadow is then right on any surface: `{"op": "shade", "shape": "ellipse", "x": 30, "y": 62, "w": 10, "h": 4}` darkens floor, moss and brick under a barrel each within its own colours. Colours on no ramp stay as they are, transparent pixels stay transparent, and diagnostics find no new colours. The region, `over` and the density field work as for `dither`, with a default density of 1, and a radial `[1, 0]` density with `pattern: "value"` breaks the region into patches. `shape: "ellipse"` keeps to the ellipse inside the region. `points` gives any other region by its corners (from `x`, `y`), in place of `w`, `h` and `shape`. `onto` names a key on the ramp of a light: every pixel takes the tone of that ramp nearest its own lightness, then `steps` (0 by default), so lamplight on blue snow is orange with the snow's drifts still in it, where a see-through colour blends to grey. Give the light a ramp of its own, from the ground's dark (violet, grey-brown) to the lamp's yellow, such as `#2f2a58 #5f4a78 #9a6a80 #d0907c #f4bd84 #ffe3ae`: the dark end of a flame's ramp is red, and dark ground lit with it looks like lava. What is far darker than the ramp's darkest stays as it is. In a layer, `below: true` also shades what the layers under it show, so a pool of light or a shadow is a layer that can move: `{"op": "shade", "points": [[14, 60], [22, 60], [28, 72], [17, 72]], "onto": "o", "below": true}` is window light on the ground. A recipe without ramps cannot shade.

`reflect` draws a lake's, a river's or a wet street's reflection. Draw the water (two or three flat bands) and everything that stands by it, then `{"op": "reflect", "y": 88, "color": "w"}`: `y` is the waterline and `color` the water's own colour. The picture above is mirrored downwards, `reach` rows of it (default twice the water's height) fitted into the water, leaning `strength` of the way to `color` (bright colours less, so lamps stay warm), swinging up to `wave` pixels and broken by `gap`, all growing towards the viewer; every colour is one of the palette. In a loop of n frames give frame i the `phase` i / n. `over` keeps it on the water's colours where the shore is not straight, and `skip` leaves colours out, such as the sky's. What floats further down has a waterline of its own. Draw a boat in its own layer and end that layer with `{"op": "reflect", "line": [[20, 70], [48, 76], [60, 72]], "own": true, "color": "w", "h": 20}`: `line` follows the foot of the hull from left to right in place of `x`, `y` and `w`, and `own` mirrors that layer's drawing alone, without the scene behind it. A wet street at night does not mirror: add `"streaks": true`, and each light above it (a window, a sign, a lamp and its pool on the pavement) comes down as its own stack of dashes in its own colour, with dark road between and nothing of what does not shine. Set `reach` up to the signs; `strength` dims it all, `gap` thins it. Draw the road as one dark colour first and nothing over it afterwards but rain. `"wave": 0, "gap": 0` is ice or a polished floor.

### Boxes, tilemaps and rewriting

`box` draws an isometric box from the top-left of its bounds. The top face's right edge runs `w` pixels across and the left edge `d` (both even), each half as far down; the left and right faces hang `h` pixels below it. The bounds are `w + d` wide and `(w + d) / 2 + h` tall: `{"op": "box", "w": 16, "d": 16, "h": 16, "top": "t", "left": "l", "right": "r", "edge": "e"}` is the standard 32×32 block of a 32×16 grid, and `h: 0` with only `top` is its floor diamond. Each pixel belongs to the face its centre lies in, so edges step exactly two pixels across per row, faces never overlap, and boxes laid on a 2:1 grid meet with no gap or overlap. A diamond's tips are two pixels wide and its widest rows `w + d - 2`: its corner columns belong to its neighbours on the grid. `edge` marks the top's front edges and the corner between the sides; a face given no colour is left out, and `outline` afterwards adds a silhouette line. In a sorted layer a box stands on its bottom row. For lighting, give its keys normal `faces` (`top` → `w`, `left` → `z`, `right` → `c`).

`tilemap` draws a whole character map into the buffer, so later operations see the composed room: a `dither ... over` the floor colour grows moss only on the floor, a `shade` darkens whatever a shadow lands on, and `rewrite` rules can find corners. `tile` is the cell size; `rows` are equal-width strings where dot and space are empty cells; `legend` maps each other character to a `symbol` drawn at the cell, `symbols` (variants picked by cell position, optionally `weights`), or an autotile `template`/`templates` with `autotile: "blob"`, `"cardinal"` or `"corner"` (drawn half a cell up and left, where four cells meet, so a corner map needs an even cell width and height and a square layout, never iso; in a symbol, frame or animation name `{corners}` becomes the four cells' characters, NW NE SW SE, for a layered set, and of several names those the set has no tile for there are left out, so a layer's variants land only on its plain tile) and an optional `match` string of characters counted as the same terrain. A legend entry of `null` is a context cell: never drawn, but counted by masks and rules. The legend and rules are the same as in scene tilemaps (see [the art workflow](art-workflow.md#scene-and-tile-review)):

```json
{ "op": "tilemap", "tile": [8, 8], "empty": "~", "rows": ["WWWW", "WFFW", "WWWW", "...."], "legend": {
  "F": { "rules": [
    { "symbols": ["floor-0", "floor-1"], "weights": [3, 1] },
    { "where": [".W.", "...", "..."], "symbol": "north-face" }
  ] },
  "W": { "rules": [
    { "templates": ["cap", "cracked"], "weights": [2, 1], "autotile": "blob" },
    { "where": ["...", "...", ".~."], "symbol": "cliff", "offset": [0, 1] }
  ] }
} }
```

Here a floor cell draws a floor variant and, when a wall lies above it, the wall's north face over it; a wall draws its cap and, when nothing lies below it, a cliff into the empty cell beneath.

`rewrite` applies up to 16 rules `{match, replace}`: equal-size grids of up to 8×8 palette keys. In `match` a dot or space matches anything; in `replace` it keeps the pixel. Choose an `empty` character (not a palette key) to match transparent pixels and to erase. Each step applies every rule in order: its matches are found on the pixels as they were when that rule started and applied in a seeded order, skipping any that would read or write a pixel the rule already rewrote in that step, so two overlapping fixes never both apply. `steps` (1–64, default 1) repeats, stopping early when nothing changes. `chance` (0–1) and `limit` (per rule per step) thin the matches; `seed` makes the result reproducible. `rotate` also matches the rules turned 90°, 180° and 270°; `mirror` also matches them flipped horizontally. Rewrites set exact colors. Example: moss on exposed tops, `{"op": "rewrite", "empty": "_", "rules": [{"match": ["_", "k"], "replace": [".", "m"]}], "chance": 0.7, "seed": 2}`. See `examples/shrine.json` for cracks, moss, dithered bands, a shading band, a rim light and a drop line.

## Inspecting

Look at every frame before exporting. Inspection renders its images in memory; the CLI saves the contact sheet only when given `--out file.png`. MCP inspection also saves an immutable recipe revision for later calls, without exporting assets.

- **Contact sheet**: one PNG with the selected frames left to right, top to bottom, on a neutral checkerboard with dark gutters. The response's `cells` lists the frames in order with their durations, a line per run that lasts the same and a run of numbered names as its ends (`"smoke-puff-0 … smoke-puff-18: 60 ms each"`), plus the layout (`columns`, `rows`, `scale`, `gap`). The default is every frame in project order; with no `scale`, a selection too big for one 4096-pixel sheet at scale 1 is sampled evenly, endpoints included, and `sampling` says so; with `beside`, each recipe's sheet is fitted to its share of the one image, so it may show fewer cells. `animation` shows one sequence in playback order, including reverse and pingpong. `frames` lists frame names in any order. The automatic scale is the largest, at most 16, that keeps each cell within 256px and the sheet within 1024px, or 1 when none does. `scale` (1–16) overrides it, up to 4096px of frames a side plus 2px gutters, so a still 4096 pixels wide shows whole at scale 1. `background` is `checker` (default), `transparent`, a palette name or a hex color, such as your game's backdrop.
- **Palette-key grids** (`grid: true`, CLI `--grid`): each distinct selected frame read back in the recipe's grid format. A pixel whose exact RGBA matches a single-character palette key shows that key; `.` is fully transparent. Any other color, whether a multi-character palette name, a literal hex color or a semi-transparent blend, gets a legend symbol: a digit, letter or punctuation mark that is not a palette key. Symbols belong to the recipe, not the request: multi-character palette names come first, in palette order, then other colors in the order frames use them. Every readback of the same recipe therefore agrees, and each response lists only the symbols it uses. `?` counts any colors left once the symbols run out. Grids are limited to 16,384 pixels in total. MCP prints them with x/y rulers; the CLI returns JSON `rows` that start at the region's top-left corner.
- **Region** (`region: {x, y, w, h}`, CLI `--region x,y,w,h`): crops every cell and grid to a canvas rectangle. Smaller regions are shown larger, so you can compare a face across a blink or read the pixels around a joint without printing the whole canvas. A small region of a few frames is enlarged by itself, each cell up to 256 pixels within a sheet of 1024 (a 64-pixel region of 4 frames at scale 4, of 64 frames at scale 1); otherwise pass `scale` (CLI `--scale`).
- **Patterns and strides**: in `frames`, `*` matches any run of characters and `?` one character, so `"flash-*"` (CLI `--frames 'flash-*'`) selects every matching frame in project order. A whole number that names no frame is a position from 0, and `"3-6"` that run of positions (CLI `--frames 0,2,4` or `--frames 3-6`). `step: n` with optional `offset: k` (CLI `--step n --offset k`) keeps every nth cell of the selection, frames or animation positions, from position k (counting from 0). Use it for long cycles with a repeating structure: in a strobe that alternates A and B frames, `step: 2` shows only the A frames and `step: 2, offset: 1` only the B frames, where `maxCells`'s evenly spaced samples would alias between them. The stride applies before `maxCells`; `sampling` reports `step`, `offset`, the original positions and the method.
- **Pacing**: with an `animation`, `every: 100` (CLI `--every 100`, 10–60000 ms) draws one cell per 100 ms of playback instead of one per frame, so a frame fills as many cells as it is held: a long hold is a run of equal cells and a quick step a single one, at most 256 cells. The 256-tick limit applies first. An explicit `maxCells` selects evenly spaced cells from those ticks, including both endpoints when at least two cells are shown. If the time samples exceed the sheet's capacity, the refusal gives a larger `every` or a change to the region or scale. With `beside` at automatic scale, the refusal names the limiting sheet and one interval that fits the whole stack (`choose every 31`). A frame shorter than `every` can fall between two cells. The reply's `timing.entries` (also with `diagnostics`) give each step's `start`, `duration` and `changed`, the pixels that differ from the step before: 0 is a hold, and a count far above its neighbours is a jump. `every` takes no `step` or `offset`.

- **Art review**: `view: "silhouette"|"grayscale"|"onion"|"tile"` (default `color`), `native: true`, `diagnostics: true`, `columns` (cells to a row, such as one walk of eight to a row) and `maxCells: 1..256`. Onion requires an animation and shows pink previous/cyan next neighbors by playback position. Tile repeats each selected frame 3×3 and adds `tiles`: per-axis `doubledRows`/`doubledColumns` (a line on both opposite edges that doubles when repeated), `wrapSteps` versus `interiorMaxSteps` (large value steps across the wrap versus across the busiest interior boundary) and a `suspicious` flag. A stroke that merely touches one edge is not flagged; the image is the evidence. Native adds a second 1× image, or, when the sheet is already 1×, replies `native: "same as sheet"`. Diagnostics are advisory and include timing evidence and per-frame `corners`/`strays` counts (pixels a `cleanup` change would alter); sampled previews report original positions and omissions. `frames` selects the cells in the preview. Diagnostics cover the whole project, including frames outside that selection. For off-palette colours, `palette` lists directly painted colours and `alpha-blend` lists results of translucent drawing or layer opacity. Each gives a count of distinct colours and up to 32 sample coordinates per frame. The same RGBA can appear under both when two pixels have different origins. Exact grids always use source colors. CLI flags: `--view`, `--native`, `--diagnostics`, `--max-cells`.
- **Guides** (`guides: {horizon, vanish, iso}`, CLI `--guides '<json>'`): a horizon row, rays from up to three vanishing points and an isometric diamond grid drawn over the enlarged sheet (not the native one), to check receding edges and 2:1 lines; see [depth and perspective](art-workflow.md#depth-and-perspective). Not with `view: "tile"`.
- **Laid over one another** (P-167): `stack: [["body"], ["body", "plate", "fin"]]` (CLI `--stack body,body+plate+fin`) draws each group of frames in one cell, the first at the bottom, as a game stacks separate frames (armour over a body, a light over a lamp); the cells are named `body+plate+fin` and take the other options as frames do. It replaces `frames` and `animation`. Sampling selects cells before composition. Distinct composite pictures may cover 16,777,216 source pixels in total. `grid` and `diagnostics` need the whole stack for their colour names and measurements, so split a larger stack into smaller sets. CLI `--under ground.json:tile` lays that frame of another recipe (its first frame without `:name`) under every cell, repeated from the top left: a sprite seen on the ground it will lie on. Not with `grid` or `diagnostics`, which read the recipe's own pixels.
- **Isolation/comparison**: `layers: ["body"]` isolates named layers (excluding unassigned canvas ops/corrections), and `reference: "revision-id"` compares to a saved recipe. CLI: `--layers body` and `--reference previous.json`. `palette: true` (CLI `--palette`) adds each palette key with its colour, its pixels over every frame and the layers or pose parts it colours, the keys of a ramp together dark to light: which keys to change for a colour variant (pixels are told apart by colour, so keys that share one are counted under the first, and `same` names them; `layers` lists every layer by name, for a `frames[*].layers[<name>].palette` patch). `beside: ["revision-id", ...]` (CLI `--beside blue.json,green.json`, up to eight) draws the same view of those recipes under this one in the one image, each under its name (the file's, or the revision's), for variants such as team colours; the reply's `stack` says where each starts. On the CLI an item may also be a shipped preset by its name, whole or one animation of it (`--beside smoke-puff,ice-spells:impact`), drawn with its own frames: a new effect seen beside the shipped ones of its kind (over MCP, compile each preset and pass its revision). `shipped` as an item (`--beside shipped`, `beside: ["shipped"]`) is the two shipped effects nearest the recipe in colour, canvas shape and how it plays. Recipes whose frames are not the same frames (different animations, as a new effect and a shipped one are) are drawn at one scale: the first whole where that fits, its frames in lines as wide as a row, and each of the others as one row of frames spread evenly over what it plays; each `stack` entry then has its `canvas`, `draws`, `thickest` and `loose`, `weak` says so where the first is plainly the small, thin or scattered one, `edges` where it draws along the canvas's top, left or right edge, and `look` says what the image and the numbers are. Such a look also counts the drafts of a new animation, by its name (read without case or punctuation; a name that starts with another's is the same animation, as `key_pickup_sheet` is `key-pickup`, and a draft already looked at under another name is that draft): until the eighth `weak` says which draft this is, which of its frames to look at enlarged next (by turns its middle, its start, its end, those that change least and its fullest) and to write down the part a stranger would point at first; after the first look `next` is one sentence. A `render` says when its draft was not looked at or is short of the eighth: in `weak`, or, checked against what was asked for (`--expect`, MCP `expect`), as the first problem of its `check`; that of the eighth or a later draft says in the `notes` of its `check` how many were looked at, and that the sentence written of each goes to the user with the animation. Which animation is new is told by its frames, each by its shape (its opaque pixels, whatever the colours, the timing and the canvas round them). A recipe whose every frame that draws something is a shipped preset's (a preset recoloured, retimed, with fewer frames or on a larger canvas) is no draft, and its look says so in `next`; one that keeps a quarter of a preset's frames (a preset cut by a smaller canvas or changed in part, which takes two drafts) is told what each kind takes until three drafts of it that differ in more than colour were looked at; any other is a new animation's from its first look. A recipe that plays several animations is not counted, nor one that goes by a shipped preset's name. The CLI counts by the look images themselves (each `--out` PNG carries what it showed, read from the folder of the image and of the recipe; nothing else is written), the MCP server in its `--out` store. Variants of one drawing are drawn whole, and so is every recipe when frames, a region or a scale is asked for. `native` adds the first recipe's own cells at 1×; `grid` is asked for without `beside`. See the [detailed semantics](art-workflow.md#inspection-options).
- **Parts** (`view: "parts"`, CLI `--view parts`): every pixel in one flat colour for the layer that drew it last, with the names in a legend beside the cells and in the reply as `parts` (`name`, `color`, `pixels` shown). A compiled pose names each layer after its part, so a pose source (`source`, or the `.poses.json` on the CLI) or its compiled recipe shows which part drew a stray pixel or lies on top where limbs cross, without bisecting with `layers`. Frame `ops` show as `frame.ops`, an opaque background as `background` and an unnamed layer as `layers[i]`. A final `pixels` correction over a drawn pixel keeps that pixel's part (a pose's inner lines recolour its outline); one on empty canvas shows as `frame.pixels`. With `grid: true` the grids hold one character per part and the legend names them. In JavaScript, render with `renderProject(recipe, { owners: true })` before `inspectProject`.

## Pixel fault reports

`diagnostics.widths` lists the largest changes between consecutive occurrences of a named part, including the return to the start of a loop. `meanSpan` averages the shorter horizontal or vertical run through each occupied pixel. `area` counts occupied pixels. `edgeInk` counts the dominant ink on the opaque edge and `double` counts where that ink continues a cell inward. The comparisons flag a change of at least 15% in span or 15 percentage points in ink coverage. When the longer axis and its length match, parts at least eight pixels long also get up to eight local comparisons. `local` identifies the strongest band, numbered from one along the occupied box from left to right or top to bottom. `reversals` reports a changing count of one-pixel teeth and notches on the opaque edge. Ordinary diagonal stairs do not count. A turn or a deliberate squash can do that too. The brief reply lists up to three changes and the full reply up to twelve.

When you request `inspect --diagnostics` or set `diagnostics: true` for MCP inspection, the brief reply gives one row per detected kind in `diagnostics.findings`. The `count` covers all measured frames. The `frame` has the most observations of that kind, with the first frame winning a tie. Its `x` and `y` locate the strongest observation in zero-based native pixels. Use `--full` or `full: true` for per-frame counts and up to 32 sample coordinates per kind per frame. A ramp can include a box for its extent. The [craft reference](agent-craft.md#pixel-faults) lists the seven measurements and the operations that can produce them.

Only `off-grid` and `mixed-size` can appear in `check.findings` on a render. If neither occurs the field is absent. These observations never fail a check. A delivery can also report `mixed-size` for an enlarged placement, bodies and ropes drawn at video resolution, or review marks drawn over enlarged cells. The canvas runtime returns a `mixed-size` advisory for arbitrary frame turns and stack transforms that change the grid. Ordinary whole-sheet enlargement keeps one common grid.

## Patching

Change a recipe with small edits instead of rewriting it. Over MCP, send the full recipe once: every successful response from `pixel_validate`, `pixel_inspect`, `pixel_patch` and `pixel_render` includes a `revision` id, and those tools accept `revision` in place of `project`. Revisions are immutable recipe snapshots saved in `<MCP --out directory>/.revisions/`, including edits that have never been exported. Restart with the same output directory to keep using earlier ids as undo points. Use an absolute `--out` path so changing the working directory does not change the store. Older ids can also be recovered from recipes in existing render folders under that directory. Unknown or damaged revisions produce an error; stored snapshots are never silently replaced. Snapshots are retained until you explicitly remove their files; keep the output directory backed up. The CLI patches files instead.

`changes` apply in order:

| Change | Effect |
| --- | --- |
| `{"set": path, "value": v}` | Replace a value, or add an object field |
| `{"insert": path, "value": v}` | Insert into a list before the selected item; `[-]` appends |
| `{"remove": path}` | Delete an object field or list item |
| `{"set": "frames[*].layers[plume].palette", "value": {"s": "#6a2c91"}}` | `[*]` is every item of a list, in a `set`, `remove` or `insert`: here one layer recoloured in every frame, leaving other layers that use the same key. Items without what the rest of the path names are passed over. `{"insert": "frames[*].ops[0]", "value": {"op": "stamp", "symbol": "stump", "x": 26, "y": 48}}` draws a prop behind every frame of a compiled effect |
| `{"paint": "frames[blink]", "value": [{"x": 9, "y": 7, "color": "k"}]}` | Set exact pixels in final canvas coordinates after all layers; `transparent` erases |
| `{"grid": "frames[blink]", "value": {"x": 9, "y": 7, "rows": [".kk", "~k."], "erase": "~"}}` | Compact correction; dots/spaces preserve, explicit erase clears |
| `{"move": "frames[blink]", "value": {"x": 9, "y": 7, "w": 3, "h": 2, "dx": 1, "dy": 0}}` | Move selected RGBA, clearing source; overlapping moves retain corrections |
| `{"recolor": "frames[blink]", "value": {"x": 9, "y": 7, "w": 3, "h": 2, "from": "k", "to": "g"}}` | Recolor exact matches in a region |
| `{"cleanup": "frames[run-2]", "value": {"corners": true, "strays": true}}` | Propose fixes for doubled corners and stray pixels as canvas corrections |

Regional actions accept an optional matching `mask` (`x` selects, `.` preserves). Canvas actions accept `scope: "frame"` or `"inherited"` (default); frame scope records compensating literal-color corrections on affected dependents and reports them. Named selections and guarded rebuilds use [overlay sidecars](art-workflow.md#rebuild-safe-overlays).

`cleanup` reads the rendered frame and writes ordinary `pixels` corrections, named by palette key where one matches. `corners` removes the corner pixel of an L-shaped step in a one-pixel line (a "double"), giving it the colour outside the step; filled areas and right-angle corners whose arms are longer than one pixel are left alone. `strays` gives a pixel the colour all eight of its neighbours share: noise in a fill, pinholes and isolated specks. An empty pixel closed in by drawn ones of several colours is a pinhole too, and takes the colour most of them have; so do the two cells of a hole that touch only at a corner. At least one must be `true`. Optional `x, y, w, h` and `mask` limit where pixels may change, and `colors` limits which original colours may change. The edit reports `corners` and `strays` counts. Check the comparison’s bounding box with `--grid --region x,y,w,h` when inspecting the saved recipe: eyes, sparks and deliberate corners are legitimate. `inspect --diagnostics` counts, per frame, how many pixels each option would change. They are counts rather than findings because most L-steps and specks in finished, hand-drawn art are deliberate; they matter most for rotated, rewritten, compiled or imported frames.

Paths use the same form as error paths, with an optional `project.` prefix: `frames[3].duration`, `palette.k`, `symbols.mossling[9]`, `sheet.padding`. In a list, `[name]` selects the item whose `name`, or string value, matches, and `[-]` is the end: `frames[blink].layers[body].ops[2].x2`, `animations.idle.frames[-]`. Quote unusual keys: `palette["dark.green"]`. Intermediate fields must exist, except that an insert can create the list it inserts into, and a `set` starts a missing top-level `sheet`, `palette`, `symbols` or `animations`, one level deep only (`sheet.columns` on a recipe without a sheet); `set` may add the final object field. Frame `ops` draw before the frame's layers. Use `paint` to correct the visible result directly; use `set` or `insert` inside layer `ops` when changing how that layer is drawn.

`paint` accepts a frame path by name or index and 1–262,144 `{x, y, color}` entries. Coordinates match inspection grids, with no layer-offset conversion. It updates the frame's `pixels` corrections, retaining only the last correction at each coordinate. Palette references stay editable. Remove `frames[blink].pixels` to reveal that frame's original drawing, or use an earlier revision to undo the whole patch.

A patch is atomic: if any change fails, or the result does not validate, the source and earlier revisions stay unchanged and no result revision is saved. MCP saves successful base and result revisions; the CLI saves only the outputs requested by flags. Patching reports:

- `edits`: each change with its resolved index path (`at`) and the value it replaced (`before`), or `created`. Paint edits report the number of submitted pixels; the comparison below reports their visible effects.
- `frames.changed`: every frame whose pixels differ, including frames that inherit from an edited frame, with a pixel count and bounding box. Up to 16 changed pixels can be listed with canvas coordinates and palette-key characters (`from`, `to`). Larger edits give counts for the most common colour transitions. A one-to-one recolour of four or more pixels also gives transitions. When more than eight frames change, or several frames have identical transition lists, the reply combines them: `count`, the `frames` by name, the `pixels` and `box` over all of them, the commonest `transitions` summed and, when the changes differ, the three frames that changed `most`. `unchanged`, `added`, `removed` and `durations` complete the picture, and `animations` lists changed sequences and loop settings.
- A timing-only edit gives the old and new milliseconds in `frames.durations`. When the canvas dimensions match and a visual comparison fits, MCP also returns a before/after PNG for changed, added or removed frames. Each row shows before on the left and after on the right. If two frames would exceed 4096px side by side, before goes above after and `imageNote` describes the layout. For pixel edits on existing frames, the comparison is cropped to the changed area plus 2 pixels.

CLI: `node bin/pixelbolt.js patch sprite.json --changes fix.json` previews the report. `--changes -` reads the changes from stdin as a JSON list. Add `--out sprite-v2.json` to save the patched recipe and `--image diff.png` for the before/after image. A timing-only edit shows the affected frames with their old and new durations in the reply. If no pixels or durations change, the image shows the first frame. A resize needs separate inspections. Existing files are kept unless you pass `--force`.

## Cutout walks from a PNG

Run `pixelbolt import sprite.png --cutout cuts.json --out hero.poses.json`. For MCP, call `pixel_import` with `path` or base64 `data` plus the same `cutout` object. The reply gives a compiled `revision` to render, the editable `sourceFile` and a `sourceRevision` for motion review. Set the character name with CLI `--name hero` or MCP `name` alongside `cutout`. A cutout manifest for the bundled 32 × 32 `examples/sprite-walk.png` is:

```json
{"views":{"right":{"feet":[[12,23,5,8],[17,23,5,8]],"mirror":true}}}
```

Each rectangle is `[x, y, width, height]` in the original frame, measured from its top left. Each foot (and each optional arm) takes a rectangle or a list of rectangles. A visible pixel can belong to one limb. Unselected pixels form the body. For short boots under a coat, add `"extendFeet":2` to the facing. The importer extends the top colour of each selected boot column up to two pixels behind the body. The original hem covers the shaft at rest. When the foot swings clear, the exposed shaft has the boot’s colour. A transparent gap, translucent pixel or another limb stops that column. Inspect the walk to choose the depth. For hand-picked joints use `overlap` on that view, for example `"overlap":[[12,23,5,2]]`. Its rectangles keep the original opaque joint pixels on the body beneath the moving limb. Pair the first arm with the first foot on the same anatomical side. Use `pixelbolt inspect imported.pixel.json --grid` after an ordinary PNG import to read coordinates.

The default pivot is the atlas pivot or the bottom centre of the input. Set `"pivot":[x,y]` to choose a different ground point. The importer adds a transparent margin of up to four pixels on each side and moves both the artwork and pivot by that margin. For example, a source ground point `[8,28]` becomes `[12,32]` with four pixels of padding, and stays at the same spot on the character. In Godot set `AnimatedSprite2D.centered = false` and use the negative exported `anchorPx` as its offset. Keep the margin when a toe reaches the edge of the standing drawing. Set `margin: 0` only when the cell itself must retain its dimensions and the motion fits inside. Each supplied view gets a standing pose and an eight-frame walk. Only a side with `mirror: true` gets a reflected opposite. For asymmetric gear, draw both profiles. To supply your own front, back and sides, put the equally sized views in a sheet, import with `--atlas` or `--frame`, and give each entry under `views` its imported `frame` name. The supported directions are `down`, `up`, `left` and `right`. Optional `stride`, `lift`, `bob` and `duration` tune each cycle. Finish with `pixelbolt compile hero.poses.json --out hero.pixel.json` and `pixelbolt render hero.pixel.json --out export`.

### Review all walk cycles

Run `pixelbolt inspect hero.poses.json --view walks --out walks.png` to review every phase of every named rigid walk in one call. In MCP, use `pixel_inspect` with `{"source":<pose source>,"view":"walks"}` or `{"revision":"<sourceRevision>","view":"walks"}`. A compiled recipe also works with its companion pose metadata from `compile --metadata meta.json`. Pass that file as `--metadata meta.json` when inspecting. In MCP, send the compiled `revision` and the `metadata` object returned by `pixel_compile` with `metadata:true`.

`walkReview.clips` groups candidate changes and comparison points by facing. Use the frame name and native canvas coordinates to look at the seam in the standing image and in motion. An exposed boot edge or an opening may be part of the design. Compare the silhouette, which part should carry each edge, and which surface should cover it in the step. The contact sheet shows selected frames. For a closer look, use `--frames <frame> --view parts --grid` on the source to identify the owner at a coordinate.

For an `underpaint-gap`, `symbol` and `localPixel` locate the closed cut in the drawing behind the moving cover. Sample the surrounding material there. For an `exposed-shaft`, use those same fields to inspect the upper foot drawing at full extension. For a `moving-edge` or `carried-island`, `pixel` follows the foot and `peerPixel` follows the adjacent drawing. Compare those two positions before transferring ink. A `foreground-crossing` records which part actually covered the other, even when their colours match. `standing-opening` and `standing-gap` show negative space that already existed. Inspect any remaining `new-opening` in the composite. A gap between two striding legs can be part of a sound gait.

Review each facing with `pixelbolt inspect hero.poses.json --motion walk-right --out right-review.png` or `pixel_inspect` with `{"revision":"<sourceRevision>","view":"motion","animation":"walk-right"}`. The eight-frame strip accompanies a list of clipped frames, newly separated pixel groups compared with the standing pose (including diagonal contact), the minimum number of visible foot pixels that share an edge with the rest of the character, and the maximum travel of each planted foot. A foot touching by a corner alone has zero edge contact. If the other foot covers the joint, the review hides it for a second measurement and lists the frame under `occluded` when the connection is intact. `weak` lists frames that still need a look. Pass your game's signed `speed` in pixels per second to measure slide along the facing axis. A side-by-side check reports whether the opposing clip is an exact reflection. Inspect the artwork when a costume or weapon should look different from the other side.

### When a boot crosses a carried prop

A motion review can report attached feet while a few rim pixels travel with the wrong part. Inspect the standing PNG enlarged, including outlines that share the boot's colour. Select the **visible pixels of the prop** in that drawing. A rectangle may include transparency. Use several narrow rectangles to follow an irregular rim. In a cutout, the part carrying the prop is usually `body` or a named arm instance such as `armA`.

For the bundled sprite, save `{"part":"body","pivot":[16,32],"rects":[[15,5,2,2]]}` as `track.json`. It selects four body pixels that stay visible through the walk. For another drawing, use its pivot and rectangles. Run `pixelbolt inspect hero.poses.json --motion walk-left --track track.json --out left-review.png`. MCP accepts the same object as `track` on `pixel_inspect` with the source revision, `view:"motion"` and `animation:"walk-left"`. The optional `pivot` is the ground point of the original drawing. It aligns the source rectangles with the padded standing pose. Omit it for rectangles read directly from the pose canvas.

Read `motion.cutout.track.wrong` for row runs with an unexpected standing owner. For each disputed pixel in `edgesToReview`, compare the neighbour coordinates on both layers. `ownerNeighbor` and `partNeighbor` identify adjacent pixels of a different colour on the current and proposed owner. A `null` means that side gives no direct colour evidence. Isolate that layer with `inspect --layers <owner> --frames <stand> --grid` before changing the cut. Follow both outlines to where they separate during the step. A dark corner that closes the boot over its coloured toe can legitimately cover a lantern at rest. Leave the visible contour with the foreground boot and, if needed, paint the concealed rim on the prop's editable part. A passing probe verifies the pixels you chose. To repair an import, put the confirmed rectangles in the facing's `keepWith` map, for example `"keepWith":{"body":[[5,26,3,1]]}`. A lantern carried by a moving arm belongs under that arm's name. Reimport and rerun the same probe. Each step reports how many correctly assigned pixels are visible and which layers cover the others. Temporary coverage by a passing boot can be correct. Pixels reported as `lost` need inspection. Tracking follows the same rigid drawing through translations and horizontal mirrors. For a generated mirror, use coordinates from its original standing drawing. For redrawn parts, examine `--view parts --grid` and the rendered art.

## Characters and motion review

For a four-direction top-down walk made of drawn pixel parts, start with `pixelbolt presets four-way-knight --out knight.poses.json` (MCP: `pixel_help` with `topic: "preset"` and `name: "four-way-knight"`). Its `walkCycles` entries pair each facing's standing pose with two feet and optional arms. The compiler generates eight steps per facing that export as Godot SpriteFrames. [Draw the views and tune the stride](animate-your-sprite.md#four-direction-walks-from-drawn-parts).

For a moving character, use `bone` limbs with length/width profiles, a `mass` torso with squash, and `rows` for detailed heads and props. For a slime or blob that sits on the ground, use a `flat` mass body and an idle motion with `squash` instead of `breath` ([examples/slime-idle.poses.json](../examples/slime-idle.poses.json)): it squashes and stretches with its base on `rig.ground` in every frame. Declare dark-to-light `ramps` and world `light` (default 225°). A figure is outlined once, round its silhouette: where a bone or mass outline falls inside it (an arm across the chest), it is drawn a ramp step below the part's base colour; `"innerLines": "outline"` keeps it in the outline colour. Relative `angle` follows the parent; legacy `rotate` stays absolute. Attachments resolve in any order while parts paint in listed order. A two-bone `reach` targets a canvas point; grid `views` preserve authored detail at key angles.

Assign `rig` roles (`body`, `head`, `legs`, `arms`, `tail`, `ground`, `rest`) and add `motions` for idle, walk, run, jump, attack or hurt. For a four-legged animal name `fore` and `hind` legs instead of `legs`, with an optional `chest` bone the gallop bends against the body and a `neck` that keeps the head steady: its walk is a lateral sequence with three feet down, `trot` moves diagonal pairs and `run` is a gallop with two flights ([examples/fox.poses.json](../examples/fox.poses.json); [four-legged rigs](art-workflow.md#four-legged-rigs)). Templates compile to ordinary recipes with named layers; `pixelbolt compile actor.poses.json --expand --out actor-edit.poses.json` exposes the generated poses. An authored pose with the same name overrides a generated pose. A jump tucks its legs in the air, a hand that would float beside the body gets more elbow bend, and a grid foot with a toe-up and a toe-down `view` rolls from heel to toe (feet without views stay flat). Keep the source authoritative and tune reach warnings, contacts and silhouette before export. [The full pose reference](art-workflow.md#structural-limbs-and-bodies) gives field ranges, defaults, points, joint rules and template parameters.

Use `pixelbolt inspect actor.poses.json --motion run --speed 48` or MCP `pixel_inspect` with `{source, view:"motion", animation:"run", speed:48}`. A compiled recipe/revision needs explicit `metadata` from `pixel_compile` with `metadata:true`. Review slide, signed ground error, key-pose spread and joint loop seams, and in a walk or run the gait: arms swinging against the legs (`armSwing`), knees nearly straight where both feet are down (`contactLegs`) and a walk's lifted knee not marched up (`kneeLift`); missing information is reported as unavailable, and a four-legged rig's gait checks are `null` while slide, ground and the loop seam measure all four feet. Contact checks sample frame onsets, not continuous travel during a held frame. The image shows at most 32 evenly spaced timing cells, fewer for big frames, while the numbers measure every frame; when cells are left out the reply's top-level `sampling` gives `total`, `shown`, `omitted` and `method`, and with every frame shown there is none (`motion.sampling` only says how contacts are sampled). A trajectory or arcs that do not fit the image are left out, with a `reason`. The review image also draws the **arcs**: one cycle's path of each foot and hand (the ends of the rig's legs and arms) and the top of the head over the first pose, magnified under the timing cells, near limbs solid and far ones dashed, with a ring where a foot lands on that foot, its hand and the head (white for the near foot, yellow for the far one). In a walk or run the foot's ring sits at the front of its loop and the hand's at the back of its arc: a hand ringed mid-arc swings a quarter cycle late, a head ringed at the bottom of its path crouches into each contact, and one foot's loop rising well above its partner's is a marched knee. `arcs` in the reply names each path's colour and the landings; checks that pass are no substitute for looking. In the studio, open the pose source, select **Motion** or **Show contacts**, and keep **Travel (px/s)** separate from playback speed.


## Organic motion

### Draw once and bend

A `pixelforge-poses` document can supply a `stroke` in place of `parts`, `poses`, rig motions and animation lists. The result is one named animation of ordinary poses. Use it for a tail, eel, frond or ribbon. Start with a short complete input such as this one.

```json
{
  "format":"pixelforge-poses","version":1,"name":"reed","width":64,"height":48,
  "palette":{"k":"#152440","a":"#39afae","y":"#fde38b"},
  "stroke":{"name":"bend","frames":24,"duration":80,"origin":[6,23],"outline":"k",
    "drive":[[0,0],[5,1],[9,0.8],[17,-1]],
    "branches":[{
      "name":"stem","spine":[[6,23],[19,23],[34,23],[52,23]],
      "widths":[7,9,7,4],"fill":"a",
      "swing":[0,12,21,32],"delay":[0,2,4,7],
      "points":{"base":[6,23],"middle":[34,23],"tip":[52,23]},
      "paint":[{"op":"line","color":"y","points":[[7,22],[19,22],[34,22],[50,22]]}]
    }]
  }
}
```

Save as `reed.poses.json`. Use `pixel_compile` with the source, or `pixelbolt compile reed.poses.json --out reed.json --metadata reed-meta.json`. Change the stripe once to repaint all frames. Keep the source for edits. `--expand` returns generated poses for hand corrections.

- `frames` is 1–256. `duration` is the hold per frame in whole milliseconds, 1–60000. `loop` defaults to true. `origin` sets the exported anchor, default [0,0]. `mirror` reflects the finished pixels, points and anchor in X. Coordinates are integer pixels within ±512 on the rest canvas.
- `drive` has 1–frames increasing pairs of zero-based frame index and pressure in [−1,1]. Interpolation eases around extrema. Equal successive values hold. Delays wrap for loops and clamp at the ends of one-shots. Give a one-shot enough recovery frames.
- Each of 1–16 `branches` needs a unique `name` and a `spine` of 2–24 stations. Consecutive stations must differ. A child's `parent` names another branch ending at its start. It inherits the parent's final position and turn. Parents may appear later. Paint order always follows the list.
- For turns **from the drawing**, give `bias` and `swing` one number per station. Both default to zero. The turn in clockwise degrees is `bias + swing × delayed pressure`. Each input ranges from −180 to 180. Turning a stem drawn at −60° by +45° still leaves it pointing up.
- For a particular **direction**, replace both tracks with `headings`. Give each station a pair of degrees at pressure −1 and +1. A root measures clockwise from right, a child from the posed parent tangent. For example `"headings":[[0,0],[-25,25],[-90,90]]` fixes the base and swings the end from straight up through right to straight down. Values are −360 to 360 and interpolate as written. Use `[170,190]` for a short turn through left. With either mode `delay` gives 0–256 frames per station, fractional allowed, default zero.
- For a folding fan give each child `headings` and `"edgeOn":0`. This multiplies its angles by the sine of the parent's final direction minus `edgeOn` (−180 to 180°). Both children follow the same tangent when horizontal. At a downward turn a positive angle opens left and a negative angle opens right. They keep their sides on the upward turn. Try opposing tip pairs `[40,40]` and `[-40,-40]`. Spring and pin values on the child act before this scaling. Omit `edgeOn` for an ordinary independent branch.
- Optional `follow` runs a damped spring at moving stations after the first. Defaults are `{"stiffness":240,"damping":0.75,"inertia":1,"falloff":1}`. Ranges are 4–2500, 0.05–2, 0.25–4 and 0–4 respectively. More falloff slows the outer stations. A looping response must settle within 64 passes.
- Optional `pins` blend selected angles over the solved result, in order. For example `[{"joint":3,"at":21,"angle":12,"hold":3,"blend":4}]` holds station 3 at 12° on frames 21–23 and blends for four frames on either side, across the seam here. `hold` defaults to 1. A pin cannot overlap its own blend. A branch accepts up to 32 pins.
- For a ribbon supply `widths` in pixels (1–128 at each station) and `fill`. Its paint is clipped to that ribbon. For a hand-shaped silhouette omit both and draw the silhouette in `paint`. Use single-character palette keys except space and dot. A stroke-level `outline` adds one pixel outside the union of the branches. Leave a pixel of room around it. Ribbons and bones count fill pixels separately from the outline.
- A branch accepts up to 256 paint items. Supply `color`, `op` of `polygon`, `line` or `pixel` and `points` with at least 3, 2 or 1 vertices respectively, up to 128. Pixel items place individual dots. Add intermediate vertices where a long edge should curve. Vertices and named branch `points` share the rest deformation. Nearest ties follow the spine order. The compiler samples the transformed segments before rounding to pixels. With `stableRims` enabled, a first polygon enclosing another polygon defines a skin. Nested paint stays on that skin. Attached branches with the same base key share the outer contour. Explicit paint outside the skin can still extend it. Compare the result with the option off for intentional seams or small points.
- Limits per stroke are 128 stations, 64 distinct point names, 4096 bound paint and point vertices, four million spring steps and 67,108,864 raster work units. Usual pose and recipe limits still apply. `metadata.stroke` gives counts including unique cropped poses and symbol cells. Check warnings for clipping and self-intersections.

### Compare movement

Save `{"chain":["base","middle","tip"],"relative":"base","fps":12}` as `points.json`. Run `pixelbolt inspect reed.poses.json --motion bend --track points.json --out study.png`. After revising the source, pass the earlier compiled `reed.json` with the `--reference` option. In MCP use `pixel_inspect` with `source` or `revision`, `view:"motion"`, `animation:"bend"`, the object as `track` and an optional compiled recipe revision as `reference`. In Studio open **Trace and compare** on a clip with named points.

The ordered `chain` takes 1–16 distinct names. Track each path through a fork separately. Optional `relative` subtracts translation. `layers` inside `track` selects a mask for area and coverage checks. `region` is a shared [left,top,width,height] crop. Both canvases must match. `referenceAnimation` selects a different clip on B. The default `clock:"elapsed"` follows each clip's actual holds. `clock:"phase"` fits B to one pass of A. Use `fps` to locate omitted exposures and those beyond the last sample on a delivery grid.

The first column shows trails. The others show selected times in `columnsMs`. Read `motion.traces` for ranges, peaks, gaps and turn lags. `fromPreviousY` is signed downwards from the preceding point. For a chain through the last stem segment, joint and tip, `motion.joints[].continuationY` counts occurrences where both segments point up together or down together. Level, missing and folded-back triples contribute to neither count. `changeFromReference` subtracts B from A. Inspect the frame pairs suggested by `findings` in motion. Rigid parts, squash, occlusion and deliberate holds can all be intentional.

The output also includes `study.review.html`, `study.trace.json` with occurrence samples and, for GIF-compatible holds and size, `study.A.gif` and `study.B.gif`. MCP returns the folder in a text block. The HTML clock is authoritative for phase comparisons and odd durations.

### Contacts and distance

For a walk with explicit contacts on every pose, try `track` of `{"contacts":true,"travel":true,"fps":25}` in motion review. Supply a pose source or matching compiled metadata. `motion.contactTrack.cues` lists new plants by occurrence. A contact held through the seam stays planted. A one-shot's initial pose is state. The optional grid gives each cue's first sample and lateness, or a null sample past the end.

`travel` needs a loop and signed speed. It gives positive horizontal steps in 1/256 pixel units and a separate direction. The estimate uses planted feet relative to the frame anchor and clamps each step to half through 1.5 times nominal travel. Airborne intervals fall back to nominal speed. Check conflicting feet, vertical drift and slide during holds. In JS, `crossedContacts(track, from, to)` returns at most 256 starts after `from` through `to` inclusive on a forward, unwrapped millisecond clock.

### Bake a moving assembly

Use a `pixelforge-scene` with explicit `duration`. Give each animated placement an `animation` and optional `phase` (0–60000 ms into the selected clip, including after a cue). A named placement can attach to another attachment. Cycles fail. A missing point or hidden parent hides the whole branch. Drawing follows the usual sort and list order.

Use `pixelbolt compile ship.scene.json --out ship.json --metadata plan.json` or `pixel_compile` with `metadata:true`. The `play` animation keeps every distinct boundary, including cues, different holds and phase offsets. Each visible placement becomes a layer. Point names are prefixed with the placement name and a hyphen. Metadata gives upper bounds, symbol reuse and actual drawing work.

Choose fixed sprites, constant lift, point attachments and state cues. Use the scene player for camera motion, animated lift, trajectories, tilemaps, repeats, shading, haze, lighting, shadows or extra texture passes. The bake allows 64 placement layers, 256 exposures and 4,194,304 total frame pixels. Choose a shorter window if the union is too large. A finite sequence or a window that cuts a loop produces a one-shot.

## Scene reactions and motion delivery

### Trigger a one-shot from a simulation

Give a finite scene a `duration` in milliseconds. Put a `pixelforge-bodies` source under `assets.sim` and a compiled spark recipe under `assets.spark`. Files resolve relative to the scene. The named instance plays the simulation's one non-looping animation. A reaction identifies that **instance** and a child **asset**. For example, these two fields belong in the scene.

```json
{
  "instances": [{"name":"glass","asset":"sim","animation":"crate-smash","at":[0,0]}],
  "reactions": [{"id":"chips","source":"glass","on":"break","body":"pane",
                 "asset":"spark","animation":"flash","anchor":[4,4]}]
}
```

Choose `body` or a nonempty `except` list of names. Omit both for every successful split. For `on:"hit"` give `minSpeed` in pixels per simulation frame. One strongest point per body pair and displayed frame competes. A `cooldown` of 2 suppresses the next two frames of that pair. A hit can involve either body. For `on:"spray"` use one non-looping liquid with surface whitewater and omit body filters and hit settings. Bubbles and emitter sparks do not count.

Place the parent at fixed `at` with a fixed anchor, no phase or sequence. An event snapshots its position, taking account of simulation subpixels, anchor, lift and scale. Set child `anchor` in child pixels. Optional `offset` uses scene pixels. `behind:true` puts the child immediately before its parent. The one-shot hides when its final hold ends. Moving the glass and rebuilding moves both the time and location of its burst. Up to 32 rules and 256 placements in total. Overflows fail with a field and frame.

Use `pixel_scene` or the `scene` command for preview and export. The bundle contains ordinary placements in `scene.json` and the plan in `alignment.json` under `authoring`. Use `compile` with `--metadata` or `pixel_compile` with `metadata:true` for a fixed sprite assembly. JavaScript `planScene(resolvedSource, {expected: savedPlan})` rejects stale results. Use `renderScene(result.scene,{time})` for arbitrary seeks. Rebuild from the original source when editing.

### Drive smoke with fire

In a scene, bind direct **asset** names with `fieldRoutes`. The donor is a powder source with a single clip. The receiver is a single non-looping gas effect with `receiver:true`. It may omit `emitters`. Both can be placed in the scene. Use congruent grids or enlarge the smaller placement to cover the same area.

```json
[{"id":"rise","from":"fire","to":"gas","signal":"burn-enter","bin":8,
  "threshold":2,"cooldown":6,"limit":3,"offset":[0,-5],
  "puff":{"radius":1.8,"density":1,"temperature":0.9}}]
```

`burn-enter` counts newly occupied burning cells at the end of each powder step. `ignite` counts lighting events inside that step. Moving fuel can produce only the former. Defaults above except offset, which defaults to [0,0] in receiver cells. Each bin that meets the threshold and has cooled down competes by count, then row and column. A losing bin can compete again next step. A cooldown of 6 admits a bin again six raw steps after its last accepted request.

The bin centroid is mapped between cell centers. The request reaches the first gas boundary **strictly after** publication, even with unequal holds. Events before the clip, beyond the receiver or off its grid are counted. Inspect `authoring.fields` for those counts and the exact receiver `puffs`. Replay with `compileFluid(gas,{puffs})`. This is one way, limited to 16 routes, 4096 requests and 256 puffs per receiver frame. No water or momentum is exchanged.

### Space props on tilemaps

Add `scatter` to a scene with named tilemap placements of the same dimensions. This example adds rocks and bushes, writing identical keys on the art and shadow layers. Use existing legend entries.

```json
{"ground":"ground","layers":["things","shadows"],"allow":"g","variants":"rb",
 "seed":7,"density":[2,3],"radius":1.5,"origin":[0,0]}
```

`density` is the fraction of eligible cells offered before spacing. A cell must beat all eligible neighbours within the radius, even neighbours that lose elsewhere. `footprint:[left,top,right,bottom]` extends clearance around the cell. `protect` lists local [x,y,width,height] boxes. Blank target keys are space and dot. Existing decoration and placements standing on the map stay protected. `origin` gives the signed global cell of the top left. `region` is a local [x,y,width,height] write window. Rebuild each window from the same original full map, keeping its surrounding cells for competition. Merge `authoring.scatter.picks` by local x and y before drawing. Reusing already scattered rows treats those marks as hand-painted blockers.

### Footfalls and distance

For a pose source, save the compiled recipe and its metadata. When rendering, supply the metadata file with `--metadata` and the settings file with `--motion-track`. In `pixel_render` pass the same settings as `motionTrack` with `metadata` inside it. For build bundles use `motionTrack` on the output. A pose entry supplies its own metadata.

```json
{"animation":"walk","travel":true,"cues":[{"name":"swish","position":2}]}
```

Each position is a zero-based occurrence. Supply `contacts` as one array of point names per occurrence for manual art, using [] for flight. A foot starting a plant generates a cue. A one-shot starts silently, and a loop compares its last pose with its first. Optional artist cues can specify a `marker`. Add `until` for a visible interval ending just before that occurrence. A missing point hides the attachment.

Request `travel:true` only for a horizontal loop with signed `speed` in native pixels per second, either explicit or in pose metadata. The fit uses consecutive planted offsets relative to the current pivot. It measures drift, rounding, held travel, disagreements and cycle length. Check `fallback` if the track stays time-only. For explicit travel give positive integer `steps` in units of 1/256 native pixel, one per occurrence, and `direction` 1 or -1. Omit `travel` in that case. See the game integration guide for player code.

### Video events

Use `sequence --events` or `sequence.events:true` on an MCP export. Keep `events.json` beside `sequence.json`. Compare `occurrences` with `omitted`, both counting repeated occurrences across passes. `events` gives source time `at`, zero-based sample, `lateMs` and first unheld `visual` sample. The terminal list holds crossings inside the requested interval after the last picture. Flush once on completion. The event clock advances on every video frame even on twos. The baked picture always evaluates the source at its real age.

An ordinary recipe reports exposure starts. Pose sources with complete contacts report plants. Supply `--motion-track` to include explicit artist cues. A single one-shot body simulation reports breaks. Scenes report accepted reactions and gas requests. Powder sequences report the visual grid. Use `sequence.json` to verify the source and event file hashes. Exact frame counts, cycle closure and held phase describe timing only. Review the seam visually.

### Paper2D

`render --paper2d` or `pixel_render` with `paper2d:true` adds the optional importer and a hash manifest. The automatic map occupies slot zero. Supply `normal` to override it. `emissive` takes a matching recipe with the same ordered frame names, an untrimmed grid and a normal pass in slot zero. Only the colour pass determines sprite geometry. The editor script defaults to unlit materials. Run it explicitly inside the editor with a new destination and `--sockets` to convert anchored points. See the game integration guide for the console command and read-only comparison.

## Efficient workflow

1. Use a 16×16 or 24×24 canvas and 4–8 colors. Establish the silhouette as a readable grid.
2. Save repeated components as symbols. Name colors semantically for shape operations; use one-character palette keys in grids.
3. Build one good resting pose. Create frames with `from` for small changes, or stamp body parts in separate layers for movement.
4. Start at 80–200ms per frame. Add holds intentionally by increasing a pose's duration. Group sequences by behavior: idle, walk, jump, impact.
5. Validate, inspect, patch, repeat; render when the art is right. A valid JSON document can still have a bad silhouette, wrong facing or a jerky loop. Check each animation's contact sheet, read a region grid before editing exact pixels, and confirm each patch changed only the pixels you meant to change.
6. Save the JSON source with the output bundle. Inherit poses instead of repainting the entire image where possible.

## Calling the tool

CLI: `node bin/pixelbolt.js inspect sprite.json --out sprite-frames.png`, optionally with `--animation idle` or `--grid --region 4,6,8,6`; `node bin/pixelbolt.js patch sprite.json --changes fix.json --out sprite-v2.json` for targeted edits; then `node bin/pixelbolt.js render sprite.json --out output/sprite`. `autotile` (and `compile` of an autotile source) takes `--preview <new.png>` to write every tile over a test map. Files that `compile`, `autotile`, `import` and `overlay` generate, and the examples, use compact formatting: anything that fits in 120 columns (a frame, an operation, an animation) stays on one line, and pixel grids keep one row per line.

A colour given as an option (`--background`, MCP `background`) is a palette name or a hex colour. A shell reads `#` as the start of a comment, so quote it (`--background "#17191d"`) or leave the `#` out: six or eight hex digits that are no palette name are read as the colour (`--background 17191d`). Colours written in a recipe keep their `#`.

CLI sharing is opt-in: `pixelbolt share <recipe.json|->` prints a playground link to the resolved source, including wave, crystal, falling-sand and rigid-body sources, which the playground compiles and keeps editable; `render` and `scene` accept `--embed-recipe`, and `import image.png --embedded --out recipe.json` recovers its source. MCP `pixel_render` accepts `share: true` and `embedRecipe: true` for the same resolved recipe. Links carry the recipe text and engine version in the URL fragment, which browsers do not send to a server; PNGs carry them in a compressed recipe chunk, for recipes up to 1 MiB (the most a PNG can carry and still open in Pillow); a larger recipe is refused, so share its file or a link instead.

With Node and the drawing API installed, `pixelbolt help draw png` prints a complete script. The same text comes from `pixel_help` with `topic: "draw"` and `name: "png"`. Save it in a new file named `draw.mjs`, edit it and run `node draw.mjs`. Choose `gif` for one animation, `sheet` (the default) for frames, atlas and GIFs, `walk` for planted feet or `game` for a full export. Help only returns text.

MCP: call `pixel_help` once for a short quick start. Its `topic` returns one longer document when you need it: this guide (`guide`), the [art workflow](art-workflow.md) (`workflow`), the recipe's JSON Schema (`schema`), a complete recipe (`example`), or a source format's schema (`poses`, `scenes`, `autotile`, `fx`, `fluid`, `wave`, `crystal`, `bodies`, `normals`). The guide, the workflow and the craft notes are long, so without `name` each returns its opening and the list of its sections with their sizes. With `name` set to a section's heading (or its start, such as `"Depth"`) it returns that section alone, or for a section over 12 KB (`"Fluid effects"`) its opening and the list of its parts, each read the same way (`"Whitewater"`). A word that starts no heading (`"apex"`, `"gifScale"`) returns the paragraphs that mention it, cut to the table rows, list items and sentences that do; `"all"` is the whole document and `"Fluid effects all"` a whole section. A schema topic is read the same way: without `name` an outline of its properties, with a path of property names (`"effects.bodies"`) that part as JSON, and with `"all"` the whole schema. From a shell, `pixelbolt help <topic> [section]` prints the same, such as `pixelbolt help workflow "Fluid effects"` (`quickstart` for the quick start).

The tools describe `project` only briefly; the server checks every recipe and names the path of any mistake. Send `{ "project": <recipe> }` to `pixel_inspect` (plus any inspection options) or `pixel_validate`, a cheaper check without images. Afterwards pass `{ "revision": <id> }` instead of the recipe, and use `pixel_patch` for edits (or `overlay` to apply a saved correction overlay). When the art is right, call `pixel_render` with the revision. Rendering returns the output `directory`, the key files relative to it (sheet, atlas, `name.pixel.json`, CSS, preview and animations, with `frames/<frame name>.png` standing for the one PNG of each frame), and `animations`: by name, how many frames each plays, its `duration`, whether it loops and, where its frames all last the same, its `fps` (two decimals, or three significant figures under 1; the first 16 animations, the rest named in `moreAnimations`; validate, inspect and compile replies describe them the same way, a still tile set has no rate, and the export's README.txt times every animation of two or more frames) and a PNG contact sheet of **every frame**; pass `listFiles: true` for every path. The CLI's `render` and `scene` reply the same way: the absolute `directory` once and `files` relative to it, without each frame unless `--list-files`. `compile`, `autotile` and `import` write their metadata only to `--metadata <new.json>`; without it the reply says so instead of printing it. Clipping lists the first 16 places, with `clippingOmitted` for the rest. Its `preview` metadata gives the region, sheet layout and cell names/durations. Add `"animation": "idle"` to preview that sequence in expanded playback order, including repeated poses; all animations are still exported. Every render gets a unique output directory, so iterations do not overwrite earlier results.

Large `pixel_render` previews are automatically sampled to stay inside inspection bounds; all animation frames are still exported. The response explicitly includes `preview.sampling` and a `playback` HTML path when rendering. Use `pixel_inspect` with a narrower selection for omitted detail. Contact sheets are static, even when arranged in playback order.

## Presets

To export a preset sheet, atlas, recipe, GIF and review image in one call, run

```sh
pixelbolt render --preset campfire --frames 8 --recolor frost --gif-scale 4 --look --out fire
```

Over MCP, use `pixel_render {"preset":"campfire","frames":8,"recolor":"frost","gif":{"scale":4}}`. As in compile, Pixelbolt recolours the effect, thins each longer animation and then crops or pads to any requested size before checking `base` or applying `changes`. Choose a frame count that divides the original loop to keep an even step. Read `change.kept`, `change.recolored` and `change.warnings` when present. Use `animation` to preview and check a single animation while exporting all of them.

Full CLI preset listings reuse measurements in `output/.presets` when the project already has an `output` directory. Name searches can read that cache. Listing presets in a fresh project leaves the folder empty.

Topic `presets` lists the shipped presets read from the package's `examples/` folder: every `*.fluid.json`, `*.fx.json`, `*.stack.json`, `*.wave.json`, `*.crystal.json`, `*.powder.json`, `*.bodies.json`, `*.poses.json` and `*.autotile.json` source and each plain recipe whose animations all loop (the coin spin, the ember) and that no source there compiles to, each as one line under its name: kind, size, frames (and in how many animations, when more than one), loop or one-shot (or both), colours and what it is for. With `"full": true` (`pixelbolt presets --full`) each is an object instead, with its `name`, `kind`, `file`, `size`, `frames`, `plays`, `colors`, `for` and every animation's frames. Pixelbolt reuses measurements shipped with the same engine and resolved source. It compiles the remaining presets. After 20 seconds MCP may list some as `unmeasured` with a `note`. Once the export directory exists, the MCP server keeps those measurements in its `.presets` folder, one file for the engine's exact code, so later listings read them instead of compiling (past the 20 seconds too) and a changed preset or engine is measured again. Topic `preset` with `name` returns one preset's source with any file it names inlined, ready to edit and send to `pixel_compile` as `source` (a plain recipe preset is already a recipe: send it as `project`). A name is the file name without `.json` and its format word (`smoke-puff`, `fire-spells`, `hero`); when two presets would share one, both are named with their kind (`torch.fluid`). One effect of a preset that holds several goes by `<preset>:<effect>` (`ice-spells:impact`): that effect alone, with only the symbols and colours it uses, a small source to build a new effect on. The CLI's `pixelbolt presets [name]` prints the same, and `pixelbolt presets ice-spells:impact --out <source.json>` saves it.

With `recolor` (`--recolor` in a shell, and on `gif --preset`) an effect is compiled in other colours: a `pixelforge-fx`, `-fluid`, `-wave` or `-crystal` source or preset, in a theme (`fire`, `frost`, `water`, `lightning`, `earth`, `wind`, `poison`, `nature`, `holy`, `arcane`, `shadow`, `blood`, `spirit`, `rose`, `ash`), one colour's shades and tints (`"#7a3fd6"`, or `7a3fd6` where a shell reads `#` as a comment) or colours from dark to light (`"#24123d,#7a3fd6,#f0d8ff"`). Only palette colours change, so every pixel, frame and light is where it was: a colour takes the theme's colour of its own brightness, and a grey (smoke, stone, steel) stays. What the source draws rather than generates keeps its colours: an emitter's sprite, a fluid's obstacles and bodies, an underlay or overlay, a character from another file. The reply's `recolored` names the `theme`, the keys `changed`, the keys left `grey` and, by drawn thing, the keys `kept`; `"frost sprites"` recolours what is drawn as well, `"frost +holder"` one drawn thing, `"frost -W"` one key fewer. `"arcane greys"` gives the greys the theme's cast too, half way to its colour, so a comet's smoke trail is mauve and still smoke; `"arcane +s"` tints one grey key. A build entry takes `compile.recolor`, and keeps a key its `palette` sets. Other art changes colour by a patch of its palette.

A preset compiled as something else takes its name with `--name` in a shell (`compile --preset frost-nova --recolor poison --name poison-nova --out poison-nova.json`; a build entry's `compile.name`): the recipe is named `poison-nova`, and so are the animation and the frames the compiler had named for it, so the sheet, the atlas, each GIF and every frame file carry the name. Animations with names of their own (a spell set's `projectile-0`, a rig's `walk`) keep them. Over MCP, a render's `saveAs` names the files, and a patch of `name` the recipe.

For a first look, `pixelbolt presets --brief` lists names by kind without measuring the presets. Add a search as in `pixelbolt presets --find "blue torch" --brief` or call `pixel_help {"topic":"presets","find":"blue torch","brief":true}`. Read up to four matches, with an exact name first. `more` counts the others. `recolor` maps an effect to a suggested colour. On a miss the short reply points to a runnable drawing example. It can also give you a colour theme, related names by colour or kind, or parts to try. When you ask for a subject in motion, `relatedByKeyword` gives weaker leads such as a mention in a description. A match on motion alone leaves the subject open. Omit `brief` for full instructions and all matches.

For one clip, try `pixelbolt presets --find "fox run" --brief` or `pixel_help {"topic":"presets","find":"fox run","brief":true}`. Use both names, in either order. The brief search also understands common descriptions such as “a running fox GIF” and “fox run sprite sheet”. You can include a size, frame count or rate, as in “48×32 walking fox at 12 fps”. The reply always gives the native size and clock. Check both before export. A short name such as “knight walk left”, “ice impact” or “fireball 45” can also select a unique clip. A unique match gives the `animation` name and a line for that clip with size, native frame count, playback and total milliseconds. Pass that name to `preset('fox',{animation:'run'})` in a drawing script. A full preset name always wins. The full listing includes `durations` in milliseconds for up to twenty clips per preset. Tile sets have no playback clock.

With `find` (`pixelbolt presets --find "poison nova"`) the listing is only the presets a few words mean: those whose names hold the most of the words, with those the words mean by another name (`shockwave` finds the nova, `comet` the meteor, `barrier` the shield, `thunder` the lightning), else those whose lines or animation names hold them. A word matches whole or without a plural or `-ing` ending. A colour or an element beside the thing (`"poison nova"`, `"blue torch"`, `"arcane meteor"`) finds the thing, and the reply's `recolor` gives the call that compiles it in those colours; a preset already made in that element (`"ice bolt"`: `ice-spells`) is found as it ships. `animations` names the animations the words match inside a set (`projectile-0` to `projectile-315` in a spell set), for `animation` to compile alone, and `also` the kinds of preset the words name. `parts` names the pieces of shipped effects that draw what the words name (`shards`: the flying shards of `ice-spells:impact`), each with what to copy from it, for [an effect no preset covers](agent-craft.md#new-effects).

## Sprite stacks

A `pixelforge-stack` source describes a solid sprite in horizontal slices. Give each slice the same top-down grid of palette keys, working from the ground up. Dots and spaces are air. A heading draws the first solid face visible at each output pixel. All headings share a canvas and a ground anchor, so the turn stays registered.

```json
{
  "format": "pixelforge-stack", "version": 1, "name": "crate",
  "palette": { "d": "#6e3f2e", "w": "#a46543", "l": "#cf8a57", "s": "#ffe299" },
  "ramps": ["dwl"],
  "slices": [["www","www","www"], ["www","www","www"]],
  "paint": [{ "face": "south", "at": [0,0], "rows": ["s.s", ".s."] }],
  "projection": "iso", "headings": [0,45,90,135,180,225,270,315]
}
```

`resolution` sets output pixels per source unit, an integer from 1 to 8, default **4**. The renderer projects the solid at that resolution using exact palette colours. To enlarge a finished frame, use a whole-number display scale. `projection: "iso"` puts heading zero on the 2:1 ground axes, and `cell` in place of `resolution` puts the stack on a map's grid ([below](#on-a-maps-grid)). The default `oblique` view shows the south side at zero degrees, and lets you set `squash` from 0.25 to 1 (default 0.65). `pivot: [x,y]` is the centre of a ground cell, defaulting to the middle cell. `spacing` is 1 for assembled slices, up to 8 for an exploded view. `headings` takes 1–256 distinct whole degrees from 0 to 359 in playback order, defaulting to 16 views around a turn. `duration` sets milliseconds per heading (default 80). Each frame is named `heading-<degrees>`, and `turn` loops them; [animations](#parts-and-animations) add their own frames after these.

To paint a wheel, stripe or window, draw it straight on in `paint`. The horizontal coordinate increases with x on the north and south faces, with y on the west and east faces. Row zero is the highest slice. Each nonblank brush cell finds the first solid cell seen from that side. Depth zero paints only that face. A positive `depth` also colours that many solid cells inward, stopping at the first gap. Blank brush cells skip and later face strokes can repaint earlier strokes. A model can be up to 128 × 128 × 64 cells. Palette keys can use RGBA hex. A ray tints once on entering a continuous run of glass voxels, resumes after air, and stops at opaque geometry. PNG sheets and animated PNGs preserve partial alpha. A GIF can show glass composited onto one chosen background. The compiled frames must also fit the ordinary recipe pixel budget.

To reuse a drawing, define `"decals": {"hub": [".s.", "sss", ".s."]}` and place it with `{"face":"south","at":[9,7],"decal":"hub"}` in `paint`. A placement can set `flipX`, `flipY` and `depth`. Its top-left origin stays fixed under mirroring. Editing the named rows updates every placement. An eraser such as `{"face":"south","at":[10,8],"erase":["x"]}` peels the most recent paint contribution at that cell on that face, including its depth. A second erase reaches the next older mark. Dots and spaces in both brushes and erasers skip the cell.

In Studio, one drag is one undo step. Use **Undo** or **Redo** in the painting panel (Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z). **Make decal** names the last brush stroke on that face. Pick its name under **Drawing** to edit all copies, or **Place decal** to stamp a copy at its top-left corner. The **Eraser** peels a mark on a face or clears a cell of a shared drawing. **Pin detail** picks a solid side-view cell and follows it at the current heading and two degrees either side, including angles between the saved frames. `pixelbolt inspect examples/copper-rally.stack.json --pin south,12,10,90 --out wheel.png` reviews the same five views. **Save JSON** keeps the editable source. From the CLI, `pixelbolt preview examples/copper-rally.stack.json` opens that same editor. `pixelbolt compile examples/copper-rally.stack.json --out rally.pixel.json` bakes a regular recipe. `render` and `gif` can also take the stack source directly. Over MCP, use `pixel_compile` with the source or the `copper-rally` preset, then inspect or export its revision.

### Light and shade

Declare `ramps` and the stack shades itself. A ramp is a string of palette keys from dark to light, as in `"ramps": ["dwl", "ijkl"]`, and a key belongs to one ramp. Draw each material in one key from the middle of its ramp. A face toward the light is drawn one key lighter and a face turned from it one key darker. The rest are drawn as written. A key at the end of its ramp stays there, and a key on no ramp never changes. A painted cell takes the tone of its face. Without `ramps` every cell is drawn as written, so the shading is whatever the slices and side paintings hold.

`light` points toward the light as the camera sees it: `[x, y, z]` with x to the right, y toward the viewer and z up. The default `[-1, 1, 2]` comes from the upper left, in front. The light stays with the camera, so stacks at different headings in one scene are lit from the same side. `"lightTurns": true` fixes it to the model instead (x east, y south, z up), for a turntable whose camera goes round a still object.

A flat face keeps its cube's direction, so a box has three clean tones. A face one cell wide is a step in a curve or a slope, and takes the direction of the surface round it: a barrel shades round, and a roof that rises a cell for every cell it steps in is one slope. Facets, paths, lofts and membranes are drawn in their own keys, and a relief takes its own `ramp`. The compiled recipe carries the ramps, so a scene's shadows and the `shade` operation move the same colours.

Start a prop or a building from a shaded preset: `iso-crate`, `iso-barrel`, `iso-pine`, `iso-cottage`, `iso-tower` or `iso-wall` (`pixelbolt presets iso-cottage --out cottage.stack.json`). For one with [moving parts](#parts-and-animations), start from `iso-windmill`, `iso-chest`, `iso-cannon` or `iso-villager`.

### On a map's grid

`"projection": "iso", "cell": 1` draws the stack in the pixels of an isometric tile map. A slice cell steps `cell` pixels across and half as many down along each ground axis, and a slice rises `cell` pixels. At `cell: 1` sixteen cells cover a 32×16 tile, a 16×16×16 cube is the `box` operation's 32×32 block, and a wall is as many pixels high as it has slices. `cell` is a whole number from 1 to 8 and takes the place of `resolution`. Keep it at the map's own pixel size, usually 1: at 2 a stack's pixels are twice the tiles'.

At headings 0, 90, 180 and 270 every cell corner lands on a whole pixel, so the edges are exact 2:1 lines and stacks set on neighbouring cells meet with no gap or overlap. The headings between turn the same solid at the same size. The stack turns about the middle of its footprint (a `pivot` written out is still the centre of that cell), and the frame's anchor is that point on the ground. A scene stands it on a tile with `"on": "<map>", "cell": [column, row]`, and a stack two tiles wide stands between two cells at `[column + 0.5, row]` ([scenes](art-workflow.md#scene-and-tile-review)). `examples/iso-hamlet.scene.json` places every starter this way, with wall pieces a tile long that join into one wall.

### Jointed paths and wing membranes

A stack can sweep a tapered path through named joints. Coordinates are in its socket's rest space or in model space if the socket is omitted. Radius is in model units. The first key in `colors` paints the caps and the keys repeat around the sides in order. Their orientation follows the material when a joint bends. Use palette colours with alpha for crystal. A zero end radius makes a point.

```json
{
  "paths": {
    "finger": {"colors":"sks","sides":6,"nodes":[
      {"name":"knuckle","at":[2,1,3],"radius":1.2},
      {"name":"middle","at":[2,2,6],"radius":1},
      {"name":"tip","at":[2,3,8],"radius":0.7}]},
    "nail": {"attach":"finger","colors":"gcg","nodes":[
      {"name":"bed","at":[0,0,0],"radius":0.72},
      {"name":"point","at":[0,1,2],"radius":0}]}
  },
  "poses":{"open":{},"hook":{"finger":{"middle":-60,"tip":-25}}},
  "poseKeys":[{"heading":0,"pose":"open"},{"heading":180,"pose":"hook"},{"heading":360,"pose":"open"}]
}
```

Set `axis` on a node to a nonzero hinge vector in its rest coordinates (default [1,0,0]). Joint angles in degrees compose from the root outward. An attached path uses coordinates relative to the parent tip, inherits the tip orientation and socket, and may itself carry another path. Its local z follows the last segment and local x follows the unrolled seam, so reshaping the parent also reorients the nail. Set `roll` in degrees to place the seam. Adjacent centres must differ. The optional `poseKeys` interpolate angles between named poses by heading, holding the endpoints. Each named pose starts from rest. Unspecified joints have zero bend.

Stretch a panel between two named paths with the same socket and node count. For example, `{"ribs":["inner","outer"],"colors":"roor","sag":-1,"scallop":3}` in `membranes` gives four painted bands. The rib order runs from root to free edge. Sag bows the web along socket-local y and scallop raises its free edge along z. Both vanish at the ribs. Attach a vein with `"veins":[{"color":"v","points":[[0.2,0.1,0.01],[0.6,0.3,0.025],[0.9,0.4,0]]}]`. Each point gives the fraction along the ribs, fraction across the panel and half-width across it. Points progress along the rib and both edges must fit within the panel. Veins colour the membrane pixels directly. Paths, caps, membrane bands and ordinary facets share the 2,048-face budget.

### Comparing poses from several angles

Give `pixelbolt inspect model.stack.json --pose-sheet study.json --out poses.png` a study such as `{"poses":["open","hook"],"headings":[315,345,45],"focus":"finger","size":64}`. Rows and columns follow the supplied order. Each column uses the same camera and crop across all rows. Without `focus` the view fits every selected pose. With it, the crop stays centred on the rest path's first joint. Optional `phase` fixes all socket animations to one heading (default 0), independently of the camera. Up to 16 poses and 16 headings fit within ordinary frame and image limits. Set `scale` and `background` to compare pixels against a chosen matte.

Over MCP call `pixel_inspect` with `source` and the same object as `poseSheet`. Reuse `sourceRevision` for another study, or inspect the returned baked `revision` as ordinary frames.

### Raised surface detail

A stack `reliefs` entry raises a ridge from a voxel side. Use it for a vertebra, a muscle insertion, a seam or a raised rim. This ridge runs across the back of a stack at least five cells wide and four cells tall, with solid voxels under all three stations.

```json
{"reliefs":[{"face":"north","ramp":"dml","light":[-1,-2,3],
  "points":[[0.5,2,0,0],[2.5,2.25,0.8,1.5],[4.5,2,0,0]]}]}
```

Each station is `[across, z, halfWidth, rise]` in model units. The first coordinate runs along x on north/south and y on west/east. Height z increases from the floor and respects slice spacing. The two edges lie half a width either side of the path in that side view. Pixelbolt samples the outermost occupied voxel under each edge and the middle, after depth paint, then raises the crest outward from the middle. A station needs support at all three locations. Add stations where the hull changes sharply between samples. A zero-width, zero-rise end tapers to a point. A wide end gets a cap.

Give `ramp` one to 32 palette keys, darkest first. `light` is a model-space direction toward the light, shared by all triangles of that ridge (default `[-1,-2,3]`). Pixelbolt picks a shade from the slope of each triangle and keeps the lighting attached to the model through a camera turn. Reliefs share the regular facet depth pass, transparency and bounds. A stack can have up to 128 reliefs of 2–32 stations each, within its total budget of 2,048 faces. They attach to the voxel body. Named socket geometry uses contours or jointed paths.

### Named contours and lofts

Use a contour for a line of landmarks that several surfaces share. On a face, run each row from the centre of the muzzle to the corner of the mouth. Move the corner back along the cheek in model coordinates so the lip still turns the corner in profile.

```json
{
  "contours": {
    "upperLip": [[0,5,4],[2,5,4],[3,3,4]],
    "mouth":    [[0,4,3],[2,4,3],[3,3,4]],
    "lowerLip": [[0,5,2],[2,5,2],[3,3,4]]
  },
  "lofts": [{
    "contours": ["upperLip","mouth","lowerLip"],
    "bands": ["kd","d"],
    "socket": "head", "mirror": "x", "twoSided": true
  }]
}
```

Here the stack supplies a `head` socket and palette keys `k` and `d`. A loft joins successive rows with quads. Give each row the same number of points, ordered from the same end. A band is one palette key for the whole strip or one key per span along it. The three rows above form two bands with two spans each. The last landmarks coincide to taper the mouth closed. A contour can appear in several lofts, so editing its points moves both adjoining surfaces.

Points are in socket-local coordinates when the loft names a socket and in model coordinates otherwise. `mirror` adds a reflected copy across the local x, y or z zero plane, preserving the outward winding. By default a quad faces out along the winding from the first row's first point to its next point, then across to the next row. Use `twoSided` for an open fold visible from either side. Set `closed:true` to join the last point of each row back to its first. This adds one paint span per band and leaves the ends uncapped.

A stack accepts up to 128 named contours and 128 lofts. A contour has 2–32 points (at least three for closed rows). A loft joins 2–32 rows. Its quads, including mirror copies, use the same 2,048-face budget as facets, paths and membranes. [Rimefiend's profile study](../showcase/rimefiend/README.md) uses the same mouth and eyelid contours across the turn.

### Facets and moving attachments

For a crisp beam or gem, add a `facets` entry such as `{"color":"g","points":[[0,0,1],[3,0,1],[0,3,1]]}`. Vertices are in model units from the minimum footprint corner, z pointing up. A face has 3–16 vertices in boundary order, forming a triangle fan. An outward counterclockwise face draws on its front. Use `twoSided:true` for an open plate. A glass shell made from outward-facing facets draws its visible faces once. Plates, glass, and voxels occlude one another per pixel. In a depth tie facets follow voxels, then file order. The side-painting panel edits the voxel portion.

Define a named origin with `"sockets":{"grab":{"at":[20,8,16],"keys":[{"heading":0},{"heading":180,"offset":[0,0,6]},{"heading":360}]}}`. Give a face `"socket":"grab"` to draw it in those local coordinates. A vertex can override the attachment with `{"socket":"head","at":[0,0,1]}`, so the ends of a cable can follow different parts. A socket's optional `axis` is x, y or z (default z). Each key supplies a heading in increasing order and optionally an offset and an angle in degrees, both defaulting to zero. Offsets and unwrapped angles interpolate linearly; the first and last poses hold outside the keyed range. Include matching poses at 0° and 360° for a continuous loop. Studio's **Show attachment** marks a socket in the animated preview. Each exported atlas frame includes its projected sockets as named pixel points. Open **Lodekeeper** to see the reel and glass grab work through a turn.

Agents can inspect a full sweep in one call. Pass a stack as `source` to `pixel_inspect` with `"rotate":{"socket":"axle","heading":0,"degrees":[0,90,180,270]}`. The contact sheet shows one pose per offset. Pass the returned `sourceRevision` as `revision` to try another sweep without resending the source. Compiling a stack with sockets also returns this source ID. The ordinary `revision` holds the baked pixels for further inspection or export. In the CLI, `inspect examples/lodekeeper-faceted.stack.json --rotate axle,0,0,90,180,270 --out sweep.png` renders the same sheet.

In Studio, pick a heading and choose **Lock camera** to inspect a single rotating part. Select a socket and drag **Rotate by**, or use the arrow keys for one-degree steps. Zero shows the authored pose at that heading. The camera, socket origins and other parts stay fixed. The preview fits one whole revolution, including faces with individually attached vertices. **Unlock camera** or Escape returns to the paused heading. The source, timeline and exports retain the authored motion. The same inspection is available as `pixelbolt inspect examples/lodekeeper-faceted.stack.json --rotate axle,90,45 --scale 1 --out axle.png` (socket, camera heading, added degrees).

A scene can use `"assets": {"car":"copper-rally.stack.json"}` and `{"asset":"car","at":[160,120],"frame":"heading-30"}`. `at` places the stack's ground pivot in scene pixels. Stack placements default to `anchor: "frame"` and `sort: "ground"`. Give other actors and walls `sort: "ground"` to occlude the whole sprite by its ground position. Reuse one asset at multiple headings.

### Parts and animations

A part is a small solid of its own that rides a socket, for whatever moves on a stack: a lid, a wheel, a gun, a leg. An animation keys sockets by frame, and is baked at every heading.

```json
{
  "sockets": { "hinge": { "at": [0, 0, 6], "axis": "x" } },
  "parts": { "lid": { "socket": "hinge", "at": [0, 0, 0], "slices": [["ccc", "ccc"], ["ccc", "ccc"]] } },
  "animations": { "open": { "frames": 6, "loop": false, "sockets": {
    "hinge": [{ "frame": 0 }, { "frame": 4, "angle": 112, "ease": "out" }, { "frame": 5, "angle": 104 }] } } }
}
```

A part has `slices` as the stack has, ground first, and may have `paint`, with the stack's decals. `at` is its lowest corner measured from the socket's origin, in cells across and in the stack's heights upward (a slice is `spacing` of them, as for a socket); it may be a fraction or negative, so a leg that hangs from a hip starts below it. The part moves by the socket's offset and turns about the socket's `axis` through that origin, by any angle: `z` for a turret, `x` or `y` for a hinge, a wheel or a limb. Parts, the stack, facets and glass cover one another pixel by pixel. A part takes the stack's `ramps` and light as a solid of its own, and shows its underside when it is turned up. A stack whose slices are blank can be nothing but parts, as a figure is. There are at most 32 parts, of 262,144 cells together. Sockets do not carry one another: to move several parts as one, give each socket the same offset.

An animation's `frames` is its length. Each socket named in its `sockets` takes keys in increasing `frame` order, each with an `offset`, an `angle` or both, as a socket's keys by heading have. Values move in a straight line from key to key, and `ease` on a key (`hold`, `in`, `out`, `inOut`, `overshoot` or `bounce`) bends the move to it from the key before. A key at the frame count is the pose a loop comes round to and is never drawn: give it the values of frame 0. A socket the animation does not name keeps its keys by heading. `poses` keys the named poses of jointed paths the same way: `[{"frame": 0, "pose": "open"}, {"frame": 4, "pose": "hook"}]`. `duration` is milliseconds a frame (the stack's when left out), `durations` gives one for each frame, and `loop` is true unless set false.

Every animation is baked at each of the stack's headings, or at its own `headings`. The heading frames come first, as in any stack. Then come each animation's frames at each heading, `<name>-<heading>-0`, `-1` and so on, and the animation `<name>-<heading>` plays them: `open-90`, `walk-225`. `"directions": {"s": 315, "e": 225}` names headings, and a name takes the place of the degrees: `walk-s`. All frames share one canvas and one anchor. A recipe holds 256 frames, headings and animations together, so an eight-frame walk at eight headings is 64 of them. Start each animation at the rest pose, a first key with no offset or angle, so a game cuts to it from the heading's own frame without a jump.

Review an animation at one heading with `pixelbolt inspect villager.stack.json --animation walk-s --out walk.png`, at every heading with `--frames "walk-*"`, and watch it with `pixelbolt gif villager.stack.json --animation walk-s --out walk.gif`. A scene plays it as it plays any animation, `{"asset": "villager", "on": "ground", "cell": [3, 2], "animation": "walk-s"}`, and a `sequence` changes the animation where the placement turns. The compile's metadata lists each animation's `frames`, `loop` and `headings`, and the `directions`. The compiled recipe carries the same lookup as its `headings`, with the direction the stack's front (its +y, south side) faces on screen at each heading, so a game picks a frame or an animation by an angle or by the way something moves ([facing and headings](game-integration.md#facing-and-headings)). Start from a preset: `iso-windmill` (sails turning on a shaft), `iso-chest` (a lid on a hinge, played once), `iso-cannon` (a gun that swivels and kicks back) or `iso-villager` (a figure of five parts that walks and idles in eight named directions).

### Slices for stacking at run time

A game can stack the slices itself and turn them to any angle as it runs, in place of playing baked headings. `pixelbolt compile car.stack.json --slices --out car-slices.pixel.json` (`pixel_compile` with `"slices": true`) writes the stack's own slices as a recipe: one frame a slice, `slice-0` on the ground, and an animation, `slices`, that lists them in order. Render it as any recipe for the sheet and its atlas.

A slice has one colour for each cell. A mark painted on a side with depth 0 colours its cell, so wheels, doors and windows survive. With `ramps`, each cell takes a tone from a light fixed to the stack, since a sheet that turns has no camera to light it from: a key lighter where its top is open, and a key darker on the sides turned from the light. Parts, animations, facets, lofts and jointed paths are not in the sheet, and a warning names what was left out; a stack made only of parts is refused.

The metadata gives the count, the `pivot` the slices turn about, the `spacing` and the stack's `squash`. Each frame names that pivot exactly as the point `pivot-x2`, at twice its coordinates, because it may be a pixel's centre or the corner between four. Stacked slices are plain rotated images, so a stack on a map's grid (`cell`) is baked about 1.4 times wider than its slices stack: bake what stands on a map, and stack what turns freely. [Game integration](game-integration.md#stacking-at-run-time) has the Canvas and Godot calls.

## Sources, scenes and imports

`pixel_compile` turns a finite unlit `pixelforge-scene` assembly, a `pixelforge-poses` source, a `pixelforge-autotile` template, a `pixelforge-fx` source (particles and spell shapes; see [spell and impact shapes](art-workflow.md#particle-effects)), a `pixelforge-fluid` source (simulated smoke, fire, explosions, steam, magic, water and thick liquids such as honey and slime; see [fluid effects](art-workflow.md#fluid-effects)), a `pixelforge-wave` source ([looping interference and portals](wave-effects.md)), a `pixelforge-bodies` source (balls, boxes and hoops that bounce, stack, topple and rest, with joints, ropes and cloth, and territory matches; see [rigid bodies](art-workflow.md#rigid-bodies); with `sequence` ({ fps, size, … }, `animation` naming the effect) a match is written as numbered video frames instead of a recipe, so it may run past 256 frames, and a match too long to draw within the call's time limit is refused at once with the `pixelbolt sequence` command to run instead), a `pixelforge-crystal` source (faceted crystals, clusters, geodes and snowflakes that grow from seeds and come to rest; see [crystal growth](art-workflow.md#crystal-growth)), a `pixelforge-powder` source (a falling-sand sandbox of sand, water, fire, smoke, lava and more, with heat, burning, collapse and moving air, sampled into one-shot clips; see [falling sand](art-workflow.md#falling-sand)), or a `pixelforge-normals` source (or, with `preset` instead of `source`, a shipped preset by name, compiled exactly as its file compiles; `pixelbolt compile --preset <name> --out <new.json>` from a shell; with `size` such as `"32x32"`, `--size` in a shell, the compiled drawing is put on a canvas of that size, cut to the window holding the most of it or given margins and never scaled, a warning saying what share a cut leaves out (`metadata: true` adds `resized`: the old size, the window's `offset` and the share `cut`), and a recipe whose operations read the whole canvas, such as an outline or a dither, is refused, as is a layer sorted by ground that draws past the canvas where the new one has a margin; with `frames` such as `8`, `--frames` in a shell, each animation that has more keeps that many evenly spaced frames, each lasting as long as the frames it stands for, the reply's `kept` saying what each went from and to; an fx source authored at a screen size is thinned this way to fit the 4,194,304-pixel total, its total and operations counted over the frames kept; with `recolor`, `--recolor` in a shell, an effect takes a theme's colours, as [Presets](#presets) describes) into a recipe revision with a contact sheet (an autotile set also returns every tile over a test map as a second image, and its warnings name any seam; see [autotile templates](art-workflow.md#autotile-templates)) (`metadata: true` adds pose attachments and markers, the autotile mask table and seam counts, particle counts, fluid peaks and per-frame pixel counts, crystal counts and the frame each growth settles, or the normal directions and their pixel counts).

With `draftViews` (`{"boot": [30, 330]}`, at most 16 angles a part and 32 drafts a call) and a `pixelforge-poses` source or preset, it compiles nothing: it drafts those grid parts turned by pixel-art rules and returns each as a view's `rows`, `anchor` and `points` (with a note on how it was drafted, and which authored view the compiler draws there today) and a sheet of every draft beside the flat drawing, today's turn and that view; correct the rows, then paste each into `parts.<name>.views` (see [relative joints, targets and views](art-workflow.md#relative-joints-targets-and-views); `pixelbolt compile <source> --draft-views boot:30,330 [--preview drafts.png] [--out drafts.json]` from a shell).

A normals source derives a lighting normal pass from a colour recipe given inline, as a file inside the root or as `{"revision": id}`, rounding each shape, except that `faces` gives the pixels of chosen palette keys one flat direction each (a box's top and front); see [generated normal passes](art-workflow.md#generated-normal-passes).

`pixel_scene` renders a `pixelforge-scene` manifest at `time` (`--time` for a CLI image), in nonnegative whole milliseconds from the start. It defaults to 0 and can span multiple loops. The tool returns the image with placements and warnings (`view: "depth"` tints placements far to near, draws each sorted one's ground line and lists who covers whom; `guides` as for inspection); assets may be inline recipes, files inside the server root or `{"revision": id}`, `export: true` writes a replayable scene bundle, and `gif: {}` (with `scale` 1–16, `fps`, default 25, and `background`, an opaque hex to blend onto) writes the whole scene as one looping GIF, through its `duration` once: `pixelbolt gif <scene.json> --out <new.gif> [--scale 4] [--fps 25] [--background "#14213d"] [--sheet <frames.png>]` in a shell. A duration that is not a whole number of frames gets a note naming one that is. With no `fps`, when 25 holds some placement's frames for uneven numbers of GIF frames, a note names a rate from 8 to 25 that holds each for a whole number (fps 20 for frames of 100 ms, which 25 shows for 120 and 80 ms by turns); the default stays 25.

`pixel_import` turns a base64 PNG (`data`) or a file inside the root (`path`) into a lossless recipe revision.

### Enlarged or generated pixel art

A picture from an image model, or pixel art exported enlarged, is not pixel art yet: each art pixel is several screen pixels wide (often not a whole number: 3.5 or 5.25), edges are soft and one flat colour is thousands of near-equal ones. `pixelbolt import sheet.png --pixelize --out sprite.json` (MCP `pixel_import` with `pixelize: true`) imports the true pixels instead. It is the one lossy import and runs only when asked for:

- **Grid.** It finds how many screen pixels make an art pixel and where the grid begins, and takes one colour from the middle of each cell. A picture with no pixel grid (smooth, blurred, already at its own size, or drawn by a model in a pixel style without real pixels) is refused. To shrink such a picture anyway, give `--pitch 3.5` (MCP `pitch`): the picture's width divided by the width of the canvas you want, so 3.5 makes a 1344-wide picture 384 wide. Each art pixel is then the middle colour of its cell, softer and less even than drawn pixel art; try a pitch a little either side when lines double or break. A sheet of separate things (eight icons) often has each on a grid of its own, a little finer or coarser than its neighbour's and set down somewhere else; each sprite is then read on its own grid, which is what keeps its outline whole, and such sprites come out at their own pixel size, so two the picture shows at one size can differ by a little. A given pitch is every sprite's. `--pitch 1` keeps every pixel and only reduces the colours and cuts the frames apart.
- **Colours.** Near-equal colours gather round the commonest, so clean art returns to the palette it was drawn in; more than `--colors` (MCP `colors`, 2–256, default 16) are joined, the two least unlike first, and a change of hue counts for more than a step of brightness: a ramp loses a shade before a small detail loses a hue of its own (the green leaf on a red apple). Raise it when shading bands or a highlight vanishes. To land on the colours a game already has, list them: `--colors 1f5fa8,4aa3df,ffffff` (the `#` may be left out, since a shell reads it as a comment; MCP `colors` as `["#1f5fa8", …]`) or `--colors palette.json` (a recipe, a palette file or a JSON list of colours). Near-equal colours still gather first, then each takes the nearest of the list, so it suits a picture already in those hues; recolouring into other hues is a palette `patch` afterwards.
- **Outlines.** A cell on the edge of a sprite is read from its outer side, so an outline the model drew thinner than an art pixel stays whole instead of giving way to the body colour behind it.
- **Alpha** comes out fully on or off: a pixel under half opaque is empty. A soft shadow or glow is dropped; draw it again in the recipe.
- **Frames.** Sprites are cut apart where empty columns and rows separate them, read left to right and top to bottom, and each becomes a frame of one size with a transparent pixel round the largest. `--frames N` (MCP `frames`) says how many sprites the sheet holds when it counts wrong: the narrowest gaps close first. `--names sword,shield,key,coin,apple,gem` (MCP `names`) names the frames in reading order, one name each; without it they are the recipe's name with `-0`, `-1` and on. It names the frames of a sheet cut by `--frame` too.
- **Where a sprite stands in its frame.** As the sheet has it, unless `--align` (MCP `align`) says otherwise: sprites on one row keep their heights against each other, so a jump still rises, and each is centred on its weight, so a swinging tail does not push the body aside. `--align ground` stands every sprite's lowest pixel on one line, for a run or a splash whose frames the model drew at uneven heights. `--align center` centres each sprite's outline both ways, for icons.

The reply's `notes` give the pitch, the canvas, the frames and their size, and the colours before and after. They also say when the grid is faint, when sprites were read on grids of their own, when a pitch you gave is not the grid the picture has, and when the picture has no grid at that pitch. `--frame`, `--atlas` and `--padding` do not apply. Inspect the frames before building on them; `patch` with a `cleanup` change removes stray pixels. `import` reads pictures, not recipes: to send one generated character on to [cutout walks](#cutout-walks-from-a-png), write its frame with `pixelbolt still sprite.json --out standing.png` and give that PNG to `import --cutout`. When asking a model for a sheet, ask for a transparent background, one row of frames and clear empty space between them.

For an interactive web page, `createLiveFluid(source, { effect, warmup })` from `pixelbolt/fluid` runs one effect of a fluid source live, a frame at a time, instead of baking a recipe. `step(n)` advances it; `push({ x, y, vx, vy, radius })` stirs the flow; `puff({ x, y, radius, density, temperature })` adds or takes away smoke, heat or water; `boost(name, strength, frames)` scales a named emitter for a while; and `render()` returns `{ rgba, keys, fluid }`, drawn with the effect's own look (`fluid` marks the pixels the fluid itself is drawn on, apart from an outline or decoration in its key). It makes the same checks as `compileFluid` before simulating (only its warm-up counts against the work budget, since it steps a frame at a time) and runs the same simulation, so the same calls give the same pixels in every engine. A 128 × 60 steam plume steps in about 8 ms on a desktop CPU. See [live fluids](art-workflow.md#live-fluids).

## Exports

Exports include a TexturePacker-style RGBA atlas, named sequences, exact durations, Aseprite-style frame tags, a Godot 4 SpriteFrames (`name.tres`, beside the sheet it names) and, for a recipe whose frames are an autotile set or have `tile`, a Godot 4 TileSet (`name.tileset.tres`) with a terrain whose peering bits come from each tile's mask, each tile's probability and collision, and a Tiled tileset (`name.tsx`) whose Wang sets carry the same terrains, individual frames, APNGs, CSS and a Canvas player. A tile set with no `animations` of its own exports no SpriteFrames, APNGs, CSS or player, since its only animation would flip through every tile, and neither do stills (`"animations": {}`), which also get no GIFs or video frames; the atlas of either lists the frames alone, with no `animations` and no `meta.frameTags`, so read a frame's rectangle by name instead of calling `frameAt`. Browsers play an animation frame of 10 ms or less at 100 ms, so the APNGs give such frames 11 ms (with a warning); the atlas, CSS and player keep the exact durations.

`sheet.scale` applies to every raster export and atlas coordinate. Metadata coordinates are already scaled; do not multiply them again. The browser player's optional `scale` is an additional display scale. Frames with anchors or points carry `anchor`, `pivot` and `points` in the atlas. `player.js` also exports `loadSpriteSheet(url)`, `frameAt(atlas, animation, ms)` and `drawFrame(context, sheet, name, x, y, { scale, flipX, anchor })` for games that draw many sprites into one canvas; `drawFrame` places a frame by its anchor and honors trimmed rectangles; `flipX` mirrors around the anchor corner, exactly as a compiled `mirror` pose does; a frame with no anchor has it at its top-left, so it lands to the left of `x` (add the frame's width to `x` to flip it where it stands).

For Godot 4, use `name.tres` with `name.png` beside it (see [game integration](game-integration.md#godot-4)). For grid-based game engines, prefer padding 0. For atlas importers, use the exact frame rectangles. Atlas animations list **expanded playback order** (including reverse/pingpong) and a loop flag.

## The check

Every render reports a `check` of what it delivered: the size of each exported frame (the canvas times `sheet.scale`), each animation's frame count and loop, the colours used (fully transparent pixels are not colours), whether the frames are transparent, the GIF size, and frames that are fully transparent. For every animation of two or more played frames (the first 16), `check.motion` gives each played frame's silhouette box `[x, y, w, h]` (its pixels with any alpha, in canvas pixels before `sheet.scale`; null for an empty frame) and its `lowest` row, in play order (at most 64, with `omitted` for the rest; a tile set without animations of its own has none). A reply carries the boxes only of the animations a note is about.

When the recipe names its animations, `check.notes` also points out loop motion that tends to look wrong, in a loop whose every frame is a solid body (its pixels fill at least 40% of its box): frames of which at least half stand on one lowest row while one leaves it by 2 rows or more (a body standing on the ground should squash onto that row; a hop, a jump, a run's flight frames or something that floats may leave it on purpose); a step of 3 px or more that is at least twice the median step (a step is the largest move of any edge of the box), or a jump of that size from the last frame back to the first (not a pingpong's turn), with the steps that barely move beside them; and, in any loop, neighbouring frames that are pixel-identical with equal durations (a different duration, or a repeated frame name, is a hold). For a loop that only loops by default, the first lift, uneven or join note says how to make it play once. One-shots get no motion notes. These notes are advice, at most eight motion notes a check plus a count of the rest, and they never change `check.ok` or add a problem; `pixel_inspect` with `view: "motion"` and the `animation` shows those frames in play order.

The check reads what the export delivered. Give it what the user asked for, as MCP `pixel_render`'s `expect` or `pixelbolt render --expect '<json or file>'` (`width` and `height` of each frame, `frames` per animation, at most `colors`, `transparent` for the background, `loop` (true or false for every animation, or an answer per animation name as `frames` takes), `sheet`, the sprite sheet the user named (its `width` and `height` in pixels, or its `columns` and `rows`: `{"rows": 1}` is a one-row strip, since a sheet wraps at 8 columns unless the recipe sets `sheet.columns`), and `gifScale`, the GIFs' enlargement over the asked frame size, where the call writes GIFs: `gif` over MCP, `--gif` or `--gif-scale` from a shell), and `check.ok` says whether the files match, with one entry in `check.problems` per mismatch: the file, what was asked, what was delivered and the patch or render call that fixes it. `frames` is either one count that every animation should play or a count per animation name, `{"idle": 4, "walk": 8}`, where a name the recipe lacks is a mismatch. With one count, a one-frame animation beside longer ones is a still (a standing pose, a prop) and is left out with a note; when no animation plays the count but the animations' frames add up to it, the one problem says so and gives the per-animation form, rather than padding every animation. A fix never adds frames by repeating names, which only holds a pose. GIFs a whole number of times the frame size, when only the frame size was asked for, are noted rather than failed: the note gives the `gifScale` that checks that size and the call that writes GIFs at the frames' own size. Otherwise GIFs are checked against the asked size when `width`, `height` or `gifScale` is given, and against `colors`: a GIF `background` adds a colour of its own, and makes a GIF opaque, which a note says where `transparent` was asked and the frames are. With `animation` (CLI `--animation`), only that animation and its frames are checked.

A delivery with nothing visible, every checked frame fully transparent, fails the check even without `expect` (`check.ok` false): a recipe compiled from a source usually has its drawing outside the canvas, so read the compile warnings. The check reads the export and never changes it. Its fixes stay inside the format's limits: a size an animation frame cannot hold (over 1024 px a side or 262,144 pixels) becomes a smaller canvas at a whole `sheet.scale` (the one nearest the drawing, and the most detailed: 1920 × 1080 becomes 128 × 72 at 15 or 640 × 360 at 3), more than 256 frames come from an animation that repeats frame names (up to 1,024 names, or 2,046 frames as a pingpong), and an opaque background that frame drawing erases names the `clear`, erasing `dither`, `translate` or `"transparent"` pixels that do it; a fix that would pass the exporter's pixel budgets (frames, atlas, animations, GIFs) says so instead. `delivered.partlyTransparent` reports pixels that are only partly transparent.

Beside the check, the reply of a render (and of an inspect of one recipe) carries `weak` where a recipe that plays one animation of 4 to 128 frames would be the weak one among shipped effects whatever it is put beside: its fullest frame fills under 8% of a canvas up to 128 pixels a side (of 420 rows blind judges marked, the 41 like that averaged 4.0 of 10 and the other 379 averaged 6.5), a fifth or more of what it draws is bits of 6 pixels or fewer, nothing in it stands 96 levels off a dark scene, or under 4% of its canvas does in any frame (a dark body with a small highlight: the 34 such rows averaged 4.0 of 10 and the other 148 averaged 6.3, and it is told how many pixels make 6%). It says how much larger each way clears it (to 12% of the canvas, where the marks of new effects levelled off) and ends with the call that draws the recipe beside the two shipped effects nearest it. It is about an effect, and never changes `check.ok`: a character, a tile set, stills and a recipe of several animations get none.

## GIFs

`pixelbolt render --scale 4` (MCP `pixel_render` with `scale`, 1–16) enlarges every exported pixel, sheet, frames, animations and atlas alike: it is the recipe's `sheet.scale` set for that export, kept in the bundle's copy of the recipe and in the revision MCP returns. `--columns <n>` (MCP `columns`, 1 to the frame count) is its `sheet.columns` the same way: `--columns <frame count>` with `--expect '{"sheet":{"rows":1}}'` is a one-row strip. `--normal <file>` (MCP `normal`: a normal recipe, `{"revision": id}` or a `pixelforge-normals` source) overrides the generated maps with a custom pass on the sheet's grid, as `<name>.normal.png`, `<name>.normal_y_up.png` and a Godot `<name>.canvas.tres` that `<name>.tres` then draws through; the pass must share the recipe's size and frames.

For sharing where only GIF animates, `pixelbolt gif <recipe> --out <new.gif> [--animation name] [--scale 1-16] [--background color]` writes one GIF, and `pixelbolt render --gif` (`--gif-scale 4` to enlarge) or MCP `pixel_render` with `"gif": {}` writes one for each animation beside the bundle, at the frames' own size unless a scale enlarges them: exact colours and never quantized (a frame needing more than 256 colours is an error), 1-bit transparency at 50% alpha unless a background colour blends it, and delays in 10 ms steps (20 ms minimum). Read the returned `notes`; use APNG or the atlas when alpha or timing must be exact.

`pixelbolt gif-frames <folder> --fps 25 --out <new.gif> [--loops 0] [--background color] [--prefix name_]` makes a GIF from a folder of numbered PNG frames (`name_0001.png` …, from `sequence`, a video tool or an editor) by the same rules, one GIF frame per file in number order. It never quantizes: a frame over 256 colours is refused by name, and frames whose colours differ across the loop each carry their own colour table, so thousands of colours over a loop stay exact. Frame k starts at k × 1000 / fps ms rounded to centiseconds, so 25 fps is 40 ms per frame, 30 fps alternates 30 and 40 ms and keeps the loop's length, and above 50 fps delays are raised to 20 ms (reported). `--loops` is the number of plays, 0 (default) for ever. Without transparency, frames after the first store only the rectangle that changed. The result reports the delays used, colours per frame and in all, gaps in the numbering, other PNGs left out and notes. The PNGs may be RGB, RGBA, greyscale or indexed with up to 8 bits per channel (not interlaced), all the same size and at most 4096 pixels a side, and 134,217,728 pixels (115 frames at 1080 × 1080) and 18,000 frames in all.

For a short reply, use `--brief` with `gif` or `gif-frames`. For example, `pixelbolt gif --preset fox --animation run --scale 4 --brief --out run.gif` writes the running clip. Read the paths, dimensions, frame count, duration in milliseconds and any notes or warnings. The GIF clock can differ from the native clip when a delay needs rounding. Omit `--brief` for palette details, other animation names or the input sequence listing.

`pixelbolt pack <folder> --out <new folder> [--name hero] [--fps 12] [--gif-scale 3] [--look] [--gif-dither] [--brief]` turns finished PNG frames, drawn by a script, an editor or anything else, into game files: the sheet and atlas, single frames, Godot `SpriteFrames`, CSS, a preview page and a GIF of each animation. `walk_00.png`, `walk_01.png` … are the frames of `walk`, and `walk/00.png` … in a folder of its own are too; a PNG with no number is a still. Every frame has one size, and every visible pixel comes out as it went in. `--timing` holds milliseconds, `{"walk": 90, "attack": [80, 40, 120], "jump": {"ms": 80, "loop": false}}`, as a file or inline; `--fps` times the animations it leaves out, 10 a second by default. One sheet holds at most 256 frames and 16,777,216 pixels (200 frames at 384×216). Past 256 colours or 4,194,304 pixels in all, the bundle has no editable `.pixel.json`, and everything else as usual; only GIF frames that exceed their own 256 entries (including transparency) use close colours. The reply counts them. Keeping other frames exact can make the GIF larger. For soft glows on transparent GIFs, `--gif-dither` approximates partial alpha with a fixed 4×4 pattern on the native grid. This can leave visible dots. For a known backdrop use `--background` instead. Both options leave the PNGs alone. Use `--look` to write a review sheet, `look.png`, alongside the native game sheet. On `pack` or `render`, `--brief` skips the file list and routine project details. It keeps the output location, frame count, sheet, atlas, checks, notes, warnings and any removals. Use `--list-files` instead for every path. The reply notes any sampling, GIF timing changes or loss of partial alpha.

## Video frames

Before making frames for video, `pixelbolt validate <recipe> --fps 30` (MCP `pixel_validate` with `"fps": 30`) adds `frameGrid`: the frames whose durations are not whole video frames (with how many frames they are), and for each animation the positions a sequence would lengthen, shorten or never show, the pass length in video frames, whether a loop `closes` on the grid and `loopsThatFit` when it does not. It predicts exactly what `sequence` writes without writing anything.

For a video editor, `pixelbolt sequence <recipe|source|scene> --out <new folder> --fps 30 --size 1080p` (or `"sequence": { "fps": 30, "size": "1080p" }` on MCP `pixel_render` and `pixel_scene`) writes one PNG per video frame with straight alpha, enlarged by a whole number and placed with `align` and `offset`. Without `scale` the enlargement is the largest that fits `size` (1 without a `size`); `background`, a palette name or opaque hex colour, replaces the alpha; `seconds` sets the clip's length instead of `loops`; and on `pixel_render`, `animation` picks the animation (by default the previewed one, or the first) and `step: 2` holds each sampled pose for two video frames, animating on twos. `fit: "cover"` (with a `size`) takes the smallest whole enlargement that covers the canvas and crops the overhang; `placement.visible` in the result is the `[x, y, width, height]` of the source that stays in view, so keep the action inside it. A video frame shows the pose active when the frame starts, to the whole millisecond, so durations that are whole multiples of the frame time (33.333 ms at 30, 41.667 ms at 24) survive unchanged: prefer 100, 200 or 500 ms at 30 fps and 125 or 250 ms at 24 fps. For a new pose on every video frame, repeat 33, 34, 33 ms at 30 fps or 42, 41, 42 ms at 24 fps: each pose is shown once. Read `notes` for poses that changed length, poses shorter than a frame that are never shown, and whether the loop closes on the frame grid; `loops` can make it close. Author a scene at 192×108 or 240×135 to fill 1080p exactly; any other scene gets margins in its own background colour (when that is opaque), or fills the canvas with `fit: "cover"`. A `pixelforge-bodies` match and a `pixelforge-powder` clip are stepped frame after frame instead of compiled (`pixelbolt sequence <source> --out <new folder> --fps 30`, or `sequence` on `pixel_compile`), so they may run past a recipe's 256 frames. The result includes the ffmpeg command for an alpha `.mov`; Pixelbolt does not encode video.

## Saved names

To deliver files at the names the user asked for, pass `pixel_render` a `saveAs` map, such as `{"sheet": "assets/hero_sheet.png", "atlas": "assets/hero.json", "gif": "assets/hero.gif"}`. Keys are `sheet`, `atlas`, `recipe`, `gif` and `apng` (the GIF or APNG of the one animation, or of `animation` when the project has several), or any PNG, GIF or JSON file the export lists, such as `frames/idle-0.png` or `gifs/walk.gif`; a GIF here uses the automatic playback scale unless `gif` specifies a scale. Paths are relative to the server root and keep the file's type. Everything is checked before anything is written: a path outside the root (a symbolic link that leads out of it included), inside the revision store, under a hidden name (one starting with `.`) or in the home folder's `AppData` (Windows) or `Library` (macOS), with another extension, named twice, or of an existing file is refused by name, and `"overwrite": true` lets it replace existing files: any image, but a JSON file only if it is a recipe, atlas or sequence (an object with `frames`), a `.tres` only if it is the same kind of Godot resource (SpriteFrames, TileSet or CanvasTexture), and a `.tsx` only if it is a Tiled tileset. A saved atlas names the saved sheet (or the export folder's sheet) in `meta.image`, and `sequence/` files can be saved when `sequence` is given. With a `normal` pass, a saved CanvasTexture (key `"<name>.canvas.tres"`) names the saved sheet and the saved `<name>.normal_y_up.png` (or the export folder's), and a saved SpriteFrames (`godot`) draws through a CanvasTexture saved in the same call; saved without one it draws the plain sheet, unlit, and its `saved` entry has a `note` saying so. Paths are compared after resolving links, so a link can't lead into the revision store or name one file twice. The export folder is still written, and the reply's `saved` lists each copy (`replaced: true` where it overwrote one).

From a shell, `--name` on the render exports under that name instead of the recipe's: `pixelbolt render <recipe.json> --out <new folder> --name hero_sheet` writes the sheet as `hero_sheet.png` and the atlas as `hero_sheet.atlas.json`, which names that sheet as its image, so no file is renamed and no JSON edited afterwards. The files named for the recipe take the name (the sheet, its atlas, the Godot and CSS files beside them); frames and animations keep theirs, the names a game plays them by. Asked for the atlas under another name (`hero_sheet.json`), hand over a copy of it: nothing inside names the atlas itself.

From a shell, `pixelbolt still <recipe.json> --out <new.png> [--frame name] [--scale 1-16]` writes one frame at that name, for an icon, a favicon's PNG sizes or a README image: the bytes `pixelbolt render` writes to `frames/<frame>.png`, from the first frame unless `--frame` names one exactly, at the recipe's `sheet.scale` unless `--scale` sets that frame's scale (within the 16,777,216 pixels one PNG holds). It reads a recipe as `render` does (`-` for stdin, a sprite stack compiled on the way); any other source (poses, effects, fluid …) is compiled to a recipe first with `pixelbolt compile`. A `pixelbolt build` manifest's `still` output writes the same bytes as `pixelbolt still` for that frame and scale, as long as the recipe renders at its own `sheet.scale` (given `--scale`, the command checks it at scale 1 instead).

## The inline viewer

Clients that negotiate MCP Apps (`io.modelcontextprotocol/ui`, with MIME type `text/html;profile=mcp-app`) also get an inline player from `ui://pixelbolt/viewer` for inspect, patch, compile, render, scene and import. Its data lives only in `_meta["io.github.skulitom/pixelbolt"].preview`: version 1, native `width`/`height`, suggested integer `scale`, `frames` (`name`, `duration` in milliseconds, base64 `png`), `animations` (`name`, zero-based frame indices in expanded playback order, `loop`) and `truncated` (omitted frames). An optional `animation` selects the initial sequence. The preview keeps a prefix of at most 240 frames and 4 MiB of base64; exports stay complete. Render adds at most 64 absolute `files` paths of at most 1,024 characters each (key exports, saveAs targets and GIFs first), with `filesOmitted` counting any paths left out, `verdict` (`passed`, `failed`, or `not-checked`) and `shareLink` when requested. The viewer uses no network; its playground button asks the host to open the link. Clients without the extension keep their existing static contact sheets; exported APNGs and `preview.html` play animations in either case.

## Editable PNGs

In Pixelbolt 0.25.0 or newer, pass the following to `pixel_render` to get a looping
GIF, a game atlas, an editable PNG and an inline preview. The check reports
any differences from the requested delivery. Review it before using the files.

```json
{"preset":"campfire","embedRecipe":true,"gif":{},"expect":{"width":32,"height":48,"frames":24},"saveAs":{"sheet":"first/campfire.png"}}
```

In a new call, recover the compiled recipe from the PNG and hold one frame
longer. The source and first export stay intact. The duration is in milliseconds.

```json
{"fromPng":"first/campfire.png","changes":[{"set":"frames[campfire-0].duration","value":120}],"embedRecipe":true,"gif":{}}
```

To guard against a stale recipe, pass the first reply's `revision` as `base`
(`--base` in the CLI). This checks the resolved recipe before changes.
Use that 12-digit hexadecimal fingerprint only when you have one. To
name the outputs, use `saveAs`, for example
`{"sheet":"art/fire.png","gif":"art/fire.gif"}`. The CLI uses `--out`.
With an embedded recipe, `change.verified.recipeReopened` confirms that
the new sheet decodes to the exported recipe before publication.
For a timing-only revision, `onlyDurationsChanged` and `changedFrames`
show the recipe comparison and up to eight before and after values.
For GIF previews, `gifPlaybackChecked` covers dimensions, frames, total
time and looping. `gifMatchesFrameDurations` compares each encoded delay
with its source frame. GIF timing uses 10 ms steps and a 20 ms minimum.
Use `pixelbolt --help` for the short CLI overview, `pixelbolt help` for
the full list, and `pixelbolt render --help` for render options.
`samePixels` compares the input PNG and output sheet in straight RGBA.
It can be false after a drawing or layout change, or when a single frame
was supplied instead of a sheet. A null result includes a reason.
`playback` lists the encoder's loop, frame count and actual duration in
milliseconds for up to eight GIFs.
The base fingerprint alone cannot detect outside pixel edits. Recovery
uses the embedded recipe, so retain the original PNG when optimizing images.
For a JSON copy, pass `--embedded` to the import command. Use a fresh output folder for
a retry, with the same starting revision and changes. MCP always creates
a new export. If you have the revision in the MCP store, you can also send
`revision` instead of `fromPng`. See [the CLI example](../README.md).

## Option reference

Find a command’s switches and the corresponding tool fields below. Each table gives the types and what happens when a value is omitted. CLI flags take no value. CLI lists use commas. MCP accepts the listed JSON types and can decode serialized object or array inputs. A dash marks a field specific to one interface. Recipe, source, guide-overlay and cutout documents have their own authoring references.

The `schema`, `share` and `version` commands have no command-specific switches. Every command accepts `--help` or `-h`.

### Build options

Shell `build`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--check` | flag | — | — | Write changed outputs. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--only` | name list | — | — | Build every manifest entry. |
| `--adopt` | flag | — | — | Refuse unrecorded files with different bytes. |
| `--keep` | directory | — | — | Keep only the manifest outputs and lock. |
| `--init` | flag | — | — | Build from the existing manifest. |

### Initialization options

Shell `init`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--force` | flag | — | — | Refuse to replace existing files. |

### Validation options

Shell `validate` · MCP `pixel_validate`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| — | — | `project` | object | Supply a project or reuse a revision. |
| — | — | `revision` | string | Use the supplied project. |
| `--fps` | rate | `fps` | number or string | Skip video timing checks. |

### Inspection options

Shell `inspect` · MCP `pixel_inspect`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| — | — | `project` | object | Supply a project or reuse a revision. |
| — | — | `revision` | string | Use the supplied project. |
| — | — | `source` | object | Use the project or revision. A pose or stack source can supply a specialized view. |
| `--pin` | face,u,row,heading | — | — | No pinned side cell. |
| `--rotate` | socket,heading,angles | `rotate` | object | No socket rotation study. |
| `--pose-sheet` | JSON or file | `poseSheet` | object | No pose matrix. |
| `--frames` | name list | `frames` | array of string (1–1024 items) | Show all frames unless an animation or stack selects them. |
| `--animation` | name | `animation` | string | Use the frame selection. |
| `--region` | x,y,w,h | `region` | object | Use the full canvas. |
| `--grid` | flag | `grid` | boolean | `false` |
| `--scale` | integer | `scale` | integer (1–16) | Fit the contact sheet to the cells and available space. |
| `--background` | color | `background` | string | `"checker"` |
| `--out` | PNG path | — | — | Print the inspection report. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--view` | name | `view` | color, silhouette, grayscale, onion, tile, parts, motion, walks | `"color"` |
| `--native` | flag | `native` | boolean | `false` |
| `--diagnostics` | flag | `diagnostics` | boolean | `false` |
| `--full` | flag | — | — | Summarize longer diagnostic reports. |
| `--max-cells` | integer | `maxCells` | integer (1–256) | Fit as many cells as the sheet holds. |
| `--columns` | integer | `columns` | integer (1–256) | The layout that shows the cells largest. |
| `--step` | integer | `step` | integer (1–1024) | `1` |
| `--offset` | integer | `offset` | integer (0–2047) | `0` |
| `--every` | milliseconds | `every` | integer (10–60000) | Show frames at their own durations. |
| `--layers` | name list | `layers` | array of string (1–64 items) | Use every layer. |
| `--reference` | recipe path | `reference` | string | No before-and-after comparison. MCP takes a revision ID. |
| `--beside` | path list | `beside` | array of string (1–8 items) | No comparison rows. MCP takes revision IDs; the CLI also takes a shipped preset's name (`smoke-puff`, `ice-spells:impact`). |
| `--palette` | flag | `palette` | boolean | `false` |
| `--guides` | JSON or file | `guides` | object | No perspective guides. |
| `--motion` | name | — | — | Use the ordinary inspection view. For MCP motion review, set view and animation. |
| `--speed` | number | `speed` | number (-4096–4096) | Use the motion’s stored travel speed. |
| `--ground` | integer | `ground` | integer (0–1023) | Use the ground row in the motion metadata. |
| `--metadata` | JSON file | `metadata` | object | Use the source metadata when available. |
| `--track` | JSON file | `track` | object | No point trail, contact export or cutout ownership report. |
| `--stack` | frame-group list | `stack` | array of array of string | No composited frame groups. |
| `--under` | recipe path and optional frame | — | — | No tiled backdrop. |
| — | — | `poseSheet.poses` | required array of string (1–16 items) | Required for a pose matrix. |
| — | — | `poseSheet.headings` | required array of integer (0–359) (1–16 items) | Required for a pose matrix. |
| — | — | `poseSheet.focus` | string | Show the complete pose. |
| — | — | `poseSheet.size` | integer (8–256) | `64` with a focus path. |
| — | — | `poseSheet.phase` | integer (0–359) | `0` |
| — | — | `rotate.socket` | required string | Required for a socket study. |
| — | — | `rotate.heading` | required integer (0–359) | Required for a socket study. |
| — | — | `rotate.degrees` | required number (0–360) or array of number (0–360) (1–256 items) | Required for a socket study. |
| — | — | `region.x` | required integer (0–4095) | Required for a crop. |
| — | — | `region.y` | required integer (0–4095) | Required for a crop. |
| — | — | `region.w` | required integer (1–4096) | Required for a crop. |
| — | — | `region.h` | required integer (1–4096) | Required for a crop. |

### Patch options

Shell `patch` · MCP `pixel_patch`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| — | — | `project` | object | Supply a project or reuse a revision. |
| — | — | `revision` | string | Use the supplied project. |
| `--changes` | JSON file | `changes` | array of object (1–1024 items) | Required unless using an MCP overlay. The CLI also accepts an overlay file. |
| `--out` | JSON path | — | — | Preview the patch. |
| `--image` | PNG path | — | — | No diff file. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| — | — | `overlay` | object | Apply the changes list. |
| — | — | `changes[].set` | string | Use another edit verb. |
| — | — | `changes[].insert` | string | Use another edit verb. |
| — | — | `changes[].remove` | string | Use another edit verb. |
| — | — | `changes[].paint` | string | Use another edit verb. |
| — | — | `changes[].grid` | string | Use another edit verb. |
| — | — | `changes[].move` | string | Use another edit verb. |
| — | — | `changes[].recolor` | string | Use another edit verb. |
| — | — | `changes[].cleanup` | string | Use another edit verb. |
| — | — | `changes[].scope` | frame, inherited | `"inherited"` |
| — | — | `changes[].value` | any | Required for verbs that take a value. |

### Sprite export options

Shell `render` · MCP `pixel_render`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| — | — | `project` | object | Supply a project or reuse a revision. |
| — | — | `revision` | string | Use the supplied project. |
| `--preset` | name | `preset` | string | Use a project, revision or editable PNG. |
| `--size` | WxH | `size` | string | Keep the preset canvas. Only for presets. |
| `--frames` | integer | `frames` | integer (1–256) | Keep all animation frames. Only for presets. |
| `--recolor` | theme | `recolor` | string | Keep the original colours. Only for effect presets. |
| `--from-png` | PNG file | `fromPng` | string | Use a project, revision or preset. |
| `--base` | revision | `base` | string | Skip checking the starting recipe revision. |
| `--changes` | JSON or file | `changes` | array of object (1–1024 items) | Apply no edits before export. |
| `--out` | directory | — | — | Required for a CLI bundle. MCP creates a new export directory. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--expect` | JSON or file | `expect` | object | Skip requested-delivery checks. |
| `--animation` | name | `animation` | string | Review the default selection and export every animation. |
| `--brief` | flag | `brief` | boolean | Include project details and a file list. On MCP, also include frame names and times with the larger review image. |
| `--list-files` | flag | `listFiles` | boolean | `false` |
| `--embed-recipe` | flag | `embedRecipe` | boolean | `false` |
| `--gif` | flag | `gif` | object | No GIFs unless a GIF copy is requested. |
| `--gif-scale` | integer | `gif.scale` | integer (1–16) | `1` |
| — | — | `gif.background` | string | Keep one-bit GIF transparency. |
| `--look` | flag | — | — | No look.png in the CLI bundle. |
| `--scale` | integer | `scale` | integer (1–16) | Use the recipe’s sheet scale. |
| `--columns` | integer | `columns` | integer (1–256) | Use the recipe’s sheet column setting or automatic packing. |
| `--normal` | JSON file | `normal` | object | Automatic layer normals and Godot CanvasTexture. |
| `--plain` | flag | `plain` | boolean | Off. Skip both generated maps and CanvasTexture. |
| `--motion-track` | JSON or file | `motionTrack` | object | No playback sidecar. |
| `--metadata` | JSON file | — | — | Use contacts or metadata in the track settings. |
| `--paper2d` | flag | `paper2d` | boolean | No Unreal editor files. |
| `--stable-rims` | flag | `stableRims` | boolean | Keep the recipe's setting, off when absent. |
| `--emissive` | JSON file | `emissive` | object | No emission pass. |
| `--name` | name | — | — | Export under the recipe's name. |
| — | — | `sequence` | object | No numbered video frames. |
| — | — | `share` | boolean | `false` |
| — | — | `saveAs` | map of string | No additional copies. |
| — | — | `overwrite` | boolean | `false` when copying to saveAs. |
| — | — | `expect.width` | integer (≥1) | Skip the frame width check. |
| — | — | `expect.height` | integer (≥1) | Skip the frame height check. |
| — | — | `expect.frames` | integer (≥1) or map of integer (≥1) | Skip the animation frame count check. |
| — | — | `expect.colors` | integer (≥1) | Skip the maximum color count check. |
| — | — | `expect.transparent` | boolean | Skip the transparency check. |
| — | — | `expect.loop` | boolean or map of boolean | Skip the looping check. |
| — | — | `expect.gifScale` | integer (1–16) | Skip the GIF magnification check. |
| — | — | `expect.sheet` | object | Skip the atlas dimensions and layout checks. |
| — | — | `expect.sheet.width` | integer (≥1) | Skip the sheet width check. |
| — | — | `expect.sheet.height` | integer (≥1) | Skip the sheet height check. |
| — | — | `expect.sheet.columns` | integer (≥1) | Skip the column count check. |
| — | — | `expect.sheet.rows` | integer (≥1) | Skip the row count check. |

### GIF options

Shell `gif`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | GIF path | — | — | Required. |
| `--animation` | name | — | — | Use the first animation. |
| `--scale` | integer | — | — | 1 |
| `--background` | color | — | — | Keep one-bit GIF transparency. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--preset` | name | — | — | Read the input file. |
| `--size` | WxH | — | — | Keep the source canvas. |
| `--frames` | integer | — | — | Keep all animation frames. |
| `--recolor` | theme | — | — | Keep the effect's colours. |
| `--sheet` | PNG path | — | — | No contact sheet. |
| `--fps` | rate | — | — | `25` for a scene. |
| `--brief` | flag | — | — | Include the colour details and names of other animations. |

### Pack options

Shell `pack`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | folder | — | — | Required. |
| `--name` | name | — | — | Use the folder's name. |
| `--fps` | rate | — | — | 10 |
| `--timing` | file or JSON | — | — | Time every frame by `--fps`. |
| `--gif-scale` | 1–16 | — | — | Up to 3×, limited by total pixels. |
| `--look` | flag | — | — | No review sheet. |
| `--background` | color | — | — | Keep one-bit GIF transparency. |
| `--gif-dither` | flag | — | — | Apply the 50% alpha cutoff unless a background is given. |
| `--brief` | flag | — | — | Include project details and a file list. |
| `--list-files` | flag | — | — | Name each kind of file once. |
| `--force` | flag | — | — | Stop at an existing file. |

### Frame folder GIF options

Shell `gif-frames`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | GIF path | — | — | Required. |
| `--fps` | rate | — | — | Required. |
| `--loops` | integer | — | — | 0 |
| `--background` | color | — | — | Keep one-bit GIF transparency. |
| `--prefix` | filename prefix | — | — | Select the folder’s numbered series. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--brief` | flag | — | — | Include source names, colour details and the delay histogram. |

### Single frame PNG options

Shell `still`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | PNG path | — | — | Required. |
| `--frame` | name | — | — | Use the first frame. |
| `--scale` | integer | — | — | The recipe's `sheet.scale`. |
| `--force` | flag | — | — | Refuse to replace existing files. |

### Frame sequence options

Shell `sequence` · MCP `pixel_render`

The same sequence fields apply inside pixel_compile for bodies and powder, and inside pixel_scene. Scenes omit animation and step. Rigid bodies omit step.

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | directory | — | — | Required for the CLI. MCP writes inside its export folder. |
| `--fps` | rate | `sequence.fps` | required number or string | Required. |
| `--animation` | name | `sequence.animation` | string | Use the previewed animation or the first available. |
| `--size` | video size | `sequence.size` | string | Use the sprite at the selected scale. |
| `--scale` | integer | `sequence.scale` | integer (1–256) | Fit a whole-number scale to the requested canvas, or use 1. |
| `--fit` | name | `sequence.fit` | contain, cover | `"contain"` |
| `--align` | name | `sequence.align` | top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right | `"center"` |
| `--offset` | x,y | `sequence.offset` | array of integer (2 items) | `[0,0]` |
| `--background` | color | `sequence.background` | string | Transparent for sprites. Scene margins use the scene background. |
| `--loops` | integer | `sequence.loops` | integer (1–1000) | `1` |
| `--seconds` | number | `sequence.seconds` | number (>0, ≤3600) | Play the requested number of passes. |
| `--step` | integer | `sequence.step` | integer (1–60) | `1` |
| `--events` | flag | `sequence.events` | boolean | No event sidecar. |
| `--motion-track` | JSON or file | — | — | Use source timing and contacts when present. |
| `--force` | flag | — | — | Refuse to replace existing files. |

### Preview server options

Shell `preview`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--port` | integer | — | — | Try 4747, then an available port. |
| `--open` | flag | — | — | false |

### MCP server options

Shell `mcp`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | directory | — | — | output |
| `--root` | directory | — | — | Current working directory. |
| `--time-limit` | seconds | — | — | 50 |
| `--no-skill` | flag | — | — | Expose the bundled pixel art skill. |
| `--brief` | flag | — | — | Include option details in the tool list. |

To start an editable sprite, `pixel_help {"brief":true}` returns one runnable example. Use `pixelbolt help craft "A first recipe"` for the same example in a shell. Omit the arguments for the full quick start over MCP.

For clients that load the whole listing, add `"--brief"` after `"mcp"` in the server arguments. Each tool still lists its top-level options with types or enums, and keeps its annotations. Ask for details with `pixel_help {"tool":"pixel_render","name":"gif"}` or `pixel_help {"tool":"pixel_render"}` for the full tool. Use the standard listing for clients that build forms from nested fields. Separately, `pixel_render {"preset":"campfire","gif":{"scale":4},"brief":true}` shortens the reply and reduces preview magnification. All checks still run. Exported files keep their scale and timings.

### Compilation options

Shell `compile` · MCP `pixel_compile`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | JSON path | — | — | Required for a compiled recipe. Draft and expanded-source modes can print instead. |
| `--metadata` | JSON path | `metadata` | boolean | `false` for MCP. The CLI writes no metadata file. |
| `--preview` | PNG path | — | — | No separate preview image. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--expand` | flag | — | — | Compile a recipe. |
| `--preset` | name | `preset` | string | Read the supplied source. |
| `--draft-views` | part and angles list | `draftViews` | map of array of integer (0–359) (≤16 items) | No draft views. |
| `--size` | WxH | `size` | string | Keep the source canvas. |
| `--frames` | integer | `frames` | integer (1–256) | Keep all animation frames. |
| `--animation` | name list | `animation` | string or array of string | Keep all animations. |
| `--slices` | flag | `slices` | boolean | `false`. Bake the stack headings. |
| `--recolor` | theme | `recolor` | string | Keep the effect's colours. |
| `--name` | name | — | — | Keep the source's name. |
| — | — | `source` | object | Supply a source or a named preset. |
| — | — | `sequence` | object | Compile a recipe. For bodies or powder, use the frame sequence options to stream video frames. |

### Autotile options

Shell `autotile`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | JSON path | — | — | Required. |
| `--metadata` | JSON path | — | — | No separate mask metadata file. |
| `--preview` | PNG path | — | — | No test-map PNG. |
| `--force` | flag | — | — | Refuse to replace existing files. |

### Scene options

Shell `scene` · MCP `pixel_scene`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | directory | — | — | Choose a bundle directory or an image path in the CLI. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--image` | PNG path | — | — | Use the CLI bundle mode. MCP returns a preview. |
| `--time` | milliseconds | `time` | integer (≥0) | `0` |
| `--view` | name | `view` | color, grayscale, depth | `"color"` |
| `--scale` | integer | `scale` | integer (1–16) | Fit the preview to 768 pixels on its longest side, up to 8×. |
| `--guides` | JSON or file | `guides` | object | No perspective guides. |
| `--list-files` | flag | — | — | List key files in the export. |
| `--embed-recipe` | flag | — | — | No embedded scene document. |
| — | — | `scene` | required object | Required. |
| — | — | `lit` | boolean | `true` |
| — | — | `density` | boolean | `false` |
| — | — | `export` | boolean | `false` |
| — | — | `gif` | object | No animated GIF. |
| — | — | `gif.scale` | integer (1–16) | `1` |
| — | — | `gif.fps` | number or string | `25` for a scene. |
| — | — | `gif.background` | string | Keep one-bit GIF transparency. |
| — | — | `sequence` | object | No numbered frames. Use the frame sequence options for a video export. |

### Overlay options

Shell `overlay`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--changes` | JSON file | — | — | Required. |
| `--selections` | JSON file | — | — | No named selections. |
| `--out` | JSON path | — | — | Required. |
| `--force` | flag | — | — | Refuse to replace existing files. |

### PNG import options

Shell `import` · MCP `pixel_import`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--out` | JSON path | — | — | Required for the CLI. MCP saves a revision. |
| `--name` | name | `name` | string | Use the input filename when available, or the importer’s name for raw bytes. |
| `--atlas` | JSON file | `atlas` | object | Use frame dimensions if supplied, otherwise import one still. |
| `--frame` | WxH | `frame` | string | Import the supplied atlas or one still. |
| `--padding` | integer | `padding` | integer (0–64) | Detect padding when slicing by frame size. |
| `--frames` | integer | `frames` | integer (1–256) | Use the importer’s automatic cell count. |
| `--pixelize` | flag | `pixelize` | boolean | Import the pixels as they are, losslessly. |
| `--colors` | integer, colour list or palette file | `colors` | integer or array of string | Keep at most 16 colours when pixelizing. |
| `--names` | name list | `names` | array of string | Name frames after the recipe, with `-0`, `-1` and on. |
| `--pitch` | number | `pitch` | number (1–64) | Find the width of one art pixel when pixelizing. |
| `--align` | sheet, center, ground | `align` | sheet, center, ground | Stand each sprite as the sheet has it when pixelizing. |
| `--metadata` | JSON path | — | — | No separate cutout metadata file. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| `--embedded` | flag | — | — | Import the visible pixels. |
| `--cutout` | JSON file | `cutout` | object | Import a recipe without a pose source. |
| — | — | `data` | string | Supply a PNG path or base64 PNG bytes. |
| — | — | `path` | string | Read the supplied base64 PNG. |

### Preset and help options

Shell `presets` · MCP `pixel_help`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--full` | flag | `full` | boolean | `false`. Show the short listing. |
| `--find` | search words | `find` | string | List all presets. |
| `--brief` | flag | `brief` | boolean | `false`. Include measurements and detailed guidance. |
| `--out` | JSON path | — | — | Print the source of a named preset. |
| `--force` | flag | — | — | Refuse to replace existing files. |
| — | — | `tool` | string | Use topic help. Give a tool name alone or with `name` for a single option. |
| — | — | `topic` | guide, workflow, craft, draw, schema, example, stack, poses, scenes, autotile, fx, fluid, wave, crystal, powder, bodies, normals, presets, preset | Read the quick start. |
| — | — | `name` | string | Use the guide or schema outline, or supply the required preset name. |

### Skill installation options

Shell `skill`

| CLI option | Shell value | MCP field | JSON value | When omitted |
|---|---|---|---|---|
| `--project` | flag | — | — | Use the user’s skills folder. |
| `--draw` | flag | — | — | Install the full pixel art skill. With this flag install the separate offline drawing skill. |
| `--preload` | flag | — | — | Compile stamps on demand. Use this flag with `--draw` to prepare native clips at installation. |
| `--dir` | directory | — | — | Use the selected user or project skills folder. |
| `--force` | flag | — | — | Refuse to replace existing files. |

## Limits

At most 20,000 operations and 67,108,864 estimated drawing pixels are accepted. Animation exports across all sequences are also limited to 67,108,864 scaled pixels, and so are the frames an export writes whole to `frames/` (stills on a trimmed sheet at a large scale reach it first). CLI/MCP transport errors and render errors provide actionable paths; don't suppress them. An invalid drawing operation doesn't stop the check: the others are still checked, and the reply's `errors` lists each (up to ten) once, a message that starts with its path. A grid names every row whose width differs from row 0, with its width, and every unknown character. Requests may be up to 16 MiB; an oversized request gets a JSON-RPC error and the server keeps running. Calls run one at a time in the order sent; `ping` is answered even while one runs, and `notifications/cancelled` stops a running or waiting call, which then gets no reply.
