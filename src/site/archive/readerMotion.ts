export const READER_BEAT = 5.6;
const pitch = 232;

const mod = (value: number, length: number) => ((value % length) + length) % length;
function ease(value: number) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

function beat(value: number, start: number, peak: number, hold: number, end: number) {
  return ease((value - start) / (peak - start)) * (1 - ease((value - hold) / (end - hold)));
}

export function readerPose(time: number, count: number) {
  const phase = mod(time / READER_BEAT, count);
  const moment = mod(phase, 1);
  const offset = phase - 0.43;
  // A continuously moving track with a slower pass through the optical station.
  const travel = offset - 0.78 * Math.sin(offset * 2 * Math.PI) / (2 * Math.PI);
  const subject = mod(Math.round(-travel), count);
  const fileAt = (index: number) => {
    const x = pitch * (mod(index + travel + count / 2, count) - count / 2);
    const selected = index === subject;
    const lift = selected ? beat(moment, 0.21, 0.42, 0.55, 0.75) : 0;
    const release = selected ? beat(moment, 0.70, 0.76, 0.77, 0.85) : 0;
    const anticipation = selected ? beat(moment, 0.14, 0.20, 0.22, 0.29) : 0;
    return { x, lift, y: -25 * lift + 2.3 * release + 1.4 * anticipation, tilt: -3.9 * lift + 0.9 * release };
  };
  const arm = -2.8 * beat(moment, 0.01, 0.12, 0.15, 0.30) + 5.3 * beat(moment, 0.17, 0.41, 0.59, 0.83);
  const head = 3.7 * beat(moment, 0.10, 0.20, 0.24, 0.36) - 7.1 * beat(moment, 0.27, 0.48, 0.57, 0.82)
    + 1.1 * beat(moment, 0.81, 0.87, 0.88, 0.99);
  return { fileAt, subject, arm, head, light: beat(moment, 0.24, 0.46, 0.61, 0.78) };
}

export function pivotPoint(x: number, y: number, cx: number, cy: number, degrees: number) {
  const angle = degrees * Math.PI / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c] as const;
}
