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

// Latest notes per key. Used when sessionStorage cannot be written, so notes survive leaving and returning while this page stays loaded.
const memoryNotes = new Map<string, PullNote[]>();

/** Notes kept for this browser tab, so they survive leaving the pull request and returning. */
export function readPullNotes(key: string): PullNote[] {
  const remembered = memoryNotes.get(key);
  if (remembered) return [...remembered];
  const notes = readStore()[key];
  return Array.isArray(notes)
    ? notes.filter((note): note is PullNote => !!note && typeof note.text === 'string' && typeof note.author === 'string')
    : [];
}

export function savePullNotes(key: string, notes: readonly PullNote[]) {
  memoryNotes.set(key, [...notes]);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ ...readStore(), [key]: notes }));
  } catch {
    // Storage is unavailable or full: the in-memory copy still holds the latest notes for this key.
  }
}
