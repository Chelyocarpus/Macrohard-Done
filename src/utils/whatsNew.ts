/** What the "What's new" dialog shows, and how it is worked out from the changelog. */
import { MAX_ENTRIES_SHOWN, entriesSince, parseChangelog, type ChangelogEntry } from './changelog.ts';
import { fetchServerChangelog, loadBundledChangelog } from './changelogSource.ts';

export type WhatsNewRequest =
  /** Just after an update: the newest release, with the version this device last showed in the subtitle */
  | { kind: 'update'; since: string }
  /** Opened from Settings > About: the release this app is on */
  | { kind: 'history' }
  /** Opened from the "New version available" message: the newest release, before reloading */
  | { kind: 'incoming' };

export type WhatsNewContent =
  | { status: 'ok'; entries: ChangelogEntry[]; hiddenCount: number }
  /** The changelog was read, and has nothing to say for this request */
  | { status: 'none' }
  /** The changelog could not be read (offline, not found, not a changelog) */
  | { status: 'failed' };

/**
 * Picks the release a request is about out of the changelog text. `current` is the running version. Only the newest
 * matching release is returned; `hiddenCount` says how many more matched, so the dialog can link to the full changelog.
 */
export function selectEntries(request: WhatsNewRequest, changelogText: string, current: string): WhatsNewContent {
  const all = parseChangelog(changelogText);
  if (all.length === 0) return { status: 'failed' };

  let chosen: ChangelogEntry[];
  if (request.kind === 'update') chosen = entriesSince(all, request.since, current);
  else if (request.kind === 'incoming') chosen = entriesSince(all, current);
  else chosen = entriesSince(all, '0.0.0', current);

  if (chosen.length === 0) return { status: 'none' };
  return { status: 'ok', entries: chosen.slice(0, MAX_ENTRIES_SHOWN), hiddenCount: Math.max(0, chosen.length - MAX_ENTRIES_SHOWN) };
}

/** The line under the dialog's title. `current` is the running version. */
export function whatsNewSubtitle(request: WhatsNewRequest, current: string): string {
  if (request.kind === 'update') return `You updated from version ${request.since} to ${current}`;
  if (request.kind === 'incoming') return `Coming in the update. You are on version ${current}.`;
  return `You are on version ${current}`;
}

/** The note under the shown release when more matched: "1 older version not shown." Empty when nothing is hidden. */
export function hiddenNote(hiddenCount: number): string {
  if (hiddenCount <= 0) return '';
  return `${hiddenCount} older version${hiddenCount === 1 ? '' : 's'} not shown.`;
}

export interface WhatsNewSources {
  bundled: () => Promise<string>;
  server: () => Promise<string | null>;
}

const realSources = (): WhatsNewSources => ({
  bundled: loadBundledChangelog,
  server: () => fetchServerChangelog(`${import.meta.env.BASE_URL}changelog.md`),
});

/** Reads the changelog from where the request needs it and picks the releases. Never throws: a problem is `failed`. */
export async function loadWhatsNew(request: WhatsNewRequest, current: string, sources: WhatsNewSources = realSources()): Promise<WhatsNewContent> {
  try {
    const text = request.kind === 'incoming' ? await sources.server() : await sources.bundled();
    return text === null ? { status: 'failed' } : selectEntries(request, text, current);
  } catch {
    return { status: 'failed' };
  }
}
