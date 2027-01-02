#!/usr/bin/env node
// Each command loads the implementation it calls. Keep argument parsing and printing shared so
// help, source refusals and structured replies stay the same across the lightweight entry points.
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { writeFailure, writeFileGroup } from '../src/write-group.js';
import { PixelError, isObject, frameTotalProblem, scalePixels, largestScale, PNG_PIXELS } from '../src/raster.js';
import { formatJSON } from '../src/format-json.js';
import { shareLink, readEmbeddedRecipe, recipeKind } from '../src/share.js';
import { embedLook, looksIn } from '../src/looks.js';
import { encodePNG, pngFrameEncoder } from '../src/png.js';

// A reader that stops early (`| head -1`) closes the pipe: stop quietly, as other command-line tools do. Commands print
// their reply after writing their files, so only the rest of the reply is lost.
process.stdout.on('error', error => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(process.exitCode ?? 0);
});

const HELP = `Pixelbolt — text to pixels, without dependencies

  pixelbolt version                        Print the package version (also --version)
  pixelbolt init [file.json]               Create an editable example
  pixelbolt build [folder | pixelbolt.build.json] [--check] [--only a,b] [--force | --adopt] [--keep folder]
                                           Rebuild what changed among the outputs a project's manifest lists;
                                           --check writes nothing and exits 1 when one is missing or out of date
  pixelbolt build --init [folder]          Write a first manifest from the folder's recipes and sources
  pixelbolt help [topic] [section]         One reference, as MCP pixel_help gives it: quickstart, guide, workflow,
                                           craft, draw, schema, example, presets, preset <name>, stack, poses, scenes, autotile,
                                           fx, fluid, wave, crystal, powder, bodies or normals. guide, workflow and craft list
                                           their sections; name one to print it (help craft "Characters"), or give a
                                           word to print the paragraphs that mention it (help guide text). A schema
                                           prints its outline; a path prints one part (help bodies effects.bodies)
                                           draw gives a Node example (png, gif, apng, sheet, walk or game)
  pixelbolt validate <file.json|-> [more.json ...] [--fps 30]
                                           Validate and describe one or more projects; --fps lists durations off that video frame grid
  pixelbolt inspect <file.json|-> [--out sheet.png] [--grid] [--stack a+b,a+c] [--under other.json:frame]
                                           See every frame; writes only --out
  pixelbolt patch <file.json|-> --changes <changes.json|-> [--out new.json] [--image diff.png]
                                           Preview edits; writes only --out and --image
  pixelbolt render <file.json|-> --out dir [--scale 1-16] [--columns n] [--look] [--gif | --gif-scale 1-16] [--name hero_sheet]
                    [--changes JSON|file] [--base revision] [--embed-recipe] [--expect JSON|file]
                    [--motion-track settings.json --metadata poses.json] [--paper2d] [--emissive <file>] [--stable-rims]
                    [--normal <file> | --plain] [--animation name] [--brief | --list-files]
  pixelbolt render --preset campfire [--size 32x48] [--frames 8] [--recolor frost] --embed-recipe --look --gif --out first
    For even loops use a frame count dividing the original.
  pixelbolt render --from-png first/campfire.png --changes '[{"set":"frames[campfire-0].duration","value":120}]' --embed-recipe --gif-scale 1 --out next
    --changes takes a patch list or its JSON file. Editable exports report recipe recovery and a pixel comparison.
    --base checks the input recipe revision. --look adds a contact sheet. --gif-scale 1 gives native size.
    --scale enlarges pixels (the recipe's sheet.scale, for this export; the largest depends on frame size and count).
    --brief skips the animation summary and file list, keeping checks and warnings.
    --columns sets row length. --name names the sheet and atlas.
    --plain skips normals and CanvasTexture. --normal overrides normals. --motion-track adds footfalls.
    --paper2d includes the importer and optional --emissive pass. --stable-rims keeps dark rims thin.
    --expect '{"width":32,"height":32,"frames":8}' checks delivery. --animation checks one animation.
  pixelbolt share <file.json|->           Print a playground link for the resolved source recipe
  pixelbolt gif <file.json|-> --out anim.gif [--animation name] [--scale 1-16] [--background color] [--brief]
                                           Share one animation as a GIF. Use --brief for files, playback and notes.
  pixelbolt gif --preset <name> --out anim.gif [--animation name] [--size 32x32] [--frames 8] [--recolor frost] [--scale 8] [--sheet frames.png] [--brief]
                                           A shipped preset straight to its GIF, in one call: --size, --frames and
                                           --recolor as in compile, --sheet also writes the frames as a contact sheet
                                           to look at, as the GIF shows them (--size, --frames and --sheet work with
                                           a recipe file too)
  pixelbolt gif <scene.json> --out scene.gif [--scale 1-16] [--fps 25] [--background color] [--sheet frames.png] [--brief]
                                           A whole scene as one looping GIF, through its duration once; --background
                                           and --sheet as for a recipe (a long scene's sheet is evenly sampled)
  pixelbolt gif-frames <folder> --fps 25 --out loop.gif [--loops 0] [--background color] [--prefix name_] [--brief]
                                           A GIF from numbered PNG frames (name_0001.png ...); writes only --out
  pixelbolt pack <folder> --out dir [--name hero] [--fps 12] [--timing times.json] [--gif-scale 3] [--look]
                 [--background color | --gif-dither] [--brief | --list-files] [--force]
                                           PNG frames drawn by anything (walk_00.png, walk_01.png ..., jump_00.png)
                                           as game files: sheet, atlas, single frames, Godot files and a GIF of each
                                           animation. --look adds a contact sheet. Native PNG pixels are preserved.
                                           --gif-dither patterns partial transparency on the native pixel grid.
                                           --brief skips the animation summary and file list, keeping notes.
  pixelbolt still <recipe.json|-> --out <new.png> [--frame name] [--scale 1-16] [--force]
                                           One recipe frame as a PNG; writes only --out
  pixelbolt sequence <recipe|source|scene.json> --out folder --fps 30 [--size 1080p|WxH] [--scale n]
                    [--fit contain|cover] [--align center] [--offset x,y] [--background color] [--animation name]
                    [--loops n | --seconds s] [--step n] [--events] [--motion-track settings.json]
                                           Numbered PNG frames for a video editor, at a constant frame rate
  pixelbolt compile <source.json> --out recipe.json [--metadata meta.json]
  pixelbolt compile <assembly.scene.json> --out recipe.json [--metadata plan.json]
                                           Build a recipe from authored poses, an autotile template, particle effects,
                                           a wave source (looping interference and portals), a fluid source (smoke, fire,
                                           explosions, magic and water), a crystal source (crystals, geodes and
                                           snowflakes that grow and rest), a powder source (falling-sand sandboxes) or a
                                           normals source (a lighting normal pass derived from a colour recipe)
  pixelbolt compile <source.json> --expand [--out expanded.poses.json]
                                           Print editable poses with motion templates expanded
  pixelbolt compile <stack.json> --slices --out slices.json [--metadata meta.json]
                                           A sprite stack's slices as a sheet for a game that stacks them at run
                                           time (player.js's drawStack, the Godot addon's sprite_stack.gd), in
                                           place of its baked headings
  pixelbolt compile <source.json> --draft-views boot:30,330[,hand:45] [--preview drafts.png] [--out drafts.json]
                                           Draft turned views of small grid parts to correct and paste into
                                           parts.<name>.views; --preview draws flat, today's turn, draft and drawn
  pixelbolt compile --preset <name> --out recipe.json [--metadata meta.json] [--size 32x32] [--frames 8] [--recolor frost] [--name ice-nova]
                                           Compile a shipped preset (smoke-puff, campfire, fire-spells, hero...) as
                                           its examples/ file compiles; --expand for a poses preset. --size (any
                                           compile) puts the drawing on a canvas of that size: cut to the window
                                           holding the most of it or given margins, never scaled; a warning says
                                           what share of the drawing a cut leaves out (--metadata keeps where the
                                           window starts)
                                           --frames (any compile) keeps that many evenly spaced frames of each
                                           animation that has more, playing as long as before (a count dividing a
                                           loop's frames keeps its step even): the way to fewer frames (lowering
                                           frames in a source cuts the effect short instead);
                                           --animation <name> keeps only that animation of a source that makes
                                           several (a,b for more than one);
                                           --recolor <theme> (an effect source or preset: particles, fluids, waves,
                                           crystals) puts it in another element's colours, pixel for pixel: fire,
                                           frost, water, lightning, earth, wind, poison, nature, holy, arcane,
                                           shadow, blood, spirit, rose or ash, one colour (7a3fd6) or colours from
                                           dark to light (24123d,7a3fd6,f0d8ff). Greys stay grey and what is drawn
                                           (a torch's bracket, a portal's arch) keeps its colours: the reply names
                                           it, and "frost sprites" or "frost +<name>" recolours it too, as
                                           "arcane greys" gives smoke and other greys the theme's cast;
                                           --name <name> names the recipe, and so every file it exports (a frost
                                           nova in poison's colours as poison-nova)
  pixelbolt presets [name] [--full]        List the presets, a line each (size, frames, loop, colours, what each is
                                           for; --full adds every animation and file), or print one preset's source
                                           (--out <new.json> saves the source alone, to edit and compile)
  pixelbolt presets --brief [--find words] List names by kind or up to four matches with sizes and playback
  pixelbolt presets --find "water splash"  Only the presets those words match: by name and by what they mean (a
                                           shockwave finds the nova, a comet the meteor), else by description. A
                                           colour or an element beside them ("poison nova", "blue torch") finds the
                                           effect and says how to compile it in those colours
  pixelbolt autotile <template.json> --out recipe.json [--metadata masks.json] [--preview map.png]
                                           Build a 47-tile blob or 16-tile cardinal set from template rows or a
                                           terrain description; --preview draws every tile over a test map
  pixelbolt scene <scene.json> --out dir   Export a bounded scene review and aligned material passes
  pixelbolt scene <scene.json> --image view.png [--time ms] [--view color|grayscale|depth] [--scale 1-16]
                    [--guides json]        One enlarged view at --time whole milliseconds (0 by default); depth lists who covers whom
  pixelbolt overlay <recipe.json> --changes edits.json --out fixes.json [--selections regions.json]
  pixelbolt import <image.png> --out recipe.json [--atlas atlas.json | --frame 24x24 [--padding 1] [--frames N]] [--name imported]
                                           A sprite sheet becomes its frames by its atlas, or by the size of one frame;
                                           an image given neither is one frame (a still up to 4096 a side)
                    [--cutout cuts.json]  Save a pose source with named feet, optional arms and generated walks
                    [--embedded]         Recover the recipe carried inside the PNG instead of its pixels
  pixelbolt import <enlarged.png> --out recipe.json --pixelize [--colors 16|hex,hex|palette.json] [--pitch 3.5] [--frames N] [--align sheet|center|ground] [--names a,b] [--name imported]
                                           Pixel art at several screen pixels to an art pixel becomes its true pixels
  pixelbolt preview [file.json] [--port N] [--open]
                                           Studio for a recipe or scene; sources open as their compiled recipe.
                                           Port 4747, or a free one when it is in use; --open starts your browser
  pixelbolt mcp [--out directory] [--root directory] [--time-limit seconds] [--no-skill] [--brief]
    Run the MCP server over stdio. --no-skill omits the bundled skill.
    --brief lists option types and defers details to pixel_help.
  pixelbolt schema                         Print the JSON Schema
  pixelbolt skill install [--project | --dir folder] [--force] [--draw [--preload]]
                                           Install the pixel art skill on its own, with no checkout or MCP server:
                                           into ~/.claude/skills (Claude Code), ./.claude/skills with --project, or
                                           a skills folder you name; its commands run npx -y pixelbolt@<this version>
    --draw installs pixelbolt-draw instead, a short offline drawing skill with this engine.
    --preload with --draw prepares the shipped clips for faster stamps. Installation can take several minutes.

Options: '-' reads JSON from stdin, for one input a call. An option is given once; a list goes in one value, separated by commas.
--force allows overwriting exported files, and removes an earlier export's frames the new one no longer has. No command writes over or removes a file it reads, however the path is spelled (patch may save over the recipe it edits).
--embed-recipe on render or scene embeds the resolved recipe in exported PNGs (not scene asset passes).
render and scene reply with the folder and delivery paths. A pattern stands for the frame PNGs
and for animation PNGs past 16. --list-files includes every file.
compile, autotile and import save their metadata only with --metadata <new.json>.
import --pixelize takes pixel art that is not at its own size (an image model's sheet, an enlarged export: several
screen pixels to an art pixel, soft edges, thousands of colours) and imports the true pixels: it finds the grid,
keeps at most --colors colours (16) and cuts the sprites into equal frames, reporting each in notes. Give --pitch,
the width of one art pixel in the picture's pixels, when it finds no grid, and --frames when it counts them wrong.
--colors also takes the colours a game already has, as 1f5fa8,4aa3df,ffffff or a palette file (a recipe's palette
or a JSON list): every pixel takes the nearest of them. --names sword,shield,key names the frames in reading order.
--align ground stands every sprite's lowest pixel on one line; --align center centres each one (icons).
Palette references ({"$ref": "palette.json"}), scene asset files and a normals source's recipe resolve from the
input file's folder.
Inspect: --frames a,b or --animation name (one or the other) picks cells (* and ? in a name match frames: --frames 'flash-*';
a number that names no frame is its position from 0, and 3-6 that run);
--layers body,head draws only those named layers; --reference earlier.json compares with another recipe (a
before/after image beside --out, and the pixels that changed);
--columns n puts n cells to a row; --step n [--offset k] keeps every nth cell from position k (0 is the first); --region x,y,w,h crops;
--animation name --every 100 draws a cell per 100 ms of playback, so holds and quick steps show as they play,
and lists the pixels each step changes;
--pin face,u,row,heading on a sprite stack follows that side cell across five headings one degree apart.
--rotate socket,heading,degrees holds a stack at that heading (0–359) and rotates one socket by 0–360° from its authored pose.
Give several offsets to see them together, e.g. --rotate spindle,0,0,90,180,270.
--pose-sheet <file.json|JSON> draws named pose rows at camera heading columns, e.g. {"poses":["open","curl"],"headings":[315,345,45]}. Optional focus path, size in pixels and fixed socket phase.
--grid adds palette-key rows; --scale 1-16 and --background color style the sheet.
--stack body+plate+fin,body+plate2 draws each group of frames laid over one another in one cell, the first at
the bottom: parts a game stacks, seen as it stacks them. --under ground.json:tile draws that frame of another
recipe (its first frame without :name) under every cell, repeated: a sprite on the ground it will lie on.
--view color|silhouette|grayscale|onion|tile|parts|walks. parts colours each pixel by the layer or pose part that drew it.
--view walks reviews every rigid walk cycle in one call. It lists native pixels, parts and phases to inspect
alongside standing openings and foreground crossings. Use the pose source, or its compiled recipe with --metadata.
--palette lists each palette key with its colour, its pixels and the layers or pose parts it colours (ramps
together, dark to light): which keys to change for a colour variant;
--beside b.json,c.json draws the same view of up to eight more recipes under this one, in the one image, each
under its file name, to compare variants (the reply's stack says where each starts); a shipped preset goes by its
name, whole or one animation of it (--beside smoke-puff,ice-spells:impact), and --beside shipped names the two
nearest this one in colour, shape and how it plays: a new effect seen beside the shipped ones of its kind, every
frame of it above a row of each of theirs at one scale, on a dark ground unless --background gives another; at the
automatic scale the
stack is kept within 8,000 px tall, by a lower scale or fewer cells, and an explicit --scale past it is refused;
--native adds a 1x PNG (none when the sheet is 1x already); --diagnostics adds advisory evidence (past 8 frames,
totals and the three frames with the most to clean up, their findings, and the rest of the findings counted; --full
lists every frame).
--guides '{"horizon":40,"vanish":[[64,40]],"iso":{"tile":[32,16]}}' (or a file) draws perspective guides over the
enlarged sheet; scene --image takes the same.
--motion name reviews contacts, ground, pose spread, loop seam and gait, and draws the limb arcs.
It uses the animation's stored travel speed. --speed px/s reviews the same gait at a different speed.
Input may be a pose source, or a compiled recipe with --metadata meta.json. --ground row overrides the
metadata's ground. With a cutout walk, --track mask.json follows a part's standing pixels through occlusions.
For a bend, put {"chain":["root","joint","tip"],"relative":"root"} in --track points.json.
Add --reference earlier.json to compare. With --out view.png this writes view.review.html,
view.trace.json and GIFs for compatible holds. Use {"contacts":true,"travel":true} on a moving walk loop.
--max-cells 1-256 samples long sequences with explicit omission metadata; evenly spaced samples can alias with a
repeating pattern (a strobe alternating A and B), so pick positions with --step and --offset.
Patch: --changes holds a list applied in order: {"set": "palette.c", "value": "#8a5a2c"} (any path, as errors write them;
[*] is every item of a list: {"set": "frames[*].layers[plume].palette", "value": {"s": "#6a2c91"}} recolours one layer),
{"insert": "frames[-]", "value": {...}}, {"remove": "animations.blink"}, {"paint": "frames[blink]", "value": [{"x": 4, "y": 5, "color": "k"}]},
{"grid": "frames[rest]", "value": {"x": 3, "y": 4, "rows": ["kk.", ".k."]}}, and recolor, move and cleanup on regions.
Patch accepts correction overlays as --changes; a changed base fails with a fingerprint conflict.
A cleanup change ({"cleanup": "frames[run-2]", "value": {"corners": true, "strays": true}}) previews
proposed fixes for doubled corners and stray pixels. Use inspect --diagnostics to count both per frame.
GIF keeps up to 256 exact colours per frame with 1-bit transparency and 10 ms timing steps. Use gif --background
to blend onto a colour. The notes list what changed. Moving parts with finer placement default to up to 4x. Plain cels default to 1x.
--background takes a palette name or a hex colour. A shell reads # as a comment, so quote it or leave it out: six
or eight hex digits that are no palette name are read as the colour (--background 17191d).
gif-frames reads the folder's numbered PNGs in number order, one GIF frame each, by the same rules; frames whose
colours differ get colour tables of their own. --loops is the number of plays (0, the default, loops for ever).
pack takes the frames of each animation in number order, from one folder or a folder for each, all of one size. --timing
is a file or JSON of milliseconds: {"walk": 90, "attack": [80, 40, 120], "jump": {"ms": 80, "loop": false}}; --fps times the rest (10).
still writes the first frame unless --frame names one exactly, with the bytes render writes to frames/<frame>.png.
Default scale: the recipe's sheet.scale; --scale (1 to 16) sets that one frame's scale, within the 16,777,216 pixels
one PNG holds. Without --frame the reply lists the recipe's first 12 frames and counts the rest.
Build reads pixelbolt.build.json and records the files it wrote in pixelbolt.build.lock.json. Commit both files.
Files changed by hand stay in place unless you pass --force. A module entry runs as Node runs it.
--adopt records matching unowned pictures without rewriting them. Pixel differences stay on disk.
Scene files take a bundle folder or a GIF with optional fps, scale and background.
Run pixelbolt build --check in CI to check the outputs without writing them.
Sequence writes one PNG per video frame with alpha, plus sequence.json and a README with the ffmpeg command for a
.mov. --size is 720p, 1080p, 1440p, 4k, vertical, square or WIDTHxHEIGHT; the sprite is enlarged by a whole number
(the largest that fits, or --scale; --fit cover takes the smallest that covers the canvas and crops the rest) and
placed by --align (top-left ... bottom-right) and --offset. A scene's margins take its background colour. --step 2
animates on twos for recipes, compiled sources and powder. Omit --animation and --step for a scene, and omit --step for rigid bodies. Rates such as 23.976 and 29.97 are exact (24000/1001, 30000/1001). A pixelforge-bodies source is
stepped frame after frame (--animation names the effect), so a match may run past a recipe's 256 frames, and its
bodies are drawn at the video's pixels: a picture that turns keeps every pixel. A pixelforge-powder source is stepped
the same way (--animation names the clip): a clip may run to 18000 frames, on a grid up to 1024 pixels a side.
Command results except help, version and the preview server are JSON. Errors exit with code 1.
Checkout: node bin/pixelbolt.js <command>. Portable build folder: .\\pixelbolt (Windows) or ./pixelbolt (macOS/Linux).
`;

