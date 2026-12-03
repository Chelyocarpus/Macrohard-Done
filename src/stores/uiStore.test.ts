import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from './uiStore.ts';

describe('ticked tasks (bulk selection)', () => {
  beforeEach(() => {
    useUiStore.setState({ checkedTaskIds: [], rangeAnchorId: null, selectedTaskId: null });
  });
  const ids = () => useUiStore.getState().checkedTaskIds;

  it('ticks and unticks one task and forgets the range start', () => {
    useUiStore.getState().setChecked(['a', 'b'], 'a');
    useUiStore.getState().toggleChecked('c');
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(useUiStore.getState().rangeAnchorId).toBeNull();
    useUiStore.getState().toggleChecked('b');
    expect(ids()).toEqual(['a', 'c']);
  });

  it('replaces the ticked tasks without duplicates and keeps the range start', () => {
    useUiStore.getState().setChecked(['a', 'b', 'a'], 'a');
    expect(ids()).toEqual(['a', 'b']);
    expect(useUiStore.getState().rangeAnchorId).toBe('a');
  });

  it('does not change the state (so nothing redraws) when nothing differs', () => {
    useUiStore.getState().setChecked(['a', 'b'], 'a');
    const before = useUiStore.getState();
    useUiStore.getState().setChecked(['a', 'b'], 'a');
    expect(useUiStore.getState()).toBe(before);
    useUiStore.getState().retainChecked(['a', 'b', 'c']);
    expect(useUiStore.getState()).toBe(before);
    useUiStore.getState().clearChecked();
    const cleared = useUiStore.getState();
    useUiStore.getState().clearChecked();
    expect(useUiStore.getState()).toBe(cleared);
  });

  it('forgets ticked tasks that are not shown any more', () => {
    useUiStore.getState().setChecked(['a', 'b', 'c'], 'b');
    useUiStore.getState().retainChecked(['c', 'a']);
    expect(ids()).toEqual(['a', 'c']);
    expect(useUiStore.getState().rangeAnchorId).toBe('b');
    useUiStore.getState().retainChecked([]);
    expect(ids()).toEqual([]);
    expect(useUiStore.getState().rangeAnchorId).toBeNull();
  });
});

describe('a task waiting for the person to confirm (from an add link)', () => {
  beforeEach(() => {
    useUiStore.setState({ pendingAdd: null });
  });
  const pending = () => useUiStore.getState().pendingAdd;

  it('holds nothing until a link asks', () => {
    expect(pending()).toBeNull();
    expect(useUiStore.getState().takePendingAdd()).toBeNull();
  });

  it('is handed over once: a second confirm (a double click) gets nothing, so the task is added once', () => {
    useUiStore.getState().askToAdd({ title: 'Buy milk', notes: 'Two litres' });
    expect(pending()).toEqual({ title: 'Buy milk', notes: 'Two litres' });
    expect(useUiStore.getState().takePendingAdd()).toEqual({ title: 'Buy milk', notes: 'Two litres' });
    expect(pending()).toBeNull();
    expect(useUiStore.getState().takePendingAdd()).toBeNull();
  });

  it('keeps the task on screen when a second link arrives, so the text cannot change before the person presses Add', () => {
    useUiStore.getState().askToAdd({ title: 'First' });
    const shown = pending();
    useUiStore.getState().askToAdd({ title: 'Second' });
    expect(pending()).toBe(shown);
    expect(useUiStore.getState().takePendingAdd()).toEqual({ title: 'First' });
    expect(useUiStore.getState().takePendingAdd()).toBeNull();
  });

  it('accepts a new link once the first was added or cancelled', () => {
    useUiStore.getState().askToAdd({ title: 'First' });
    useUiStore.getState().cancelPendingAdd();
    useUiStore.getState().askToAdd({ title: 'Second' });
    expect(pending()).toEqual({ title: 'Second' });
  });

  it('forgets the task on cancel', () => {
    useUiStore.getState().askToAdd({ title: 'Nope' });
    useUiStore.getState().cancelPendingAdd();
    expect(pending()).toBeNull();
    expect(useUiStore.getState().takePendingAdd()).toBeNull();
  });
});

describe("the What's new dialog", () => {
  beforeEach(() => useUiStore.setState({ whatsNew: null }));

  it('opens for a request and closes again', () => {
    useUiStore.getState().openWhatsNew({ kind: 'incoming' });
    expect(useUiStore.getState().whatsNew).toEqual({ kind: 'incoming' });
    useUiStore.getState().closeWhatsNew();
    expect(useUiStore.getState().whatsNew).toBeNull();
  });

  it('does not change the state (so nothing redraws) when it is closed already', () => {
    const before = useUiStore.getState();
    useUiStore.getState().closeWhatsNew();
    expect(useUiStore.getState()).toBe(before);
  });
});
