import { describe, expect, it } from 'vitest';
import { READER_BEAT, readerPose } from './readerMotion';

describe('archive reader timing', () => {
  const count = 6;

  it('lights and lifts one file at a time, then releases it before the handoff', () => {
    const subjects = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      const focus = readerPose((i + 0.48) * READER_BEAT, count);
      const release = readerPose((i + 0.87) * READER_BEAT, count);
      subjects.add(focus.subject);
      expect(focus.light).toBe(1);
      expect(focus.fileAt(focus.subject).y).toBeCloseTo(-25);
      expect(Math.abs(focus.fileAt(focus.subject).x)).toBeLessThan(5);
      expect(release.light).toBe(0);
      expect(release.fileAt(focus.subject).y).toBe(0);
    }
    expect(subjects.size).toBe(count);
  });

  it('moves at the optical station and hides the wrap beyond the rail', () => {
    const before = readerPose(0.43 * READER_BEAT, count);
    const after = readerPose(0.44 * READER_BEAT, count);
    expect(after.fileAt(0).x).toBeGreaterThan(before.fileAt(0).x);
    const end = readerPose(count * READER_BEAT - 0.01, count);
    const start = readerPose(count * READER_BEAT + 0.01, count);
    for (let i = 0; i < count; i += 1) expect(Math.abs(start.fileAt(i).x - end.fileAt(i).x)).toBeLessThan(2);
    const edgeBefore = readerPose(0.429 * READER_BEAT, count).fileAt(3);
    const edgeAfter = readerPose(0.431 * READER_BEAT, count).fileAt(3);
    expect(edgeBefore.x).toBeGreaterThan(676);
    expect(edgeAfter.x).toBeLessThan(-676);
  });
});
