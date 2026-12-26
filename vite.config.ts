import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import react from '@vitejs/plugin-react';

function isolatedBasisWorker(): Plugin {
  // Emit the original, pinned Three.js decoder and worker as a separate resource.
  // A blob worker inherits the app's CSP, so it cannot get its own narrow policy.
  const basis = createRequire(import.meta.url).resolve('three/addons/libs/basis/basis_transcoder.js');
  const loader = KTX2Loader as unknown as Record<string, unknown>;
  const workerFunction = String(loader.BasisWorker);
  const constants = ['EngineFormat', 'EngineType', 'TranscoderFormat', 'BasisFormat'].map(
    name => 'let _' + name + ' = ' + JSON.stringify(loader[name]) + ';',
  );
  const source = [
    ...constants,
    readFileSync(basis, 'utf8'),
    workerFunction.slice(workerFunction.indexOf('{') + 1, workerFunction.lastIndexOf('}')),
  ].join('\n');
  const sha = createHash('sha256').update(source).digest('hex');
  const fileName = 'assets/codesentinel-basis-worker-' + sha + '.js';
  const blobWorker = 'URL.createObjectURL( new Blob( [ body ] ) )';

  return {
    name: 'codesentinel-isolated-basis-worker',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      this.emitFile({type:'asset',fileName,source});
    },
    transform(code,id) {
      if (!id.endsWith('/examples/jsm/loaders/KTX2Loader.js')) return;
      if (!code.includes(blobWorker)) throw new Error('The pinned Three.js worker bootstrap changed.');
      return code.replace(blobWorker,JSON.stringify('/'+fileName))
        .replace('jsLoader.loadAsync( WASM_JS_URL )', "Promise.resolve('')")
        .replace("jsLoader.loadAsync( 'basis_transcoder.js' )", "Promise.resolve('')");
    },
  };
}

export default defineConfig({
  plugins: [react(), ...((process.env.VITE_CS_ACADEMIC === '1' || process.env.VITE_CS_PAGES === '1') ? [isolatedBasisWorker()] : [])],
  server: { port: 5190, strictPort: true },
  preview: { port: 5191, strictPort: true },
});
