import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DURATION, ERROR_DURATION, UNDO_DURATION, useToastStore } from './toastStore.ts';

const store = () => useToastStore.getState();

describe('durations', () => {
  beforeEach(() => store().clearAllToasts());

  it('keeps messages for 8 seconds (errors 10, messages with Undo 15)', () => {
    expect(DEFAULT_DURATION).toBe(8000);
    expect(UNDO_DURATION).toBe(15000);
    expect(ERROR_DURATION).toBe(10000);
    store().showSuccess('a');
    store().showUndo('b', 'c', () => {});
    store().showError('d');
    expect(store().toasts.map((t) => t.duration)).toEqual([8000, 15000, 10000]);
  });
});

describe('a burst of messages', () => {
  beforeEach(() => store().clearAllToasts());

  it('shows the same plain message once, however often it is added', () => {
    store().showSuccess('Added to My Day');
    store().showSuccess('Added to My Day');
    store().showSuccess('Added to My Day');
    expect(store().toasts).toHaveLength(1);
  });

  it('keeps messages that differ in text, description or kind', () => {
    store().showSuccess('Saved');
    store().showSuccess('Saved', 'Due tomorrow');
    store().showError('Saved');
    expect(store().toasts).toHaveLength(3);
  });

  it('keeps at most 3 messages and drops the oldest first', () => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) store().showInfo(name);
    expect(store().toasts.map((t) => t.title)).toEqual(['c', 'd', 'e']);
  });

  it('drops a plain message before one with an Undo button', () => {
    const undo = vi.fn();
    store().showUndo('Task deleted', 'one', undo);
    store().showInfo('a');
    store().showInfo('b');
    store().showInfo('c');
    expect(store().toasts.map((t) => t.title)).toEqual(['Task deleted', 'b', 'c']);
    expect(store().undoLatest()).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('never drops an Undo button: with only Undo messages left, the list grows past 3', () => {
    const undos = [vi.fn(), vi.fn(), vi.fn()];
    undos.forEach((fn, i) => store().showUndo(`Deleted ${i + 1}`, 'x', fn));
    store().showInfo('new');
    expect(store().toasts.map((t) => t.title)).toEqual(['Deleted 1', 'Deleted 2', 'Deleted 3', 'new']);
    // the oldest Undo is still reachable, and runs exactly once
    store().toasts[0].action?.onClick();
    expect(undos[0]).toHaveBeenCalledTimes(1);
    expect(store().toasts.map((t) => t.title)).toEqual(['Deleted 2', 'Deleted 3', 'new']);
  });

  it('never drops or merges a reminder (buttons, stays until closed)', () => {
    const done = [vi.fn(), vi.fn()];
    const reminder = (onDone: () => void) => ({ title: 'Call mum', description: 'Due now', variant: 'info' as const, duration: 0, buttonGroups: [{ label: 'Answer', buttons: [{ label: 'Done', onClick: onDone }] }] });
    store().addToast(reminder(done[0])); // same text: still two, each has its own buttons
    store().addToast(reminder(done[1]));
    store().showInfo('a');
    store().showInfo('b');
    store().showInfo('c');
    expect(store().toasts.map((t) => t.title)).toEqual(['Call mum', 'Call mum', 'c']);
    // each reminder still has its button, and the button runs its own answer once
    const reminders = store().toasts.filter((t) => t.title === 'Call mum');
    reminders.forEach((t) => expect(t.buttonGroups?.[0].buttons).toHaveLength(1));
    reminders[0].buttonGroups?.[0].buttons[0].onClick();
    expect(done[0]).toHaveBeenCalledTimes(1);
    expect(done[1]).not.toHaveBeenCalled();
    reminders[1].buttonGroups?.[0].buttons[0].onClick();
    expect(done[1]).toHaveBeenCalledTimes(1);
  });

  it('keeps a message with no duration at all (it stays until closed)', () => {
    store().addToast({ title: 'no timer', variant: 'info', duration: undefined });
    store().showInfo('a');
    store().showInfo('b');
    store().showInfo('c');
    expect(store().toasts.map((t) => t.title)).toEqual(['no timer', 'b', 'c']);
  });

  it('keeps a message that stays until closed, even without buttons', () => {
    store().showInfo('sticky', undefined, 0);
    store().showInfo('a');
    store().showInfo('b');
    store().showInfo('c');
    expect(store().toasts.map((t) => t.title)).toEqual(['sticky', 'b', 'c']);
  });

  it('keeps two identical Undo messages, so each can undo its own task', () => {
    const first = vi.fn();
    const second = vi.fn();
    store().showUndo('Task completed', 'same', first);
    store().showUndo('Task completed', 'same', second);
    expect(store().toasts).toHaveLength(2);
    // each card undoes its own task, once
    store().toasts[0].action?.onClick();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    store().toasts[0].action?.onClick();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(store().toasts).toHaveLength(0);
  });
});

describe('undoLatest', () => {
  beforeEach(() => store().clearAllToasts());

  it('returns false and changes nothing when there is no Undo toast', () => {
    store().showSuccess('Saved');
    expect(store().undoLatest()).toBe(false);
    expect(store().toasts).toHaveLength(1);
  });

  it('runs the newest Undo once and closes its toast', () => {
    const first = vi.fn();
    const second = vi.fn();
    store().showUndo('Task deleted', 'one', first);
    store().showUndo('Task completed', 'two', second);

    expect(store().undoLatest()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(store().toasts).toHaveLength(1);
  });

  it('undoes the older action on a second press and nothing after that', () => {
    const first = vi.fn();
    const second = vi.fn();
    store().showUndo('a', 'one', first);
    store().showUndo('b', 'two', second);

    expect(store().undoLatest()).toBe(true);
    expect(store().undoLatest()).toBe(true);
    expect(store().undoLatest()).toBe(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('does not run an action that is not labelled Undo', () => {
    const run = vi.fn();
    store().addToast({ title: 'Other', variant: 'info', action: { label: 'Open', onClick: run } });
    expect(store().undoLatest()).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('is safe when the toast button was already pressed by hand', () => {
    const run = vi.fn();
    store().showUndo('a', 'one', run);
    const toast = store().toasts[0];
    toast.action?.onClick(); // user clicks the button...
    toast.action?.onClick(); // ...a double click
    expect(run).toHaveBeenCalledTimes(1);
    expect(store().undoLatest()).toBe(false);
  });
});
