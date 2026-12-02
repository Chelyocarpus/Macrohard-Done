import { describe, expect, it } from 'vitest';
import {
  MAX_NOTES_LENGTH,
  MAX_TITLE_LENGTH,
  hasShareParams,
  isAddHash,
  parseAddHash,
  parseShareSearch,
  readLaunchAddress,
  taskFromParts,
} from './appLinks.ts';

describe('isAddHash', () => {
  it('accepts only #/add and #/add?...', () => {
    expect(isAddHash('#/add')).toBe(true);
    expect(isAddHash('#/add?title=x')).toBe(true);
    expect(isAddHash('#/addendum')).toBe(false);
    expect(isAddHash('#/add/x')).toBe(false);
    expect(isAddHash('#/my-day')).toBe(false);
    expect(isAddHash('#access_token=abc')).toBe(false);
    expect(isAddHash('')).toBe(false);
  });
});

describe('parseAddHash', () => {
  it('opens the add bar for a bare #/add', () => {
    expect(parseAddHash('#/add')).toEqual({ kind: 'new-task' });
    expect(parseAddHash('#/add?')).toEqual({ kind: 'new-task' });
  });

  it('opens the add bar when the link holds nothing usable', () => {
    expect(parseAddHash('#/add?title=')).toEqual({ kind: 'new-task' });
    expect(parseAddHash('#/add?title=%20%20&text=%0A')).toEqual({ kind: 'new-task' });
    expect(parseAddHash('#/add?other=1')).toEqual({ kind: 'new-task' });
  });

  it('is null for other addresses', () => {
    expect(parseAddHash('#/my-day')).toBeNull();
    expect(parseAddHash('')).toBeNull();
  });

  it('adds a task with the given title', () => {
    expect(parseAddHash('#/add?title=Buy%20milk')).toEqual({ kind: 'add-task', source: 'link', title: 'Buy milk' });
  });

  it('reads encoded characters, emoji and a plus sign written as %2B', () => {
    expect(parseAddHash(`#/add?title=${encodeURIComponent('C++ café 🚀 & more')}`)).toEqual({ kind: 'add-task', source: 'link', title: 'C++ café 🚀 & more' });
  });

  it('does not read quick-add symbols: they stay in the title', () => {
    expect(parseAddHash(`#/add?title=${encodeURIComponent('Fix bug #123 @ noon !')}`)).toEqual({ kind: 'add-task', source: 'link', title: 'Fix bug #123 @ noon !' });
  });

  it('puts the link in the notes', () => {
    expect(parseAddHash(`#/add?title=Page&url=${encodeURIComponent('https://example.com/a?b=1&c=2')}`)).toEqual({
      kind: 'add-task',
      source: 'link',
      title: 'Page',
      notes: 'https://example.com/a?b=1&c=2',
    });
  });

  it('survives a broken percent escape', () => {
    expect(parseAddHash('#/add?title=100%')).toEqual({ kind: 'add-task', source: 'link', title: '100%' });
    expect(parseAddHash('#/add?title=%E0%A4%A')).not.toBeNull();
  });
});

