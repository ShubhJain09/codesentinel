import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GitHubIcon } from '../src/components/GitHubIcon';

describe('GitHubIcon', () => {
  it('preserves the legacy outline, currentColor and Lucide styling hooks', () => {
    const markup = renderToStaticMarkup(createElement(GitHubIcon, { size: 17, 'aria-hidden': true }));
    expect(markup).toContain('width="17" height="17" viewBox="0 0 24 24"');
    expect(markup).toContain('fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"');
    expect(markup).toContain('class="lucide lucide-github"');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"');
    expect(markup).toContain('d="M9 18c-4.51 2-5-2-7-2"');
  });

  it('retains custom sizing, styling and accessible SVG props', () => {
    const markup = renderToStaticMarkup(createElement(GitHubIcon, { size: 20, color: 'red', strokeWidth: 1.5, className: 'custom', role: 'img', 'aria-label': 'GitHub' }));
    expect(markup).toContain('width="20" height="20"');
    expect(markup).toContain('stroke="red" stroke-width="1.5"');
    expect(markup).toContain('class="lucide lucide-github custom"');
    expect(markup).toContain('role="img" aria-label="GitHub"');
  });
});
