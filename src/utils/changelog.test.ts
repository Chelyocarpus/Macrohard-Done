import { describe, expect, it } from 'vitest';
import changelogText from '../../CHANGELOG.md?raw';
import { compareVersions, entriesSince, entryDate, isVersion, parseChangelog } from './changelog.ts';

const SAMPLE = [
  '# Changelog',
  '',
  'Intro text that belongs to no release.',
  '',
  '## [0.3.0] - 2026-12-10',
  '',
  '### Added',
  '- Newest thing',
  '',
  '## [0.2.9] - 2026-12-05',
  '',
  '### Fixed',
  '- Middle thing',
  '',
  '## [0.2.8] - 2026-12-03',
  '',
  '- Oldest thing',
  '',
].join('\n');

describe('isVersion and compareVersions', () => {
  it('accepts only plain x.y.z versions', () => {
    for (const ok of ['0.0.0', '0.2.8', '10.20.30']) expect(isVersion(ok)).toBe(true);
    for (const bad of ['', '1.2', '1.2.3.4', 'v1.2.3', '1.2.3-beta', '1.2.x', '1234567.0.0', null, undefined, 5]) expect(isVersion(bad)).toBe(false);
  });

  it('compares numbers, not text (0.10.0 is newer than 0.9.0)', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('0.2.8', '0.2.8')).toBe(0);
    expect(compareVersions('0.2.8', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('0.2.10', '0.2.9')).toBeGreaterThan(0);
  });
});

describe('parseChangelog', () => {
  it('reads each release with its date and text, in file order, and drops the intro', () => {
    const entries = parseChangelog(SAMPLE);
    expect(entries.map((e) => [e.version, e.date])).toEqual([['0.3.0', '2026-12-10'], ['0.2.9', '2026-12-05'], ['0.2.8', '2026-12-03']]);
    expect(entries[0].body).toBe('### Added\n- Newest thing');
    expect(entries[2].body).toBe('- Oldest thing');
  });

  it('copes with Windows line endings', () => {
    const entries = parseChangelog(SAMPLE.replace(/\n/g, '\r\n'));
    expect(entries).toHaveLength(3);
    expect(entries[1].body).toBe('### Fixed\n- Middle thing');
  });

  it('gives an empty list for text that is not a changelog (an error page, an empty file)', () => {
    expect(parseChangelog('')).toEqual([]);
    expect(parseChangelog('<!doctype html><html><body>Not found</body></html>')).toEqual([]);
  });

  it('does not mistake a heading inside a code block for a release, and ends a release at another ## heading', () => {
    const text = '## [1.0.0] - 2026-01-01\n\n```\n## [9.9.9] - 2030-01-01\n```\n\n## Links\n\nstuff';
    const entries = parseChangelog(text);
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe('1.0.0');
    expect(entries[0].body).not.toContain('stuff');
  });

  it('closes a blank line between two bullets, but keeps the gap between a paragraph and a list', () => {
    const text = '## [1.0.0] - 2026-01-01\n\nIntro line.\n\n- a\n\n- b\n  more of b\n\n- c\n\n### Fixed\n- d\n\n- e';
    expect(parseChangelog(text)[0].body).toBe('Intro line.\n\n- a\n- b\n  more of b\n\n- c\n\n### Fixed\n- d\n- e');
  });

  it('ignores headings that are not exactly a version and a date', () => {
    expect(parseChangelog('## [Unreleased]\n- x\n## [1.2] - 2026-01-01\n- y')).toEqual([]);
  });
});

describe('entriesSince', () => {
  const entries = parseChangelog(SAMPLE);

  it('gives the releases after one version, newest first, without that version', () => {
    expect(entriesSince(entries, '0.2.8').map((e) => e.version)).toEqual(['0.3.0', '0.2.9']);
  });

  it('stops at the running version when one is given', () => {
    expect(entriesSince(entries, '0.2.8', '0.2.9').map((e) => e.version)).toEqual(['0.2.9']);
  });

  it('gives nothing when the person is already on the newest, or ahead of it', () => {
    expect(entriesSince(entries, '0.3.0')).toEqual([]);
    expect(entriesSince(entries, '9.0.0')).toEqual([]);
  });

  it('leaves out a release with no text', () => {
    expect(entriesSince(parseChangelog('## [1.0.1] - 2026-01-02\n\n## [1.0.0] - 2026-01-01\n- a'), '0.0.0').map((e) => e.version)).toEqual(['1.0.0']);
  });
});

describe('entryDate', () => {
  it('is the local calendar day written in the changelog', () => {
    const date = entryDate({ version: '0.2.8', date: '2026-12-03', body: 'x' });
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 11, 3]);
  });
});

describe('the real CHANGELOG.md', () => {
  const entries = parseChangelog(changelogText);

  it('has releases, each with text, a valid date and a version older than the one before it', () => {
    expect(entries.length).toBeGreaterThan(3);
    for (const entry of entries) {
      expect(entry.body.length).toBeGreaterThan(0);
      expect(Number.isNaN(entryDate(entry).getTime())).toBe(false);
    }
    for (let i = 1; i < entries.length; i++) {
      expect(compareVersions(entries[i - 1].version, entries[i].version)).toBeGreaterThan(0);
    }
  });

  it('comes out of the parser with no blank line between two bullets, which would turn the list into paragraphs in the What\'s new window', () => {
    for (const entry of entries) {
      expect(entry.body, `version ${entry.version}`).not.toMatch(/^- .*\n\n- /m);
    }
  });
});