// The options each command takes: the one place an option is listed. One named in FLAGS takes no value; every other
// takes the argument after it.
// Keep the top-level flags short. The help command retains the full option reference.
const OVERVIEW = `Pixelbolt — text to pixels, without dependencies

Draw and export game files
  pixelbolt help draw png                  Node examples for png, gif, apng, sheet, walk or game
  pixelbolt help craft Sketch
  pixelbolt help craft "Drawing in Node"
  pixelbolt help craft "Packing drawings"
  pixelbolt presets --find flame --brief
  pixelbolt render --preset campfire --frames 8 --gif-scale 4 --look --brief --out fire

Start or revise a recipe
  pixelbolt init sprite.json
  pixelbolt render sprite.json --embed-recipe --gif-scale 1 --out first
  pixelbolt render --from-png first/forest-spirit.png --changes '[{"set":"frames[blink].duration","value":150}]' --embed-recipe --gif-scale 1 --out next

--from-png recovers a recipe. --changes takes patch JSON or a file. Use milliseconds.
--base checks the revision. change.verified checks pixels, recovery and GIF playback.
--look adds a contact sheet. --scale enlarges the sheet (sheet.scale, for this export; the largest depends on frame size and count).

  pixelbolt inspect sprite.json --out view.png
    --frames a,b or --animation name (one or the other) picks cells.
    With --beside, at the automatic scale the stack is kept within 8,000 px tall.
  pixelbolt help [topic] [section]        Full help, or one topic such as guide or presets
  pixelbolt <command> --help             Usage for that command
  pixelbolt --version                    Package version
`;
const FLAGS = new Set(['plain', 'stable-rims', 'paper2d', 'events', 'force', 'grid', 'native', 'diagnostics', 'palette', 'open', 'expand', 'embed-recipe', 'embedded', 'project', 'draw', 'preload', 'list-files', 'brief', 'full', 'gif-dither', 'gif', 'look', 'slices', 'check', 'adopt', 'init', 'no-skill', 'pixelize']);
const OPTIONS = {
  build: ['check', 'force', 'only', 'keep', 'init', 'adopt'],
  init: ['force'],
  validate: ['fps'],
  inspect: ['pin', 'rotate', 'pose-sheet', 'frames', 'animation', 'region', 'grid', 'scale', 'background', 'out', 'force', 'view', 'native', 'diagnostics', 'full', 'max-cells', 'columns', 'step', 'offset', 'every', 'layers', 'reference', 'beside', 'palette', 'guides', 'motion', 'speed', 'ground', 'metadata', 'track', 'stack', 'under'],
  patch: ['changes', 'out', 'image', 'force'],
  render: ['preset', 'size', 'frames', 'recolor', 'from-png', 'changes', 'base', 'out', 'force', 'expect', 'animation', 'brief', 'list-files', 'embed-recipe', 'gif', 'gif-scale', 'look', 'scale', 'columns', 'normal', 'plain', 'name', 'motion-track', 'metadata', 'paper2d', 'emissive', 'stable-rims'],
  gif: ['out', 'animation', 'scale', 'background', 'force', 'preset', 'size', 'frames', 'recolor', 'sheet', 'fps', 'brief'],
  'gif-frames': ['out', 'fps', 'loops', 'background', 'prefix', 'force', 'brief'],
  pack: ['out', 'name', 'fps', 'timing', 'look', 'gif-scale', 'background', 'gif-dither', 'brief', 'list-files', 'force'],
  still: ['out', 'frame', 'scale', 'force'],
  sequence: ['events', 'motion-track', 'out', 'fps', 'animation', 'size', 'scale', 'fit', 'align', 'offset', 'background', 'loops', 'seconds', 'step', 'force'],
  preview: ['port', 'open'],
  mcp: ['out', 'root', 'time-limit', 'no-skill', 'brief'],
  schema: [],
  version: [],
  compile: ['out', 'metadata', 'preview', 'force', 'expand', 'preset', 'draft-views', 'size', 'frames', 'animation', 'slices', 'recolor', 'name'],
  autotile: ['out', 'metadata', 'preview', 'force'],
  scene: ['out', 'force', 'image', 'time', 'view', 'scale', 'guides', 'list-files', 'embed-recipe'],
  overlay: ['changes', 'selections', 'out', 'force'],
  import: ['out', 'name', 'atlas', 'frame', 'padding', 'frames', 'pixelize', 'colors', 'pitch', 'align', 'names', 'metadata', 'force', 'embedded', 'cutout'],
  presets: ['full', 'find', 'out', 'force', 'brief'],
  share: [],
  skill: ['project', 'dir', 'force', 'draw', 'preload']
};
const KNOWN = new Set(Object.values(OPTIONS).flat());
// The options whose one value is a list separated by commas, each with the commands that read it so (null: every
// command that takes it). --frames names frames for inspect and is a count for compile, render, gif and import; --animation is
// several names only for compile.
const LIST_OPTIONS = { frames: ['inspect'], names: ['import'], layers: null, 'draft-views': null, beside: null, stack: null, animation: ['compile'], only: ['build'] };
const takesList = (key, command) => Object.hasOwn(LIST_OPTIONS, key) && (LIST_OPTIONS[key]?.includes(command) ?? true);
// Whether args[i] is an option that takes a value: one that is known and no flag.
const takesValue = arg => arg.startsWith('--') && KNOWN.has(arg.slice(2)) && !FLAGS.has(arg.slice(2));
// The argument after a value option is its value, whatever it says (--name -h, --offset -4,0), unless it is missing or
// another --option.
const valueFollows = (args, i) => takesValue(args[i]) && Boolean(args[i + 1]) && !args[i + 1].startsWith('--');
// `<command> --help` or -h anywhere among the arguments asks for the help, except where an option takes it as its value.
function asksForHelp(args) {
  for (let i = 0; i < args.length; i++) {
    if (valueFollows(args, i)) i++;
    else if (args[i] === '--help' || args[i] === '-h') return true;
  }
  return false;
}
// The notes under the usage list, by the words each starts with, and the commands each is about (null: every one).
const NOTES = [['Options:', null], ['--force allows', Object.keys(OPTIONS).filter(command => OPTIONS[command].includes('force'))],
['--embed-recipe on render', ['render', 'scene']], ['render and scene reply', ['render', 'scene']], ['compile, autotile and import save', ['compile', 'autotile', 'import']], ['import --pixelize takes', ['import']],
['Palette references', null], ['Inspect:', ['inspect']], ['Patch accepts', ['patch']], ['GIF keeps', ['gif', 'render']], ['--background takes', Object.keys(OPTIONS).filter(command => OPTIONS[command].includes('background'))], ['gif-frames reads', ['gif-frames']], ['pack takes', ['pack']], ['still writes', ['still']],
['Sequence writes', ['sequence']], ['Command results', null], ['Patch: --changes', ['patch']], ['Build reads', ['build']]];
async function unknownCommand(command) {
  const { meant } = await import('../src/core.js');
  const guess = meant(command, Object.keys(OPTIONS));
  return new Error(`Unknown command: ${command}. ${guess ? 'Run pixelbolt ' + guess + ' --help.' : 'Run pixelbolt help.'}`);
}
// A recognized command's help contains its usage lines and the notes that apply to it.
async function commandHelp(command) {
  const lines = HELP.split('\n'), notesAt = lines.findIndex(line => line.startsWith('Options:')), usage = [], notes = [];
  let mine = false, about = null;
  for (const line of lines.slice(1, notesAt)) {
    if (line.startsWith('  pixelbolt ')) mine = line.startsWith(`  pixelbolt ${command} `) || line.trimEnd() === `  pixelbolt ${command}`;
    if (mine && line.trim()) usage.push(line);
  }
  if (!usage.length) throw await unknownCommand(command);
  for (const line of lines.slice(notesAt)) {
    const start = NOTES.find(([words]) => line.startsWith(words));
    if (start) about = start[1];
    if (line.trim() && (about === null || about.includes(command))) notes.push(line);
  }
  return [lines[0], '', ...usage, '', ...notes, 'Read types and defaults with pixelbolt help guide "Option reference".', 'pixelbolt help lists every command.', ''].join('\n');
}
// An option a command does not take, with the one of its own it most likely meant (--frame for --frames).
const usageFor = command => Object.hasOwn(OPTIONS, command) ? `Run pixelbolt ${command} --help for its usage.` : 'Run pixelbolt help to list commands.';
async function optionMiss(key, command) {
  const { meant } = await import('../src/core.js');
  const guess = meant(key, Object.hasOwn(OPTIONS, command ?? '') ? OPTIONS[command] : [...KNOWN]);
  return guess === undefined ? '' : `; did you mean --${guess}?`;
}
async function parseArgs(args, command) {
  const positional = [], options = {};
  for (let i = 0; i < args.length; i++) {
    // One frame is a list of one: inspect takes still's --frame for its own --frames.
    const given = args[i].startsWith('--') ? args[i].slice(2) : null, key = given === 'frame' && command === 'inspect' ? 'frames' : given;
    if (key === null && /^-[^-]/.test(args[i])) {
      const flag = args[i] === '-f' && Object.hasOwn(OPTIONS, command) && OPTIONS[command].includes('force') ? ' Use --force to replace existing output.' : '';
      throw new Error(`Unknown option: ${args[i]}.${flag} To name a file, give its path such as ./${args[i]}. ${usageFor(command)}`);
    }
    if (key === null) positional.push(args[i]);
    // A flag given twice says the same thing once more, so it is taken; a value given twice is refused, since keeping
    // either one would drop the other without a word.
    else if (FLAGS.has(key)) options[key] = true;
    else if (!KNOWN.has(key)) throw new Error(`Unknown option: ${args[i]}${await optionMiss(key, command) || `. ${usageFor(command)}`}`);
    else {
      if (!valueFollows(args, i)) throw new Error(`--${key} requires a value. ${usageFor(command)}`);
      const value = args[++i];
      if (Object.hasOwn(options, key)) throw new Error(`--${key} is given twice (${options[key]} and ${value}); give it once${takesList(key, command) ? `, with the whole list in one value: --${key} ${options[key]},${value}` : ''}`);
      options[key] = value;
    }
  }
  return { positional, options };
}
// --draft-views boot:30,330,hand:45: a name followed by a colon starts a part; the numbers after it are its angles.
function readDraftViews(value) {
  const request = {};
  let part = null;
  for (const token of value.split(',').map(item => item.trim())) {
    const named = /^([A-Za-z][A-Za-z0-9_-]{0,63}):(.*)$/.exec(token), angle = named ? named[2] : token;
    if (named) { part = named[1]; if (Object.hasOwn(request, part)) throw new Error(`--draft-views names ${part} twice`); request[part] = []; }
    if (part === null || !/^\d{1,3}$/.test(angle)) throw new Error(`--draft-views expects part:angle,angle such as boot:30,330 or boot:30,hand:45; got ${JSON.stringify(token)}`);
    request[part].push(Number(angle));
  }
  return request;
}
const DRAFT_NEXT = 'Drafts, not art: compare each with the flat drawing and correct its rows by eye, then paste the view into parts.<name>.views of your source. A view is drawn at angles within 22.5° of its key. Nothing was written to the source.';
// --expect and --guides take inline JSON or a file holding it. Windows PowerShell 5.1 strips the double quotes from the
// arguments it passes to a program, so '{"width":32}' arrives as {width:32}: with no quote left, quote the bare keys
// back (no value either option takes is a string).
async function readJSONOption(value, key = 'expect', example = '{"width":32,"height":32}') {
  if (!String(value).trimStart().startsWith('{') && !(key === 'changes' && String(value).trimStart().startsWith('['))) return readProject(value, `--${key}`);
  try { return JSON.parse(value); } catch (error) {
    const stripped = !value.includes('"');
    if (stripped) try { return JSON.parse(value.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3')); } catch { }
    throw Object.assign(new Error(`--${key}: expected JSON such as ${example}: ${error.message}${stripped ? '. Windows PowerShell 5.1 drops the double quotes inside arguments: put the JSON in a .json file and pass its name, or use PowerShell 7, cmd or bash' : ''}`), { path: key });
  }
}
const readGuidesOption = value => readJSONOption(value, 'guides', '{"horizon":40,"vanish":[[64,40]]}');
// Stdin can be read once, so one input may be `-`. Every read of stdin goes through here, under the name of the input
// that asked for it (the input file, or an option): a second input finds it taken and is told which two they are,
// instead of reading nothing and failing as broken JSON. The options a command reads this way are also listed in
// STDIN_OPTIONS and checked before any work; one missing from that list is still caught here when it is read.
const INPUT_FILE = 'the input file';
let stdinTaken = null;
function takeStdin(input) {
  if (stdinTaken !== null) throw new Error(`Only one input can use stdin: ${stdinTaken} and ${input} are both given as -. Put one of them in a file and name the file.`);
  stdinTaken = input;
}
const STDIN_OPTIONS = { inspect: ['reference', 'metadata', 'guides', 'track', 'pose-sheet', 'under', 'beside'], patch: ['changes'], overlay: ['changes', 'selections'], render: ['expect', 'normal', 'changes'], scene: ['guides'], import: ['atlas', 'cutout'] };
const strictNumber = value => (typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN);
// Report input paths in the caller's working directory, including option files and imported PNGs.
async function readInput(file, encoding) {
  try { return await readFile(file, encoding); }
  catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    throw Object.assign(new Error(`Input ${JSON.stringify(file)} could not be found. Give the path to an existing file. Relative paths start in the working directory ${process.cwd()}.`), { path: path.resolve(file) });
  }
}
async function readProject(file, input, expected = 'valid JSON for this option') {
  if (!file) throw new Error('Provide a project JSON filename or - for stdin');
  let source;
  if (file === '-') { takeStdin(input); const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk); source = Buffer.concat(chunks).toString('utf8'); }
  else source = await readInput(file, 'utf8');
  try { return JSON.parse(source.replace(/^﻿/, '')); } catch (error) {
    const from = file === '-' ? 'stdin' : file;
    const problem = source.startsWith('\u0089PNG') || source.startsWith('\ufffdPNG') ? 'it is a PNG image: import turns one into a recipe' : error.message;
    const label = input === INPUT_FILE ? from : `${input} (${from})`;
    throw new Error(`${label} is not JSON (${problem}). Provide ${expected}.`);
  }
}
const recipeFrom = ({ document, compiler }) => compiler ? compiler(document).recipe : document;
// Reads a document and inlines its references relative to its own folder (stdin: the working directory).
async function readResolved(file, input = INPUT_FILE) {
  const { resolveReferences } = await import('../src/resolve.js');
  const original = await readProject(file, input, 'a JSON recipe or source file'), baseDir = file === '-' ? process.cwd() : path.dirname(path.resolve(file));
  const compilers = original?.format ? (await import('../src/presets.js')).COMPILERS : undefined;
  const resolution = await resolveReferences(original, { baseDir, compilers });
  const compiler = compilers && Object.hasOwn(compilers, original.format) ? compilers[original.format] : undefined;
  return { file, original, document: resolution.document, resolution, baseDir, compiler };
}
// Every file an export was made from: the recipe itself and the palette and asset files it references.
const inputsOf = input => [...(input.file === '-' ? [] : [path.resolve(input.file)]), ...input.resolution.files];
// A bundle's files relative to its folder, with one frames/<frame name>.png entry standing for each frame (and, past
// 16, animations/<animation name>.png for each animation) unless --list-files: the reply counts them in frames and
// animations.
async function bundleFiles(directory, files, options) {
  const { outputSummary } = await import('../src/export.js');
  const { files: listed, removed, sheet, atlas } = outputSummary(directory, files, options['list-files'] === true);
  return { directory: shown(directory), ...(sheet && { sheet, atlas }), files: listed, ...(removed && { removed }) };
}
// Short replies still identify the delivery and carry all checks, warnings, changes and removals.
async function bundleSummary(summary, directory, files, options) {
  const output = await bundleFiles(directory, files, options);
  if (!options.brief) return { ...summary, ...output };
  const { name, width, height, colors, animations, warnings, ...rest } = summary;
  const { files: listed, ...paths } = output;
  return { ...rest, ...(warnings?.length && { warnings }), ...paths };
}
// Keep the played clip and its output size and clock. Retain all changes, warnings,
// sampling notes and skipped-frame notices, including for a folder of numbered PNGs.
function gifSummary(summary, options) {
  if (!options.brief) return summary;
  const { name, animations, colors, bytes, transparent, partialAlpha, notes, warnings,
    source, frameMs, delays, colorsPerFrame, tables, ...delivery } = summary;
  return { ...delivery, ...(partialAlpha && { partialAlpha }), ...(notes?.length && { notes }),
    ...(warnings?.length && { warnings }) };
}
function inspectOptions({ frames, animation, region, grid, scale, background, view, native, diagnostics, 'max-cells': maxCells, columns, step, offset, every, stack }) {
  if (stack !== undefined && !stack.split(',').every(group => group.split('+').every(Boolean))) throw new Error('--stack expects groups of frame names: body+plate,body+fin (frames joined by +, cells by commas)');
  for (const [key, value] of [['columns', columns], ['step', step], ['offset', offset], ['every', every]]) if (value !== undefined && !/^\d+$/.test(value)) throw new Error(`--${key} expects a whole number`);
  if (region !== undefined && !/^\d+,\d+,\d+,\d+$/.test(region)) throw new Error('--region expects four whole numbers: x,y,w,h');
  const [x, y, w, h] = region?.split(',').map(Number) ?? [];
  return { ...(stack !== undefined && { stack: stack.split(',').map(group => group.split('+')) }), ...(frames !== undefined && { frames: frames.split(',') }), ...(animation !== undefined && { animation }), ...(region !== undefined && { region: { x, y, w, h } }), ...(grid && { grid }), ...(scale !== undefined && { scale: Number(scale) }), ...(background !== undefined && { background }), ...(view !== undefined && { view }), ...(native && { native }), ...(diagnostics && { diagnostics }), ...(maxCells !== undefined && { maxCells: Number(maxCells) }), ...(columns !== undefined && { columns: Number(columns) }), ...(step !== undefined && { step: Number(step) }), ...(offset !== undefined && { offset: Number(offset) }), ...(every !== undefined && { every: Number(every) }) };
}
// --under file.json[:frame]: that frame of another recipe (its first without a name), as the picture inspect lays
// under every cell. (A colon after a drive letter is part of the path.)
const underOf = value => {
  const at = value.lastIndexOf(':'), named = at > 1 && !/[\\/]/.test(value.slice(at + 1));
  return { file: named ? value.slice(0, at) : value, frameName: named ? value.slice(at + 1) : undefined };
};
// The file a JSON option names, when its value is not the JSON itself.
const optionFile = value => (value === undefined || String(value).trimStart().startsWith('{') ? undefined : value);
async function readUnder(value) {
  const { renderProject } = await import('../src/core.js');
  const { file, frameName } = underOf(value);
  const input = await readResolved(file, '--under'), other = renderProject(recipeFrom(input));
  const frame = frameName === undefined ? other.frames[0] : other.frames.find(f => f.name === frameName);
  if (!frame) throw new Error(`--under ${file} has no frame ${JSON.stringify(frameName)}; its frames: ${other.frames.slice(0, 12).map(f => f.name).join(', ')}${other.frames.length > 12 ? ` and ${other.frames.length - 12} more` : ''}`);
  return { width: other.width, height: other.height, data: frame.data };
}
// --beside item: a recipe or source file, or a shipped preset by its name, compiled as it ships (ice-spells:impact for
// one animation of a preset that holds several): an effect seen beside the shipped ones of its kind. A file by that
// name wins.
async function readBeside(item) {
  const [name, animation, ...more] = item.split(':');
  if (item === '-' || /[\\/]|\.json$/i.test(item) || more.length || await stat(item).catch(() => null)) {
    return { file: item, name: path.basename(item), recipe: recipeFrom(await readResolved(item, '--beside')) };
  }
  const { findPreset, PRESET_FOLDER } = await import('../src/presets.js'), { compileAction } = await import('../src/actions.js');
  let entry;
  try { entry = await findPreset(name, '--beside'); } catch (error) { throw new Error(`--beside ${item}: no file by that name in ${process.cwd()}, and ${error.message.replace(/^--beside: /, '')}`); }
  const input = await readResolved(path.join(PRESET_FOLDER, entry.file), '--beside');
  try {
    const { recipe } = compileAction(input.document, { preset: entry.name, ...(animation !== undefined && { animation: [animation] }), call: 'cli' });
    return { file: item, name: animation === undefined ? entry.name : `${entry.name} ${animation}`, recipe, animation: animation ?? null };
  } catch (error) { throw new Error(`--beside ${item}: ${error.message.replace(/^--animation: /, '')}`); }
}
// Recipes and sources may be given a project-specific extension such as Godot's .pixelbolt.
function sourceOutput(file) {
  if (/\.(?:png|apng|gif|jpe?g|webp|bmp|tiff?|ico|avif|svg)$/i.test(file)) {
    throw new Error(`${file} names an image. Save the source as .json or .pixelbolt. For a sprite image, run pixelbolt render on a recipe.`);
  }
}
// A folder output named like a file (scene.png) is a mix-up that would make a folder of that name: name what to use.
function folderOut(command, out, instead) {
  if (/\.(?:png|apng|gif|jpe?g|webp|json|tres|tsx|tmx|mov|mp4)$/i.test(out)) throw new Error(`${command} --out takes a folder, and ${out} names a file: ${instead}`);
}
// The named files a command reads (stdin aside), so its outputs can be kept off them.
const filesRead = (...files) => files.filter(file => file !== undefined && file !== '-').map(file => path.resolve(file));
// A target that already exists or has a file where one of its parent folders should be.
async function outputPath(target) {
  const own = await stat(target).catch(() => null);
  if (own?.isDirectory()) return { blocked: 'a folder has that name' };
  for (let folder = path.dirname(target); ; folder = path.dirname(folder)) {
    const found = await stat(folder).catch(error => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : error));
    if (found === null && path.dirname(folder) !== folder) continue;
    // A folder that can't be looked at (no permission) is left for the write to report.
    return { exists: own !== null, ...(found?.isDirectory?.() === false && { blocked: `${folder} is a file, not a folder` }) };
  }
}
// Checks every target before writing any, so a refused overwrite leaves nothing half-written: no two outputs are one
// file, none is a file the command read, each one's folder can be made (nothing in its path is a file) and, without
// --force, none exists. `inputs` are the files the command read: even --force never writes over one, however the path
// is spelled (links, short names, letter case). Each target is [file, bytes, the option that names it].
// Stage and publish the outputs as one group so a failed replacement preserves the earlier files.
async function writeOutputs(targets, force, inputs = []) {
  const { sameFiles } = await import('../src/export.js');
  const entries = Object.entries(targets).map(([label, [file, data, option]]) => [label, path.resolve(file), data, option]);
  // Windows and macOS file systems ignore case by default, so Hero.json and hero.json are one file there.
  const unique = new Set(entries.map(([, target]) => process.platform === 'win32' || process.platform === 'darwin' ? target.toLowerCase() : target));
  if (unique.size !== entries.length) throw new Error('Output paths must be distinct; no files were written.');
  // Two existing outputs can be one file under other names (a hard link, a symbolic link, a short 8.3 name): the
  // second write would replace the first.
  for (let i = 1; i < entries.length; i++) {
    const [twin] = await sameFiles([entries[i][1]], entries.slice(0, i).map(([, target]) => target));
    if (twin) throw new Error(`${twin} is the same file on disk as another output; output paths must be distinct. No files were written.`);
  }
  const [read] = await sameFiles(entries.map(([, target]) => target), inputs);
  if (read) throw new Error(`${read} is a file this command reads; even --force never writes over it. Choose another file; no files were written.`);
  const paths = new Map();
  for (const [, target, , option] of entries) {
    const found = await outputPath(target);
    if (found.blocked) throw new Error(`${option} cannot be written to ${target}: ${found.blocked}. No files were written. Choose another path in a writable folder.`);
    paths.set(target, found);
  }
  // Said outright, since an agent that misses the refusal opens the old file and takes it for this run's.
  if (!force) for (const [, target] of entries) if (paths.get(target).exists) throw new Error(`Output already exists: ${target}. Nothing was written, so that file is an earlier run's, not this one's. Choose a new file or pass --force.`);
  try {
    await writeFileGroup(entries.map(([, file, data]) => ({ file, data })), force);
  } catch (error) {
    const target = error.output, option = entries.find(([, file]) => file === target)?.[3] ?? 'Output';
    const result = error.recovery?.length ? error.recovery.join('. ') : 'No output files were changed.';
    throw new Error(`${option} could not be written to ${target}: ${writeFailure(error)}. ${result} Choose a writable destination with a valid filename.`);
  }
  return Object.fromEntries(entries.map(([label, target]) => [label, shown(target)]));
}
// Every reply is printed one way: like JSON.stringify(value, null, 2), but an object or array that fits in ROW
// characters is written on one line, and a longer list of names or numbers is wrapped to lines of that length rather
// than a line an item. Grid rows (`rows`, strings that must line up under each other) are always a line each.
const ROW = 140;
function rowsJSON(value, indent = '', key) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const list = Array.isArray(value), entries = list ? value.map(item => [null, item === undefined ? null : item]) : Object.entries(value).filter(([, item]) => item !== undefined && typeof item !== 'function');
  const open = list ? '[' : '{', close = list ? ']' : '}';
  if (!entries.length) return open + close;
  const flat = JSON.stringify(value), aligned = list && (key === 'rows' || key === 'grids');
  if (!aligned && flat.length <= ROW && !/"(rows|grids)":\[/.test(flat)) return flat;
  const inner = indent + '  ';
  let lines = entries.map(([name, item]) => `${name === null ? '' : `${JSON.stringify(name)}: `}${rowsJSON(item, inner, name ?? key)}`);
  if (list && !aligned && value.every(item => typeof item !== 'object' && String(item).length < 40)) {
    lines = lines.reduce((wrapped, item) => { const last = wrapped.at(-1); if (last !== undefined && last.length + item.length + 2 <= ROW - inner.length) wrapped[wrapped.length - 1] = `${last}, ${item}`; else wrapped.push(item); return wrapped; }, []);
  }
  return [open, lines.map(line => inner + line).join(',\n'), indent + close].join('\n');
}
const print = (value, stream = process.stdout) => stream.write(rowsJSON(value) + '\n');
// What a contact sheet that was evenly sampled shows, for a reply that names the sheet (a GIF's --sheet, render's
// look.png): {[key]: "12 of the 64 frames, ..."}, or nothing when it shows every frame.
const sheetShows = (key, view) => view?.sampling ? { [key]: `${view.sampling.shown} of the ${view.sampling.total} frames, ${view.sampling.method}` } : {};
// A path as a reply names it: from the working directory when it is inside it, as the caller wrote it, with forward
// slashes; anywhere else, in full.
const shown = file => { const from = path.relative(process.cwd(), file); return from && !from.startsWith('..') && !path.isAbsolute(from) ? from.split(path.sep).join('/') : file; };
// The command that draws a recipe beside the two shipped effects nearest it, as the replies of compile, render and
// inspect give it: the look an effect made by hand is judged by.
const besideLook = (file, force) => { const at = file === '-' ? '<recipe.json>' : shown(path.resolve(file)); return `pixelbolt inspect ${at} --beside shipped --out ${file === '-' ? 'recipe' : at.replace(/\.json$/i, '')}.look.png${force ? ' --force' : ''}`; };
// And the call that shows some of its frames enlarged, which the reply of that look gives with frames to start from.
const closeLook = (file, force) => ({ frames, scale }) => { const at = file === '-' ? '<recipe.json>' : shown(path.resolve(file)); return `pixelbolt inspect ${at} --frames ${frames.join(',')} --scale ${scale} --out ${file === '-' ? 'recipe' : at.replace(/\.json$/i, '')}.zoom.png${force ? ' --force' : ''}`; };
// --frames 8: how many frames each animation keeps.
const frameCount = value => { if (!/^\d{1,3}$/.test(value)) throw new Error('--frames expects how many frames each animation keeps, such as --frames 8'); return Number(value); };
const referenced = input => input.resolution.files.length ? { resolved: input.resolution.files.map(shown) } : {};
const engineVersion = async () => JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
// `presets [name] [--full]`, and `help presets [--full]` or `help preset <name>`: every preset, a line each or in full,
// or one preset's source. A shell has no time limit, so every preset is measured.
// A source or a scene given where a recipe goes: what to run instead. Read as a recipe, its format field was "unknown",
// which reads as a broken file. `own` are the formats the command reads itself (inspect compiles poses and waves).
function recipeOnly(command, { document, file, compiler }, own = []) {
  const format = typeof document?.format === 'string' && document.format.startsWith('pixelforge-') && !own.includes(document.format) ? document.format : null;
  if (format === 'pixelforge-scene') throw new PixelError('project.format', `this is a scene, not a recipe: use pixelbolt scene on it (--out <folder>, or --image <view.png> for one view) or pixelbolt gif (--out <new.gif>)`);
  if (format && compiler) throw new PixelError('project.format', `this is a ${format} source: compile it first (pixelbolt compile ${file} --out <new.json>), then ${command === 'still' ? 'run still on' : command} the recipe it writes`);
}
// Whether a file or stdin holds a scene, which `gif` writes whole where it writes one animation of a recipe.
// Keep stdin's resolved input for either branch: it can only be read once.
let gifInput;
async function holdsScene(file) {
  if (!file) return false;
  if (file === '-') return (gifInput = await readResolved(file)).document?.format === 'pixelforge-scene';
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')).format === 'pixelforge-scene'; } catch { return false; }
}
async function presetsText(name, full, find, out, force, brief) {
  const { presetReply, findPreset, loadPreset, presetNext, presetPart } = await import('../src/preset-catalog.js');
  if (out !== undefined && (name === undefined || find !== undefined)) throw new Error('--out saves one preset\'s source: pixelbolt presets <name> --out <new.json>');
  if (brief && (full || name !== undefined)) throw new Error('use --brief alone for names or with --find for short matches');
  if (find !== undefined && (name !== undefined || full)) throw new Error('--find goes on its own: pixelbolt presets --find "water splash" lists the presets those words match');
  if (name === undefined) return rowsJSON(await presetReply({ find, full, brief }, {
    where: '--find', budget: Infinity, cache: path.resolve('output', '.presets')
  }));
  if (full) throw new Error('--full goes with the listing (pixelbolt presets --full); pixelbolt presets <name> prints one preset\'s source');
  // ice-spells:impact is that one effect of the set, with the symbols and colours it uses: the piece to build on.
  const { name: whole, effect } = presetPart(name), entry = await findPreset(whole, 'name', effect === undefined), loaded = await loadPreset(entry), { inlined } = loaded;
  const source = effect === undefined ? loaded.source : (await import('../src/presets.js')).effectSource(entry, loaded.source, effect);
  // Saved, the source is the file alone, ready to edit: printed, it sits inside this reply and takes a script to lift out.
  if (out !== undefined) {
    sourceOutput(out);
    const written = await writeOutputs({ source: [out, formatJSON(source), '--out'] }, force);
    return rowsJSON({ name: entry.name, ...(effect !== undefined && { effect }), ...written, ...(inlined.length && { inlined }), next: entry.kind === 'scene' ? presetNext(entry, true) : entry.kind === 'recipe' ? `Edit ${shown(path.resolve(out))}, then validate, inspect or render it.` : `Edit ${shown(path.resolve(out))}, then pixelbolt compile ${shown(path.resolve(out))} --out <new recipe.json>.` });
  }
  return rowsJSON({ name: entry.name, ...(effect !== undefined && { effect }), file: `examples/${entry.file}`, ...(inlined.length && { inlined }), next: presetNext(entry, true, effect), source });
}
// `help <topic> [section]`: what MCP pixel_help returns for the topic, so a shell reads one section of a long guide
// instead of the whole file. A section name may be quoted or not.
async function helpTopic([asked, ...words]) {
  const { TOPICS, SECTIONED, isSchema, helpText, resolveTopic, unknownTopic } = await import('../src/help.js');
  const [topic, name] = resolveTopic(asked, words.length ? words.join(' ') : undefined);
  if (['quickstart', 'quick-start', 'start'].includes(topic)) {
    if (name !== undefined) throw new Error('the quick start has no sections; run pixelbolt help quickstart');
    return helpText(undefined, undefined, 'cli');
  }
  // A command's name alone is that command's options, as `<command> --help` prints them: agents asked for them this
  // way first (`help inspect`), and were told to ask again the other way.
  if (!TOPICS.includes(topic) && name === undefined && Object.hasOwn(OPTIONS, topic)) return commandHelp(topic);
  if (!TOPICS.includes(topic)) throw new Error(unknownTopic(topic, Object.keys(OPTIONS)));
  if (topic === 'presets' || topic === 'preset') {
    // `help preset --full` is `help presets --full`, as `help preset` alone is `help presets`.
    const full = name === '--full';
    if (topic === 'presets' && name !== undefined && !full) throw new Error('help presets lists every preset (--full adds every animation and file); for one preset\'s source run pixelbolt help preset <name>');
    return `${await presetsText(full ? undefined : name, full)}\n`;
  }
  if (name !== undefined && topic !== 'draw' && !SECTIONED.has(topic) && !isSchema(topic)) throw new Error(`help ${topic} has no sections; guide, workflow and craft do, and a schema takes a path such as effects`);
  return helpText(topic, name, 'cli');
}
try {
  const [asked = 'help', ...rest] = process.argv.slice(2);
  const command = asked === '--version' ? 'version' : asked;
  // `<command> --help` shows that command's lines of the help and the notes about it (the quick start points agents
  // there for options); `help` alone shows all of it. An option's value is never that request, so `--name -h` names
  // something -h and `--find -h` looks for it.
  if (command === 'help' && rest.length && !asksForHelp(rest)) process.stdout.write(await helpTopic(rest));
  else if (command === 'help') process.stdout.write(HELP);
  else if (command === '--help' || command === '-h') process.stdout.write(OVERVIEW + '\nCommands\n  ' + Object.keys(OPTIONS).join(' ') + '\n');
  else if (asksForHelp(rest)) process.stdout.write(await commandHelp(command));
  else {
    const { positional, options } = await parseArgs(rest, command);
    // presets --find water splash: the words after the first belong to the search, quoted or not.
    if (command === 'presets' && typeof options.find === 'string' && positional.length) options.find = [options.find, ...positional.splice(0)].join(' ');
    if (positional.length > 1 && command !== 'validate') throw new Error(`Too many positional arguments for ${command}: ${positional.map(value => JSON.stringify(value)).join(' ')}. Quote a path that contains spaces. ${usageFor(command)}`);
    if (!Object.hasOwn(OPTIONS, command)) throw await unknownCommand(command);
    for (const key of Object.keys(options)) if (!OPTIONS[command].includes(key)) throw new Error(`--${key} is not supported by ${command}${await optionMiss(key, command)}`);
    if (options.brief && options['list-files']) throw new Error('choose --brief for a short reply or --list-files for every file');
    if (['schema', 'mcp', 'version'].includes(command) && positional.length) throw new Error(`${command} does not accept a filename`);
    const printOnly = ['inspect', 'patch', 'presets'].includes(command) || (command === 'compile' && (options.expand || options['draft-views'] !== undefined));
    if (options.force && printOnly && !options.out && !options.image && !options.preview) {
      throw new Error('--force needs a file to replace. Give an output with --out, or omit --force to print the result.');
    }
    // Two inputs named - are refused before anything is read or made (import's file is a PNG, never stdin).
    const stdinUses = [];
    if (positional[0] === '-' && command !== 'import') stdinUses.push(INPUT_FILE);
    for (const key of STDIN_OPTIONS[command] ?? []) {
      const val = options[key];
      if (val === undefined) continue;
      if (key === 'beside') {
        for (const item of val.split(',')) if (item === '-') stdinUses.push('--beside');
      } else if (key === 'under' ? underOf(val).file === '-' : val === '-') {
        stdinUses.push(`--${key}`);
      }
    }
    if (stdinUses.length > 1) throw new Error(`Only one input can use stdin: ${stdinUses[0]} and ${stdinUses[1]} are both given as -. Put one of them in a file and name the file.`);
    // A preset compiles exactly as its file in examples/ does, so the compile command reads that file.
    if (['compile', 'gif', 'render'].includes(command) && options.preset !== undefined) {
      if (positional.length) throw new Error(`${command} takes a ${command === 'compile' ? 'source' : 'recipe'} file or --preset <name>, not both`);
      const { findPreset, PRESET_FOLDER } = await import('../src/presets.js');
      const entry = await findPreset(options.preset);
      positional[0] = path.join(PRESET_FOLDER, entry.file); options.preset = entry.name;
    }
    if (command === 'render' && options['from-png'] !== undefined) {
      if (positional.length || options['from-png'] === '-') throw new Error('Use --from-png with one PNG path and no other recipe or preset.');
      positional[0] = options['from-png'];
    }
    if (command === 'build') {
      // The counts of compiles and renders are for tests; `rendered` names the entries a reply needs.
      const { build, briefBuild } = await import('../src/build.js');
      const result = briefBuild(await build(positional[0], options), shown);
      print(result, result.ok ? process.stdout : process.stderr);
      if (!result.ok) process.exitCode = 1;
    } else if (command === 'init') {
      const file = positional[0] ?? 'sprite.pixel.json';
      sourceOutput(file);
      const target = path.resolve(file), data = await readFile(new URL('../examples/forest-spirit.json', import.meta.url));
      try { await writeFileGroup([{ file: target, data }], options.force); }
      catch (error) {
        if (error.code === 'EEXIST') throw new Error(`Output already exists: ${target}. Choose a new file or pass --force.`);
        throw Object.assign(new Error(`Cannot create the example at ${target}: ${writeFailure(error)}. Choose a writable folder.`), { path: target });
      }
      print({ ok: true, file });
    } else if (command === 'version') process.stdout.write((await engineVersion()) + '\n');
    else if (command === 'schema') process.stdout.write(await readFile(new URL('../schema.json', import.meta.url), 'utf8'));
    else if (command === 'presets') {
      console.log(await presetsText(positional[0], options.full === true, options.find, options.out, options.force, options.brief));
    } else if (command === 'skill') {
      if (positional[0] !== 'install') throw new Error('Usage: pixelbolt skill install [--project | --dir <skills folder>] [--force] [--draw [--preload]]');
      const { installSkill } = await import('../src/skill.js');
      print({ ok: true, ...await installSkill({ version: await engineVersion(), force: options.force, project: options.project, dir: options.dir, draw: options.draw, preload: options.preload }) });
    } else if (command === 'mcp') {
      const { startMCP } = await import('../src/mcp-stdio.js');
      // A tool call that runs longer is stopped and answered with an error; the default is 50 seconds.
      const limit = options['time-limit'] === undefined ? undefined : Number(options['time-limit']);
      if (limit !== undefined && !(limit >= 1 && limit <= 3600)) throw new Error('--time-limit must be 1 to 3600 seconds');
      await startMCP({ directory: options.out, brief: options.brief, skill: !options['no-skill'], ...(options.root !== undefined && { root: path.resolve(options.root) }), ...(limit !== undefined && { timeLimit: limit * 1000 }) });
    } else if (command === 'preview') {
      const { linkPalette, LINKED_SOURCES } = await import('../src/resolve.js');
      const { startStudio, openBrowser, STUDIO_PORT } = await import('../src/server.js');
      const port = options.port === undefined ? STUDIO_PORT : strictNumber(options.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 to 65535');
      const input = positional[0] ? await readResolved(positional[0]) : undefined;
      // The studio shows and saves documents as written, so the files they name stay named: a scene's light settings are
      // saved into the scene, and Save JSON writes a recipe or pose source with its link to a shared palette file.
      let project = input?.document, source = input?.original;
      // Preserve editable pose, wave and stack sources; other authoring formats open as compiled recipes, which keep
      // the link as `pixelbolt compile` writes it beside the source.
      if (project && !['pixelforge-poses', 'pixelforge-wave', 'pixelforge-stack'].includes(project.format) && input.compiler) {
        project = input.compiler(project).recipe; source = linkPalette(project, input, input.file);
      }
      // The page draws a linked recipe with the palette file as read here; it reads no file itself.
      const link = input?.resolution.palettes.find(entry => LINKED_SOURCES.includes(entry.where)), reference = source?.palette?.$ref;
      const sharedPalette = link && reference !== undefined ? { $ref: reference, palette: link.shared, ramps: link.sharedRamps ?? null } : null;
      // A port you name is used or refused; the usual one gives way to any free port when something else has it.
      const server = await startStudio({ port, project, source, sharedPalette, fallback: options.port === undefined });
      if (options.open && !await openBrowser(`http://127.0.0.1:${server.address().port}/`)) console.log('No browser was opened. Copy the address above into your browser.');
    } else if (command === 'compile' && (options.size !== undefined || options.frames !== undefined) && (options['draft-views'] !== undefined || options.expand)) {
      throw new Error('--size and --frames go with a compile that writes a recipe; leave out --draft-views and --expand');
    } else if (command === 'compile' && (options.animation !== undefined || options.slices || options.recolor !== undefined || options.name !== undefined) && (options['draft-views'] !== undefined || options.expand)) {
      throw new Error('--animation, --slices, --recolor and --name go with a compile that writes a recipe; leave out --draft-views and --expand');
    } else if (command === 'compile' && options['draft-views'] !== undefined) {
      // Drafts are printed (or saved with --out) for the author to correct and paste; the source is never touched.
      for (const key of ['metadata', 'expand']) if (options[key] !== undefined) throw new Error(`--${key} cannot be combined with --draft-views`);
      if (options.out && !/\.json$/i.test(options.out)) throw new Error('--out must name a new .json file for the drafts');
      if (options.preview !== undefined && !/\.png$/i.test(options.preview)) throw new Error('--preview must name a new .png file');
      // The sheet is drawn only for --preview; one too large to draw leaves the drafts to come back without it.
      const { draftViews } = await import('../src/authoring.js');
      const input = await readResolved(positional[0]), { drafts, sheet, noSheet } = draftViews(input.document, readDraftViews(options['draft-views']), { sheet: options.preview !== undefined });
      const reply = { ok: true, drafts, next: DRAFT_NEXT };
      const written = await writeOutputs({ ...(options.out && { drafts: [options.out, formatJSON(reply), '--out'] }), ...(sheet && { preview: [options.preview, encodePNG(sheet.data, sheet.width, sheet.height), '--preview'] }) }, options.force, inputsOf(input));
      const unwritten = noSheet && { preview: `not written: ${noSheet}` };
      if (options.out) print({ ok: true, ...written, ...unwritten, parts: Object.keys(drafts), next: DRAFT_NEXT, ...referenced(input) });
      else process.stdout.write(formatJSON({ ...reply, ...written, ...unwritten, ...(options.preview === undefined && { hint: 'Pass --preview <new.png> to see each draft beside the flat drawing, the turn the compiler draws today and any drawn view.' }), ...referenced(input) }));
    } else if (command === 'compile' && options.expand) {
      const { linkPalette } = await import('../src/resolve.js');
      if (options.metadata) throw new Error('--expand prints source annotations; omit --metadata');
      // No image is drawn here, so a --preview would be asked for and never written.
      if (options.preview !== undefined) throw new Error('--expand prints the poses and draws no image; omit --preview (it draws an autotile set over a test map, or with --draft-views the drafted views)');
      if (options.out && !/\.json$/i.test(options.out)) throw new Error('--out must name a .json file');
      const { expandPoses } = await import('../src/authoring.js');
      const input = await readResolved(positional[0]), expanded = expandPoses(input.document);
      if (options.out) print({ ok: true, ...await writeOutputs({ source: [options.out, formatJSON(linkPalette(expanded, input, options.out)), '--out'] }, options.force, inputsOf(input)), ...referenced(input) });
      else process.stdout.write(formatJSON(expanded));
    } else if (command === 'share') {
      const input = await readResolved(positional[0]), version = await engineVersion();
      // The playground compiles sources with the linked engine, keeping links short and their source editable.
      const document = input.document;
      const link = await shareLink(document, version);
      print({ ok: true, link, characters: link.length, version, kind: recipeKind(document) });
    } else if (command === 'import' && options.embedded) {
      if (!options.out || !/\.json$/i.test(options.out)) throw new Error('import requires --out <new.json>');
      if (!positional[0] || positional[0] === '-') throw new Error('import requires a PNG filename');
      for (const key of ['name', 'atlas', 'frame', 'padding', 'frames', 'pixelize', 'colors', 'pitch', 'align', 'names', 'metadata', 'cutout']) if (options[key] !== undefined) throw new Error(`--${key} cannot be combined with --embedded`);
      const embedded = await readEmbeddedRecipe(await readInput(positional[0]));
      if (!embedded) throw new Error('This PNG carries no Pixelbolt recipe; drop --embedded to import its pixels.');
      const { version, kind, recipe } = embedded;
      print({ ok: true, ...await writeOutputs({ recipe: [options.out, formatJSON(recipe), '--out'] }, options.force, filesRead(positional[0])), embedded: { version, kind } });
    } else if (['compile', 'autotile', 'overlay', 'import'].includes(command)) {
      const { linkPalette } = await import('../src/resolve.js');
      if (!options.out || !/\.json$/i.test(options.out)) throw new Error(`${command} requires --out <new.json>`);
      let value, metadata, input, warnings, preview, testMap, tilemap, margins, kept, recolored, made, notes, compiledRecipe;
      // The palette file import --colors read, guarded with its other inputs below.
      let coloursFile;
      if (command === 'compile' || command === 'autotile') {
        input = await readResolved(positional[0]);
        if (options.metadata && !/\.json$/i.test(options.metadata)) throw new Error('--metadata must name a .json file');
        if (options.preview !== undefined && !/\.png$/i.test(options.preview)) throw new Error('--preview must name a new .png file');
        const { compileAction } = await import('../src/actions.js');
        const compiled = compileAction(input.document, {
          resolution: input.resolution,
          preset: options.preset,
          slices: options.slices === true,
          frames: options.frames === undefined ? undefined : frameCount(options.frames),
          animation: options.animation?.split(','),
          size: options.size,
          recolor: options.recolor,
          name: options.name,
          compiler: command === 'autotile' ? (await import('../src/authoring.js')).compileAutotile : undefined,
          call: 'cli',
          withTestMap: options.preview !== undefined
        });
        // A plain recipe preset compiles to itself and has no metadata to save.
        if (options.metadata && compiled.metadata === undefined) throw new Error(`${options.preset} is a plain recipe preset, which has no metadata; omit --metadata`);
        ({ metadata, warnings, preview, testMap, tilemap, margins, kept, recolored, made } = compiled);
        compiledRecipe = compiled.recipe;
        value = linkPalette(compiled.recipe, input, options.out);
      } else if (command === 'overlay') {
        if (!options.changes) throw new Error('overlay requires --changes <edits.json>');
        input = await readResolved(positional[0]);
        const { createOverlay } = await import('../src/overlays.js');
        value = createOverlay(input.document, await readProject(options.changes, '--changes', 'a JSON list of edits'), options.selections ? await readProject(options.selections, '--selections') : {});
      } else {
        if (!positional[0] || positional[0] === '-') throw new Error('import requires a PNG filename');
        const { importAction } = await import('../src/actions.js');
        // --colors is how many colours to keep, the colours themselves (with or without their #, which a shell
        // reads as a comment), or a file that holds them: a palette file, a recipe, or a JSON list.
        const colours = async value => {
          const listed = value.split(',').map(item => item.trim());
          if (value.trim() === '' || !Number.isNaN(Number(value))) return Number(value);
          if (listed.every(item => /^(?:#?[0-9a-f]{6}|#[0-9a-f]{3})$/i.test(item))) return listed.map(item => item.startsWith('#') ? item : `#${item}`);
          coloursFile = value;
          const loaded = await readProject(value, '--colors', 'a palette: a JSON list of colours, a map of names to colours, or a recipe');
          return Array.isArray(loaded) ? loaded : Object.values(isObject(loaded?.palette) ? loaded.palette : isObject(loaded) ? loaded : {}).filter(colour => typeof colour === 'string');
        };
        const imported = importAction(await readInput(positional[0]), {
          name: options.name,
          file: positional[0],
          atlas: options.atlas ? await readProject(options.atlas, '--atlas') : undefined,
          ...(options.cutout !== undefined && { cutout: await readProject(options.cutout, '--cutout') }),
          ...(options.frame !== undefined && { frame: options.frame, framePath: '--frame' }),
          ...(options.padding !== undefined && { padding: Number(options.padding) }),
          ...(options.frames !== undefined && { frames: Number(options.frames) }),
          ...(options.pixelize && { pixelize: true }),
          ...(options.colors !== undefined && { colors: await colours(String(options.colors)) }),
          ...(options.pitch !== undefined && { pitch: Number(options.pitch) }),
          ...(options.align !== undefined && { align: options.align }),
          ...(options.names !== undefined && { names: String(options.names).split(',').map(item => item.trim()) })
        });
        value = imported.source ?? imported.recipe; metadata = imported.provenance; notes = imported.notes;
        if (imported.source) {
          warnings = imported.warnings;
          made = { format: value.format, animations: Object.keys(imported.recipe.animations) };
        }
      }
      if (options.metadata && !/\.json$/i.test(options.metadata)) throw new Error('--metadata must name a .json file');
      if (options.preview !== undefined && !/\.png$/i.test(options.preview)) throw new Error('--preview must name a new .png file');
      if (options.preview !== undefined && !preview) throw new Error(`--preview draws an autotile set over a test map; this source is not an autotile set. Compile without it, then look at the frames with pixelbolt inspect ${shown(path.resolve(options.out))} --out <sheet.png>`);
      // Generated files use compact formatting: one line per frame, operation or short grid when it fits.
      const reads = command === 'import' ? filesRead(positional[0], options.atlas, options.cutout, coloursFile) : [...inputsOf(input), ...filesRead(options.changes, options.selections)];
      const resultKey = command === 'import' && options.cutout !== undefined ? 'source' : 'recipe';
      const written = await writeOutputs({ [resultKey]: [options.out, formatJSON(value), '--out'], ...(options.metadata && { metadata: [options.metadata, formatJSON(metadata), '--metadata'] }), ...(testMap && { preview: [options.preview, encodePNG(testMap.sheet.data, testMap.sheet.width, testMap.sheet.height), '--preview'] }) }, options.force, reads);
      // The metadata goes to a file or nowhere: a rig's runs to a hundred kilobytes, which no reply should carry. The
      // hint to save it comes only where a next step reads it: a rig's motion review, a tile set's masks.
      const reviewed = command === 'autotile' || (command === 'compile' && ['pixelforge-poses', 'pixelforge-autotile', undefined].includes(input.document?.format));
      // The hint to save metadata is for what a next step reads from it; a tile set whose reply carries its tilemap has
      // said what a map needs.
      const unsaved = metadata && !options.metadata && reviewed && !tilemap;
      // An effect written or changed by hand is judged beside shipped ones, and an agent told so only in the craft
      // notes skips it: five of six did, and six of six where it read as rounds on top of their own looks. The reply
      // names the one command that is the look, and the two effects it draws under this one: those that play as it
      // does, of its colours, whose canvas is nearest its own in shape (inspect --beside shipped names the same two).
      const judged = command === 'compile' && options.preset === undefined && (await import('../src/recolor.js')).RECOLOR_FORMATS.includes(input.document?.format)
        && (await import('../src/presets.js')).yardsticksOf(compiledRecipe);
      print({ ok: true, ...written, ...made, ...(margins && { margins }), ...(kept && { kept }), ...(recolored && { recolored }), ...(tilemap && { tilemap }), ...(warnings && { warnings }), ...(notes && { notes }), ...((unsaved || (preview && !options.preview) || judged) && { hint: [judged && `Look at it with ${besideLook(options.out, options.force)}: its frames in lines above a row each of ${judged.join(' and ')}, shipped effects in its colours that it is held to for size, weight and finish whatever their subject (--beside <name>,<name> for others), at one scale, with what each draws in numbers. That is the look for anything built or changed by hand, after every draft (eight drafts or more of what no preset covers, two of a preset tuned to a request it covers): its reply says what to do with it, and pixelbolt help craft "New effects" (step 7) what to look for.`, unsaved && `The metadata (what review tools read: pose contacts, joints, loop seams, tile masks) was not saved; pass --metadata <new.json> to keep it.`, preview && !options.preview && 'Pass --preview <new.png> to see every tile in a test map.'].filter(Boolean).join(' ') }), ...(input && referenced(input)) });
    } else if (command === 'scene' && options.image !== undefined) {
      // One image at one time, as MCP pixel_scene returns it: color, grayscale or depth, with optional guides.
      if (options['list-files']) throw new Error('--list-files lists a scene bundle; use --out for a bundle or omit --list-files with --image');
      if (options.out !== undefined || options['embed-recipe']) throw new Error('scene --image writes one image; export a bundle with --out instead');
      if (!/\.png$/i.test(options.image)) throw new Error('scene --image must name a .png file');
      for (const [key, value] of [['time', options.time], ['scale', options.scale]]) if (value !== undefined && !/^\d+$/.test(value)) throw new Error(`--${key} expects a whole number`);
      const input = await readResolved(positional[0]), time = Number(options.time ?? 0), mode = options.view ?? 'color';
      const { sceneViewAction } = await import('../src/actions.js');
      const { image, summary: viewSummary } = sceneViewAction(input.document, { time, view: mode, sourceWarnings: input.resolution.warnings, ...(options.scale !== undefined && { scale: Number(options.scale) }), ...(options.guides !== undefined && { guides: await readGuidesOption(options.guides) }) });
      const written = await writeOutputs({ image: [options.image, encodePNG(image.data, image.width, image.height), '--image'] }, options.force, [...inputsOf(input), ...filesRead(options.guides?.trimStart().startsWith('{') ? undefined : options.guides)]);
      print({ ok: true, ...viewSummary, ...(input.resolution.plan && { authoring: input.resolution.plan }), view: mode, ...(image.guides && { guides: image.guides }), ...written, ...referenced(input) });
    } else if (command === 'scene') {
      const { embedBundleRecipe, writeBundle } = await import('../src/export.js');
      if (!options.out) throw new Error('scene requires --out <directory>, or --image <file.png> for one view');
      folderOut('scene', options.out, 'for one image of the scene use --image <file.png>; --out writes a bundle folder');
      for (const key of ['time', 'view', 'scale', 'guides']) if (options[key] !== undefined) throw new Error(`--${key} goes with --image, which writes one view of the scene`);
      const { createSceneBundle } = await import('../src/scene-export.js');
      const input = await readResolved(positional[0]), bundle = await createSceneBundle(input.document, { sourceWarnings: input.resolution.warnings, plan: input.resolution.plan });
      if (options['embed-recipe']) await embedBundleRecipe(bundle, input.document, await engineVersion());
      const files = await writeBundle(bundle, options.out, { force: options.force, inputs: inputsOf(input) });
      print({ ok: true, ...await bundleFiles(path.resolve(options.out), files, options), warnings: bundle.warnings, ...referenced(input) });
    } else if (command === 'inspect') {
      const { briefCells, briefComparison } = await import('../src/core.js');
      const { projectSummary } = await import('../src/validate.js');
      const layerOptions = options.layers === undefined ? {} : { layers: options.layers.split(',') };
      const walks = options.view === 'walks';
      if (walks) for (const key of Object.keys(options)) if (!['view', 'metadata', 'scale', 'background', 'out', 'force'].includes(key))
        throw new Error(`--${key} cannot be combined with --view walks, which reviews every phase of every walk`);
      if (!options.motion && ['speed', 'ground', 'track'].some(key => options[key] !== undefined)) throw new Error('--speed, --ground and --track require --motion');
      if (options.metadata !== undefined && !options.motion && !walks) throw new Error('--metadata requires --motion or --view walks');
      if (options.full && !options.diagnostics) throw new Error('--full goes with --diagnostics: it lists the counts of every frame');
      if (options.motion) for (const key of ['pin', 'rotate', 'frames', 'animation', 'region', 'grid', 'view', 'native', 'diagnostics', 'full', 'max-cells', 'columns', 'step', 'offset', 'every', 'layers', 'beside', 'palette', 'guides', 'stack', 'under']) if (options[key] !== undefined) throw new Error(`--${key} cannot be combined with --motion`);
      const input = await readResolved(positional[0]);
      const { prepareStack } = await import('../src/stack.js');
      recipeOnly('inspect', input, ['pixelforge-poses', 'pixelforge-wave', 'pixelforge-stack']);
      let compiled, poseSheet;
      if (options['pose-sheet'] !== undefined) {
        for (const key of Object.keys(options)) if (!['pose-sheet', 'scale', 'background', 'out', 'force'].includes(key))
          throw new Error('--' + key + ' cannot be combined with --pose-sheet');
        if (input.document?.format !== 'pixelforge-stack') throw new Error('--pose-sheet requires a sprite stack source');
        poseSheet = await readJSONOption(options['pose-sheet'], 'pose-sheet', '{"poses":["open"],"headings":[315]}');
        compiled = { recipe: prepareStack(input.document).poseStudy(poseSheet) };
      } else if (options.rotate !== undefined) {
        if (options.pin !== undefined) throw new Error('--rotate and --pin select different stack views; choose one');
        if (input.document?.format !== 'pixelforge-stack') throw new Error('--rotate requires a sprite stack source');
        const [socket, heading, ...degrees] = options.rotate.split(',');
        if (!socket || !/^\d+$/.test(heading) || !degrees.length || degrees.some(d => !/^\d+(?:\.\d+)?$/.test(d))) throw new Error('--rotate expects socket,heading,degrees, for example spindle,0,90');
        const study = prepareStack(input.document).rotationStudy(Number(heading), socket);
        compiled = { recipe: study.recipe(degrees.map(Number)) };
      } else if (options.pin !== undefined) {
        if (input.document?.format !== 'pixelforge-stack') throw new Error('--pin requires a sprite stack source');
        const pin = /^(north|south|west|east),(\d+),(\d+),(\d+)$/.exec(options.pin);
        if (!pin) throw new Error('--pin expects face,u,row,heading, for example south,12,10,90');
        const recipe = prepareStack(input.document).comparison(pin[1], [Number(pin[2]), Number(pin[3])], Number(pin[4]));
        if (!recipe) throw new Error('--pin must select a solid cell in the side view');
        compiled = { recipe };
      } else if (input.compiler) compiled = input.compiler(input.document);
      if (input.document.format === 'pixelforge-stack' && options.motion) throw new Error('--motion reviews character poses; inspect a stack without --motion');
      if (input.document.format === 'pixelforge-wave' && options.motion) throw new Error('--motion reviews character poses; inspect a wave without --motion');
      if (compiled && options.metadata) throw new Error('A pose source supplies its own metadata; omit --metadata');
      const recipe = compiled?.recipe ?? input.document;
      const besideFiles = options.beside === undefined ? [] : options.beside.split(',').filter(Boolean);
      if (options.beside !== undefined) {
        if (!besideFiles.length || besideFiles.length > 8) throw new Error('--beside takes one to eight recipe files, separated by commas');
      }
      // shipped: the two shipped effects nearest this one, in place of their names (a file called shipped is the file).
      if (besideFiles.includes('shipped') && !await stat('shipped').catch(() => null)) {
        const { yardsticksOf } = await import('../src/presets.js'), nearest = yardsticksOf(recipe, options.animation).filter(name => !besideFiles.includes(name));
        besideFiles.splice(besideFiles.indexOf('shipped'), 1, ...nearest);
        for (let again; (again = besideFiles.indexOf('shipped')) !== -1;) besideFiles.splice(again, 1);
        if (besideFiles.length > 8) throw new Error('--beside takes one to eight recipes, and shipped is two of them');
      }
      const beside = [];
      for (const file of besideFiles) beside.push(await readBeside(file));
      const drawnWith = { ...(options.guides !== undefined && { guides: await readGuidesOption(options.guides) }), ...(options.under !== undefined && { under: await readUnder(options.under) }) };
      const metadata = compiled?.metadata ?? (options.metadata ? await readProject(options.metadata, '--metadata') : undefined);
      if (options.reference && options.motion && !options.track) throw new Error('--reference cannot be combined with --motion without a point chain in --track');
      const reference = options.reference ? recipeFrom(await readResolved(options.reference, '--reference')) : undefined;
      const motion = options.motion ? {
        animation: options.motion,
        ...Object.fromEntries(['speed', 'ground', 'scale'].filter(key => options[key] !== undefined).map(key => [key, strictNumber(options[key])])),
        ...(options.track !== undefined && { track: await readJSONOption(options.track, 'track', '{"part":"body","rects":[[4,5,2,1]]}') }),
        ...(options.background !== undefined && { background: options.background })
      } : undefined;
      if (reference && motion && motion.track?.chain === undefined) throw new Error('--reference needs a point chain in --track for motion');
      const { inspectCommand } = await import('../src/actions.js');
      const inspected = await inspectCommand(recipe, {
        layers: layerOptions.layers,
        walks,
        poseSheet,
        motion,
        inspection: walks ? inspectOptions({ scale: options.scale, background: options.background }) : { ...inspectOptions(options), ...drawnWith },
        metadata,
        reference,
        beside,
        palette: options.palette === true,
        full: options.full === true,
        call: 'cli',
        label: positional[0] === '-' ? undefined : path.basename(positional[0]),
        besideLook: besideLook(positional[0], options.force),
        shipped: await (await import('../src/presets.js')).shippedShapes(),
        // What the look images beside this one and beside the recipe say of the drafts already looked at: counted
        // where this look is written to a file, which then says it of this draft too. A shipped preset, by its
        // name, is no draft of a new animation.
        ...(besideFiles.length && options.out && !await (await import('../src/presets.js')).isPresetName(recipe?.name) && { looks: await looksIn([path.dirname(path.resolve(options.out)), ...(positional[0] === '-' ? [] : [path.dirname(path.resolve(positional[0]))])]), closeLook: closeLook(positional[0], options.force) }),
        formatBesideError: (item, _other, error) => Object.assign(new Error(`--beside ${item.file}: ${error.message}`), { path: error.path })
      });
      const { project, view, drawn, comparison } = inspected;
      const { image: referenceImage, ...comparisonReport } = comparison ?? {};
      const { data, ...sheet } = drawn.sheet;
      if (options.out && !/\.png$/i.test(options.out)) throw new Error('inspect --out must name a .png file');
      const review = {};
      if (options.out && inspected.playback) {
        const { reviewFiles } = await import('../src/review-files.js');
        for (const [name, data] of reviewFiles(inspected.playback)) review[name.split('.')[0]] = [options.out.replace(/\.png$/i, '.' + name), data, 'The motion preview beside --out'];
      }
      const written = await writeOutputs(options.out ? { ...review, image: [options.out, inspected.look ? embedLook(encodePNG(data, sheet.width, sheet.height), inspected.look) : encodePNG(data, sheet.width, sheet.height), '--out'], ...(view.nativeSheet && { nativeImage: [options.out.replace(/\.png$/i, '.native.png'), encodePNG(view.nativeSheet.data, view.nativeSheet.width, view.nativeSheet.height), 'The --native sheet beside --out'] }), ...(referenceImage && { referenceImage: [options.out.replace(/\.png$/i, '.reference.png'), encodePNG(referenceImage.sheet.data, referenceImage.sheet.width, referenceImage.sheet.height), 'The --reference comparison beside --out'] }) } : {}, options.force, [...inputsOf(input), ...filesRead(options.reference, options.metadata, ...besideFiles, options.under === undefined ? undefined : underOf(options.under).file, optionFile(options.guides), optionFile(options.track), optionFile(options['pose-sheet']))]);
      // Grid rows line up for reading; a short row of a table (a cell, a frame's counts, a box) stays on one line.
      // `weak` comes before what was drawn: under the list of --diagnostics, two agents of twelve never read as far as it.
      // `next`, what to do with the look, follows it for the same reason.
      print({ ok: true, ...projectSummary(project, recipe), ...(drawn.weak && { weak: drawn.weak }), ...(drawn.next && { next: drawn.next }), ...drawn, cells: briefCells(drawn.cells), warnings: [...(compiled?.warnings ?? []), ...project.warnings], sheet, nativeSheet: view.nativeSheet ? { ...view.nativeSheet, data: undefined } : undefined, ...(inspected.palette && { palette: inspected.palette }), ...(comparison && { comparison: briefComparison(comparisonReport) }), ...written, ...referenced(input) });
    } else if (command === 'patch') {
      const { restorePaletteReference } = await import('../src/resolve.js');
      if (!options.changes) throw new Error('patch requires --changes <file.json|->');
      if (options.out && !/\.json$/i.test(options.out)) throw new Error('patch --out must name a .json file');
      if (options.image && !/\.png$/i.test(options.image)) throw new Error('patch --image must name a .png file');
      const input = await readResolved(positional[0]), base = input.document, changes = await readProject(options.changes, '--changes', 'a JSON list of edits, an object with a changes list, or a correction overlay');
      const { patchAction } = await import('../src/actions.js');
      const applied = patchAction(base, { ...(changes?.format === 'pixelforge-overlay' ? { overlay: changes } : { changes: Array.isArray(changes) ? changes : changes?.changes }), imageWhenUnchanged: Boolean(options.image) });
      const { recipe, edits, after, image, comparison } = applied;
      if (options.image && !image) throw new PixelError('--image', `${comparison.imageNote ?? 'Before and after have different canvas sizes.'} Omit --image to save the recipe, or inspect each size separately.`);
      // A recipe that referenced a shared palette keeps that reference; only new or changed entries stay local.
      const saved = restorePaletteReference(input.original, recipe, input.resolution);
      const written = await writeOutputs({
        ...(options.out && { recipe: [options.out, Buffer.from(JSON.stringify(saved, null, 2) + '\n'), '--out'] }),
        ...(options.image && image && { image: [options.image, encodePNG(image.sheet.data, image.sheet.width, image.sheet.height), '--image'] })
      }, options.force, [...input.resolution.files, ...filesRead(options.changes)]);
      const { sheet, ...drawn } = image ?? {};
      print({ ok: true, name: after.name, edits, ...(applied.rebased && { rebased: true }), ...comparison, ...(written.image && { image: { ...drawn, scale: sheet.scale, file: written.image } }), ...(written.recipe && { recipe: written.recipe }), warnings: after.warnings, ...(after.clipping && { clipping: after.clipping }), ...(after.clippingOmitted && { clippingOmitted: after.clippingOmitted }) });
    } else if (command === 'sequence') {
      const { writeBundle } = await import('../src/export.js');
      if (!options.out) throw new Error('sequence requires --out <new folder>');
      folderOut('sequence', options.out, 'name a new folder for the numbered frames; for one GIF use pixelbolt gif --out <new.gif>');
      if (options.fps === undefined) throw new Error('sequence requires --fps, for example 24, 25, 29.97, 30 or 60');
      const input = await readResolved(positional[0]);
      const numeric = key => options[key] === undefined ? {} : { [key]: strictNumber(options[key]) }, text = key => options[key] === undefined ? {} : { [key]: options[key] };
      const settings = { ...(options.events && { events: true }), ...text('fps'), ...text('animation'), ...text('size'), ...numeric('scale'), ...text('fit'), ...text('align'), ...(options.offset !== undefined && { offset: options.offset.split(',').map(strictNumber) }), ...text('background'), ...numeric('loops'), ...numeric('seconds'), ...numeric('step') };
      // A match or a clip is simulated, drawn and written a frame at a time, so its length isn't bounded by memory.
      const { sequenceAction } = await import('../src/actions.js');
      const measurements = await import('../src/pixel-faults.js');
      const track = options['motion-track'];
      const motionTrack = track === undefined ? undefined : await readJSONOption(track,'motion-track','{"animation":"walk"}');
      const sequence = sequenceAction(input.document, settings, { stream: true, measurements, motionTrack, plan:input.resolution.plan, animationPath: '--animation', sourceWarnings: input.resolution.warnings });
      const trackFiles = track && !track.trimStart().startsWith('{') ? filesRead(track) : [];
      const files = await writeBundle(sequence, options.out, { force: options.force, inputs: [...inputsOf(input),...trackFiles] }), { timing, figures, matchFrames, clipFrames, ...info } = sequence.info;
      // A match's every-frame figures and a match's or clip's frame map stay in sequence.json; the reply carries the
      // figures' summary, after where the files went.
      const { figuresSummary } = await import('../src/sequence.js');
      print({ ok: true, ...info, directory: shown(path.resolve(options.out)), files: files.length, ...(files.removed && { removed: files.removed }), ...referenced(input), ...(figures && { figures: figuresSummary(figures) }) });
    } else if (command === 'gif' && options.preset === undefined && await holdsScene(positional[0])) {
      // A scene: the whole of it as one looping GIF, sampled through its duration.
      if (!options.out || !/\.gif$/i.test(options.out)) throw new Error('gif requires --out <new.gif>');
      for (const key of ['animation', 'size', 'frames']) if (options[key] !== undefined) throw new Error(`--${key} goes with a recipe's GIF; a scene's takes --scale, --fps, --background and --sheet`);
      if (options.scale !== undefined && !/^\d{1,2}$/.test(options.scale)) throw new Error('--scale expects a whole number from 1 to 16');
      if (options.sheet !== undefined && !/\.png$/i.test(options.sheet)) throw new Error('--sheet must name a new .png file');
      const { sceneGIF } = await import('../src/scene-export.js');
      const { prepareScene } = await import('../src/scene.js');
      const input = gifInput ?? await readResolved(positional[0]), { data, sheet: view, ...gif } = sceneGIF(prepareScene(input.document), { ...(options.fps !== undefined && { fps: options.fps }), ...(options.scale !== undefined && { scale: Number(options.scale) }), ...(options.background !== undefined && { background: options.background }), sheet: options.sheet !== undefined });
      // --sheet: the frames as the GIF holds them, as a recipe's gif --sheet draws them; a long scene's evenly sampled.
      const written = await writeOutputs({ file: [options.out, data, '--out'], ...(view && { sheet: [options.sheet, encodePNG(view.sheet.data, view.sheet.width, view.sheet.height), '--sheet'] }) }, options.force, inputsOf(input));
      print(gifSummary({ ok: true, name: input.document.name, width: gif.width, height: gif.height, frames: gif.frames, fps: gif.fps.label, duration: gif.duration, colors: gif.colors, bytes: data.length, ...written, ...sheetShows('sheetShows', view), ...(gif.notes.length && { notes: gif.notes }), ...(input.resolution.warnings && { warnings: input.resolution.warnings }), ...referenced(input) }, options));
    } else if (command === 'gif') {
      const { renderProject, inspectProject } = await import('../src/core.js');
      const { animationGIF, asGIFShows, gifBackground } = await import('../src/gif.js');
      const { resizeMargins } = await import('../src/resize.js');
      if (options.fps !== undefined) throw new Error('--fps goes with a scene\'s GIF; a recipe\'s frames carry their own durations');
      if (!options.out || !/\.gif$/i.test(options.out)) throw new Error('gif requires --out <new.gif>');
      if (options.sheet !== undefined && !/\.png$/i.test(options.sheet)) throw new Error('--sheet must name a new .png file');
      // --preset: a shipped preset straight to its GIF, compiled as compile --preset compiles it. Every animation is
      // compiled, as main does, so --size places the window by all of them and the reply lists them; only when that is
      // refused (an fx source's frame total or operations, counted over every effect) is --animation compiled alone.
      const input = gifInput ?? await readResolved(positional[0]), warnings = [];
      let compiled = null;
      if (options.preset !== undefined || input.document?.format === 'pixelforge-stack') {
        const { compilePreset } = await import('../src/presets.js');
        const settings = { frames: options.frames === undefined ? undefined : frameCount(options.frames) };
        try { compiled = compilePreset(input.document, settings); }
        catch (error) {
          if (options.animation === undefined) throw error;
          compiled = compilePreset(input.document, { ...settings, animation: options.animation, animationPath: '--animation' });
        }
        warnings.push(...(compiled.warnings ?? []));
      } else {
        recipeOnly('gif', input);
      }
      let recipe = compiled ? compiled.recipe : input.document, resized, kept, recolored;
      if (options.recolor !== undefined) {
        // The compiled preset in a theme's colours, as compile --recolor makes it.
        const { recolorRecipe } = await import('../src/recolor.js');
        const themed = recolorRecipe(recipe, input.document, options.recolor, '--recolor');
        ({ recipe, recolored } = themed);
        if (themed.warning) warnings.push(themed.warning);
      }
      // The recipe's animations, named in the reply even when --size keeps one of them. An empty list (stills) names none,
      // so it reaches the GIF's stills refusal.
      const listed = isObject(recipe?.animations) && Object.keys(recipe.animations).length ? Object.keys(recipe.animations) : null;
      if (options.frames !== undefined) {
        const { keepFrames } = await import('../src/resize.js');
        const thinned = keepFrames(recipe, frameCount(options.frames), '--frames');
        ({ recipe, kept } = thinned); warnings.push(...thinned.notes);
      }
      if (options.size !== undefined) {
        // The window is placed by every frame's drawing, as for the whole recipe. Only when all the frames are too many
        // for the new canvas does the one animation a GIF plays move alone, its frames counted in the total (a recipe
        // that names none plays every frame as "default", the one animation it has).
        const { readSize, keepAnimations, resizeRecipe, resizeWarning } = await import('../src/resize.js');
        const [width, height] = readSize(options.size, '--size');
        if (options.animation !== undefined && listed && Array.isArray(recipe.frames) && frameTotalProblem(recipe.frames.length, width, height)) recipe = keepAnimations(recipe, [options.animation], '--animation').recipe;
        ({ recipe, resized } = resizeRecipe(recipe, options.size, '--size'));
        const cut = resizeWarning(resized, [recipe.width, recipe.height]);
        if (cut) warnings.push(cut);
      }
      const { cellOrigins, pitchNote } = await import('../src/pixel-faults.js');
      const project = renderProject(recipe, {}, cellOrigins(recipe)), names = listed ?? Object.keys(project.animations);
      const { data, ...gif } = animationGIF(project, options.animation, { ...(options.scale !== undefined && { scale: Number(options.scale) }), ...(options.background !== undefined && { background: options.background }) });
      const pitch = pitchNote(project.animations[gif.animation].frames.map(i => project.frames[i]));
      if (pitch) gif.notes.push(pitch);
      // --sheet: the frames of that animation as a contact sheet, to look at before delivering, drawn as the GIF shows
      // them (blended onto --background, or with 1-bit transparency) so what is judged is what is delivered.
      let view;
      if (options.sheet !== undefined) {
        const under = gifBackground(options.background, project.palette);
        const frames = project.frames.map(frame => ({ ...frame, data: asGIFShows(frame.data, under) }));
        // A long play order of big frames is evenly sampled to fit the sheet, as a scene's is.
        view = inspectProject({ ...project, frames }, { animation: gif.animation });
      }
      const sheet = view?.sheet;
      const written = await writeOutputs({ file: [options.out, data, '--out'], ...(sheet && { sheet: [options.sheet, encodePNG(sheet.data, sheet.width, sheet.height), '--sheet'] }) }, options.force, inputsOf(input));
      // The cut is already said once: the clipping it causes is not a second problem.
      const margins = resized && resizeMargins(resized, [project.width, project.height]);
      print(gifSummary({ ok: true, name: project.name, ...gif, ...(names.length > 1 && { animations: names }), ...(margins && { margins }), ...(kept && { kept }), ...(recolored && { recolored }), ...written, ...sheetShows('sheetShows', view), warnings: [...warnings, ...project.warnings.filter(text => !(resized?.cut && text.startsWith('Some drawing falls outside the canvas')))], ...(options.preset === undefined && referenced(input)) }, options));
    } else if (command === 'gif-frames') {
      if (!positional[0] || positional[0] === '-') throw new Error('gif-frames requires a folder of numbered PNG frames');
      if (!options.out || !/\.gif$/i.test(options.out)) throw new Error('gif-frames requires --out <new.gif>');
      if (options.fps === undefined) throw new Error('gif-frames requires --fps, for example 12, 24, 25 or 30');
      const { folderGIF } = await import('../src/frame-folder.js');
      const { data, ...gif } = folderGIF(positional[0], { fps: options.fps, ...(options.loops !== undefined && { loops: strictNumber(options.loops) }), ...(options.background !== undefined && { background: options.background }), ...(options.prefix !== undefined && { prefix: options.prefix }) });
      const written = await writeOutputs({ file: [options.out, data, '--out'] }, options.force);
      print(gifSummary({ ok: true, ...gif, bytes: data.length, ...written }, options));
    } else if (command === 'pack') {
      if (!positional[0] || positional[0] === '-') throw new Error('pack requires a folder of PNG frames, named walk_00.png, walk_01.png and so on');
      if (!options.out) throw new Error('pack requires --out <new folder>');
      const { readFrames, timed, savePack } = await import('../src/pack.js'), { nameFromFile } = await import('../src/actions.js');
      const { animations, files: read, notes } = readFrames(positional[0]), timing = options.timing === undefined ? undefined : await readJSONOption(options.timing, 'timing', '{"walk":90,"attack":[80,40,120]}');
      const directory = path.resolve(options.out), { files, review, notes: missed = [], ...packed } = await savePack(directory, options.name ?? nameFromFile(path.resolve(positional[0])) ?? 'sprite', timed(animations, { timing, fps: options.fps }), {
        look: options.look, dither: options['gif-dither'], ...(options['gif-scale'] !== undefined && { scale: strictNumber(options['gif-scale']) }), ...(options.background !== undefined && { background: options.background }), force: options.force === true, inputs: [...read, ...(options.timing && !options.timing.trimStart().startsWith('{') ? [options.timing] : [])]
      });
      print({ ok: true, ...await bundleSummary(packed, directory, files, options),
        ...(review && { look: shown(path.join(directory, 'look.png')), ...sheetShows('lookShows', review) }), ...(notes.length + missed.length && { notes: [...notes, ...missed] }) });
    } else if (command === 'validate' && positional.length > 1) {
      const { validateAction } = await import('../src/validate.js');
      const { errorReply } = await import('../src/core.js');
      if (positional.includes('-')) throw new Error('Stdin (-) cannot be combined with multiple files in validate');
      const results = [];
      let allOk = true;
      for (const file of positional) {
        try {
          const input = await readResolved(file);
          if (input.document?.format === 'pixelforge-stack') input.document = input.compiler(input.document).recipe;
          recipeOnly(command, input);
          const checked = validateAction(input.document, { fps: options.fps });
          results.push({ file: shown(path.resolve(file)), ok: true, ...checked.summary, ...(checked.frameGrid && { frameGrid: checked.frameGrid }), ...referenced(input) });
        } catch (error) {
          allOk = false;
          results.push({ file: shown(path.resolve(file)), ok: false, ...errorReply(error) });
        }
      }
      print({ ok: allOk, files: results }, allOk ? process.stdout : process.stderr);
      if (!allOk) process.exitCode = 1;
    } else {
      const { validateAction, projectSummary } = await import('../src/validate.js');
      const fromPng = options['from-png'];
      const input = fromPng === undefined ? await readResolved(positional[0]) : { file: fromPng, resolution: { files: [] } };
      if (options.preset === undefined && input.document?.format === 'pixelforge-stack') input.document = input.compiler(input.document).recipe;
      let change, sourcePng;
      if (command === 'render' && ['preset', 'size', 'frames', 'recolor', 'from-png', 'changes', 'base'].some(k => options[k] !== undefined)) {
        const { prepareRender } = await import('../src/actions.js');
        const raw = options.changes;
        const changes = raw === undefined ? undefined : await readJSONOption(raw, 'changes', '[{"set":"frames[0].duration","value":120}]');
        if (raw !== undefined && !/^[\s]*[\[{]/.test(raw)) input.resolution.files.push(...filesRead(raw));
        const prepared = await prepareRender(input.document, {
          call: 'cli', preset: options.preset, size: options.size, base: options.base,
          frames: options.frames === undefined ? undefined : frameCount(options.frames), recolor: options.recolor,
          png: fromPng === undefined ? undefined : await readInput(fromPng), changes
        });
        input.document = prepared.recipe;
        change = prepared.change;
        sourcePng = prepared.sourcePng;
      }
      recipeOnly(command, input);
      if (command === 'validate') { const checked = validateAction(input.document, { fps: options.fps }); print({ ok: true, ...checked.summary, ...(checked.frameGrid && { frameGrid: checked.frameGrid }), ...referenced(input) }); }
      else if (command === 'still') {
        const { renderProject } = await import('../src/core.js');
        if (!options.out || !/\.png$/i.test(options.out)) throw new Error('still requires --out <new.png>');
        if (options.scale !== undefined && !/^(?:[1-9]|1[0-6])$/.test(options.scale)) throw new Error('--scale expects a whole number from 1 to 16: how many times to enlarge every exported pixel');
        // Without --scale the frame is the PNG render writes to frames/ at the recipe's own sheet.scale (as a build's
        // still output is). With --scale only the selected frame is enlarged: the recipe is validated at scale 1 so the
        // whole atlas need not fit at that scale; as for render's overrides, malformed sheet values still reach validation.
        const asked = options.scale === undefined ? undefined : Number(options.scale);
        const recipe = asked !== undefined && isObject(input.document) && (input.document.sheet === undefined || isObject(input.document.sheet))
          ? { ...input.document, sheet: { ...input.document.sheet, scale: 1 } } : input.document;
        const project = renderProject(recipe), scale = asked ?? project.sheet.scale;
        const frame = options.frame === undefined ? project.frames[0] : project.frames.find(frame => frame.name === options.frame);
        if (!frame) throw new Error(`--frame ${JSON.stringify(options.frame)} is not in recipe ${JSON.stringify(project.name)}; its frames: ${project.frames.slice(0, 12).map(frame => frame.name).join(', ')}${project.frames.length > 12 ? ` and ${project.frames.length - 12} more` : ''}`);
        const width = project.width * scale, height = project.height * scale;
        if (width * height > PNG_PIXELS) {
          const fits = largestScale(project.width * project.height, PNG_PIXELS, scale);
          throw new PixelError('--scale', `a ${project.width}×${project.height} frame at scale ${scale} is ${width}×${height}, past the 16,777,216 pixels one PNG holds; scale ${fits} is the largest that fits`);
        }
        // Match createBundle's frame PNGs, including filtering and compression, without building its other files.
        const pixels = scale === 1 ? frame.data : scalePixels(frame.data, project.width, project.height, scale);
        const { bytes } = pngFrameEncoder(width, height)(pixels);
        const written = await writeOutputs({ file: [options.out, bytes, '--out'] }, options.force, inputsOf(input));
        print({ ok: true, name: project.name, frame: frame.name, width, height, scale, bytes: bytes.length, ...written, ...(options.frame === undefined && project.frames.length > 1 && { frames: project.frames.slice(0, 12).map(frame => frame.name), ...(project.frames.length > 12 && { moreFrames: project.frames.length - 12 }) }), ...(project.warnings.length && { warnings: project.warnings }), ...referenced(input) });
      }
      else {
        if (!options.out) throw new Error('render requires --out <directory>');
        folderOut('render', options.out, 'name a new folder: the sheet, atlas and animations are written inside it (the sheet as <name>.png); for one GIF use pixelbolt gif --out <new.gif>');
        if (options['gif-scale'] !== undefined && !/^(?:[1-9]|1[0-6])$/.test(options['gif-scale'])) throw new Error('--gif-scale expects a whole number from 1 to 16, such as --gif-scale 4');
        if (options.scale !== undefined && !/^(?:[1-9]|1[0-6])$/.test(options.scale)) throw new Error('--scale expects a whole number from 1 to 16: how many times to enlarge every exported pixel');
        if (options.columns !== undefined && !/^[1-9]\d{0,2}$/.test(options.columns)) throw new Error('--columns expects a whole number from 1 to the frame count: how many frames across the sheet');
        const expect = options.expect === undefined ? undefined : await readJSONOption(options.expect);
        const lit = options.normal === undefined ? null : await readResolved(options.normal, '--normal');
        const glow = options.emissive === undefined ? null : await readResolved(options.emissive, '--emissive');
        const track = options['motion-track'];
        if (options.metadata && !track) throw new Error('render --metadata needs --motion-track');
        const motionTrack = track === undefined ? undefined : await readJSONOption(track, 'motion-track', '{"animation":"walk"}');
        if (options.metadata) motionTrack.metadata = await readProject(options.metadata, '--metadata');
        const gifScale = options['gif-scale'] === undefined ? undefined : Number(options['gif-scale']);
        const askedGif = options.gif || gifScale !== undefined;
        const { renderAction } = await import('../src/actions.js');
        const { addLook, embedBundleRecipe, writeBundle } = await import('../src/export.js');
        const { briefCheck } = await import('../src/check.js');
        const { recipe, bundle, gifs, gifNotes: notes, check, weak, next } = await renderAction(input.document, {
          reportGrid: true,
          besideLook: besideLook(positional[0], options.force),
          shipped: await (await import('../src/presets.js')).shippedShapes(),
          ...(positional[0] !== '-' && !await (await import('../src/presets.js')).isPresetName(input.document?.name) && { looks: await looksIn([path.dirname(path.resolve(positional[0]))]) }),
          ...(options.scale !== undefined && { scale: Number(options.scale) }),
          ...(options.columns !== undefined && { columns: Number(options.columns) }),
          name: options.name,
          normal: lit?.document, plain: options.plain, stableRims: options['stable-rims'], paper2d: options.paper2d, emissive: glow?.document,
          motionTrack,
          animation: options.animation,
          ...(askedGif && { gif: gifScale === undefined ? {} : { scale: gifScale }, gifScalePath: gifScale === undefined ? '--gif' : '--gif-scale' }),
          expect,
          call: 'cli'
        });
        if (options['embed-recipe']) await embedBundleRecipe(bundle, recipe, await engineVersion());
        if (change && options['embed-recipe']) {
          const { checkEditableExport } = await import('../src/actions.js');
          change.verified = await checkEditableExport(bundle, recipe, gifs, sourcePng);
        }
        const revisionInfo = change ? {
          revision: (await import('../src/revisions.js')).revisionIdFromText(JSON.stringify(recipe)), change
        } : {};
        for (const item of gifs) bundle.files.set(`gifs/${item.animation}.gif`, Buffer.from(item.data));
        const look = options.look ? addLook(bundle, options.animation) : null;
        const expectFile = options.expect !== undefined && !String(options.expect).trimStart().startsWith('{') ? filesRead(options.expect) : [];
        const trackFiles = track && !track.trimStart().startsWith('{') ? filesRead(track) : [];
        const files = await writeBundle(bundle, options.out, { force: options.force, inputs: [...inputsOf(input), ...expectFile,
          ...trackFiles, ...(glow ? inputsOf(glow) : []), ...(options.metadata ? filesRead(options.metadata) : []), ...(lit ? inputsOf(lit) : [])] });
        print({ ok: true, ...revisionInfo, ...await bundleSummary(projectSummary(bundle.project, recipe), path.resolve(options.out), files, options), ...(gifs.length && { gifs: { scale: gifs[0].scale, width: gifs[0].width, height: gifs[0].height, ...(notes.length && { notes }) } }), ...(look && { look: shown(path.join(path.resolve(options.out), 'look.png')), ...sheetShows('lookShows', look) }), ...(weak && { weak }), ...(next && { next }), check: briefCheck(check), ...referenced(input) });
      }
    }
  }
} catch (error) {
  const { errorReply } = await import('../src/core.js');
  print({ ok: false, ...errorReply(error) }, process.stderr); process.exitCode = 1;
}
