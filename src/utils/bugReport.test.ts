import { describe, expect, it } from 'vitest';
import {
  REPORT_LIMITS,
  buildContent,
  buildDetails,
  buildReport,
  checkText,
  cleanLine,
  cleanText,
  describeBrowser,
  describeReport,
  githubIssueUrl,
  issueTitle,
  scrubError,
  type ReportEnvironment,
} from './bugReport.ts';
// The Worker's own reader and limits: the app's reports must pass through it unchanged
import { DETAIL_KEYS, LIMITS, cleanLine as workerCleanLine, cleanText as workerCleanText, makeTitle as workerMakeTitle, parseReport } from '../../worker/src/report.ts';

const ID = '3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';
const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const environment: ReportEnvironment = {
  appVersion: '0.2.8',
  view: 'list',
  userAgent: CHROME_WINDOWS,
  viewportWidth: 1263,
  viewportHeight: 811,
  darkMode: true,
  density: 'compact',
  installed: false,
  online: true,
};

describe('describeBrowser', () => {
  it.each([
    ['Chrome on Windows', CHROME_WINDOWS, 'Chrome 131', 'Windows'],
    ['Edge on Windows', `${CHROME_WINDOWS} Edg/130.0.2849.80`, 'Edge 130', 'Windows'],
    ['Firefox on Linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', 'Firefox 132', 'Linux'],
    ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15', 'Safari 17', 'macOS'],
    ['Safari on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1', 'Safari 17', 'iOS'],
    ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'Chrome 131', 'Android'],
    ['Chrome on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1', 'Chrome 131', 'iOS'],
    ['a Chromebook', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome 131', 'ChromeOS'],
    ['something unknown', 'SomeBot/1.0', 'Other', 'Other'],
    ['nothing', '', 'Other', 'Other'],
  ])('names %s by family and major version', (_name, userAgent, browser, os) => {
    expect(describeBrowser(userAgent)).toEqual({ browser, os });
  });

  it('gives no system version and no minor version', () => {
    const { browser, os } = describeBrowser(CHROME_WINDOWS);
    expect(`${browser} ${os}`).not.toMatch(/10\.0|131\.0|NT/);
  });
});

describe('scrubError', () => {
  it('takes the query and the address hash out of a link, keeping the page', () => {
    const text = 'Failed at https://chelyocarpus.github.io/Macrohard-Done/assets/index-abc.js?v=3#/list/3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';
    expect(scrubError(text, 500)).toBe('Failed at https://chelyocarpus.github.io/Macrohard-Done/assets/index-abc.js');
  });

  it('removes login details from a link', () => {
    expect(scrubError('see https://user:secret@example.com/path?x=1', 500)).toBe('see https://example.com/path');
  });

  it('replaces e-mail addresses', () => {
    expect(scrubError('Could not send to ada@example.org now', 500)).toBe('Could not send to <email> now');
  });

  it('replaces ids', () => {
    expect(scrubError('No list 3F2B8C1E-9D4A-4E6B-8A7C-1D2E3F4A5B6C found', 500)).toBe('No list <id> found');
  });

  it('replaces the user name in a file path, in both styles', () => {
    expect(scrubError('at C:\\Users\\Ada\\project\\src\\a.ts:1', 500)).toBe('at C:\\Users\\<user>\\project\\src\\a.ts:1');
    expect(scrubError('at /home/ada/project/a.ts:1 and /Users/ada/x', 500)).toBe('at /home/<user>/project/a.ts:1 and /Users/<user>/x');
  });

  it('cuts the result at the limit, with an ellipsis', () => {
    const scrubbed = scrubError('x'.repeat(5_000), 100);
    expect(Array.from(scrubbed)).toHaveLength(100);
    expect(scrubbed.endsWith('…')).toBe(true);
  });

  it('leaves ordinary text alone', () => {
    expect(scrubError("TypeError: Cannot read properties of undefined (reading 'map')", 500)).toBe("TypeError: Cannot read properties of undefined (reading 'map')");
  });
});

