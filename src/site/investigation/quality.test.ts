import { describe, expect, it } from 'vitest';
import { chooseReplacement, createQualityController, selectQuality } from './quality';

const capable = { textureLimit: 8192, renderbufferLimit: 8192, compressedTextures: true };

describe('character quality selection', () => {
  it('starts conservatively with optional hardware hints absent', () => {
    expect(selectQuality(capable)).toMatchObject({ initial: 'balanced', canUpgradeAsset: true });
  });

  it('honors data saving, limited GPU capabilities, and slow networks', () => {
    for (const hint of [{ saveData: true }, { memory: 2 }, { network: '3g' }, { downlink: 2 }, { renderbufferLimit: 2048 }]) {
      expect(selectQuality({ ...capable, ...hint })).toEqual({ initial: 'efficient', canUpgradeAsset: false, ceiling: 1 });
    }
    expect(selectQuality({ ...capable, compressedTextures: false }).initial).toBe('efficient');
    expect(selectQuality({ ...capable, memory: 4 }).canUpgradeAsset).toBe(false);
  });

  it('requires sustained headroom and a fast prior transfer for an optional heavier GLB', () => {
    expect(chooseReplacement('balanced', 4, 12_100, 440, true)).toBe('ultra');
    expect(chooseReplacement('balanced', 3, 12_100, 440, true)).toBeUndefined();
    expect(chooseReplacement('balanced', 4, 11_900, 440, true)).toBeUndefined();
    expect(chooseReplacement('balanced', 4, 12_100, 1_700, true)).toBeUndefined();
    expect(chooseReplacement('balanced', 4, 12_100, 440, false)).toBeUndefined();
    expect(chooseReplacement('balanced', 1, 10_000, 440, true)).toBeUndefined();
    expect(chooseReplacement('balanced', 0, 10_000, 440, true)).toBe('efficient');
  });
});

describe('sustained visible work', () => {
  const sample = { interval: 17, budget: 1000 / 60, submit: 2, gpu: 4 };
  function feed(
    ctrl: ReturnType<typeof createQualityController>, ms: number, fields: Partial<typeof sample> = {},
  ) {
    const frame = { ...sample, ...fields };
    return Array.from({ length: Math.floor(ms / frame.interval) }, () => ctrl.sample(frame)).filter(Boolean);
  }

  it('discards shader warm-up, brief spikes, and long callback gaps', () => {
    const controller = createQualityController(3, 5);
    expect(feed(controller, 1_400, { submit: 20 })).toEqual([]);
    expect(feed(controller, 450, { interval: 33, gpu: 19 })).toEqual([]);
    expect(feed(controller, 2_000)).toEqual([]);
    expect(controller.sample({ ...sample, interval: 3_000 })).toBeUndefined();
    expect(feed(controller, 1_650, { submit: 20 })).toEqual([]);
  });

  it('lowers render settings in stages, with a cooldown and slower recovery', () => {
    const controller = createQualityController(3, 5);
    expect(feed(controller, 3_400, { interval: 23.5, gpu: 16 }))
      .toEqual([{ level: 2, reason: 'sustained pressure' }]);
    expect(feed(controller, 4_800, { interval: 33, gpu: 19 })).toEqual([]);
    expect(feed(controller, 2_500, { interval: 33, gpu: 19 }))
      .toEqual([{ level: 1, reason: 'sustained pressure' }]);
    expect(feed(controller, 13_000)).toEqual([]);
    expect(feed(controller, 2_000)).toEqual([{ level: 2, reason: 'sustained headroom' }]);
  });

  it('assesses slower display cadence against its budget and respects the configured ceiling', () => {
    const controller = createQualityController(1, 1);
    expect(feed(controller, 20_000, { interval: 33, budget: 33.4, gpu: 5 })).toEqual([]);
  });

  it('clears partial pressure windows when an animation leaves the active viewport', () => {
    const controller = createQualityController(3, 5);
    expect(feed(controller, 2_900, { interval: 33, submit: 20 })).toEqual([]);
    controller.reset();
    expect(feed(controller, 800, { interval: 33, submit: 20 })).toEqual([]);
  });
});
