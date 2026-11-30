import { describe, expect, it, vi } from 'vitest';
import { performLaunchRequest } from './useAppLinks.ts';

function actions(addResult = true) {
  return { addTask: vi.fn(() => addResult), openAddBar: vi.fn() };
}

describe('performLaunchRequest', () => {
  it('opens the add bar and adds nothing for a new-task request', () => {
    const a = actions();
    expect(performLaunchRequest({ kind: 'new-task' }, a)).toBe(true);
    expect(a.openAddBar).toHaveBeenCalledTimes(1);
    expect(a.addTask).not.toHaveBeenCalled();
  });

  it('adds one task to the default Tasks list, with notes when there are some', () => {
    const a = actions();
    expect(performLaunchRequest({ kind: 'add-task', title: 'Read', notes: 'Chapter 3' }, a)).toBe(true);
    expect(a.addTask).toHaveBeenCalledTimes(1);
    expect(a.addTask).toHaveBeenCalledWith('Read', 'all', { notes: 'Chapter 3' });
    expect(a.openAddBar).not.toHaveBeenCalled();
  });

  it('passes no notes when there are none', () => {
    const a = actions();
    performLaunchRequest({ kind: 'add-task', title: 'Plain' }, a);
    expect(a.addTask).toHaveBeenCalledWith('Plain', 'all', {});
  });

  it('reports a failed add as it is, and does not try again', () => {
    const a = actions(false);
    expect(performLaunchRequest({ kind: 'add-task', title: 'x' }, a)).toBe(false);
    expect(a.addTask).toHaveBeenCalledTimes(1);
  });
});
