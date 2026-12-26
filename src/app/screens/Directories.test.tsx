import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Repositories } from './Directories';

const repositories = [
  { name: 'alpha-service', description: 'Alpha', language: 'TypeScript', pulls: [], latest: undefined, outcome: 'unscanned', severity: {} },
  { name: 'beta-worker', description: 'Beta', language: 'Go', pulls: [], latest: undefined, outcome: 'unscanned', severity: {} },
];

vi.mock('../workspace/fixture', async importOriginal => ({
  ...(await importOriginal<typeof import('../workspace/fixture')>()),
  useFixtureWorkspace: () => ({ repositories }),
}));

describe('repository directory actions', () => {
  it('names each action with its repository while keeping the visible label', () => {
    const markup = renderToStaticMarkup(<MemoryRouter><Repositories /></MemoryRouter>);
    expect(markup).toContain('aria-label="Ask Detective for alpha-service"');
    expect(markup).toContain('aria-label="Open in Studio for beta-worker"');
    expect(markup).toContain('>Ask Detective</a>');
    expect(markup).toContain('>Open in Studio</a>');
  });
});
