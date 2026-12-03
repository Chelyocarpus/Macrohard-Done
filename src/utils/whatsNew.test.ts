import { describe, expect, it, vi } from 'vitest';
import { MAX_ENTRIES_SHOWN } from './changelog.ts';
import { loadWhatsNew, selectEntries } from './whatsNew.ts';

const entry = (version: string, line = '- change') => `## [${version}] - 2026-12-01\n\n${line}\n`;
const LOG = ['# Changelog', entry('0.3.0'), entry('0.2.9'), entry('0.2.8'), entry('0.2.7')].join('\n');
const versions = (content: ReturnType<typeof selectEntries>) => (content.status === 'ok' ? content.entries.map((e) => e.version) : []);

describe('selectEntries', () => {
  it('after an update: the releases since the last one seen, up to the running one', () => {
    expect(versions(selectEntries({ kind: 'update', since: '0.2.7' }, LOG, '0.2.9'))).toEqual(['0.2.9', '0.2.8']);
  });

  it('before reloading: the releases newer than the running one', () => {
    expect(versions(selectEntries({ kind: 'incoming' }, LOG, '0.2.8'))).toEqual(['0.3.0', '0.2.9']);
  });

  it('from About: the latest releases up to the running one', () => {
    expect(versions(selectEntries({ kind: 'history' }, LOG, '0.2.8'))).toEqual(['0.2.8', '0.2.7']);
  });

  it('says there is nothing when no release fits (an update with no new text)', () => {
    expect(selectEntries({ kind: 'incoming' }, LOG, '0.3.0')).toEqual({ status: 'none' });
    expect(selectEntries({ kind: 'update', since: '0.3.0' }, LOG, '0.3.0')).toEqual({ status: 'none' });
  });

  it('says the notes could not be read when the text has no releases at all (an error page)', () => {
    expect(selectEntries({ kind: 'incoming' }, '<html>Not found</html>', '0.2.8')).toEqual({ status: 'failed' });
    expect(selectEntries({ kind: 'history' }, '', '0.2.8')).toEqual({ status: 'failed' });
  });

  it('shows at most MAX_ENTRIES_SHOWN releases and counts the rest, so the result is marked incomplete', () => {
    const many = Array.from({ length: MAX_ENTRIES_SHOWN + 3 }, (_, i) => entry(`1.0.${i + 1}`)).join('\n');
    const content = selectEntries({ kind: 'history' }, many, '1.0.99');
    expect(content.status).toBe('ok');
    if (content.status !== 'ok') return;
    expect(content.entries).toHaveLength(MAX_ENTRIES_SHOWN);
    expect(content.hiddenCount).toBe(3);
    expect(content.entries[0].version).toBe(`1.0.${MAX_ENTRIES_SHOWN + 3}`); // the newest are the ones kept
  });
});

describe('loadWhatsNew', () => {
  const sources = () => ({ bundled: vi.fn(async () => LOG), server: vi.fn(async () => LOG) });

  it('reads this build\'s changelog for an update and for About, and the server\'s for the incoming update', async () => {
    const s = sources();
    await loadWhatsNew({ kind: 'update', since: '0.2.7' }, '0.2.9', s);
    await loadWhatsNew({ kind: 'history' }, '0.2.9', s);
    expect(s.bundled).toHaveBeenCalledTimes(2);
    expect(s.server).not.toHaveBeenCalled();
    await loadWhatsNew({ kind: 'incoming' }, '0.2.9', s);
    expect(s.server).toHaveBeenCalledTimes(1);
  });

  it('is failed (never a thrown error) when the server answer is unknown or a source throws', async () => {
    expect(await loadWhatsNew({ kind: 'incoming' }, '0.2.8', { bundled: async () => LOG, server: async () => null })).toEqual({ status: 'failed' });
    expect(await loadWhatsNew({ kind: 'history' }, '0.2.8', { bundled: async () => { throw new Error('chunk failed to load'); }, server: async () => LOG })).toEqual({ status: 'failed' });
  });
});
