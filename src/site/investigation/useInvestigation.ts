import { useEffect, useRef, useState } from 'react';
import { advanceCycle, lightingAt, phaseAt, STILL_TIME } from './story';

export type Timeline = { time: number; playing: boolean };

export function useInvestigation(reduced: boolean, ready: boolean) {
  const [testPose] = useState(() => {
    if (!import.meta.env.DEV) return undefined;
    const value = new URLSearchParams(location.search).get('pose');
    if (value !== null && Number.isFinite(Number(value))) return advanceCycle(0, Math.max(0, Number(value)));
  });
  const timeline = useRef<Timeline>({ time: testPose ?? (reduced ? STILL_TIME : 0), playing: false });
  const section = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState(() => phaseAt(timeline.current.time));
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const playing = ready && visible && !paused && !reduced && testPose === undefined;

  useEffect(() => {
    const root = section.current;
    if (!root) return;
    let onscreen = false;
    const sync = () => setVisible(onscreen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      onscreen = entry?.isIntersecting ?? false;
      sync();
    });
    observer.observe(root);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    const current = timeline.current;
    const stage = section.current;
    if (!stage) return;
    const paint = () => {
      const { inspect, discovery, confirm, handoff } = lightingAt(current.time);
      stage.style.setProperty('--case-inspect', inspect.toFixed(3));
      stage.style.setProperty('--case-mark', Math.max(inspect, discovery * 0.7, confirm * 0.43).toFixed(3));
      stage.style.setProperty('--case-discover', discovery.toFixed(3));
      stage.style.setProperty('--case-confirm', confirm.toFixed(3));
      stage.style.setProperty('--case-handoff', handoff.toFixed(3));
    };
    current.playing = playing;
    if (reduced && testPose === undefined) {
      current.time = STILL_TIME;
      setPhase(phaseAt(current.time));
    }
    paint();
    if (!playing) return;
    let scheduled = 0;
    let previous = 0;
    let lastPhase = phaseAt(current.time);
    const tick = (now: number) => {
      const elapsed = previous ? Math.min((now - previous) / 1000, 0.09) : 0;
      previous = now;
      current.time = advanceCycle(current.time, elapsed);
      paint();
      const next = phaseAt(current.time);
      if (next !== lastPhase) {
        setPhase(next);
        lastPhase = next;
      }
      scheduled = requestAnimationFrame(tick);
    };
    scheduled = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(scheduled);
      current.playing = false;
    };
  }, [playing, reduced, testPose]);

  return { section, timeline, phase, playing, paused, toggle: () => setPaused((value) => !value) };
}
