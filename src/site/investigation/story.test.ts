import { describe, expect, it } from 'vitest';
import { advanceCycle, CYCLE_DURATION, finding, findingHref, IDLE_DURATION, lightingAt, phaseAt, poseAt, reportHref, rule, STILL_TIME } from './story';

describe('homepage sample investigation', () => {
  it('links the real profile evidence and uses the rule’s suggested change', () => {
    expect(finding).toMatchObject({ filePath: 'src/client/profile.js', ruleId: 'CS-003', line: 7 });
    expect(finding?.evidence).toContain('innerHTML = profile.bio');
    expect(rule?.safer.after).toContain('textContent = profile.bio');
    expect(findingHref).toBe(`${reportHref}/findings/${finding?.fingerprint}`);
  });

  it('uses the same clock for the held idle, authored take and rollover', () => {
    expect(poseAt(0)).toEqual({ clip: 'idle', time: 0 });
    expect(poseAt(IDLE_DURATION)).toEqual({ clip: 'take', time: 0 });
    expect(advanceCycle(CYCLE_DURATION - 0.05, 0.1)).toBeCloseTo(0.05);
    expect(poseAt(advanceCycle(CYCLE_DURATION, 0))).toEqual({ clip: 'idle', time: 0 });
  });

  it('aligns the panel cues to the take and retains the suggestion as a still', () => {
    expect(phaseAt(0)).toBe('scanning');
    expect(phaseAt(IDLE_DURATION + 3.6)).toBe('investigating');
    expect(phaseAt(IDLE_DURATION + 6.3)).toBe('finding');
    expect(phaseAt(STILL_TIME)).toBe('suggestion');
    expect(phaseAt(CYCLE_DURATION - 0.1)).toBe('scanning');
  });

  it('peaks on the lens lock, discovery and offer without carrying light across the idle seam', () => {
    expect(lightingAt(IDLE_DURATION + 5.15)).toMatchObject({ inspect: 1, discovery: 0, confirm: 0 });
    expect(lightingAt(IDLE_DURATION + 6.69)).toMatchObject({ inspect: 0, discovery: 1, confirm: 0 });
    expect(lightingAt(STILL_TIME).confirm).toBeCloseTo(1);
    expect(lightingAt(0)).toMatchObject({ inspect: 0, discovery: 0, confirm: 0 });
    expect(lightingAt(CYCLE_DURATION)).toMatchObject({ inspect: 0, discovery: 0, confirm: 0 });
  });
});
