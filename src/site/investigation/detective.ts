import {
  AgXToneMapping, BoxGeometry, CanvasTexture, CylinderGeometry, DirectionalLight,
  HemisphereLight, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  OrthographicCamera, Color, PlaneGeometry, RingGeometry, Scene, SRGBColorSpace,
  Vector3, WebGLRenderer,
} from 'three';
import type { Material, Object3D } from 'three';
import { createAssetSlot } from './assetSlot';
import { createCharacterLoader, disposeGeometry, estimateCharacterBytes } from './characterAsset';
import type { Character } from './characterAsset';
import { createGpuTiming } from './gpuTiming';
import { chooseReplacement, createQualityController, renderLevels, selectQuality, tierLevel } from './quality';
import type { CapabilityHints, QualityMode, Tier } from './quality';
import type { QualityDiagnostic } from './QualityLab';
import type { Timeline } from './useInvestigation';
import { lightingAt } from './story';

const stagePalette = {
  hemisphereSky: 0xe5eef2,
  hemisphereFloor: 0x33414c,
  key: 0xffddbc,
  keyInspect: 0xcde5ef,
  rim: 0xb6d1e0,
  fill: 0xc6d6dc,
  fillSuccess: 0xdcebcf,
  platform: 0x253039,
  ringInner: 0x586b77,
  ringOuter: 0x7a929e,
  podium: 0x242d35,
  podiumEdge: 0x70808a,
} as const;

function tuneMaterials(root: Object3D, renderer: WebGLRenderer) {
  const materials = new Set<Material>();
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(material instanceof MeshStandardMaterial) || materials.has(material)) continue;
      materials.add(material);
      if (material.map && anisotropy > 1) material.map.anisotropy = anisotropy;
      if (material.name === 'Material_0') material.metalness *= 0.28;
      if (material.name.startsWith('Hardware ·')) material.metalness *= 0.8;
      if (material instanceof MeshPhysicalMaterial && material.name.startsWith('Fur ·')) material.sheen *= 0.45;
    }
  });
}

