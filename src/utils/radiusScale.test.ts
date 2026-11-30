import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config.js?raw';
import indexHtml from '../../index.html?raw';

// Every file the app is drawn from. Class names are written out in these files, so reading them is enough.
// Only .tsx among the code: a .ts file has no markup, and this test's own strings would flag themselves.
// index.css is not read here (Vitest hands back an empty string for CSS), but it needs no check: Tailwind refuses to
// build an `@apply` of a class that does not exist, so a stray radius there fails `npm run build`.
const sources = {
  ...(import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
  '../../index.html': indexHtml,
};

// The steps of the corner radius scale (tailwind.config.js, borderRadius). `rounded` alone is the 4 px step.
const STEPS = ['md', 'lg', 'xl', 'full', 'none'];

// A corner class: rounded, rounded-lg, rounded-t-xl, rounded-[10px], with or without a variant like sm: in front
const RADIUS_CLASS = /(?<![\w-])rounded(?:-(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee))?(?:-(?:[a-z0-9]+|\[[^\]\s]*\]))?(?![\w-])/g;

/** The size part of a corner class: 'rounded-t-xl' is 'xl', 'rounded-lg' is 'lg', 'rounded' is '' */
function sizeOf(radiusClass: string): string {
  const rest = radiusClass.replace(/^rounded-?/, '');
  const side = /^(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee)(?:-|$)/.exec(rest);
  return side ? rest.slice(side[0].length) : rest;
}

describe('corner radius scale', () => {
  it('has the five steps in the Tailwind config, and no others', () => {
    const block = /borderRadius:\s*\{([^}]*)\}/.exec(tailwindConfig)?.[1] ?? '';
    const keys = [...block.matchAll(/^\s*([A-Za-z]+):/gm)].map((match) => match[1]);
    expect(keys.sort()).toEqual(['DEFAULT', 'full', 'lg', 'md', 'none', 'xl']);
  });

  it('replaces Tailwind\'s own scale (it is not under `extend`), or rounded-sm and rounded-2xl would still exist', () => {
    expect(tailwindConfig.indexOf('borderRadius:')).toBeGreaterThan(-1);
    expect(tailwindConfig.indexOf('borderRadius:')).toBeLessThan(tailwindConfig.indexOf('extend:'));
  });

  it('keeps the sizes of the steps', () => {
    const block = /borderRadius:\s*\{([^}]*)\}/.exec(tailwindConfig)?.[1] ?? '';
    const sizes = Object.fromEntries([...block.matchAll(/^\s*([A-Za-z]+):\s*'([^']+)'/gm)].map((match) => [match[1], match[2]]));
    expect(sizes).toEqual({ none: '0', DEFAULT: '0.25rem', md: '0.375rem', lg: '0.5rem', xl: '0.75rem', full: '9999px' });
  });

  it('is the only one the app uses (no rounded-sm, rounded-2xl or rounded-[10px])', () => {
    const outside: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      for (const match of text.matchAll(RADIUS_CLASS)) {
        const size = sizeOf(match[0]);
        if (size !== '' && !STEPS.includes(size)) outside.push(`${file.replace('../', 'src/')}: ${match[0]}`);
      }
    }
    expect(outside).toEqual([]);
  });

  it('recognises what it is looking for', () => {
    expect(sizeOf('rounded')).toBe('');
    expect(sizeOf('rounded-xl')).toBe('xl');
    expect(sizeOf('rounded-t-2xl')).toBe('2xl');
    expect(sizeOf('rounded-[10px]')).toBe('[10px]');
    expect('sm:rounded-[10px] rounded-full'.match(RADIUS_CLASS)).toEqual(['rounded-[10px]', 'rounded-full']);
  });
});
