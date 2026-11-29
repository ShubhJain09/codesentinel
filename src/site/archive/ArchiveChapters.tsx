import { ArrowRight, ArrowUpRight, CaretDown, Pause, Play } from '@phosphor-icons/react';
import { useInView } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Wordmark } from '../../components/brand';
import type { ScanResult } from '../../lib/scanner';
import { SAMPLE_PR, useReducedMotion } from '../../lib/store';
import { finding, findingHref, reportHref, rule } from '../investigation/story';
import { ReviewSample } from '../ReviewSample';
import { ArchiveFolder, ChangedArtwork, DecisionArtwork, LensArtwork, ReaderArtwork, SaferArtwork } from './ArchiveArtwork';

const features = [
  {
    kind: 'changed',
    title: 'Scan before merge',
    description: 'Check the lines added in a pull request for known risk patterns while the change is still in review.',
    Artwork: ChangedArtwork,
  },
  {
    kind: 'lens',
    title: 'Find the exact risk',
    description: 'Go to the flagged assignment and see why it matters.',
    href: findingHref,
    link: 'Open the finding',
    Artwork: LensArtwork,
  },
  {
    kind: 'safer',
    title: 'See a safer alternative',
    description: 'See how a safer expression changes what the browser does. Use the suggestion to guide your own edit.',
    Artwork: SaferArtwork,
  },
  {
    kind: 'decision',
    title: 'Keep the decision yours',
    description: 'Record a review decision with your reasoning and return to the evidence later.',
    href: reportHref,
    link: 'Explore the sample report',
    Artwork: DecisionArtwork,
  },
];

export function ArchiveChapters({ sampleResult, onReview, sample, sampleHeading }: {
  sampleResult: ScanResult | null;
  onReview: () => void;
  sample: RefObject<HTMLElement | null>;
  sampleHeading: RefObject<HTMLHeadingElement | null>;
}) {
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState(true);
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const reader = useRef<HTMLDivElement>(null);
  const readerVisible = useInView(reader, { amount: 'some' });
  const canAnimate = playing && pageVisible && !reduced;
  const outcome = sampleResult?.outcome;

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  return (
    <div className="archive-world" data-motion={reduced ? 'still' : playing ? 'playing' : 'paused'}>
      <section className="archive-reader" aria-label="Illustrative file inspection" id="inspection">
        <div ref={reader} className="archive-reader__stage" data-running={canAnimate && readerVisible}>
          <ReaderArtwork running={canAnimate && readerVisible} still={reduced} />
        </div>
        <div className="marketing-width archive-reader__caption">
          <p>Illustrative inspection of the sample pull request.</p>
          {!reduced && (
            <button className="archive-pause" type="button" onClick={() => setPlaying(!playing)}>
              {playing ? <Pause size={16} weight="fill" aria-hidden="true" /> : <Play size={16} weight="fill" aria-hidden="true" />}
              {playing ? 'Pause illustrations' : 'Play illustrations'}
            </button>
          )}
        </div>
      </section>

      <section className="marketing-width archive-features" id="evidence" aria-labelledby="evidence-title">
        <h2 className="archive-title" id="evidence-title">Built for developers.<br /><em>Before every merge.</em></h2>
        <div className="archive-features__grid">
          {features.map((feature) => <Feature key={feature.kind} {...feature} canAnimate={canAnimate} />)}
        </div>
        {finding && rule && (
          <details className="archive-source">
            <summary>Read the example in full <CaretDown size={16} aria-hidden="true" /></summary>
            <dl>
              <div><dt>Flagged assignment</dt><dd><code translate="no">{finding.evidence.trim()}</code></dd></div>
              <div><dt>Suggested replacement</dt><dd><code translate="no">{rule.safer.after}</code></dd></div>
            </dl>
            <p>Using <code translate="no">textContent</code> displays the bio as text, so the browser never interprets it as markup.</p>
            <Link className="archive-link" to={findingHref}>Open the finding <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </details>
        )}
      </section>

      <section className="archive-sample" id="demo" ref={sample} aria-labelledby="demo-h">
        <div className="marketing-width archive-sample__layout">
          <div className="archive-sample__intro">
            <h2 className="archive-title" id="demo-h" ref={sampleHeading} tabIndex={-1}>Try it <em>yourself.</em></h2>
            <p>Run the actual scanner on a sample pull request, then open the evidence and decide what to do next.</p>
            <ArchiveFolder compact />
          </div>
          <div className="archive-sample__tray">
            <div className="archive-sample__controls">
              <div className="archive-sample__fixture">
                <p className="archive-sample__repo" translate="no">{SAMPLE_PR.repo} / #{SAMPLE_PR.number}</p>
                <h3>{SAMPLE_PR.title}</h3>
                <button className="case-button case-button--primary archive-sample__run" type="button" onClick={onReview}>
                  <Play size={15} weight="fill" aria-hidden="true" /> {outcome ? 'Scan again' : 'Run sample scan'}
                </button>
              </div>
              <div role="status" className="archive-sample__status">{outcome && <ScanStatus outcome={outcome} />}</div>
            </div>
            {outcome && outcome.kind !== 'failed' && (
              <details className="archive-sample__details">
                <summary>Explore changed files and findings <CaretDown size={16} aria-hidden="true" /></summary>
                <ReviewSample findings={outcome.kind === 'findings' ? outcome.findings : []} />
              </details>
            )}
            <Link to={reportHref} className="archive-link">Open sample report <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      <Closing canAnimate={canAnimate} />
    </div>
  );
}

