// n is the number of complete prediction windows. The truth track also
// contains the samples after the final prediction origin.
export function lastTick(data, mode, h) {
  return data.n - 1 + (mode === 'trail' ? h : 0);
}

export function playbackFrame({data, mode, h, t}) {
  const trail = mode === 'trail';
  const source = Math.min(t, data.n - 1);
  const target = source + h;
  const actual = trail ? t : target;
  const elapsed = actual - source;
  const layers = [];
  if (trail) {
    const count = Math.min(4, h);
    const opacity = [.68, .51, .36, .25];
    for (let i = 0; i < count; i++) {
      const step = Math.round(h * (i + 1) / count);
      const remaining = step - elapsed;
      if (step !== h && remaining <= 0) continue;
      // Never move a prediction to meet the robot. Retain the final layer
      // at its measured position even when the timestamps coincide.
      const fade = step === h ? 1 : Math.min(1, remaining / Math.min(4, step));
      layers.push({step, alpha: opacity[i] * fade});
    }
  } else {
    layers.push({step: h, alpha: .47});
  }
  return {trail, source, target, actual, elapsed, layers};
}
