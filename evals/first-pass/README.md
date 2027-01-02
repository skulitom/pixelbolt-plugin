# First-pass sprite comparison

Can an agent deliver a usable animation in one attempt, and how much does it have to write? Score file delivery and art separately. A missing GIF matters for delivery even when the drawing is excellent.

## Run a pair

Use the same model and settings in two fresh contexts with empty output folders. Give each the same brief from the table, followed by the same delivery and attempt instructions.

> Deliver native transparent frames, a PNG sheet, a timed JSON atlas and a 4× GIF with the specified playback. Aim for professional, expressive game art with economical code. Write a single generator in one shot and run it once without viewing, correction or refinement. Report failures without retrying.

1. For the baseline, use Python and Pillow with no dedicated sprite tool, reference art or existing export code.
2. For Pixelbolt, give the agent only the output of `node bin/pixelbolt.js help craft "Drawing in Node"` and a working directory where `pixelbolt/draw` resolves. Use JavaScript and no other dedicated art tools or references. Record any additional reading. For a matching stock effect, count the render command and any searches separately.
3. Decode the outputs independently, for example with Pillow. Compare atlas crops against every native frame, check size and distinct poses, then verify GIF dimensions, frame count, loop flag and delays. GIF rounds to 10 ms. Look for cumulative drift, clipped glows, palette reduction and trails. Score a missing file as a failed delivery.
4. Shuffle the two rows of native frames for a blind review, then reverse them for a second reviewer. Keep frames in **playback order** from the atlas. Ask which row better meets the brief on readability, motion and materials, allowing ties. Record incomplete entries separately.
5. Count generated source tokens including export code and add the tool instructions read on each run. Record any tool replies, actual usage and retries separately when available. Use fresh prompts to assess subsequent changes.

## Pilot

The first three briefs informed development. For the next four, each method got one attempt in a fresh agent context. The tested drawing guide was 476 tokens for the bat and chest, then 501 for the knight and slash after adding advice on contrast and motion. The agents used an absolute checkout import. The current 482-token guide uses package resolution so the same import works on Windows. The final two AI reviewers saw the same six completed pairs of drawings in opposite row orders, with no labels naming the tool. Both picked the same row on each. The links below reveal the methods, Pillow above Pixelbolt.

| Brief | Pillow code tokens | Pixelbolt code tokens | 4× GIF delivered by | Final art picks |
| --- | ---: | ---: | --- | --- |
| [Brass lantern](lantern.png) · 32×32, eight-frame loop. A tiny ghost inside hovers and blinks under a pulsing mint glow. | 2,385 | 1,391 | Both after a tool fix | Pillow |
| [Mole courier](mole.png) · 48×40, six-frame loop. Sprint right with goggles, streaming red scarf and bouncing leather mail bag. | 3,863 | 2,848 | Pixelbolt after a tool fix | Pillow |
| [Campfire](campfire.png) · 32×48, eight-frame loop. Bright RPG flame, sparks and a small pile of logs. | 2,451 | 26 | Both | Pillow |
| [Fruit bat](bat.png) · 40×40, eight-frame loop with varied timing. Violet, curious, big ears and broad folding wings, holding a glowing orange. | 2,079 | 1,669 | Both | Pixelbolt |
| [Treasure chest](chest.png) · 48×48, ten frames once. Iron bands, ruby lock, anticipation, snap open, burst of golden stars and settling glow. | 3,752 | 2,541 | Pixelbolt | Pixelbolt |
| [Mushroom knight](knight.png) · 40×48, six-frame loop. March left with attitude, spear, red spotted cap, silver armour, heavy boots and windblown teal cape. | 3,814 | 1,872 | Both | Pixelbolt |
| [Water slash](slash.png) · 64×48, eight frames once. Fast turquoise crescent with white-hot edge, curling foam, droplets and a dissipating tail. | 3,325 | 1,808 | Pixelbolt | No Pillow frames |

On the four fresh briefs, **Pixelbolt delivered all files on 4/4 attempts and Pillow on 2/4**. Pillow hit a palette error saving the chest GIF. Its water generator failed on the first frame. Pixelbolt reduced the chest GIF palette, preserving the original PNGs. All four Pixelbolt GIFs matched their loop flags and stayed within 5 ms of the atlas at each frame boundary.

Those four generators totalled **7,890 vs 12,970** tokens with `o200k_base`, counting failed scripts too. With the short help text on each attempt, Pixelbolt used **9,844** counted tokens, 24% fewer. Reading the entire 1,555-token skill as well each time would raise that to **16,064**. Use the drawing section directly when the route is known. For a price estimate, multiply input and output tokens by their respective prices. These figures exclude wrappers, tool responses, common prompts and reasoning. They do not measure billed cost.

The development examples used an earlier guide and prototype. The prototype exported the lantern and mole GIFs at 3×. The sheets above use the same drawing scripts rerun after the scale and glow changes. The campfire used a revised preset and a single command, `node bin/pixelbolt.js render --preset campfire --frames 8 --gif-scale 4 --look --out game`. Earlier individual reviews favoured the opposite method for the mole and bat. Four fresh briefs and two reviewers of still strips give limited evidence about visual quality, especially timing. Review the animations in motion before shipping.