export function ArchiveFooter() {
  return (
    <footer className="marketing-footer" id="site-footer">
      <div className="marketing-width marketing-footer__inner">
        <Link className="marketing-footer__brand" to="/" aria-label="CodeSentinel home" translate="no"><Wordmark size={30} /></Link>
        <nav aria-label="Footer">
          <div><p>Explore</p><a href="#evidence">How it works</a><a href="#demo">Sample scan</a></div>
          <div><p>Product</p><Link to="/app/enter">Open workspace</Link><Link to={reportHref}>Sample report</Link><Link to="/specimen">Design system</Link></div>
        </nav>
      </div>
    </footer>
  );
}

function ScanStatus({ outcome }: { outcome: ScanResult['outcome'] }) {
  if (outcome.kind === 'findings') return <>{outcome.findings.length} findings across {SAMPLE_PR.files.length} files</>;
  if (outcome.kind === 'failed') return <>The sample scan could not be completed.</>;
  return <>No configured rule matched the sample changes.</>;
}

function Feature({ title, description, Artwork, kind, href, link, canAnimate }: (typeof features)[number] & { canAnimate: boolean }) {
  const art = useRef<HTMLDivElement>(null);
  const visible = useInView(art, { amount: 'some' });
  return (
    <article className="archive-feature">
      <div ref={art} data-running={canAnimate && visible} className={`archive-feature__scene archive-feature__scene--${kind}`}>
        <Artwork />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {href && <Link className="archive-link" to={href}>{link} <ArrowUpRight size={15} aria-hidden="true" /></Link>}
    </article>
  );
}

function Closing({ canAnimate }: { canAnimate: boolean }) {
  const art = useRef<HTMLDivElement>(null);
  const visible = useInView(art, { amount: 'some' });
  return (
    <section className="archive-closing" id="case-closed" aria-labelledby="closing-title">
      <div className="marketing-width archive-closing__layout">
        <div className="archive-closing__copy">
          <h2 className="archive-title" id="closing-title">Case closed?<br /><em>Not until you’ve checked the code.</em></h2>
          <div className="archive-closing__actions">
            <Link to="/app/enter" className="case-button case-button--primary">Open workspace <ArrowRight size={17} weight="bold" aria-hidden="true" /></Link>
            <a href="#demo" className="archive-link">Try the sample <ArrowUpRight size={17} aria-hidden="true" /></a>
          </div>
        </div>
        <div ref={art} className="archive-closing__illustration" data-running={canAnimate && visible}><ArchiveFolder /></div>
      </div>
    </section>
  );
}
