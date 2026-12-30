import { beforeEach, describe, expect, it } from 'vitest';
import { pullNotesKey, readPullNotes, savePullNotes } from '../src/app/screens/pullNotes';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
    clear: () => items.clear(),
  };
}

describe('pull request local notes', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', { value: memoryStorage(), configurable: true });
  });

  it('keeps a note for its workspace and pull request and keeps other pull requests independent', () => {
    savePullNotes(pullNotesKey('sample', 'billing-api', 42), [{ text: 'Check the refund branch', author: 'Mira Kovač' }]);
    expect(readPullNotes(pullNotesKey('sample', 'billing-api', 42))).toEqual([{ text: 'Check the refund branch', author: 'Mira Kovač' }]);
    expect(readPullNotes(pullNotesKey('sample', 'billing-api', 43))).toEqual([]);
    expect(readPullNotes(pullNotesKey('personal', 'billing-api', 42))).toEqual([]);
  });

  it('does not throw when sessionStorage writes fail and keeps earlier stored notes', () => {
    const key = pullNotesKey('sample', 'billing-api', 42);
    const saved = [{ text: 'Saved before failure', author: 'Mira Kovač' }];
    savePullNotes(key, saved);
    const working = globalThis.sessionStorage;
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: { ...working, getItem: working.getItem.bind(working), setItem: () => { throw new DOMException('quota exceeded', 'QuotaExceededError'); } },
      configurable: true,
    });
    expect(() => savePullNotes(key, [...saved, { text: 'Not persisted', author: 'Mira Kovač' }])).not.toThrow();
    expect(readPullNotes(key)).toEqual(saved);
  });
});