describe('checkText', () => {
  it('accepts text up to the limit', () => {
    expect(checkText('a')).toEqual({ ok: true, length: 1 });
    expect(checkText('a'.repeat(REPORT_LIMITS.text)).ok).toBe(true);
  });
  it('refuses empty text and text of only white space', () => {
    expect(checkText('')).toMatchObject({ ok: false, problem: 'empty' });
    expect(checkText(' \n\t ')).toMatchObject({ ok: false, problem: 'empty' });
  });
  it('refuses text one over the limit', () => {
    expect(checkText('a'.repeat(REPORT_LIMITS.text + 1))).toMatchObject({ ok: false, problem: 'too-long', length: REPORT_LIMITS.text + 1 });
  });
});

describe('buildDetails', () => {
  it('describes the app and the device in coarse terms', () => {
    expect(buildDetails(environment)).toEqual({
      app: '0.2.8',
      view: 'list',
      browser: 'Chrome 131',
      os: 'Windows',
      viewport: '1250x800',
      theme: 'dark',
      density: 'compact',
      installed: 'no',
      online: 'yes',
    });
  });

  it('rounds the window size to 50 px, and survives nonsense sizes', () => {
    expect(buildDetails({ ...environment, viewportWidth: 375, viewportHeight: 812 }).viewport).toBe('400x800');
    expect(buildDetails({ ...environment, viewportWidth: Number.NaN, viewportHeight: -5 }).viewport).toBe('0x0');
  });

  it('adds a scrubbed error and stack only when there is an error', () => {
    expect(buildDetails(environment)).not.toHaveProperty('error');
    const details = buildDetails(environment, {
      message: 'No list 3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c for ada@example.org',
      stack: 'Error: x\n    at f (https://done.example/a.js?v=1:10:5)',
    });
    expect(details.error).toBe('No list <id> for <email>');
    expect(details.stack).toBe('Error: x\n    at f (https://done.example/a.js:10:5)');
  });

  it('keeps a huge error within the limits the Worker enforces', () => {
    const details = buildDetails(environment, { message: 'm'.repeat(10_000), stack: 's'.repeat(10_000) });
    expect(Array.from(details.error ?? '')).toHaveLength(REPORT_LIMITS.detail);
    expect(Array.from(details.stack ?? '')).toHaveLength(REPORT_LIMITS.stack);
  });

  it('puts an error message on one line', () => {
    expect(buildDetails(environment, { message: 'line one\nline two' }).error).toBe('line one line two');
  });

  it('leaves out an error that is empty', () => {
    const details = buildDetails(environment, { message: '  ', stack: '' });
    expect(details).not.toHaveProperty('error');
    expect(details).not.toHaveProperty('stack');
  });
});

describe('buildReport', () => {
  const input = { id: ID, text: '  The Add button does nothing  ', includeDetails: true, environment };

  it('has the fields of report version 1, with the text trimmed and the hidden field empty', () => {
    const report = buildReport(input, 'token-123');
    expect(report).toMatchObject({ v: 1, id: ID, text: 'The Add button does nothing', turnstileToken: 'token-123', website: '' });
    expect(report.details?.app).toBe('0.2.8');
  });

  it('has no details at all when the person switched them off', () => {
    const report = buildReport({ ...input, includeDetails: false, error: { message: 'boom', stack: 'at x' } }, 't');
    expect(report).not.toHaveProperty('details');
    expect(JSON.stringify(report)).not.toContain('boom');
  });

  it('holds nothing but the fields the Worker knows: no account, profile, contact or page address', () => {
    const report = buildReport({ ...input, error: { message: 'boom' } }, 't');
    expect(Object.keys(report).sort()).toEqual(['details', 'id', 'text', 'turnstileToken', 'v', 'website']);
    expect(Object.keys(report.details ?? {}).every((key) => (DETAIL_KEYS as readonly string[]).includes(key))).toBe(true);
  });

  it('describes the same content the person reads in the sheet', () => {
    const content = buildContent({ ...input, error: { message: 'boom', stack: 'at a\nat b' } });
    const shown = describeReport(content);
    expect(shown.startsWith('The Add button does nothing\n\nTechnical details\napp: 0.2.8\nview: list\n')).toBe(true);
    expect(shown).toContain('error: boom');
    expect(shown.endsWith('stack:\nat a\nat b')).toBe(true);
    expect(shown).not.toContain('turnstile');
  });

  it('describes only the text when there are no details', () => {
    expect(describeReport(buildContent({ ...input, includeDetails: false }))).toBe('The Add button does nothing');
  });
});

