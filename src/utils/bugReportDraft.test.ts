import { describe, expect, it } from 'vitest';
import type { KeyValueStorage } from './profiles.ts';
import { REPORT_LIMITS } from './bugReport.ts';
import { BUG_REPORT_DRAFT_KEY, clearDraft, clearDraftIfSent, editDraft, loadDraft, markAttempted, newDraft, saveDraft, type Draft } from './bugReportDraft.ts';

const ID_A = '3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';
const ID_B = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: KeyValueStorage & { data: Map<string, string> } = {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
  return storage;
}

const draft: Draft = { id: ID_A, text: 'The Add button does nothing', includeDetails: true, attempted: false };

describe('newDraft', () => {
  it('is empty, with the details switched on and a new id', () => {
    expect(newDraft(() => ID_A)).toEqual({ id: ID_A, text: '', includeDetails: true, attempted: false });
  });
});

describe('saveDraft and loadDraft', () => {
  it('round-trips a draft', () => {
    const storage = fakeStorage();
    expect(saveDraft(storage, draft)).toBe(true);
    expect(loadDraft(storage)).toEqual(draft);
  });

  it('keeps an attempted draft, even if its text was cleared (the id still matters)', () => {
    const storage = fakeStorage();
    expect(saveDraft(storage, { ...draft, text: '', attempted: true })).toBe(true);
    expect(loadDraft(storage)).toEqual({ ...draft, text: '', attempted: true });
  });

  it('removes the draft instead of saving one with nothing written', () => {
    const storage = fakeStorage();
    saveDraft(storage, draft);
    expect(saveDraft(storage, { ...draft, text: '  \n ' })).toBe(true);
    expect(storage.data.has(BUG_REPORT_DRAFT_KEY)).toBe(false);
  });

  it('has nothing to load when nothing was saved, or there is no storage', () => {
    expect(loadDraft(fakeStorage())).toBeNull();
    expect(loadDraft(null)).toBeNull();
    expect(saveDraft(null, draft)).toBe(false);
  });

  it.each([
    ['text that is not JSON', '{nope'],
    ['JSON that is not an object', '5'],
    ['null', 'null'],
    ['an id that is not a UUID', JSON.stringify({ ...draft, id: 'abc' })],
    ['an id with a path in it', JSON.stringify({ ...draft, id: '../../x' })],
    ['text that is not a string', JSON.stringify({ ...draft, text: 5 })],
    ['text over the limit', JSON.stringify({ ...draft, text: 'a'.repeat(REPORT_LIMITS.text + 1) })],
    ['a details switch that is not true or false', JSON.stringify({ ...draft, includeDetails: 'yes' })],
    ['an attempted flag that is missing', JSON.stringify({ id: ID_A, text: 'x', includeDetails: true })],
  ])('ignores %s', (_name, saved) => {
    expect(loadDraft(fakeStorage({ [BUG_REPORT_DRAFT_KEY]: saved }))).toBeNull();
  });

  it('drops unknown fields on load', () => {
    const saved = JSON.stringify({ ...draft, extra: 'x' });
    expect(loadDraft(fakeStorage({ [BUG_REPORT_DRAFT_KEY]: saved }))).toEqual(draft);
  });

  it('does not throw when storage throws, and says the draft is not saved', () => {
    const broken: KeyValueStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('full'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(loadDraft(broken)).toBeNull();
    expect(saveDraft(broken, draft)).toBe(false);
    expect(() => clearDraft(broken)).not.toThrow();
  });

  it('says the draft is not saved when the browser accepts the write but drops it', () => {
    const forgetful: KeyValueStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    expect(saveDraft(forgetful, draft)).toBe(false);
  });
});

describe('clearDraftIfSent', () => {
  it('forgets the draft of the report that was sent', () => {
    const storage = fakeStorage();
    saveDraft(storage, { ...draft, attempted: true });
    clearDraftIfSent(storage, ID_A);
    expect(storage.data.has(BUG_REPORT_DRAFT_KEY)).toBe(false);
  });

  it('keeps a newer draft: the sent report was edited and sent under a new id while the first send was still under way', () => {
    const storage = fakeStorage();
    const edited = editDraft({ ...draft, attempted: true }, { text: 'A better description' }, () => ID_B);
    saveDraft(storage, edited);
    clearDraftIfSent(storage, ID_A);
    expect(loadDraft(storage)).toEqual(edited);
  });

  it('removes a damaged draft, and does nothing when there is none or no storage', () => {
    const storage = fakeStorage({ [BUG_REPORT_DRAFT_KEY]: '{not json' });
    clearDraftIfSent(storage, ID_A);
    expect(storage.data.has(BUG_REPORT_DRAFT_KEY)).toBe(false);
    expect(() => clearDraftIfSent(fakeStorage(), ID_A)).not.toThrow();
    expect(() => clearDraftIfSent(null, ID_A)).not.toThrow();
  });
});

describe('clearDraft', () => {
  it('forgets the draft', () => {
    const storage = fakeStorage();
    saveDraft(storage, draft);
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();
  });
});

describe('editDraft', () => {
  const ids = () => ID_B;

  it('changes the text and keeps the id while no send was made', () => {
    expect(editDraft(draft, { text: 'new text' }, ids)).toEqual({ ...draft, text: 'new text' });
    expect(editDraft(draft, { includeDetails: false }, ids)).toEqual({ ...draft, includeDetails: false });
  });

  it('returns the very same draft when nothing changed', () => {
    expect(editDraft(draft, { text: draft.text, includeDetails: true }, ids)).toBe(draft);
    const attempted = { ...draft, attempted: true };
    expect(editDraft(attempted, { text: draft.text }, ids)).toBe(attempted);
  });

  it('gives changed content a NEW id after a send that did not end in "sent", so the change can not be lost as a "known" report', () => {
    const attempted: Draft = { ...draft, attempted: true };
    expect(editDraft(attempted, { text: 'edited' }, ids)).toEqual({ id: ID_B, text: 'edited', includeDetails: true, attempted: false });
    expect(editDraft(attempted, { includeDetails: false }, ids)).toMatchObject({ id: ID_B, attempted: false });
  });

  it('keeps asking for new ids only as often as a send was attempted', () => {
    let calls = 0;
    const counting = () => { calls += 1; return ID_B; };
    let current = editDraft(draft, { text: 'a' }, counting);
    current = editDraft(current, { text: 'ab' }, counting);
    expect(calls).toBe(0);
    current = editDraft(markAttempted(current), { text: 'abc' }, counting);
    expect(calls).toBe(1);
    expect(current.attempted).toBe(false);
  });
});

describe('markAttempted', () => {
  it('marks the draft, and is the same draft when it was marked already', () => {
    const marked = markAttempted(draft);
    expect(marked).toEqual({ ...draft, attempted: true });
    expect(markAttempted(marked)).toBe(marked);
  });
});
