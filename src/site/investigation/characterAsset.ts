import { AnimationMixer, CompressedTexture, Mesh, SkinnedMesh, Texture } from 'three';
import type { Material, Object3D, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { poseAt } from './story';
import type { Tier } from './quality';

const models = {
  ultra: new URL('../../../design/artwork/code-detective-3d/production-hero/code-detective-ultra.glb', import.meta.url),
  balanced: new URL('../../../design/artwork/code-detective-3d/production-hero/code-detective-balanced.glb', import.meta.url),
  efficient: new URL('../../../design/artwork/code-detective-3d/production-hero/code-detective-efficient.glb', import.meta.url),
} as const;

export function createCharacterLoader(renderer: WebGLRenderer) {
  const ktx = new KTX2Loader().setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx);
  let jobs = 0;
  let closed = false;
  return {
    async load(tier: Tier, signal: AbortSignal) {
      jobs++;
      try {
        const url = models[tier];
        const start = performance.now();
        const download = fetch(url, { signal }).then(response => {
          if (!response.ok) throw new Error('The detective model could not be downloaded.');
          return response.arrayBuffer();
        });
        // The same-origin Basis bootstrap can run while the selected GLB is in flight.
        const bootstrap = ktx.init();
        // Keep tracking the download until it settles even if the bootstrap fails first.
        void bootstrap.catch(() => {});
        const buffer = await download;
        signal.throwIfAborted();
        const fetched = performance.now();
        await bootstrap;
        const gltf = await loader.parseAsync(buffer, new URL('.', url).href);
        try {
          signal.throwIfAborted();
          const textures = await gltf.parser.getDependencies('texture');
          if (!textures.length || textures.some(texture => !texture)) throw new Error('A character texture could not be decoded.');
          const mixer = new AnimationMixer(gltf.scene);
          const idle = gltf.animations.find(({ name }) => name === 'Idle');
          const sequence = gltf.animations.find(({ name }) => name === 'Investigation and Discovery');
          if (!idle || !sequence) throw new Error('The character is missing its investigation clips.');
          const actions = { idle: mixer.clipAction(idle), take: mixer.clipAction(sequence) };
          let current: keyof typeof actions | undefined;
          gltf.scene.traverse(node => {
            if (node instanceof SkinnedMesh) node.frustumCulled = false;
          });
          const resource = performance.getEntriesByName(url.href, 'resource').at(-1) as PerformanceResourceTiming | undefined;
          return {
            root: gltf.scene,
            bytes: buffer.byteLength,
            transferred: resource?.transferSize,
            transferMs: fetched - start,
            decodeMs: performance.now() - fetched,
            textureFormats: textures.map((texture: Texture) => texture.format),
            clips: gltf.animations.map(({ name, duration }) => ({ name, duration })),
            pose(time: number) {
              const pose = poseAt(time);
              if (pose.clip !== current) {
                if (current) actions[current].stop();
                current = pose.clip;
                actions[current].reset().play().paused = true;
              }
              actions[current].time = Math.min(pose.time, actions[current].getClip().duration);
              mixer.update(0);
            },
            dispose() {
              gltf.scene.removeFromParent();
              mixer.stopAllAction();
              mixer.uncacheRoot(gltf.scene);
              disposeGeometry(gltf.scene);
            },
          };
        } catch (error) {
          disposeGeometry(gltf.scene);
          throw error;
        }
      } finally {
        jobs--;
        if (closed && !jobs) ktx.dispose();
      }
    },
    close() {
      closed = true;
      if (!jobs) ktx.dispose();
    },
  };
}

export type Character = Awaited<ReturnType<ReturnType<typeof createCharacterLoader>['load']>>;

export function disposeGeometry(root: Object3D) {
  const geometries = new Set<Mesh['geometry']>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const bitmaps = new Set<ImageBitmap>();

  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture)) continue;
        textures.add(value);
        const image: unknown = value.source.data;
        if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) bitmaps.add(image);
      }
    }
    if (node instanceof SkinnedMesh) node.skeleton.dispose();
  });

  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  textures.forEach(texture => texture.dispose());
  bitmaps.forEach(image => image.close());
}

/** Estimate character geometry buffers and uploaded mip data, excluding driver and render-target overhead. */
export function estimateCharacterBytes(root: Object3D) {
  const arrays = new Set<ArrayBufferLike>();
  const sources = new Set<Texture['source']>();
  let textures = 0;
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    if (node.geometry.index) arrays.add(node.geometry.index.array.buffer);
    for (const name of Object.keys(node.geometry.attributes)) arrays.add(node.geometry.getAttribute(name).array.buffer);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture) || sources.has(value.source)) continue;
        sources.add(value.source);
        textures += value instanceof CompressedTexture
          ? value.mipmaps.reduce((size, mip) => size + mip.data.byteLength, 0)
          : value.image.width * value.image.height * 4 * (value.generateMipmaps ? 4 / 3 : 1);
      }
    }
  });
  return {
    geometry: Array.from(arrays).reduce((size, array) => size + array.byteLength, 0),
    textures: Math.round(textures),
  };
}
