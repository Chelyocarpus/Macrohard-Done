import { describe, expect, it } from 'vitest';
import { pendingValues, settleEdits, shownValues, type FormEdits } from './liveForm.ts';

type Form = { name: string; emoji: string; shared: boolean };
const saved: Form = { name: 'Work', emoji: '', shared: false };
const typed = (name: string): FormEdits<Form> => ({ name: { value: name, saved: false } });

describe('a form over values that can change behind it', () => {
  it('shows and saves nothing of its own while nothing is changed in it', () => {
    expect(shownValues({}, saved)).toEqual(saved);
    expect(pendingValues({}, saved)).toEqual({});
  });

  it('shows a change made elsewhere in the fields that were not touched, and saves only the touched one', () => {
    const elsewhere = { ...saved, emoji: '🏠', shared: true };
    expect(shownValues(typed('Works'), elsewhere)).toEqual({ name: 'Works', emoji: '🏠', shared: true });
    expect(pendingValues(typed('Works'), elsewhere)).toEqual({ name: 'Works' });
  });

  it('keeps a space at the end in the field and leaves it out of the save, also after the save', () => {
    expect(pendingValues(typed('Work at '), saved)).toEqual({ name: 'Work at' });
    const after = { ...saved, name: 'Work at' };
    const edits = settleEdits(typed('Work at '), after);
    expect(shownValues(edits, after).name).toBe('Work at ');
    expect(pendingValues(edits, after)).toEqual({});
  });

  it('saves a change back to the first value', () => {
    expect(pendingValues(typed('Work'), { ...saved, name: 'Works' })).toEqual({ name: 'Work' });
  });

  it('gives way to a later change made elsewhere once its own was saved', () => {
    const edits = settleEdits(typed('Works'), { ...saved, name: 'Works' });
    const later = { ...saved, name: 'Office' };
    expect(shownValues(edits, later).name).toBe('Office');
    expect(pendingValues(edits, later)).toEqual({});
  });

  it('does not wait any more after a save that the saved values show in another form', () => {
    const edits = settleEdits<Form>({ emoji: { value: '', saved: false } }, { emoji: '' }); // what was written
    const shown = { ...saved, emoji: '🌍' }; // taken from the name, for example
    expect(pendingValues(edits, shown)).toEqual({});
    expect(shownValues(edits, shown).emoji).toBe('🌍');
  });

  it('does the same after typing something and taking it back', () => {
    const edits = settleEdits(typed('Work'), saved); // the field holds what is saved: nothing is waiting
    expect(pendingValues(edits, { ...saved, name: 'Office' })).toEqual({});
  });

  it('keeps a change that is still waiting when the same field changes elsewhere: it is the later one', () => {
    expect(shownValues(typed('Works'), { ...saved, name: 'Office' }).name).toBe('Works');
    expect(pendingValues(typed('Works'), { ...saved, name: 'Office' })).toEqual({ name: 'Works' });
  });

  it('never saves an empty required text, but saves the other changes', () => {
    const edits: FormEdits<Form> = { ...typed('  '), shared: { value: true, saved: false } };
    expect(shownValues(edits, saved).name).toBe('  ');
    expect(pendingValues(edits, saved, ['name'])).toEqual({ shared: true });
    expect(pendingValues({ emoji: { value: '', saved: false } }, { ...saved, emoji: '🏠' }, ['name'])).toEqual({ emoji: '' });
  });

  it('returns the same object when nothing was saved since', () => {
    const edits = typed('Works');
    expect(settleEdits(edits, saved)).toBe(edits);
    const settled = settleEdits(edits, { ...saved, name: 'Works' });
    expect(settleEdits(settled, { ...saved, name: 'Works' })).toBe(settled);
  });
});
