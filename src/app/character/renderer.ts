import {
  AgXToneMapping, CanvasTexture, DirectionalLight, HemisphereLight, LoopOnce, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry,
  OrthographicCamera, Scene, SRGBColorSpace, WebGLRenderer,
} from 'three';
import type { AnimationAction } from 'three';
import { createAssetSlot } from '../../site/investigation/assetSlot';
import { createGpuTiming } from '../../site/investigation/gpuTiming';
import { chooseReplacement, createQualityController, renderLevels, selectQuality, tierLevel, type Tier } from '../../site/investigation/quality';
import type { Activity, Surface } from './activity';
import { createChoreography, type Playback } from './choreography';
import { workspaceLoader, type WorkspaceAsset } from './workspaceAsset';
type Frame = { height: number; target: number; x: number; y: number };
const framing: Record<Surface, Frame> = {
  auth: {height:4.84, target:2.40, x:-.95, y:.28},
  onboarding: {height:4.84, target:2.40, x:-.84, y:.28},
  overview: {height:3.79, target:2.82, x:-.45, y:.36},
  detective: {height:3.96, target:2.83, x:-2.75, y:.34},
  studio: {height:4.07, target:2.67, x:.94, y:.30},

};

type Renderer = { dispose: () => void; activate: (visible: boolean) => void; setActivity: (activity: Activity) => void; setPaused: (paused: boolean) => void; setAngle: (angle: number) => void };
let activeRenderer: Renderer | undefined;

export function mountCharacter(host: HTMLElement, surface: Surface, initialActivity: Activity): Renderer {
  // App routes and inline surfaces share the same lease. Release GPU resources before acquiring another.
  activeRenderer?.dispose();
  const instance = createRenderer(host, surface, initialActivity);
  activeRenderer = instance;
  return instance;
}

