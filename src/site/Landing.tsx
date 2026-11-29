import { ArrowUpRight } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wordmark } from '../components/brand';
import { scanPullRequest } from '../lib/scanner';
import type { ScanResult } from '../lib/scanner';
import { SAMPLE_PR, useReducedMotion, useTheme } from '../lib/store';
import { InvestigationHero } from './investigation/InvestigationHero';
import { ArchiveChapters, ArchiveFooter } from './archive/ArchiveChapters';
import '../styles/marketing.css';

export function Landing() {
  useTheme();
  const reduced = useReducedMotion();
  const [sampleResult, setSampleResult] = useState<ScanResult | null>(null);
  const sample = useRef<HTMLElement>(null);
  const sampleHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const previous = document.title;
    const existingTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const theme = existingTheme ?? document.createElement('meta');
    const previousTheme = theme.content;
    document.title = 'CodeSentinel | Pre-merge security review';
    theme.name = 'theme-color';
    theme.content = '#0d1114';
    if (!existingTheme) document.head.append(theme);
    return () => {
      document.title = previous;
      if (existingTheme) theme.content = previousTheme;
      else theme.remove();
    };
  }, []);

  const runSample = () => setSampleResult(scanPullRequest(SAMPLE_PR));

  const scanSample = () => {
    runSample();
    sampleHeading.current?.focus({ preventScroll: true });
    sample.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="site marketing-home">
      <a href="#hero" className="skip-link">Skip to content</a>
      <header className="case-nav">
        <div className="case-nav__inner">
          <Link to="/" className="case-nav__brand" aria-label="CodeSentinel home" translate="no"><Wordmark size={29} /></Link>
          <nav className="case-nav__links" aria-label="Site">
            <a href="#evidence">How it works</a>
            <a href="#demo">Sample scan</a>
          </nav>
          <Link to="/app/enter" className="case-nav__workspace">Open workspace <ArrowUpRight size={15} weight="bold" aria-hidden="true" /></Link>
        </div>
      </header>

      <main>
        <InvestigationHero scanSample={scanSample} />
        <ArchiveChapters sampleResult={sampleResult} onReview={runSample} sample={sample} sampleHeading={sampleHeading} />
      </main>
      <ArchiveFooter />
    </div>
  );
}
