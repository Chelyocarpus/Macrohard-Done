import { describe, expect, it } from 'vitest';
import packageText from '../../package.json?raw';
import lockText from '../../package-lock.json?raw';
import changelogText from '../../CHANGELOG.md?raw';
import { APP_VERSION, BUILD_DATE, CHANGELOG_URL, REPO_URL } from './appInfo.ts';

// The version shown in Settings > About comes from package.json. These checks keep it in step with the release notes,
// so the screen never names a version the changelog does not describe.

const packageVersion = (JSON.parse(packageText) as { version: string }).version;
const lockVersion = (JSON.parse(lockText) as { version: string }).version;
const newestChangelogVersion = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelogText)?.[1];

describe('app info', () => {
  it('shows the version from package.json, as a plain x.y.z number', () => {
    expect(APP_VERSION).toBe(packageVersion);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('package.json, the lock file and the newest changelog entry name the same version', () => {
    expect(newestChangelogVersion).toBeDefined();
    expect(packageVersion).toBe(newestChangelogVersion);
    expect(lockVersion).toBe(newestChangelogVersion);
  });

  it('has a real build date', () => {
    expect(Number.isNaN(BUILD_DATE.getTime())).toBe(false);
    expect(BUILD_DATE.getFullYear()).toBeGreaterThanOrEqual(2026);
  });

  it('links to the repository and its changelog over https', () => {
    expect(new URL(REPO_URL).protocol).toBe('https:');
    expect(new URL(CHANGELOG_URL).protocol).toBe('https:');
    expect(CHANGELOG_URL.startsWith(`${REPO_URL}/`)).toBe(true);
    expect(CHANGELOG_URL.endsWith('/CHANGELOG.md')).toBe(true);
  });
});
