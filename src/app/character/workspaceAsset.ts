import { AnimationMixer, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, SkinnedMesh } from 'three';
import type { Object3D, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { disposeGeometry } from '../../site/investigation/characterAsset';
import type { Tier } from '../../site/investigation/quality';
import { addPoseVariants } from './poseVariants';

const models = {
  ultra: new URL('../../../design/engineering/phase-7c1/assets/workspace-code-detective-ultra.glb', import.meta.url),
  balanced: new URL('../../../design/engineering/phase-7c1/assets/workspace-code-detective-balanced.glb', import.meta.url),
  efficient: new URL('../../../design/engineering/phase-7c1/assets/workspace-code-detective-efficient.glb', import.meta.url),
};

function tuneMaterials(root: Object3D, renderer: WebGLRenderer) {
  const seen = new Set<MeshStandardMaterial>();
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  root.traverse(node => {
    if (node instanceof SkinnedMesh) node.frustumCulled = false;
    if (!(node instanceof Mesh)) return;
    for (const material of Array.isArray(node.material)?node.material:[node.material]) {
      if (!(material instanceof MeshStandardMaterial) || seen.has(material)) continue;
      seen.add(material);
      if (material.map && anisotropy>1) material.map.anisotropy=anisotropy;
      if (material.name==='Material_0') material.metalness*=.28;
      if (material.name.startsWith('Hardware ·')) material.metalness*=.8;
      if (material instanceof MeshPhysicalMaterial && material.name.startsWith('Fur ·')) material.sheen*=.45;
    }
  });
}

export function workspaceLoader(renderer: WebGLRenderer) {
  const ktx = new KTX2Loader().setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx);
  let jobs=0;
  let closed=false;
  return {
    async load(tier: Tier, signal: AbortSignal) {
      const url=models[tier];
      const start=performance.now();
      jobs++;
      try {
        const bootstrap=ktx.init();
        void bootstrap.catch(()=>{});
        const response=await fetch(url,{signal});
        if (!response.ok) throw new Error('The workspace character model is unavailable.');
        const buffer=await response.arrayBuffer();
        const transferMs=performance.now()-start;
        signal.throwIfAborted();
        await bootstrap;
        signal.throwIfAborted();
        const {scene:root, animations, parser}=await loader.parseAsync(buffer,new URL('.',url).href);
        try {
          signal.throwIfAborted();
          const textures=await parser.getDependencies('texture');
          signal.throwIfAborted();
          if (!textures.length || textures.some(texture=>!texture)) throw new Error('A character texture did not decode.');
          tuneMaterials(root,renderer);
          const mixer=new AnimationMixer(root);
          const clips=new Map(animations.map(clip=>[clip.name,clip]));
          addPoseVariants(clips);
          const resource=performance.getEntriesByName(url.href,'resource').at(-1) as PerformanceResourceTiming | undefined;
          return {
            root,mixer,clips,transferMs,transferred:resource?.transferSize,
            dispose() {
              root.removeFromParent();
              mixer.stopAllAction();
              mixer.uncacheRoot(root);
              disposeGeometry(root);
            },
          };
        } catch (error) {
          disposeGeometry(root);
          throw error;
        }
      } finally {
        jobs--;
        if (closed&&!jobs) ktx.dispose();
      }
    },
    close() { closed=true; if (!jobs) ktx.dispose(); },
  };
}
export type WorkspaceAsset=Awaited<ReturnType<ReturnType<typeof workspaceLoader>['load']>>;
