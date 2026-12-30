export type PullNote = { text: string; author: string };

const storageKey = 'codesentinel.frontend.pull-notes.v1';

export function pullNotesKey(workspace: string, repository: string, pullNumber: number) {
  return `${workspace}\u0000${repository}#${pullNumber}`;
}

function readStore(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Notes kept for this browser tab, so they survive leaving the pull request and returning. */
export function readPullNotes(key: string): PullNote[] {
  const notes = readStore()[key];
  return Array.isArray(notes)
    ? notes.filter((note): note is PullNote => !!note && typeof note.text === 'string' && typeof note.author === 'string')
    : [];
}

export function savePullNotes(key: string, notes: readonly PullNote[]) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ ...readStore(), [key]: notes }));
  } catch {
    // Storage is unavailable: the notes remain in component state for this visit.
  }
}