function addStage(scene: Scene) {
  scene.add(new HemisphereLight(stagePalette.hemisphereSky, stagePalette.hemisphereFloor, 1.03));
  const key = new DirectionalLight(stagePalette.key, 2.54);
  key.position.set(-4.1, 5, 4.9);
  const rim = new DirectionalLight(stagePalette.rim, 1.82);
  rim.position.set(2.3, 4.6, -3.3);
  const fill = new DirectionalLight(stagePalette.fill, 0.84);
  fill.position.set(4.7, 2.6, 3);
  scene.add(key, fill, rim);

  const base = new Mesh(
    new CylinderGeometry(2.24, 2.38, 0.17, 72),
    new MeshStandardMaterial({ color: stagePalette.platform, roughness: 0.63, metalness: 0.22 }),
  );
  base.position.set(-0.18, -0.09, 0.5);
  scene.add(base);
  for (const radius of [1.99, 2.16]) {
    const ring = new Mesh(
      new RingGeometry(radius - 0.012, radius, 72),
      new MeshBasicMaterial({ color: radius < 2 ? stagePalette.ringInner : stagePalette.ringOuter, toneMapped: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(-0.18, 0.001, 0.5);
    scene.add(ring);
  }

  // The notebook is in the GLB. Supply its support at the authored coordinates.
  const pedestal = new Mesh(
    new BoxGeometry(0.65, 1.17, 0.66),
    new MeshStandardMaterial({ color: stagePalette.podium, roughness: 0.72 }),
  );
  pedestal.position.set(-1.555, 0.585, 1.87);
  const edge = new Mesh(
    new BoxGeometry(0.71, 0.045, 0.72),
    new MeshStandardMaterial({ color: stagePalette.podiumEdge, roughness: 0.56, metalness: 0.24 }),
  );
  edge.position.set(-1.555, 1.183, 1.87);
  scene.add(pedestal, edge);

  const shadow = document.createElement('canvas');
  shadow.width = shadow.height = 64;
  const context = shadow.getContext('2d');
  if (context) {
    const falloff = context.createRadialGradient(32, 32, 2, 32, 32, 31);
    falloff.addColorStop(0, 'rgba(7,10,13,0.89)');
    falloff.addColorStop(0.34, 'rgba(7,10,13,0.59)');
    falloff.addColorStop(0.7, 'rgba(7,10,13,0.13)');
    falloff.addColorStop(1, 'rgba(7,10,13,0)');
    context.fillStyle = falloff;
    context.fillRect(0, 0, 64, 64);
    const map = new CanvasTexture(shadow);
    for (const [x, z, width, depth, opacity] of [
      [0.14, 0.31, 2.9, 1.91, 0.64], [0, 0.3, 1.42, 0.94, 0.86], [-1.43, 1.79, 1.15, 0.92, 0.95],
    ] as const) {
      const material = new MeshBasicMaterial({ map, opacity, transparent: true, depthWrite: false, toneMapped: false });
      const contact = new Mesh(new PlaneGeometry(width, depth), material);
      contact.rotation.x = -Math.PI / 2;
      contact.position.set(x, 0.007, z);
      scene.add(contact);
    }
  }
  return { key, fill };
}

const warmKey = new Color(stagePalette.key);
const focusedKey = new Color(stagePalette.keyInspect);
const coolFill = new Color(stagePalette.fill);
const answeredFill = new Color(stagePalette.fillSuccess);

type Status = 'loading' | 'ready' | 'unavailable';

function readCapabilities(renderer: WebGLRenderer, gl: WebGL2RenderingContext): CapabilityHints {
  const device = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
  };
  return {
    textureLimit: renderer.capabilities.maxTextureSize,
    renderbufferLimit: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
    compressedTextures: ['WEBGL_compressed_texture_astc', 'EXT_texture_compression_bptc',
      'WEBGL_compressed_texture_etc', 'WEBGL_compressed_texture_s3tc'].some(name => renderer.extensions.has(name)),
    memory: device.deviceMemory,
    saveData: device.connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches,
    network: device.connection?.effectiveType,
    downlink: device.connection?.downlink,
  };
}

function findLens(root: Object3D) {
  let anchor: Object3D | undefined;
  const glass = new Set<MeshPhysicalMaterial>();
  root.traverse(node => {
    if (!node.name.toLowerCase().replace(/[^a-z]/g, '').includes('magnifierconvexlens')) return;
    anchor = node;
    if (node instanceof Mesh && node.material instanceof MeshPhysicalMaterial) glass.add(node.material);
  });
  const original = [...glass].map(material => ({
    material, transmission: material.transmission, opacity: material.opacity,
    transparent: material.transparent, depthWrite: material.depthWrite,
  }));
  return {
    anchor,
    setEconomy(economy: boolean) {
      for (const item of original) {
        const { material } = item;
        const transmission = economy ? 0 : item.transmission;
        if (material.transmission === transmission) continue;
        material.transmission = transmission;
        material.opacity = economy ? 0.19 : item.opacity;
        material.transparent = economy || item.transparent;
        material.depthWrite = !economy && item.depthWrite;
        material.needsUpdate = true;
      }
    },
  };
}

function initialMode(): QualityMode {
  if (import.meta.env.DEV) {
    const value = new URLSearchParams(location.search).get('quality');
    if (value === 'efficient' || value === 'balanced' || value === 'ultra') return value;
  }
  return 'auto';
}

export function createDetective(
  host: HTMLElement,
  timeline: () => Timeline,
  reduced: () => boolean,
  signal: AbortSignal,
  onStatus: (status: Status) => void,
) {
  const started = performance.now();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) throw new Error('WebGL 2 is unavailable.');
  const context = gl;
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new Scene();
  const camera = new OrthographicCamera();
  const pivot = new Vector3(-0.16, 2.10, 0.18);
  const { key, fill } = addStage(scene);
  const stage = host.closest<HTMLElement>('.case-stage');
  const selection = selectQuality(readCapabilities(renderer, context));
  const loader = createCharacterLoader(renderer);
  let gpu = createGpuTiming(context);
  let mode = initialMode();
  let level: number = tierLevel[mode === 'auto' ? selection.initial : mode];
  const controller = createQualityController(level, selection.ceiling);
  const lensPoint = new Vector3();
  let lens: ReturnType<typeof findLens> | undefined;
  let character: Character | undefined;
  let assetTier: Tier | undefined;
  let pending: Tier | undefined;
  let automaticReplacement = false;
  let stableMs = 0;
  let hostLeft = 0;
  let hostTop = 0;
  let hostWidth = 0;
  let hostHeight = 0;
  let resolutionPending = true;
  let frame = 0;
  let lastCallback = 0;
  let cadence = 0;
  let nextDraw = 0;
  let rendered = 0;
  let pointerX = 0;
  let pointerY = 0;
  let orbitX = 0;
  let orbitY = 0;
  let disposed = false;
  let contextLost = false;
  let visible = false;
  let request = 0;
  let firstRequest = true;
  let frames = 0;
  let frameMs: number | undefined;
  let submitMs: number | undefined;
  let readyMs: number | undefined;
  let awaitingPaint = true;
  let estimatedBytes: ReturnType<typeof estimateCharacterBytes> | undefined;
  const events: string[] = [];

  function record(message: string) {
    if (import.meta.env.DEV) {
      events.push(((performance.now() - started) / 1_000).toFixed(1) + 's ' + message);
      if (events.length > 30) events.shift();
    }
  }

  function setResolution() {
    if (!hostWidth || !hostHeight || contextLost) return;
    const settings = renderLevels[level]!;
    const cap = hostWidth < 470 ? settings.mobileDpr : settings.dpr;
    const budget = Math.sqrt(settings.pixels / (hostWidth * hostHeight));
    const dpr = Math.min(devicePixelRatio || 1, cap, budget);
    // Assign both together: setPixelRatio reuses the current buffer dimensions.
    if (dpr !== renderer.getPixelRatio()
      || canvas.width !== Math.floor(hostWidth * dpr) || canvas.height !== Math.floor(hostHeight * dpr)) {
      renderer.setDrawingBufferSize(hostWidth, hostHeight, dpr);
    }
    renderer.transmissionResolutionScale = settings.lens || 0.25;
    lens?.setEconomy(!settings.lens);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    const bounds = host.getBoundingClientRect();
    const stageBounds = stage?.getBoundingClientRect();
    hostLeft = bounds.left - (stageBounds?.left ?? 0);
    hostTop = bounds.top - (stageBounds?.top ?? 0);
    hostWidth = width;
    hostHeight = height;
    const aspect = width / height;
    const vertical = Math.max(5.02, 4.35 / aspect);
    camera.left = -vertical * aspect / 2;
    camera.right = vertical * aspect / 2;
    camera.top = vertical / 2;
    camera.bottom = -vertical / 2;
    camera.near = 0.1;
    camera.far = 70;
    camera.updateProjectionMatrix();
    resolutionPending = true;
    schedule();
  }

  async function prepare(tier: Tier, abort: AbortSignal) {
    const next = await loader.load(tier, abort);
    const optics = findLens(next.root);
    try {
      tuneMaterials(next.root, renderer);
      optics.setEconomy(!renderLevels[level]!.lens);
      if (character) await renderer.compileAsync(next.root, camera, scene);
      abort.throwIfAborted();
      return { next, optics };
    } catch (error) {
      next.dispose();
      throw error;
    }
  }

  const assets = createAssetSlot(prepare, ({ next, optics }, tier) => {
    // Sample the currently visible choreography before replacing the character.
    // The same timeline drives the source and finding panels and survives a swap.
    next.pose(timeline().time);
    scene.add(next.root);
    character = next;
    assetTier = tier;
    lens = optics;
    lens.setEconomy(!renderLevels[level]!.lens);
    awaitingPaint = true;
    if (import.meta.env.DEV) estimatedBytes = estimateCharacterBytes(next.root);
    record(tier + ' asset active');
    resetTiming();
    schedule();
  }, ({ next }) => next.dispose());

  async function loadTier(tier: Tier, allowInitialFallback = false) {
    if (disposed || contextLost) return;
    if (pending === tier) return;
    const id = ++request;
    pending = tier;
    record('loading ' + tier);
    try {
      await assets.request(tier);
    } catch {
      if (id !== request || disposed || contextLost) return;
      record(tier + ' asset failed');
      if (!character && allowInitialFallback && tier !== 'efficient') {
        automaticReplacement = true;
        changeLevel(tierLevel.efficient, 'fallback');
        pending = undefined;
        await loadTier('efficient');
        return;
      }
      if (!character) onStatus('unavailable');
    } finally {
      if (request === id) pending = undefined;
    }
  }

  function changeLevel(next: number, reason: string) {
    const previous = level;
    level = next;
    stableMs = 0;
    if (previous !== next) {
      const from = renderLevels[previous]!;
      const to = renderLevels[next]!;
      record(from.tier + ' ' + from.dpr + '× → ' + to.tier + ' ' + to.dpr + '× · ' + reason);
      resolutionPending = true;
    }
  }

  function resetTiming() {
    lastCallback = cadence = nextDraw = rendered = stableMs = 0;
    frameMs = submitMs = undefined;
    gpu?.reset();
    controller.reset(level);
  }

  function syncVisibility() {
    cancelAnimationFrame(frame);
    frame = 0;
    resetTiming();
    schedule();
  }

  function move(event: PointerEvent) {
    if (event.pointerType === 'touch' || reduced()) return;
    const rect = host.getBoundingClientRect();
    pointerX = ((event.clientX - rect.left) / rect.width - 0.5) * 0.75;
    pointerY = (0.5 - (event.clientY - rect.top) / rect.height) * 0.34;
  }
  function leave() { pointerX = pointerY = 0; }

  function schedule() {
    if (!frame && character && !disposed && !contextLost && visible && !document.hidden) {
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(now: number) {
    frame = 0;
    if (!character || !visible || document.hidden || disposed || contextLost) return;
    const state = timeline();
    const callbackInterval = now - lastCallback;
    if (lastCallback && callbackInterval >= 4 && callbackInterval < 45) {
      // A missed callback can only lower confidence in performance, not the inferred refresh rate.
      cadence = !cadence ? callbackInterval : cadence + Math.min(0, callbackInterval - cadence) * 0.24;
    }
    lastCallback = now;
    const target = 1_000 / renderLevels[level]!.fps;
    const budget = Math.max(Math.min(cadence, 1000 / 30), target);
    if (state.playing && now + 1 < nextDraw) {
      schedule();
      return;
    }
    nextDraw = !nextDraw || nextDraw < now - target ? now + target : Math.max(now + 1, nextDraw + target);
    const interval = rendered ? now - rendered : 0;
    const delta = Math.min(interval / 1_000, 0.08);
    rendered = now;
    const before = performance.now();
    // Resizing invalidates the canvas backing. Present the resized stage in this same draw.
    if (resolutionPending) {
      setResolution();
      resolutionPending = false;
    }
    character.pose(state.time);
    if (reduced()) {
      orbitX = orbitY = 0;
    } else if (state.playing) {
      const follow = 1 - Math.exp(-12 * Math.max(delta, 0.01));
      orbitX += (pointerX - orbitX) * follow;
      orbitY += (pointerY - orbitY) * follow;
    }
    camera.position.set(-3.35 + orbitX, 3.45 + orbitY, 12.3);
    camera.lookAt(pivot);
    const { inspect, discovery, confirm } = lightingAt(state.time);
    key.color.copy(warmKey).lerp(focusedKey, inspect * 0.44);
    key.intensity = 2.54 + inspect * 0.47;
    fill.color.copy(coolFill).lerp(answeredFill, discovery * 0.27 + confirm * 0.66);
    fill.intensity = 0.84 + discovery * 0.2 + confirm * 0.32;
    if (lens?.anchor && stage && inspect > 0) {
      camera.updateMatrixWorld();
      lens.anchor.getWorldPosition(lensPoint).project(camera);
      stage.style.setProperty('--lens-x', `${(hostLeft + (lensPoint.x * 0.5 + 0.5) * hostWidth).toFixed(1)}px`);
      stage.style.setProperty('--lens-y', `${(hostTop + (0.5 - lensPoint.y * 0.5) * hostHeight).toFixed(1)}px`);
    }
    if (state.playing) gpu?.start();
    renderer.render(scene, camera);
    const submit = performance.now() - before;
    gpu?.end();
    if (import.meta.env.DEV) {
      frames++;
      frameMs = interval || undefined;
      submitMs = submit;
    }

    if (awaitingPaint) {
      awaitingPaint = false;
      readyMs = performance.now() - started;
      onStatus('ready');
    }
    if (!state.playing) return;
    if (mode === 'auto' && !pending) {
      const adjustment = controller.sample({ interval, budget, submit, gpu: gpu?.read() });
      if (adjustment) {
        changeLevel(adjustment.level, adjustment.reason);
      } else if (interval > 0 && interval < 250) {
        const enoughHeadroom = interval < budget * 1.14 && Math.max(submit, gpu?.read() ?? 0) < budget * 0.48;
        stableMs = (level === 0 || enoughHeadroom) ? stableMs + interval : Math.max(0, stableMs - interval * 3);
      }
      if (!automaticReplacement && assetTier) {
        // A cache hit or a 304 has no useful throughput signal. Encoded transfers may be smaller than the GLB.
        const transferMs = (character.transferred ?? 0) > 1024 ? character.transferMs : Infinity;
        const next = chooseReplacement(assetTier, level, stableMs, transferMs, selection.canUpgradeAsset);
        if (next) {
          automaticReplacement = true;
          if (next !== 'ultra' || selectQuality(readCapabilities(renderer, context)).canUpgradeAsset) void loadTier(next);
        }
      }
    }
    schedule();
  }

  function lost(event: Event) {
    event.preventDefault();
    contextLost = true;
    request++;
    pending = undefined;
    assets.cancel();
    syncVisibility();
    record('WebGL context lost');
    onStatus('unavailable');
  }

  function restored() {
    contextLost = false;
    gpu = createGpuTiming(context);
    awaitingPaint = true;
    record('WebGL context restored');
    resize();
    if (!character) {
      onStatus('loading');
      void loadTier(mode === 'auto' ? selection.initial : mode, true);
    } else if (mode !== 'auto' && assetTier !== mode) {
      void loadTier(mode);
    }
  }

  function setQuality(next: QualityMode) {
    if (mode === next) return;
    mode = next;
    const tier = next === 'auto' ? assetTier ?? selection.initial : next;
    const targetLevel = tierLevel[tier];
    changeLevel(next === 'auto' ? Math.min(selection.ceiling, targetLevel) : targetLevel, 'lab selection');
    resetTiming();
    void loadTier(tier, next === 'auto');
    schedule();
  }

  const size = new ResizeObserver(resize);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    if (visible && firstRequest) {
      firstRequest = false;
      void loadTier(mode === 'auto' ? selection.initial : mode, true);
    }
    syncVisibility();
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    size.disconnect();
    visibility.disconnect();
    document.removeEventListener('visibilitychange', syncVisibility);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerleave', leave);
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    signal.removeEventListener('abort', dispose);
    gpu?.reset();
    assets.dispose();
    loader.close();
    disposeGeometry(scene);
    renderer.dispose();
    canvas.remove();
  }

  signal.addEventListener('abort', dispose, { once: true });
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  document.addEventListener('visibilitychange', syncVisibility);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerleave', leave);
  host.append(canvas);
  size.observe(host);
  visibility.observe(host);
  resize();

  return {
    refresh: syncVisibility,
    dispose,
    ...(import.meta.env.DEV ? {
      setQuality,
      diagnostics: (): QualityDiagnostic => ({
        mode, profile: renderLevels[level]!.tier, asset: assetTier, pending, dpr: renderer.getPixelRatio(),
        frameMs, submitMs, gpuMs: gpu?.read(), draws: renderer.info.render.calls, triangles: renderer.info.render.triangles,
        frames, transferBytes: character?.transferred, assetBytes: character?.bytes,
        transferMs: character?.transferMs, decodeMs: character?.decodeMs, readyMs, estimatedBytes,
        textureFormats: character?.textureFormats, clips: character?.clips, events: [...events],
        timeline: timeline().time, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      }),
    } : {}),
  };
}
