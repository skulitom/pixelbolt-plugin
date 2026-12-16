// A self-contained HTML viewer preserves millisecond timing. Only offer GIFs
// if every hold is representable, the preview fits and no timing is invented.
import { encodePNG } from './png.js';
import { encodeGIF } from './gif.js';
import { positionAt } from './trail-view.js';
import { mountReview, pixelWidth } from './review-player.js';

export function reviewFiles(playback) {
  const { width, height, takes, trails, clock } = playback;
  const data = {
    width,
    height,
    clock,
    takes: takes.map((take) => ({
      ...take,
      cells: take.cells.map((pixels) => 'data:image/png;base64,' + encodePNG(pixels, width, height).toString('base64'))
    }))
  };
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Motion review · Pixelbolt</title>
<style>body{margin:0;padding:16px;background:#0b0e16}main{max-width:1280px;margin:4vh auto}</style><main></main>
<script type="module">
${positionAt.toString()}
${pixelWidth.toString()}
${mountReview.toString()}
const review = ${json};
await Promise.all(review.takes.map(async take => {
  take.cells=await Promise.all(take.cells.map(async url=>{const img=new Image();img.src=url;await img.decode();return img;}));
}));
mountReview(document.querySelector('main'),review,positionAt);
</script></html>`;
  const files = new Map([['review.html', Buffer.from(html)]]);
  if (trails) files.set('trace.json', Buffer.from(JSON.stringify({ clock, trails }) + '\n'));
  for (const [k, take] of takes.entries()) {
    if (width * height * take.entries.length > 16777216 || take.entries.some((e) => e.hold % 10 || e.hold < 20)) continue;
    const frames = take.entries.map((e) => ({ duration: e.hold, data: take.cells[e.cell] }));
    files.set(k ? 'B.gif' : 'A.gif', encodeGIF(frames, width, height, { loop: take.loop }).data);
  }
  return files;
}