function createRenderer(host: HTMLElement, surface: Surface, initialActivity: Activity): Renderer {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('data-cs-character-canvas', 'true');
  const compact=()=>host.clientHeight<120;
  const gl = canvas.getContext('webgl2', {alpha:true, antialias:true, powerPreference:'default'});
  if (!gl) throw new Error('WebGL2 is unavailable.');
  const context=gl;
  const renderer = new WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new Scene();
  const camera = new OrthographicCamera(-2,2,2,-2,.1,40);
  const shadow=surface==='auth'||surface==='onboarding'?contactShadow():undefined;
  if(shadow) scene.add(shadow);
  const key = new DirectionalLight(0xffddbc, 2.54);
  key.position.set(-4.1,5,4.9);
  const fill = new DirectionalLight(0xc6d6dc,.84);
  fill.position.set(4.7,2.6,3);
  const rim = new DirectionalLight(0xb6d1e0,1.82);
  rim.position.set(2.3,4.6,-3.3);
  scene.add(new HemisphereLight(0xe5eef2,0x33414c,1.03),key,fill,rim);

  const device = navigator as Navigator & {deviceMemory?: number; connection?: {saveData?: boolean; effectiveType?: string; downlink?: number}};
  const selection = selectQuality({
    textureLimit: renderer.capabilities.maxTextureSize,
    renderbufferLimit: context.getParameter(context.MAX_RENDERBUFFER_SIZE) as number,
    compressedTextures: ['WEBGL_compressed_texture_astc','EXT_texture_compression_bptc','WEBGL_compressed_texture_etc','WEBGL_compressed_texture_s3tc']
      .some(name=>renderer.extensions.has(name)),
    memory: device.deviceMemory,
    saveData: device.connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches,
    network: device.connection?.effectiveType,
    downlink: device.connection?.downlink,
  });
  const roomForUltra=()=>host.clientHeight>=158 && host.clientWidth>=136 && devicePixelRatio>=1.5;
  let tier: Tier = selection.canUpgradeAsset && roomForUltra()?'ultra':selection.initial;
  let level: number = tierLevel[tier];
  const quality = createQualityController(level,selection.ceiling);
  let gpu = createGpuTiming(context);
  const loader = workspaceLoader(renderer);
  let character: WorkspaceAsset | undefined;
  let optics: {material: MeshPhysicalMaterial; transmission:number; opacity:number; transparent:boolean; depthWrite:boolean}[] = [];
  const choreography=createChoreography(surface,initialActivity);
  let requested=initialActivity;
  let paused=false;
  let action: AnimationAction|undefined;
  let fade: {from:number; others:Map<AnimationAction,number>; started:number; duration:number}|undefined;
  let angle=0;
  let active = false;
  let lost = false;
  let disposed = false;
  let frame = 0;
  let lastFrame = 0;
  let sizeChanged = true;
  let pending = false;
  let requestEpoch=0;
  let shapeChanged = true;
  let lodUsed = false;
  let stableMs = 0;
  let previousFrame = 0;

  const progress=()=>action?Math.min(1,action.time/action.getClip().duration):0;

  function animate(playback:Playback, position=playback.progress, duration=.32) {
    if (!character) return;
    const {cue,rate,ambient}=playback;
    const clip=character.clips.get(cue.clip);
    if (!clip) throw new Error('Missing workspace character clip: '+cue.clip);
    const incoming=character.mixer.clipAction(clip);
    const others=new Map<AnimationAction,number>();
    for (const outgoing of [...(fade?.others.keys()??[]),...(action?[action]:[])]) {
      others.set(outgoing,outgoing.getEffectiveWeight());
    }
    const canBlend=duration>0&&others.size>0;
    const from=canBlend?others.get(incoming)??0:1;
    others.delete(incoming);
    incoming.reset().setEffectiveWeight(from).setEffectiveTimeScale(rate*(compact()?.85:1));
    incoming.setLoop(LoopOnce,1);
    incoming.clampWhenFinished=true;
    incoming.time=clip.duration*position;
    incoming.play();
    fade=canBlend?{from,others,started:character.mixer.time,duration}:undefined;
    character.mixer.update(0);
    action=incoming;
    host.dataset.characterClip=cue.clip;
    host.dataset.characterAmbient=String(ambient);
    host.dataset.characterCycle=String(choreography.cycle);
    shapeChanged=true;
  }

  function updateActivity() {
    const playback=choreography.interrupt(requested,progress());
    if (playback) animate(playback);
  }

  function tick(seconds:number) {
    if (!character||!action) return;
    if (fade) {
      const elapsed=character.mixer.time+seconds-fade.started;
      const fraction=Math.min(1,elapsed/fade.duration);
      const mix=fraction*fraction*(3-2*fraction);
      action.setEffectiveWeight(fade.from+(1-fade.from)*mix);
      for (const [outgoing,weight] of fade.others) {
        if (fraction===1) outgoing.stop();
        else outgoing.setEffectiveWeight(weight*(1-mix));
      }
      if (fraction===1) fade=undefined;
    }
    character.mixer.update(seconds);
    if (action.paused) {
      const next=choreography.complete();
      if (next) animate(next,next.progress,.42);
    }
  }

  function fit() {
    const width=host.clientWidth;
    const height=host.clientHeight;
    if (!width||!height) return false;
    const view=framing[surface];
    const close=surface==='studio'&&compact();
    const target=close?3.48:view.target;
    const vertical=Math.max(close?2.40:view.height,2.83*height/width);
    const horizontal=vertical*width/height;
    camera.left=-horizontal/2;
    camera.right=horizontal/2;
    camera.top=vertical/2;
    camera.bottom=-vertical/2;
    camera.position.set(view.x+angle,target+view.y,11.5);
    camera.lookAt(-.02,target,.12);
    camera.updateProjectionMatrix();
    const settings=renderLevels[level]!;
    const dpr=Math.min(devicePixelRatio||1,width<130?settings.mobileDpr:settings.dpr,Math.sqrt(settings.pixels/(width*height)));
    if (canvas.width!==Math.floor(width*dpr) || canvas.height!==Math.floor(height*dpr) || renderer.getPixelRatio()!==dpr) {
      renderer.setDrawingBufferSize(width,height,dpr);
    }
    renderer.transmissionResolutionScale=Math.max(.25,settings.lens);
    const useGlass=tier!=='efficient' && settings.lens>0;
    for (const {material,transmission,opacity,transparent,depthWrite} of optics) {
      const next=useGlass?transmission:0;
      if (material.transmission===next) continue;
      material.transmission=next;
      material.opacity=useGlass?opacity:.19;
      material.transparent=useGlass?transparent:true;
      material.depthWrite=useGlass?depthWrite:false;
      material.needsUpdate=true;
    }
    sizeChanged=false;
    return true;
  }

  const assets = createAssetSlot(loader.load, (next, nextTier) => {
    const position=action?progress():choreography.current.progress;
    action=undefined;
    fade=undefined;
    character=next;
    tier=nextTier;
    optics=[];
    next.root.traverse(node=>{
      if (node.name.startsWith('Notebook_')) node.visible=false;
      if (node.name.startsWith('Magnifying_glass_')) node.visible=surface==='detective';
      if (node.name==='Workspace_Tablet') node.visible=surface==='overview'||surface==='studio';
      if (node instanceof Mesh && /magnifier.*convex.*lens/i.test(node.name) && node.material instanceof MeshPhysicalMaterial) {
        const material=node.material;
        optics.push({material,transmission:material.transmission,opacity:material.opacity,transparent:material.transparent,depthWrite:material.depthWrite});
      }
    });
    scene.add(next.root);
    animate(choreography.current,position,0);
    host.dataset.characterTier=tier;
    sizeChanged=true;
    schedule();
  }, asset=>asset.dispose());

  async function request(next: Tier, initial: boolean) {
    const epoch=++requestEpoch;
    pending=true;
    try {
      await assets.request(next);
    } catch {
      if (epoch===requestEpoch && !disposed && initial && active) {
        if (next!=='efficient') {
          tier='efficient';
          level=tierLevel.efficient;
          quality.reset(level);
          await request('efficient',true);
        } else {
          result.dispose();
        }
      }
    } finally {
      if(epoch===requestEpoch) pending=false;
    }
  }

  function schedule() {
    if (active && character && !disposed && !lost && !frame) frame=requestAnimationFrame(draw);
  }

  function draw(now: number) {
    frame=0;
    if (!active || disposed || lost || !character) return;
    const frameBudget=1000/(compact()?30:renderLevels[level]!.fps);
    if (lastFrame && now-lastFrame < frameBudget-2) {schedule();return;}
    const sizeUpdate=sizeChanged;
    if (sizeUpdate && !fit()) return;
    const step=lastFrame?Math.min(now-lastFrame,100):0;
    lastFrame=now;
    const poseChanged=!paused&&Boolean(action?.isRunning()||fade);
    if (poseChanged) tick(step/1000);
    if (poseChanged || sizeUpdate || shapeChanged) {
      shapeChanged=false;
      const start=performance.now();
      gpu?.start();
      renderer.render(scene,camera);
      gpu?.end();
      const submit=performance.now()-start;
      if(host.dataset.character!=='ready') host.dataset.character='ready';
      const interval=previousFrame?now-previousFrame:0;
      previousFrame=now;
      const change=quality.sample({interval,budget:frameBudget,submit,gpu:gpu?.read()});
      if (change) {
        level=change.level;
        sizeChanged=true;
        stableMs=0;
      } else if (interval < 200) stableMs+=interval;
      const promote=roomForUltra()&&selection.canUpgradeAsset;
      if (!lodUsed && !pending) {
        const next=chooseReplacement(tier,level,stableMs,character.transferred?character.transferMs:0,promote);
        if (next) {lodUsed=true;void request(next,false);}
      }
    }
    // Held poses need one render. An activity, resize or visibility change wakes the presenter.
    if (import.meta.env.DEV && action) host.dataset.characterTime=action.time.toFixed(3);
    if ((!paused&&(action?.isRunning()||fade))||sizeChanged||shapeChanged) schedule();
    else lastFrame=previousFrame=0;
  }

  function onLost(event: Event) {
    event.preventDefault();
    lost=true;
    cancelAnimationFrame(frame);
    frame=0;
    gpu?.reset();
    host.dataset.character='fallback';
  }

  function onRestored() {
    lost=false;
    gpu=createGpuTiming(context);
    sizeChanged=true;
    lastFrame=0;
    previousFrame=0;
    quality.reset(level);
    schedule();
  }

  const observer=new ResizeObserver(()=>{
    sizeChanged=true;
    schedule();
  });
  observer.observe(host);
  canvas.addEventListener('webglcontextlost',onLost);
  canvas.addEventListener('webglcontextrestored',onRestored);
  host.append(canvas);

  const result: Renderer = {
    activate(visible) {
      if (disposed || active===visible) return;
      active=visible;
      host.dataset.characterActive=String(active);
      if (!active) {
        cancelAnimationFrame(frame);
        frame=0;
        assets.cancel();
        requestEpoch++;
        pending=false;
        return;
      }
      lastFrame=0;
      previousFrame=0;
      stableMs=0;
      quality.reset(level);
      if (character) schedule();
      else if (!pending) void request(tier,true);
    },
    setActivity(next) {
      requested=next;
      if (!paused) updateActivity();
      schedule();
    },
    setPaused(next) {
      if (paused===next) return;
      paused=next;
      lastFrame=previousFrame=0;
      if (!paused) updateActivity();
      schedule();
    },
    setAngle(next) {
      if (angle===next) return;
      angle=next;
      sizeChanged=true;
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      if (activeRenderer===result) activeRenderer=undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost',onLost);
      canvas.removeEventListener('webglcontextrestored',onRestored);
      gpu?.reset();
      assets.dispose();
      loader.close();
      if(shadow) {
        shadow.geometry.dispose();
        shadow.material.map?.dispose();
        shadow.material.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      delete host.dataset.characterActive;
      delete host.dataset.characterTier;
      delete host.dataset.characterClip;
      delete host.dataset.characterAmbient;
      delete host.dataset.characterCycle;
      delete host.dataset.characterTime;
      host.dataset.character='fallback';
    },
  };
  return result;
}

function contactShadow() {
  const texture=document.createElement('canvas');
  texture.width=texture.height=64;
  const paint=texture.getContext('2d');
  if(!paint) return;
  const falloff=paint.createRadialGradient(32,32,1,32,32,31);
  falloff.addColorStop(0,'rgba(0,0,0,.5)');
  falloff.addColorStop(.45,'rgba(0,0,0,.32)');
  falloff.addColorStop(1,'rgba(0,0,0,0)');
  paint.fillStyle=falloff;
  paint.fillRect(0,0,64,64);
  const material=new MeshBasicMaterial({map:new CanvasTexture(texture),transparent:true,depthWrite:false,toneMapped:false});
  const floor=new Mesh(new PlaneGeometry(2.25,1.6),material);
  floor.rotation.x=-Math.PI/2;
  floor.position.set(0,.012,.32);
  return floor;
}
