import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config.js?raw';
import indexHtml from '../../index.html?raw';

// Every file the app is drawn from. Class names are written out in these files, so reading them is enough.
// Only .tsx among the code: a .ts file has no markup, and this test's own strings would flag themselves.
// index.css is not read here (Vitest hands back an empty string for CSS), but it needs no check: Tailwind refuses to
// build an `@apply` of a class that does not exist, so a stray size there fails `npm run build`.
const sources = {
  ...(import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
  '../../index.html': indexHtml,
};

// The steps of the type scale (tailwind.config.js, fontSize) and their size in rem at Standard text size.
const SCALE = { xs: '0.75rem', sm: '0.875rem', base: '1rem', xl: '1.25rem', '2xl': '1.5rem', '3xl': '1.75rem' };

// A font size class: text-sm, md:text-3xl, text-[0.9375rem]. Colour classes (text-ink, text-muted, text-on-accent) and
// alignment (text-left, text-center) share the `text-` prefix, so only sizes are matched: the size names, and brackets
// holding a length (a colour in brackets, like text-[#fff], has no unit and is left alone).
const SIZE_NAMES = '(?:xs|sm|base|lg|xl|[2-9]xl)';
const SIZE_CLASS = new RegExp(`(?<![\\w-])text-(?:${SIZE_NAMES}|\\[[0-9.]+(?:px|rem|em|pt)\\])(?![\\w-])`, 'g');

describe('type scale', () => {
  it('has the six steps in the Tailwind config, and no others', () => {
    const block = /fontSize:\s*\{([\s\S]*?)\n {4}\},/.exec(tailwindConfig)?.[1] ?? '';
    const keys = [...block.matchAll(/^\s*'?([A-Za-z0-9]+)'?:/gm)].map((match) => match[1]);
    expect(keys.sort()).toEqual(Object.keys(SCALE).sort());
  });

  it('replaces Tailwind\'s own scale (it is not under `extend`), or text-lg and text-4xl would still exist', () => {
    expect(tailwindConfig.indexOf('fontSize:')).toBeGreaterThan(-1);
    expect(tailwindConfig.indexOf('fontSize:')).toBeLessThan(tailwindConfig.indexOf('extend:'));
  });

  it('keeps the sizes of the steps, and none is below 12 px', () => {
    const block = /fontSize:\s*\{([\s\S]*?)\n {4}\},/.exec(tailwindConfig)?.[1] ?? '';
    const sizes = Object.fromEntries([...block.matchAll(/^\s*'?([A-Za-z0-9]+)'?:\s*\['([^']+)'/gm)].map((match) => [match[1], match[2]]));
    expect(sizes).toEqual(SCALE);
    for (const size of Object.values(sizes)) expect(parseFloat(size)).toBeGreaterThanOrEqual(0.75);
  });

  it('is the only one the app uses (no text-lg or text-[0.9375rem])', () => {
    const outside: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      for (const match of text.matchAll(SIZE_CLASS)) {
        const name = match[0].slice('text-'.length);
        if (!(name in SCALE)) outside.push(`${file.replace('../', 'src/')}: ${match[0]}`);
      }
    }
    expect(outside).toEqual([]);
  });

  it('recognises what it is looking for', () => {
    expect('text-sm md:text-[1.75rem] text-ink text-center text-lg text-[#fff] text-on-accent'.match(SIZE_CLASS)).toEqual(['text-sm', 'text-[1.75rem]', 'text-lg']);
    expect('sm:text-4xl'.match(SIZE_CLASS)).toEqual(['text-4xl']);
  });
});
