import { describe, expect, it, vi } from 'vitest';
import { createAssetSlot } from './assetSlot';
import { advanceCycle, phaseAt, poseAt } from './story';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('character loading and activation', () => {
  it('cancels obsolete downloads and releases stale decoded results', async () => {
    const waiting = deferred<string>();
    const received: AbortSignal[] = [];
    const load = vi.fn((tier: 'ultra' | 'efficient', signal: AbortSignal) => {
      received.push(signal);
      return tier === 'ultra' ? waiting.promise : Promise.resolve('lightweight');
    });
    const activate = vi.fn();
    const dispose = vi.fn();
    const slot = createAssetSlot(load, activate, dispose);
    const obsolete = slot.request('ultra');
    expect(slot.request('ultra')).toBe(obsolete);
    await Promise.resolve();
    await expect(slot.request('efficient')).resolves.toBe(true);
    expect(received[0]?.aborted).toBe(true);
    waiting.resolve('obsolete');
    await expect(obsolete).resolves.toBe(false);
    expect(activate.mock.calls).toEqual([['lightweight', 'efficient']]);
    expect(dispose.mock.calls).toEqual([['obsolete']]);
    slot.dispose();
    expect(dispose.mock.calls).toEqual([['obsolete'], ['lightweight']]);
    await expect(slot.request('ultra')).resolves.toBe(false);
  });

  it('keeps the visible asset during failure and never retries another tier implicitly', async () => {
    const load = vi.fn(async (tier: string) => {
      if (tier === 'ultra') throw new Error('transcode failed');
      return tier;
    });
    const release = vi.fn();
    const activate = vi.fn();
    const slot = createAssetSlot(load, activate, release);
    await slot.request('efficient');
    await expect(slot.request('ultra')).rejects.toThrow('transcode failed');
    await expect(slot.request('efficient')).resolves.toBe(true);
    expect(load.mock.calls.map(([tier]) => tier)).toEqual(['efficient', 'ultra']);
    expect(activate).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });

  it('commits the replacement at the current pose and releases the previous asset afterward', async () => {
    const pending = deferred<string>();
    let time = 6.6;
    const commits: unknown[] = [];
    const slot = createAssetSlot(
      tier => tier === 'ultra' ? pending.promise : Promise.resolve('balanced'),
      asset => commits.push([asset, phaseAt(time), poseAt(time)]),
      asset => commits.push(['release', asset]),
    );
    await slot.request('balanced');
    const replacement = slot.request('ultra');
    time = advanceCycle(time, 2);
    pending.resolve('ultra');
    await replacement;
    expect(commits).toEqual([
      ['balanced', 'investigating', { clip: 'take', time: 6.6 - 2 }],
      ['ultra', 'finding', { clip: 'take', time: time - 2 }],
      ['release', 'balanced'],
    ]);
  });
});
