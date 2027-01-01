// Choose up to a given number of the actual pictures in a preset. Each covers one run of
// consecutive poses, for exactly their combined time. Prefer a bright, colourful key pose
// for one picture. With room for more, minimise the difference over the playback, keeping
// the main flash or gesture and the visible end state of a one-shot. Only spend time
// on blank pictures if there are fewer visible occurrences than requested.
// Keep the full-size pixels and all pose metadata. Never modify the source frames.

// Measure the total lit area and a small view in premultiplied RGBA. In the score, even a
// black mark counts, and a bright saturated core counts more than a cloud of grey smoke.
function measure({ width, height, data }, side) {
  const dx = side ? Math.ceil(width / side) : width, dy = side ? Math.ceil(height / side) : height;
  const view = side ? new Int16Array(Math.ceil(width / dx) * Math.ceil(height / dy) * 6) : undefined;
  let at = 0, score = 0;
  for (let y = 0; y < height; y += dy) for (let x = 0; x < width; x += dx) {
    const bottom = Math.min(y + dy, height), end = Math.min(x + dx, width);
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = y; j < bottom; j++) for (let i = (j * width + x) * 4; i < (j * width + end) * 4; i += 4) {
      const alpha = data[i + 3];
      if (!alpha) continue;
      const red = data[i], green = data[i + 1], blue = data[i + 2];
      const light = (3 * red + 6 * green + blue) / 2550;
      const colour = (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
      score += alpha * (.125 + light * light * (1 + colour));
      r += alpha * red;
      g += alpha * green;
      b += alpha * blue;
      a += alpha;
    }
    if (view) {
      const area = (end - x) * (bottom - y), alpha = Math.round(a / area);
      // On white the constant 255 cancels out when subtracting two blocks.
      for (const channel of [r, g, b]) {
        const value = Math.round(channel / (255 * area));
        view[at++] = value;
        view[at++] = value - alpha;
      }
    }
  }
  return { score, view };
}

// Sum of absolute differences on a black background and a white one. Squaring the sum
// penalises losing an entire gesture even if it is brief.
function distance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 6) {
    d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
      + Math.abs(a[i + 3] - b[i + 3]) + Math.abs(a[i + 4] - b[i + 4]) + Math.abs(a[i + 5] - b[i + 5]);
  }
  return d * d;
}

// Only called for shipped clips in playback order. The longest shipped clip has 256
// occurrences. The run search below uses cubic time and quadratic space in that count.
export function keyPoses(frames, count, loop) {
  const n = frames.length;
  if (n <= count) return frames;
  // Limit the pairwise comparisons to about five million small pixels altogether.
  const side = count === 1 ? 0 : Math.min(32, Math.floor(3072 / n));
  const time = [0], views = [], score = [], visible = [0];
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const frame = frames[i], info = measure(frame, side);
    time.push(time[i] + frame.duration);
    score.push(info.score);
    if (score[i] > score[peak]) peak = i;
    visible.push(visible[i] + (score[i] ? 1 : 0));
    views.push(info.view);
  }
  if (count === 1) return [{ ...frames[peak], duration: time[n] }];

  // Column k gives the error from holding picture k. Prefix sums let us price any run
  // [i, end) at one subtraction per candidate, regardless of its length or pixel count.
  const error = Array.from({ length: n + 1 }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let k = 0; k < i; k++) {
    const d = distance(views[i], views[k]);
    error[i + 1][k] = d * frames[i].duration;
    error[k + 1][i] = d * frames[k].duration;
  }
  for (let end = 1; end <= n; end++) for (let k = 0; k < n; k++) error[end][k] += error[end - 1][k];

  // In an idle or walk there may be almost no change in lit area. In that case
  // protect the most unusual gesture, the one least like the rest of the playback.
  const cue = Math.min(...score) >= score[peak] * .85 ? error[n] : score;
  peak = cue.indexOf(Math.max(...cue));
  // Keep a pose within 15% of that peak in the run containing it. A non-looping
  // action such as opening a chest must still settle on its final drawing.
  const pick = new Uint16Array(n * n), cost = new Float64Array(n * n);
  for (let end = 1; end <= n; end++) for (let i = 0; i < end; i++) {
    const slot = (end - 1) * n + i;
    const lit = visible[end] - visible[i];
    // Include as many visible occurrences as the budget allows.
    if (visible[n] >= count ? !lit : lit > 1) {
      cost[slot] = Infinity;
      continue;
    }
    let best = Infinity, nearest = Infinity;
    for (let k = i; k < end; k++) {
      if (!score[k] && lit) continue;
      if (i <= peak && peak < end && cue[k] < .85 * cue[peak]) continue;
      if (!loop && end === n && score[n - 1] && k !== n - 1) continue;
      const loss = error[end][k] - error[i][k], offset = Math.abs(time[k] + time[k + 1] - time[i] - time[end]);
      if (loss < best || (loss === best && offset < nearest)) {
        best = loss;
        nearest = offset;
        pick[slot] = k;
      }
    }
    cost[slot] = best;
  }

  // For each number of runs, minimise the cost of finishing at each source boundary.
  // Walking backwards keeps total[i] on the previous row until it is consumed.
  const split = [], total = new Float64Array(n + 1).fill(Infinity);
  total[0] = 0;
  for (let used = 1; used <= count; used++) {
    const start = new Uint16Array(n + 1);
    split.push(start);
    for (let end = n; end >= used; end--) {
      let best = Infinity;
      for (let i = used - 1; i < end; i++) {
        const loss = total[i] + cost[(end - 1) * n + i];
        if (loss < best) {
          best = loss;
          start[end] = i;
        }
      }
      total[end] = best;
    }
  }
  const out = new Array(count);
  let end = n;
  for (let b = count - 1; b >= 0; b--) {
    const i = split[b][end];
    out[b] = { ...frames[pick[(end - 1) * n + i]], duration: time[end] - time[i] };
    end = i;
  }
  return out;
}
