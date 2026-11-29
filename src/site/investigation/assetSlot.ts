/** Latest request wins. A decoded successor is committed before the outgoing asset is released. */
export function createAssetSlot<Key, Asset>(
  load: (key: Key, signal: AbortSignal) => Promise<Asset>,
  activate: (asset: Asset, key: Key) => void,
  release: (asset: Asset) => void,
) {
  let active: { key: Key; asset: Asset } | undefined;
  let pending: { key: Key; abort: AbortController; result: Promise<boolean> } | undefined;
  let closed = false;

  function cancel() {
    pending?.abort.abort();
    pending = undefined;
  }

  return {
    request(key: Key): Promise<boolean> {
      if (closed) return Promise.resolve(false);
      if (pending?.key === key) return pending.result;
      cancel();
      if (active?.key === key) return Promise.resolve(true);
      const abort = new AbortController();
      const result = (async () => {
        let asset: Asset | undefined;
        try {
          await Promise.resolve();
          if (abort.signal.aborted) return false;
          asset = await load(key, abort.signal);
          if (abort.signal.aborted) return false;
          activate(asset, key);
          const previous = active;
          active = { key, asset };
          asset = undefined;
          if (previous) release(previous.asset);
          return true;
        } catch (error) {
          if (abort.signal.aborted) return false;
          throw error;
        } finally {
          if (asset !== undefined) release(asset);
          if (pending?.abort === abort) pending = undefined;
        }
      })();
      pending = { key, abort, result };
      return result;
    },
    cancel,
    dispose() {
      closed = true;
      cancel();
      if (active) release(active.asset);
      active = undefined;
    },
  };
}
