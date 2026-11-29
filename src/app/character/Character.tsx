import { Pause, Play } from 'lucide-react';
import { useEffect, useRef } from 'react';
import idle from '../../../design/final-v2.1/prototype/assets/detective-idle.png';
import inspect from '../../../design/final-v2.1/prototype/assets/detective-inspect.png';
import type { Activity, Surface } from './activity';
import type { mountCharacter } from './renderer';
import './character.css';

export function CharacterAvatar({className=''}: {className?:string}) {
  return <img src={inspect} className={`cs-character-avatar ${className}`} aria-hidden="true" alt="" decoding="async"/>;
}

export function CharacterMotionButton({paused,onToggle,controls}: {paused:boolean; onToggle:()=>void; controls:string}) {
  return <button type="button" className="cs-character-motion" aria-label={paused?'Resume character animation':'Pause character animation'}
    aria-controls={controls} onClick={onToggle}>{paused?<Play size={14} aria-hidden="true"/>:<Pause size={14} aria-hidden="true"/>}</button>;
}

export function Character({surface, activity='idle', reduced=false, paused=false, className='', angle=0, id}: {
  surface: Surface; activity?: Activity; reduced?: boolean; className?: string; angle?: number; id?: string; paused?: boolean;
}) {
  const host=useRef<HTMLDivElement>(null);
  const current=useRef(activity);
  const cameraAngle=useRef(angle);
  const isPaused=useRef(paused);
  const renderer=useRef<ReturnType<typeof mountCharacter>>(null);
  useEffect(()=>{
    current.current=activity;
    renderer.current?.setActivity(activity);
  },[activity]);
  useEffect(()=>{
    isPaused.current=paused;
    renderer.current?.setPaused(paused);
  },[paused]);
  useEffect(()=>{
    cameraAngle.current=angle;
    renderer.current?.setAngle(angle);
  },[angle]);

  useEffect(()=>{
    const node=host.current;
    if (!node) return;
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const data=matchMedia('(prefers-reduced-data: reduce)');
    const connection=(navigator as Navigator & {connection?:EventTarget & {saveData?:boolean}}).connection;
    let visible=false;
    let closed=false;
    let loading=false;
    let unavailable=false;
    const allowed=()=>!motion.matches&&!reduced&&!data.matches&&!connection?.saveData;
    const active=()=>visible&&document.visibilityState==='visible';
    function sync() {
      if (closed) return;
      if (!allowed()) {
        renderer.current?.dispose();
        renderer.current=null;
        return;
      }
      if (renderer.current) {
        renderer.current.activate(active());
        return;
      }
      if (!active()||loading||unavailable) return;
      loading=true;
      node!.dataset.character='loading';
      void import('./renderer').then(({mountCharacter})=>{
        if (closed||!allowed()||!active()) return;
        renderer.current=mountCharacter(node!,surface,current.current);
        renderer.current.setAngle(cameraAngle.current);
        renderer.current.setPaused(isPaused.current);
        renderer.current.activate(true);
      }).catch(()=>{
        if (closed) return;
        unavailable=true;
        node!.dataset.character='fallback';
      }).finally(()=>{
        loading=false;
        if (!renderer.current&&!closed) node!.dataset.character='fallback';
      });
    }

    const observer=new IntersectionObserver(([entry])=>{
      visible=Boolean(entry?.isIntersecting && entry.intersectionRatio>=.12);
      sync();
    },{threshold:.12});
    observer.observe(node);
    for (const query of [motion,data]) query.addEventListener('change',sync);
    connection?.addEventListener('change',sync);
    document.addEventListener('visibilitychange',sync);
    return ()=>{
      closed=true;
      observer.disconnect();
      for (const query of [motion,data]) query.removeEventListener('change',sync);
      connection?.removeEventListener('change',sync);
      document.removeEventListener('visibilitychange',sync);
      renderer.current?.dispose();
      renderer.current=null;
    };
  },[surface,reduced]);

  return <div ref={host} id={id} data-character-motion={paused?'paused':'running'} className={`cs-character ${className}`} data-character="fallback" data-character-surface={surface}
    data-character-activity={activity} role="img" aria-label="Code Detective fox">
    <span className="cs-character-fallback" aria-hidden="true" style={{backgroundImage:`url(${surface==='auth'||surface==='onboarding'?inspect:idle})`}}/>
  </div>;
}
