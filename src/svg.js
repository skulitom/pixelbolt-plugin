// Browser-compatible SVG writer. Runs never cross a scanline, and geometry stays in
// source pixels. A static frame needs no CSS. An optional two-state blink follows the
// frame durations and keeps the first frame still for viewers who prefer reduced motion.
import { toHex } from './recipe.js';

function rectangles(frame, width, height) {
  const { data } = frame, colors = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const lines = [];
  for (let y = 0; y < height; y++) {
    let row = '';
    for (let x = 0; x < width;) {
      const start = x, p = y * width + x++;
      while (x < width && colors[y * width + x] === colors[p]) x++;
      if (!data[4 * p + 3]) continue;
      const fill = toHex(data.subarray(4 * p, 4 * p + 4));
      row += `<rect x="${start}" y="${y}" width="${x - start}" height="1" fill="${fill}"/>`;
    }
    if (row) lines.push(row);
  }
  return lines.join('\n');
}

export function frameSVG({ width, height }, frame, alternate) {
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">`;
  const first = rectangles(frame, width, height);
  if (!alternate) return open + '\n' + first + '\n</svg>\n';
  const period = frame.duration + alternate.duration, at = 100 * frame.duration / period;
  const style = `<style>.second{opacity:0}@media (prefers-reduced-motion:no-preference){.first,.second{animation:swap ${period}ms steps(1) infinite}.second{animation-name:return}@keyframes swap{0%{opacity:1}${at}%{opacity:0}}@keyframes return{0%{opacity:0}${at}%{opacity:1}}}</style>`;
  return [open, style, '<g class="first">', first, '</g>', '<g class="second">',
    rectangles(alternate, width, height), '</g>', '</svg>', ''].join('\n');
}
