import { ArrowDown, ArrowUpRight, BracketsCurly, Crosshair, Pause, Play } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useReducedMotion } from '../../lib/store';
import { finding, findingHref, phaseLabels } from './story';
import { useInvestigation } from './useInvestigation';
import type { Timeline } from './useInvestigation';
import '../../styles/investigation.css';

type DetectiveHandle = Awaited<ReturnType<typeof import('./detective').createDetective>>;
type DetectiveStatus = 'loading' | 'ready' | 'unavailable';
const QualityLab = import.meta.env.DEV
  ? lazy(() => import('./QualityLab').then(({ QualityLab }) => ({ default: QualityLab })))
  : null;

function Detective({ timeline, playing, reduced, status, onStatus }: {
  timeline: RefObject<Timeline>;
  playing: boolean;
  reduced: boolean;
  status: DetectiveStatus;
  onStatus: (status: DetectiveStatus) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<DetectiveHandle>(null);
  const [lab, setLab] = useState<DetectiveHandle | null>(null);
  const reducedRef = useRef(reduced);

  useEffect(() => {
    reducedRef.current = reduced;
    viewer.current?.refresh();
  }, [reduced, playing]);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    const abort = new AbortController();
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void import('./detective')
        .then(({ createDetective }) => {
          if (abort.signal.aborted) return;
          return createDetective(target, () => timeline.current, () => reducedRef.current, abort.signal, onStatus);
        })
        .then((instance) => {
          if (!instance || abort.signal.aborted) return;
          viewer.current = instance;
          if (import.meta.env.DEV) setLab(instance);
        })
        .catch(() => {
          if (!abort.signal.aborted) onStatus('unavailable');
        });
    }, { rootMargin: '180px' });
    observer.observe(target);
    return () => {
      observer.disconnect();
      abort.abort();
      viewer.current = null;
    };
  }, [timeline, onStatus]);

  return (
    <div className="case-character" data-character={status}>
      <div className="case-character__canvas" ref={host} aria-hidden="true" />
      {QualityLab && lab?.setQuality && lab.diagnostics && (
        <Suspense fallback={null}><QualityLab setQuality={lab.setQuality} diagnostics={lab.diagnostics} /></Suspense>
      )}
      {status !== 'ready' && (
        <div className="case-character__waiting">
          <Crosshair size={35} weight="light" aria-hidden="true" />
          <p>{status === 'loading' ? 'Loading the Code Detective…' : '3D preview unavailable. Explore the evidence below.'}</p>
        </div>
      )}
    </div>
  );
}

const line = finding?.evidence.trim() ?? '';
const match = line.indexOf('innerHTML');

function SourcePanel() {
  return (
    <figure className="hero-specimen hero-specimen--source" aria-labelledby="source-specimen">
      <figcaption id="source-specimen">
        <BracketsCurly size={18} aria-hidden="true" />
        <span>profile.js</span>
        {finding && <span className="hero-specimen__line mono">L{finding.line}</span>}
      </figcaption>
      <div className="hero-specimen__code" translate="no">
        <code><span className="hero-code-key">function</span> renderProfile(…) {'{'}</code>
        <code>
          {match >= 0
            ? <>{line.slice(0, match)}<mark>{line.slice(match, match + 'innerHTML'.length)}</mark>{line.slice(match + 'innerHTML'.length)}</>
            : line}
        </code>
        <code>{'}'}</code>
      </div>
    </figure>
  );
}

function ResultPanel({ phase }: { phase: keyof typeof phaseLabels }) {
  const showSuggestion = phase === 'suggestion';
  const showFinding = phase === 'finding' || showSuggestion;
  return (
    <section className="hero-specimen hero-specimen--result" aria-labelledby="root-cause-title">
      <h3 id="root-cause-title"><Crosshair size={18} aria-hidden="true" /> {showFinding ? 'Root cause' : 'Investigation'}</h3>
      <p className="hero-result__title">
        <span className={showFinding ? undefined : 'hero-result__reserved'} aria-hidden={!showFinding}>Profile bio rendered as HTML</span>
        {!showFinding && <span className="hero-result__pending">{phase === 'investigating' ? 'Following the source line' : 'Reading the change'}</span>}
      </p>
      <div className="hero-result__suggestion">
        <span>{showSuggestion ? 'Suggested fix' : 'Evidence'}</span>
        <code translate="no">{showSuggestion ? <>Use <strong>textContent</strong></> : showFinding ? 'Finding confirmed' : 'Inspecting the diff'}</code>
      </div>
      <Link to={findingHref} className="hero-result__link">View evidence <ArrowUpRight size={14} aria-hidden="true" /></Link>
    </section>
  );
}

export function InvestigationHero({ scanSample }: { scanSample: () => void }) {
  const reduced = useReducedMotion();
  const [status, setStatus] = useState<DetectiveStatus>('loading');
  const { section, timeline, phase, playing, paused, toggle } = useInvestigation(reduced, status !== 'loading');

  return (
    <section className="case-hero" id="hero" aria-labelledby="hero-h">
      <motion.div className="case-intro"
        initial={reduced ? false : { opacity: 0.72, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.65, ease: [0.2, 0.7, 0.22, 1] }}>
        <h1 id="hero-h">Catch the <em>risk</em> before merge.</h1>
        <p className="case-intro__lead">See what a pull request puts at risk. Follow the evidence to the exact line and decide what to fix.</p>
        <div className="case-intro__actions">
          <button type="button" className="case-button case-button--primary" onClick={scanSample}>
            Scan a sample PR <ArrowDown size={17} weight="bold" aria-hidden="true" />
          </button>
          <Link to="/app/enter" className="case-button case-button--secondary">
            Open workspace <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </motion.div>

      <section className="case-stage" id="investigation" ref={section} aria-labelledby="case-stage-title" data-phase={phase} data-playing={playing}>
        <h2 id="case-stage-title" className="visually-hidden">Illustrated sample investigation</h2>
        <div className="case-stage__rail" aria-hidden="true" />
        <div className="case-stage__beam" aria-hidden="true" />
        <div className="case-stage__reply" aria-hidden="true" />
        <div className="case-center">
          <Detective timeline={timeline} playing={playing} reduced={reduced} status={status} onStatus={setStatus} />
        </div>
        <div className="case-caption">
          <span className="case-caption__status"><i aria-hidden="true" /> {phaseLabels[phase]}</span>
          <span className="case-caption__origin">Illustrated sample scan</span>
          {!reduced && (
            <button type="button" onClick={toggle} className="case-pause">
              {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              {paused ? 'Resume animation' : 'Pause animation'}
            </button>
          )}
        </div>
        <SourcePanel />
        <ResultPanel phase={phase} />
      </section>
    </section>
  );
}