describe('taskFromParts', () => {
  it('uses the title and keeps the text as notes', () => {
    expect(taskFromParts({ title: 'Read', text: 'Chapter 3\nChapter 4' })).toEqual({ title: 'Read', notes: 'Chapter 3\nChapter 4' });
  });

  it('takes the first line of the text as the title when there is none', () => {
    expect(taskFromParts({ text: 'Call Sam\nabout the invoice' })).toEqual({ title: 'Call Sam', notes: 'about the invoice' });
  });

  it('falls back to the link as the title', () => {
    expect(taskFromParts({ url: 'https://example.com' })).toEqual({ title: 'https://example.com' });
  });

  it('does not write a link twice (Android puts it inside the text)', () => {
    expect(taskFromParts({ title: 'Article', text: 'Worth reading https://example.com/a', url: 'https://example.com/a' })).toEqual({
      title: 'Article',
      notes: 'Worth reading https://example.com/a',
    });
    expect(taskFromParts({ text: 'https://example.com/a', url: 'https://example.com/a' })).toEqual({ title: 'https://example.com/a' });
  });

  it('adds the link below the text when it is not in it', () => {
    expect(taskFromParts({ title: 'Article', text: 'Nice', url: 'https://example.com' })).toEqual({ title: 'Article', notes: 'Nice\n\nhttps://example.com' });
  });

  it('makes the title one line', () => {
    expect(taskFromParts({ title: 'a \n  b\tc' })).toEqual({ title: 'a b c' });
  });

  it('gives nothing for empty or blank parts', () => {
    expect(taskFromParts({})).toBeNull();
    expect(taskFromParts({ title: '   ', text: '\n\n', url: ' ' })).toBeNull();
    expect(taskFromParts({ title: null, text: null, url: null })).toBeNull();
  });

  it('removes control characters but keeps line breaks', () => {
    expect(taskFromParts({ title: 'a\u0000b\u0007', text: 'x\r\ny\u001Bz' })).toEqual({ title: 'ab', notes: 'x\nyz' });
  });

  it('cuts a title at the limit exactly, and keeps the whole title in the notes', () => {
    const atLimit = 'a'.repeat(MAX_TITLE_LENGTH);
    expect(taskFromParts({ title: atLimit })).toEqual({ title: atLimit });

    const over = 'b'.repeat(MAX_TITLE_LENGTH + 1);
    const task = taskFromParts({ title: over });
    expect(task!.title.length).toBe(MAX_TITLE_LENGTH);
    expect(task!.title.endsWith('…')).toBe(true);
    expect(task!.notes).toBe(over);
  });

  it('never leaves half an emoji at the end of a cut title', () => {
    const title = 'a'.repeat(MAX_TITLE_LENGTH - 2) + '🚀🚀';
    const task = taskFromParts({ title })!;
    expect(task.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(/[\uD800-\uDBFF]…$/.test(task.title)).toBe(false);
    expect(/[\uD800-\uDBFF]$/.test(task.title)).toBe(false);
  });

  it('treats a title made only of invisible characters as empty', () => {
    expect(taskFromParts({ title: '​‎⁠' })).toBeNull();
    expect(taskFromParts({ title: '​', text: 'Real title' })).toEqual({ title: 'Real title' });
    expect(parseAddHash('#/add?title=%E2%80%8B')).toEqual({ kind: 'new-task' });
  });

  it('keeps emoji built with a zero-width joiner', () => {
    expect(taskFromParts({ title: '👨‍👩‍👧 Family dinner' })).toEqual({ title: '👨‍👩‍👧 Family dinner' });
  });

  it('keeps the whole link when the notes are full, and gives way in the text before it', () => {
    const url = 'https://example.com/' + 'p'.repeat(100);
    const task = taskFromParts({ title: 'Big', text: 'x'.repeat(9000), url })!;
    expect(task.notes!.length).toBeLessThanOrEqual(MAX_NOTES_LENGTH);
    expect(task.notes!.endsWith(url)).toBe(true);
  });

  it('caps the notes, and a huge input costs a bounded amount', () => {
    const task = taskFromParts({ title: 'Big', text: 'x'.repeat(5_000_000) })!;
    expect(task.notes!.length).toBe(MAX_NOTES_LENGTH);
  });
});

describe('share parameters', () => {
  it('reads what the share sheet sends', () => {
    expect(parseShareSearch('?shared_title=Hello&shared_text=World&shared_url=https%3A%2F%2Fexample.com')).toEqual({
      kind: 'add-task',
      source: 'share',
      title: 'Hello',
      notes: 'World\n\nhttps://example.com',
    });
  });

  it('finds the link after a long text in a script that takes nine characters per letter when encoded', () => {
    const text = encodeURIComponent('日本語'.repeat(1000)); // 3,000 letters, 27,000 characters in the address
    const result = parseShareSearch(`?shared_text=${text}&shared_url=${encodeURIComponent('https://example.com/x')}`);
    expect(result).toMatchObject({ kind: 'add-task' });
    expect((result as { notes?: string }).notes).toContain('https://example.com/x');
  });

  it('ignores the names an add link uses and anything else', () => {
    expect(parseShareSearch('?title=Hello&text=x&url=y&task=1')).toBeNull();
    expect(hasShareParams('?title=Hello')).toBe(false);
    expect(hasShareParams('')).toBe(false);
  });

  it('knows a share is present even when it is empty', () => {
    expect(hasShareParams('?shared_title=')).toBe(true);
    expect(parseShareSearch('?shared_title=&shared_text=&shared_url=')).toBeNull();
  });
});

describe('readLaunchAddress', () => {
  const base = 'https://done.example/';

  it('finds nothing in an ordinary address', () => {
    expect(readLaunchAddress(base)).toEqual({ request: null, cleanedAddress: null });
    expect(readLaunchAddress(`${base}#/list/abc`)).toEqual({ request: null, cleanedAddress: null });
    expect(readLaunchAddress(`${base}?task=42`)).toEqual({ request: null, cleanedAddress: null });
  });

  it('leaves someone else\'s hash alone', () => {
    expect(readLaunchAddress(`${base}#access_token=abc&type=signup`)).toEqual({ request: null, cleanedAddress: null });
  });

  it('takes an add link out of the address', () => {
    expect(readLaunchAddress(`${base}#/add?title=Hi`)).toEqual({ request: { kind: 'add-task', source: 'link', title: 'Hi' }, cleanedAddress: '/' });
    expect(readLaunchAddress(`${base}#/add`)).toEqual({ request: { kind: 'new-task' }, cleanedAddress: '/' });
  });

  it('takes a share out of the address and keeps the other parameters', () => {
    const result = readLaunchAddress(`${base}?task=42&shared_title=Hi&shared_text=&shared_url=`);
    expect(result.request).toEqual({ kind: 'add-task', source: 'share', title: 'Hi' });
    expect(result.cleanedAddress).toBe('/?task=42');
  });

  it('cleans an empty share without asking for anything', () => {
    expect(readLaunchAddress(`${base}?shared_title=&shared_text=`)).toEqual({ request: null, cleanedAddress: '/' });
  });

  it('keeps the path of an app served from a folder', () => {
    expect(readLaunchAddress('https://x.example/apps/done/?shared_title=A').cleanedAddress).toBe('/apps/done/');
  });

  it('does not throw on an address it cannot read', () => {
    expect(readLaunchAddress('not a url')).toEqual({ request: null, cleanedAddress: null });
  });
});