describe('cleaning text the way the Worker does', () => {
  const ZERO_WIDTH = String.fromCharCode(0x200b);
  const BIDI_OVERRIDE = String.fromCharCode(0x202e);
  const BELL = String.fromCharCode(7);

  it('gives the same answer as the Worker for every character of the basic plane, alone and between letters', () => {
    const different: string[] = [];
    for (let code = 0; code <= 0xffff; code += 1) {
      const sample = `a${String.fromCharCode(code)}b \n${String.fromCharCode(code)}`;
      if (cleanText(sample) !== workerCleanText(sample) || cleanLine(sample) !== workerCleanLine(sample)) different.push(code.toString(16));
    }
    expect(different).toEqual([]);
  });

  it('gives the same answer as the Worker for characters outside the basic plane and for line endings', () => {
    const samples = ['a\r\nb\rc\nd', `${String.fromCodePoint(0x1f600)} x ${String.fromCodePoint(0xe0001)}`, '  \t ', ''];
    for (const sample of samples) {
      expect(cleanText(sample)).toBe(workerCleanText(sample));
      expect(cleanLine(sample)).toBe(workerCleanLine(sample));
    }
  });

  it('treats text of only invisible characters as empty, so Send is not offered for what the Worker would refuse', () => {
    expect(checkText(`${ZERO_WIDTH}${BIDI_OVERRIDE}${BELL}`)).toMatchObject({ ok: false, problem: 'empty' });
    expect(checkText(`${ZERO_WIDTH}a`).ok).toBe(true);
  });

  it('shows in the preview what the Worker will keep: no invisible or direction-changing characters', () => {
    const content = buildContent({ id: ID, text: `a${ZERO_WIDTH}b${BIDI_OVERRIDE}c`, includeDetails: false, environment });
    expect(content.text).toBe('abc');
    expect(describeReport(content)).toBe('abc');
  });

  it('cleans an error message and a stack the same way', () => {
    const details = buildDetails(environment, { message: `a${ZERO_WIDTH}b\nc`, stack: `x${BIDI_OVERRIDE}y\nz` });
    expect(details.error).toBe('ab c');
    expect(details.stack).toBe('xy\nz');
  });
});

describe('scrubError and user names with spaces', () => {
  it('replaces a user name with spaces when a path follows it', () => {
    expect(scrubError('Error at C:\\Users\\Jane Doe\\proj\\a.js:3', 500)).toBe('Error at C:\\Users\\<user>\\proj\\a.js:3');
    expect(scrubError('at /home/Jane van der Berg/proj/a.js:1', 500)).toBe('at /home/<user>/proj/a.js:1');
  });

  it('still replaces a single-word name, and one at the very end of the text', () => {
    expect(scrubError('at /Users/ada/x.js', 500)).toBe('at /Users/<user>/x.js');
    expect(scrubError('home is /Users/ada and more', 500)).toBe('home is /Users/<user> and more');
  });
});

describe('the size of a report', () => {
  it('stays under the Worker\'s limit in bytes for the largest report the app can build, with characters of 3 and 4 bytes', () => {
    const report = buildReport(
      {
        id: ID,
        text: String.fromCharCode(0x4e2d).repeat(REPORT_LIMITS.text),
        includeDetails: true,
        environment,
        error: { message: String.fromCodePoint(0x1f600).repeat(REPORT_LIMITS.detail), stack: String.fromCodePoint(0x1f600).repeat(REPORT_LIMITS.stack) },
      },
      't'.repeat(LIMITS.token),
    );
    const bytes = new TextEncoder().encode(JSON.stringify(report)).length;
    expect(bytes).toBeLessThan(LIMITS.body);
  });
});

