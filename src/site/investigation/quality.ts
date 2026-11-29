export type Tier = 'efficient' | 'balanced' | 'ultra';
export type QualityMode = Tier | 'auto';

export const renderLevels = [
  { tier: 'efficient', dpr: 0.9, mobileDpr: 0.9, pixels: 400_000, lens: 0, fps: 30 },
  { tier: 'efficient', dpr: 1.15, mobileDpr: 1.1, pixels: 470_000, lens: 0, fps: 60 },
  { tier: 'balanced', dpr: 1.3, mobileDpr: 1.2, pixels: 600_000, lens: 0.25, fps: 60 },
  { tier: 'balanced', dpr: 1.5, mobileDpr: 1.4, pixels: 720_000, lens: 0.4, fps: 60 },
  { tier: 'ultra', dpr: 1.8, mobileDpr: 1.5, pixels: 960_000, lens: 0.45, fps: 60 },
  { tier: 'ultra', dpr: 2, mobileDpr: 1.7, pixels: 1_180_000, lens: 0.5, fps: 60 },
] as const;

export const tierLevel = { efficient: 1, balanced: 3, ultra: 5 } as const;

export type CapabilityHints = {
  textureLimit: number;
  renderbufferLimit: number;
  compressedTextures: boolean;
  memory?: number | undefined;
  saveData?: boolean | undefined;
  network?: string | undefined;
  downlink?: number | undefined;
};

export function selectQuality(hints: CapabilityHints) {
  const constrained = hints.saveData || /^(slow-)?2g$|^3g$/.test(hints.network ?? '')
    || (hints.memory !== undefined && hints.memory <= 3)
    || (hints.downlink !== undefined && hints.downlink > 0 && hints.downlink < 2.5)
    || Math.min(hints.textureLimit, hints.renderbufferLimit) < 4096;
  const initial: Tier = constrained || !hints.compressedTextures ? 'efficient' : 'balanced';
  const canUpgradeAsset = !constrained && hints.compressedTextures
    && (hints.memory === undefined || hints.memory > 4)
    && (hints.downlink === undefined || hints.downlink >= 8);
  return { initial, canUpgradeAsset, ceiling: constrained ? tierLevel.efficient : tierLevel.ultra };
}

type Sample = {
  /** Time since the previous submitted frame, in milliseconds. */
  interval: number;
  /** The target interval adjusted for the observed display cadence. */
  budget: number;
  submit: number;
  gpu: number | undefined;
};
type Adjustment = { level: number; reason: 'sustained pressure' | 'sustained headroom' };

export function createQualityController(start: number, ceiling: number) {
  let level = start;
  let warmup = 0;
  let cooldown = 0;
  let pressure = 0;
  let headroom = 0;
  return {
    reset(change?: number) {
      level = change ?? level;
      warmup = pressure = headroom = 0;
    },
    sample({ interval, budget, submit, gpu }: Sample): Adjustment | undefined {
      if (interval <= 0 || interval >= 250) return;
      cooldown = Math.max(0, cooldown - interval);
      warmup += interval;
      if (warmup < 1_500 || cooldown > 0) return;
      const cost = Math.max(submit, gpu ?? 0);
      const overloaded = cost > budget * 0.88 || interval > budget * 1.4;
      const comfortable = cost < budget * 0.48 && interval < budget * 1.14;
      pressure = overloaded ? pressure + interval : Math.max(0, pressure - interval * 2);
      // At 30 Hz, half the current budget is the cost needed to return to 60 Hz.
      headroom = comfortable ? headroom + interval : Math.max(0, headroom - interval * 3);

      let change: Adjustment | undefined;
      if (pressure >= 1_800 && level > 0) change = { level: level - 1, reason: 'sustained pressure' };
      if (headroom >= 9_000 && level < ceiling) change = { level: level + 1, reason: 'sustained headroom' };
      if (change) {
        level = change.level;
        pressure = headroom = 0;
        cooldown = 5_000;
      }
      return change;
    },
  };
}

/** Allocate at most one optional replacement in Auto. Keep the loaded asset during rendering recovery. */
export function chooseReplacement(
  tier: Tier, level: number, stableMs: number, transferMs: number, canUpgrade: boolean,
): Tier | undefined {
  if (level === 0 && tier !== 'efficient' && stableMs >= 9_000) return 'efficient';
  if (level >= 4 && tier !== 'ultra' && stableMs >= 12_000 && canUpgrade && transferMs > 0 && transferMs < 1_600) {
    return 'ultra';
  }
}
