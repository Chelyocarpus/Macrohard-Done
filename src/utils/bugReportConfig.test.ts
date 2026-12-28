import { describe, expect, it } from 'vitest';
import { usableReportUrl } from './bugReportConfig.ts';

describe('usableReportUrl', () => {
  it('accepts an https address', () => {
    expect(usableReportUrl('https://reports.example.workers.dev')).toBe('https://reports.example.workers.dev/');
  });

  it('accepts http only for the machine itself, for testing', () => {
    expect(usableReportUrl('http://localhost:8787')).toBe('http://localhost:8787/');
    expect(usableReportUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787/');
  });

  it.each([
    ['nothing', undefined],
    ['an empty value', ''],
    ['a plain http address elsewhere (the report would travel unprotected)', 'http://reports.example'],
    ['a local look-alike', 'http://localhost.evil.example'],
    ['another kind of address', 'javascript:alert(1)'],
    ['a file address', 'file:///etc/passwd'],
    ['text that is no address', 'not a url'],
  ])('refuses %s', (_name, value) => {
    expect(usableReportUrl(value)).toBeNull();
  });
});