describe('githubIssueUrl', () => {
  const repo = 'https://github.com/owner/repo';

  it('fills in the title and the body of a new issue, and the label', () => {
    const url = new URL(githubIssueUrl(repo, buildContent({ id: ID, text: 'The Add button\nsecond line', includeDetails: false, environment })));
    expect(url.origin + url.pathname).toBe('https://github.com/owner/repo/issues/new');
    expect(url.searchParams.get('title')).toBe('Bug report: ` The Add button `');
    expect(url.searchParams.get('body')).toBe('```text\nThe Add button\nsecond line\n```');
    expect(url.searchParams.get('labels')).toBe('bug-report');
  });

  it('keeps special characters from breaking the address', () => {
    const url = new URL(githubIssueUrl(repo, buildContent({ id: ID, text: 'a&b=c#d?e %20 ✓', includeDetails: false, environment })));
    expect(url.searchParams.get('body')).toBe('```text\na&b=c#d?e %20 ✓\n```');
    expect(url.hash).toBe('');
  });

  it('puts text that would ping someone or link an issue in a code span and a code fence', () => {
    const url = new URL(githubIssueUrl(repo, buildContent({ id: ID, text: '@name it still crashes #12', includeDetails: false, environment })));
    expect(url.searchParams.get('title')).toBe('Bug report: ` @name it still crashes #12 `');
    expect(url.searchParams.get('body')).toBe('```text\n@name it still crashes #12\n```');
  });

  it('cannot be ended early by backticks in the text', () => {
    const text = '` ```` @name\n```\n@other';
    const url = new URL(githubIssueUrl(repo, buildContent({ id: ID, text, includeDetails: false, environment })));
    expect(url.searchParams.get('title')).toBe("Bug report: ` ' '''' @name `");
    expect(url.searchParams.get('body')).toBe(`\`\`\`\`\`text\n${text}\n\`\`\`\`\``);
  });

  it('shortens a very long report until the address fits, and still closes the fence', () => {
    const text = 'x'.repeat(REPORT_LIMITS.text);
    const address = githubIssueUrl(repo, buildContent({ id: ID, text, includeDetails: true, environment, error: { message: 'm', stack: 's'.repeat(5_000) } }));
    expect(address.length).toBeLessThanOrEqual(7_000);
    const body = new URL(address).searchParams.get('body') ?? '';
    expect(body).toContain('…');
    expect(body.startsWith('```text\n')).toBe(true);
    expect(body.endsWith('\n```')).toBe(true);
  });

  it('does not shorten a report that fits', () => {
    const address = githubIssueUrl(repo, buildContent({ id: ID, text: 'short', includeDetails: true, environment }));
    expect(new URL(address).searchParams.get('body')).not.toContain('…');
  });
});

describe('issueTitle', () => {
  it('makes the same title as the Worker, for plain, hostile, long and multi-line text', () => {
    const samples = ['The Add button', '\n\n  second line first\nthird', '@octocat see #12 and owner/repo#3', '` ``` @x', 'x'.repeat(500), '😀'.repeat(200)];
    for (const text of samples) {
      const asReport = { id: ID, text, details: [], turnstileToken: 't' } as unknown as Parameters<typeof workerMakeTitle>[0];
      expect(issueTitle(text)).toBe(workerMakeTitle(asReport));
    }
  });
});

describe('the Worker contract', () => {
  it('uses the same limits as the Worker', () => {
    expect(REPORT_LIMITS.text).toBe(LIMITS.text);
    expect(REPORT_LIMITS.detail).toBe(LIMITS.detail);
    expect(REPORT_LIMITS.stack).toBe(LIMITS.stack);
  });

  it('is read by the Worker with the text and the details unchanged', () => {
    const report = buildReport({ id: ID, text: 'The Add button does nothing', includeDetails: true, environment, error: { message: 'boom', stack: 'at a\nat b' } }, 'token');
    const result = parseReport(JSON.stringify(report));
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.report.id).toBe(ID);
    expect(result.report.text).toBe(report.text);
    expect(Object.fromEntries(result.report.details)).toEqual(report.details);
  });

  it('is read by the Worker when it has no details', () => {
    const report = buildReport({ id: ID, text: 'x', includeDetails: false, environment }, 'token');
    const result = parseReport(JSON.stringify(report));
    expect(result.kind === 'ok' && result.report.details).toEqual([]);
  });

  it('is read by the Worker at the largest sizes the app allows', () => {
    const report = buildReport(
      { id: ID, text: 'a'.repeat(REPORT_LIMITS.text), includeDetails: true, environment, error: { message: 'm'.repeat(9_999), stack: 's'.repeat(9_999) } },
      't'.repeat(LIMITS.token),
    );
    expect(parseReport(JSON.stringify(report)).kind).toBe('ok');
    expect(JSON.stringify(report).length).toBeLessThan(LIMITS.body);
  });

  it('is not taken for a bot', () => {
    const report = buildReport({ id: ID, text: 'x', includeDetails: false, environment }, 'token');
    expect(parseReport(JSON.stringify(report)).kind).not.toBe('honeypot');
  });
});
