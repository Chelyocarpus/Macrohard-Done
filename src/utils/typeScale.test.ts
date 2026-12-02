import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config.js?raw';
import indexHtml from '../../index.html?raw';
// Vitest only hands back the text of a CSS file because vite.config.ts lists index.css under test.css.include
import indexCss from '../index.css?raw';

/** Comments say things like "no text-lg any more", so they are cut out before the class names are looked for. */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '') // /* block */ in code and CSS
    .replace(/<!--[\s\S]*?-->/g, '') // <!-- html -->
    .replace(/(^|[\s;{}(,])\/\/.*$/gm, '$1'); // // line comment; the lookbehind keeps https:// in strings
}

// Every file the app is drawn from. Class names are written out in these files, so reading them is enough.
// Code is .ts and .tsx (a size can sit in a helper that returns a class), but not the tests: they quote class names
// in order to check them, and would flag themselves.
const codeFiles = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sources: Record<string, string> = {
  ...Object.fromEntries(Object.entries(codeFiles).map(([file, text]) => [file.slice(1), stripComments(text)])),
  'index.html': stripComments(indexHtml),
  'src/index.css': stripComments(indexCss),
};

// The steps of the type scale (tailwind.config.js, fontSize) and their size in rem at Standard text size.
const SCALE = { xs: '0.75rem', sm: '0.875rem', base: '1rem', xl: '1.25rem', '2xl': '1.5rem', '3xl': '1.75rem' };

// A font size class: text-sm, md:text-3xl, text-[0.9375rem], text-[length:18px], text-[calc(1rem+2px)]. Colour classes
// (text-ink, text-muted, text-on-accent) and alignment (text-left) share the `text-` prefix, so only the size names and
// anything in brackets are matched. A bracket that holds a colour (text-[#fff], text-[color:...]) is let through below.
const SIZE_NAMES = '(?:xs|sm|base|lg|xl|[2-9]xl)';
const SIZE_CLASS = new RegExp(`(?<![\\w-])text-(?:${SIZE_NAMES}|\\[[^\\]\\s]*\\])(?![\\w-])`, 'g');
const COLOUR_BRACKET = /^\[(?:#|colou?r:|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|var\(--c-)/;

/** The classes in `text` that set a font size outside the scale */
function offScale(text: string): string[] {
  return (text.match(SIZE_CLASS) ?? []).filter((found) => {
    const name = found.slice('text-'.length);
    return !(name in SCALE) && !(name.startsWith('[') && COLOUR_BRACKET.test(name));
  });
}

// A `font-size: 16px` in CSS, in px or rem, as a size in px
const SCALE_PX = Object.values(SCALE).map((rem) => parseFloat(rem) * 16);
function cssSizesOutside(css: string): string[] {
  const outside: string[] = [];
  for (const match of css.matchAll(/font-size:\s*([0-9.]+)(px|rem)/g)) {
    const px = parseFloat(match[1]) * (match[2] === 'rem' ? 16 : 1);
    if (!SCALE_PX.includes(px)) outside.push(match[0]);
  }
  return outside;
}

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

  it('reads the files it is meant to check (code, the page and the stylesheet)', () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['src/components/TaskItem.tsx', 'src/utils/profiles.ts', 'index.html', 'src/index.css']));
    expect(sources['src/index.css']).toContain('@tailwind');
  });

  it('is the only one the app uses (no text-lg, text-[0.9375rem] or text-[length:18px])', () => {
    const outside = Object.entries(sources).flatMap(([file, text]) => offScale(text).map((found) => `${file}: ${found}`));
    expect(outside).toEqual([]);
  });

  it('keeps font-size declarations in the stylesheet to the scale', () => {
    expect(cssSizesOutside(sources['src/index.css'])).toEqual([]);
  });

  it('recognises what it is looking for', () => {
    expect(offScale('text-sm md:text-[1.75rem] text-ink text-center text-lg text-on-accent')).toEqual(['text-[1.75rem]', 'text-lg']);
    expect(offScale('sm:text-4xl')).toEqual(['text-4xl']);
    // typed and computed sizes
    expect(offScale('text-[length:18px] text-[calc(1rem+2px)] text-[var(--size)] text-[13px]')).toEqual(['text-[length:18px]', 'text-[calc(1rem+2px)]', 'text-[var(--size)]', 'text-[13px]']);
    // colours in brackets are not sizes
    expect(offScale('text-[#fff] text-[color:var(--x)] text-[rgb(1,2,3)] text-[var(--c-ink)]')).toEqual([]);
    // an `@apply` in CSS, and a size picked in an expression
    expect(offScale('@apply text-[length:18px] font-semibold;')).toEqual(['text-[length:18px]']);
    expect(offScale("const cls = big ? 'text-xl' : 'text-lg';")).toEqual(['text-lg']);
  });

  it('leaves comments out, so a note about a removed class does not fail the test', () => {
    const text = [
      '/* there is no text-lg any more */',
      '// nor text-[0.9375rem]',
      '{/* text-[13px] */}',
      '<!-- text-lg -->',
      "const url = 'https://example.com/text-sm'; // text-lg",
      "const real = 'text-lg';",
    ].join('\n');
    expect(offScale(stripComments(text))).toEqual(['text-lg']);
    expect(stripComments("const url = 'https://example.com';")).toContain('https://example.com');
  });

  it('reads CSS font sizes in px and rem', () => {
    expect(cssSizesOutside('a { font-size: 16px } b { font-size: 1.25rem } c { font-size: 18px !important } d { font-size: 0.8125rem }')).toEqual(['font-size: 18px', 'font-size: 0.8125rem']);
  });
});
