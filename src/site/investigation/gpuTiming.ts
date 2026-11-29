// Poll GPU elapsed queries without waiting on the graphics queue.
export function createGpuTiming(gl: WebGL2RenderingContext) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return undefined;
  let query: WebGLQuery | null = null;
  let running = false;
  let ticks = 0;
  let latest: number | undefined;
  function reset() {
    if (query) gl.deleteQuery(query);
    latest = undefined;
    query = null;
    ticks = 0;
  }
  return {
    start() {
      ticks++;
      if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        latest = gl.getParameter(ext.GPU_DISJOINT_EXT) ? undefined : gl.getQueryParameter(query, gl.QUERY_RESULT) / 1_000_000;
        gl.deleteQuery(query);
        query = null;
      }
      if (query || ticks % 12 !== 1) return;
      query = gl.createQuery();
      if (!query) return;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      running = true;
    },
    end() {
      if (!running) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      running = false;
    },
    read: () => latest,
    reset,
  };
}
