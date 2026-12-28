import { describe, expect, it } from 'vitest';
import { DETAIL_KEYS, LIMITS, cleanLine, cleanText, fenceFor, makeBody, makeTitle, parseReport, type Report } from './report.ts';

const ID = '3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';

function raw(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ v: 1, id: ID, text: 'The Add button does nothing', turnstileToken: 'token', website: '', ...overrides });
}

function okReport(overrides: Record<string, unknown> = {}): Report {
  const result = parseReport(raw(overrides));
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.report;
}

describe('parseReport', () => {
  it('reads a valid report', () => {
    const report = okReport({ details: { app: '0.2.8', view: 'planned', theme: 'dark' } });
    expect(report).toEqual({
      id: ID,
      text: 'The Add button does nothing',
      details: [['app', '0.2.8'], ['view', 'planned'], ['theme', 'dark']],
      turnstileToken: 'token',
    });
  });

  it('accepts a report with no details at all, or with details set to null', () => {
    expect(okReport().details).toEqual([]);
    expect(okReport({ details: null }).details).toEqual([]);
  });

  it('writes the id in lower case, so one report has one spelling', () => {
    expect(okReport({ id: ID.toUpperCase() }).id).toBe(ID);
  });

  it.each([
    ['not JSON', '{nope'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a number', '5'],
    ['an unknown version', raw({ v: 2 })],
    ['no version', raw({ v: undefined })],
    ['an id that is not a UUID', raw({ id: 'abc' })],
    ['an id with a path in it', raw({ id: '../../x' })],
    ['a numeric id', raw({ id: 5 })],
    ['text that is not a string', raw({ text: 5 })],
    ['empty text', raw({ text: '' })],
    ['text that is only white space and invisible characters', raw({ text: ' \u200b\n\t\u202e ' })],
    ['text over the limit', raw({ text: 'a'.repeat(LIMITS.text + 1) })],
    ['no token', raw({ turnstileToken: undefined })],
    ['an empty token', raw({ turnstileToken: '' })],
    ['a token over the limit', raw({ turnstileToken: 't'.repeat(LIMITS.token + 1) })],
    ['details that are a string', raw({ details: 'x' })],
    ['details that are an array', raw({ details: ['x'] })],
  ])('rejects %s', (_name, body) => {
    expect(parseReport(body).kind).toBe('invalid');
  });

  it('accepts text of exactly the limit and a token of exactly the limit', () => {
    const result = parseReport(raw({ text: 'a'.repeat(LIMITS.text), turnstileToken: 't'.repeat(LIMITS.token) }));
    expect(result.kind).toBe('ok');
  });

  it('treats a filled-in hidden field as a bot, even when the rest is wrong', () => {
    expect(parseReport(raw({ website: 'http://spam.example' })).kind).toBe('honeypot');
    expect(parseReport(JSON.stringify({ website: 'x' })).kind).toBe('honeypot');
  });

  it('does not treat an empty or non-text hidden field as a bot', () => {
    expect(parseReport(raw({ website: '' })).kind).toBe('ok');
    expect(parseReport(raw({ website: 0 })).kind).toBe('ok');
  });

  it('removes invisible and direction-changing characters from the text', () => {
    const report = okReport({ text: 'a\u200bb\u202ec\u0007d\u2028e\ufeff' });
    expect(report.text).toBe('abcde');
  });

  it('keeps line breaks and tabs in the text, and writes every line ending as \\n', () => {
    expect(okReport({ text: 'one\r\ntwo\rthree\tfour' }).text).toBe('one\ntwo\nthree\tfour');
  });

  it('keeps only the known details, in a fixed order, and drops everything else', () => {
    const report = okReport({ details: { stack: 's', zzz: 'x', app: '1', __proto__: 'x', os: 'Windows' } });
    expect(report.details.map(([key]) => key)).toEqual(['app', 'os', 'stack']);
    expect(report.details.every(([key]) => (DETAIL_KEYS as readonly string[]).includes(key))).toBe(true);
  });

  it('turns booleans and numbers in the details into text, and ignores objects and null', () => {
    const report = okReport({ details: { installed: true, online: false, app: 5, view: { a: 1 }, theme: null } });
    expect(report.details).toEqual([['app', '5'], ['installed', 'true'], ['online', 'false']]);
  });

  it('puts a one-line detail on one line, and cuts it at the limit', () => {
    const report = okReport({ details: { browser: `Chrome\n  131\u200b ${'x'.repeat(500)}` } });
    const [, value] = report.details[0];
    expect(value.startsWith('Chrome 131 ')).toBe(true);
    expect(Array.from(value)).toHaveLength(LIMITS.detail);
    expect(value.endsWith('…')).toBe(true);
    expect(value).not.toContain('\n');
  });

  it('keeps the line breaks of a stack, and cuts it at its own limit', () => {
    const report = okReport({ details: { stack: `at a\nat b\n${'y'.repeat(5_000)}` } });
    const [, value] = report.details[0];
    expect(value.startsWith('at a\nat b\n')).toBe(true);
    expect(Array.from(value)).toHaveLength(LIMITS.stack);
  });

  it('drops a detail that is empty once cleaned', () => {
    expect(okReport({ details: { app: ' \u200b ', view: 'planned' } }).details).toEqual([['view', 'planned']]);
  });
});

describe('cleanText and cleanLine', () => {
  it('cleanText trims the ends and keeps the lines inside', () => {
    expect(cleanText('  a\n\nb  ')).toBe('a\n\nb');
  });
  it('cleanLine makes any run of white space one space', () => {
    expect(cleanLine(' a \n\t b  ')).toBe('a b');
  });
});

describe('fenceFor', () => {
  it('uses three backticks when the text has none', () => {
    expect(fenceFor('plain')).toBe('```');
  });
  it('is one longer than the longest run of backticks', () => {
    expect(fenceFor('a ``` b')).toBe('````');
    expect(fenceFor('`` and ````` and `')).toBe('``````');
  });
  it('still uses three for one or two backticks', () => {
    expect(fenceFor('`code`')).toBe('```');
    expect(fenceFor('``x``')).toBe('```');
  });
});

describe('makeBody', () => {
  it('puts the text in a code fence, with the report id, and says it was sent anonymously', () => {
    const body = makeBody(okReport());
    expect(body).toContain('Sent anonymously');
    expect(body).toContain('```text\nThe Add button does nothing\n```');
    expect(body).toContain(`Report ID: \`${ID}\``);
    expect(body).not.toContain('Technical details');
  });

  it('keeps mentions, links and cross references inside the fence, where they do nothing', () => {
    const body = makeBody(okReport({ text: '@octocat see https://spam.example and other/repo#1' }));
    const inside = body.slice(body.indexOf('```text'), body.indexOf('\n```\n') + 5);
    expect(inside).toContain('@octocat');
    expect(inside).toContain('https://spam.example');
    expect(body.replace(inside, '')).not.toMatch(/@octocat|spam\.example|other\/repo#1/);
  });

  it('can not be closed early by backticks in the text', () => {
    const text = 'before\n```\n@octocat outside the fence?\n```\nafter';
    const body = makeBody(okReport({ text }));
    // The text is wrapped in a fence of four backticks, so the three-backtick lines inside are plain text
    expect(body).toContain('````text\n' + text + '\n````');
  });

  it('writes the details in a second fence, the stack on its own lines', () => {
    const body = makeBody(okReport({ details: { app: '0.2.8', error: 'boom', stack: 'at a\nat b' } }));
    expect(body).toContain('**Technical details**');
    expect(body).toContain('app: 0.2.8\nerror: boom\nstack:\nat a\nat b');
  });

  it('can not be closed early by backticks in a detail', () => {
    const body = makeBody(okReport({ details: { error: 'x ``` @octocat' } }));
    expect(body).toContain('````text\nerror: x ``` @octocat\n````');
  });
});

describe('makeTitle', () => {
  it('uses the first line that has something on it', () => {
    expect(makeTitle(okReport({ text: '\n\n  The Add button\nsecond line' }))).toBe('Bug report: ` The Add button `');
  });

  it('is one line, even when the text has odd white space', () => {
    expect(makeTitle(okReport({ text: 'a\u00a0\u00a0 b\tc' }))).not.toMatch(/\n|\t/);
  });

  it('cuts a long first line at the limit, with an ellipsis', () => {
    const title = makeTitle(okReport({ text: 'x'.repeat(500) }));
    const snippet = title.slice('Bug report: ` '.length, -' `'.length);
    expect(Array.from(snippet)).toHaveLength(LIMITS.title);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('does not cut a character in half', () => {
    const title = makeTitle(okReport({ text: '😀'.repeat(200) }));
    expect(title).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it('sets the text in a code span, where GitHub makes no mention, issue link or commit link', () => {
    expect(makeTitle(okReport({ text: '@octocat see #12 and owner/repo#3' }))).toBe('Bug report: ` @octocat see #12 and owner/repo#3 `');
  });

  it('turns backticks into quotes, so the text can not end the code span, and the title stays short', () => {
    expect(makeTitle(okReport({ text: '` ``` @octocat' }))).toBe("Bug report: ` ' ''' @octocat `");
    expect(makeTitle(okReport({ text: '`'.repeat(500) })).length).toBeLessThan(120);
  });
});
