import { describe, expect, it } from 'vitest';
import manifestText from '../../public/manifest.webmanifest?raw';
import { SHARE_PARAM_NAMES, isAddHash } from './appLinks.ts';
import { hashToRoute } from './routes.ts';

// The manifest is read by the browser, not by the app, so a typo in it fails silently on a phone. These checks keep it
// in step with the code that answers it.

interface Manifest {
  start_url: string;
  scope: string;
  icons: { src: string }[];
  screenshots: { src: string; sizes: string; type: string; form_factor: string; label: string }[];
  shortcuts: { name: string; url: string; icons?: { src: string }[] }[];
  share_target: { action: string; method: string; enctype?: string; params: Record<string, string> };
}

const manifest = JSON.parse(manifestText) as Manifest;

// Every file in public/ (the keys are enough to know a file exists)
const publicFiles = Object.keys(import.meta.glob('../../public/**/*.png', { query: '?url' })).map((path) => path.replace('../../public/', ''));

describe('public/manifest.webmanifest', () => {
  it('shortcuts open the add bar and My Day, inside the app\'s scope', () => {
    const scope = new URL(manifest.scope, 'https://done.example/apps/done/manifest.webmanifest');
    expect(manifest.shortcuts.map((shortcut) => shortcut.name)).toEqual(['New task', 'My Day']);
    for (const shortcut of manifest.shortcuts) {
      const url = new URL(shortcut.url, 'https://done.example/apps/done/manifest.webmanifest');
      expect(url.href.startsWith(scope.href)).toBe(true);
      // Each one must be an address the app answers: the add link, or a place
      expect(isAddHash(url.hash) || hashToRoute(url.hash) !== null).toBe(true);
    }
    expect(manifest.shortcuts[0].url).toBe('./#/add');
    expect(manifest.shortcuts[1].url).toBe('./#/my-day');
  });

  it('share target sends the query names the app reads', () => {
    expect(manifest.share_target.method).toBe('GET');
    expect(manifest.share_target.enctype).toBe('application/x-www-form-urlencoded');
    expect(manifest.share_target.params).toEqual(SHARE_PARAM_NAMES);
    // It opens the app's own start page, which is in scope
    expect(new URL(manifest.share_target.action, 'https://done.example/').href).toBe(new URL(manifest.start_url, 'https://done.example/').href);
  });

  it('screenshots exist, say what they are, and cover both a wide and a narrow window', () => {
    expect(manifest.screenshots.length).toBeGreaterThanOrEqual(2);
    for (const shot of manifest.screenshots) {
      expect(publicFiles).toContain(shot.src);
      expect(shot.type).toBe('image/png');
      expect(shot.label.length).toBeGreaterThan(0);
      const [width, height] = shot.sizes.split('x').map(Number);
      // Chrome ignores screenshots outside 320-3840 px per side or more than 2.3 times as long as wide
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(320);
      expect(Math.max(width, height)).toBeLessThanOrEqual(3840);
      expect(Math.max(width, height) / Math.min(width, height)).toBeLessThanOrEqual(2.3);
      expect(shot.form_factor === 'wide' ? width > height : height > width).toBe(true);
    }
    expect(new Set(manifest.screenshots.map((shot) => shot.form_factor))).toEqual(new Set(['wide', 'narrow']));
  });

  it('icons and shortcut icons exist', () => {
    for (const icon of [...manifest.icons, ...manifest.shortcuts.flatMap((shortcut) => shortcut.icons ?? [])]) {
      expect(publicFiles).toContain(icon.src);
    }
  });
});
