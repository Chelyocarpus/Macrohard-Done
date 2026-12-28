import { describe, expect, it, vi } from 'vitest';
import { performLaunchRequest } from './useAppLinks.ts';

function actions() {
  return { askToAdd: vi.fn(), openAddBar: vi.fn() };
}

describe('performLaunchRequest', () => {
  it('opens the add bar and asks about nothing for a new-task request', () => {
    const a = actions();
    expect(performLaunchRequest({ kind: 'new-task' }, a)).toBe(true);
    expect(a.openAddBar).toHaveBeenCalledTimes(1);
    expect(a.askToAdd).not.toHaveBeenCalled();
  });

  // An add link, and the address a share opens, can be opened or built by any page that knows the app's address:
  // neither may create a task by itself.
  it('shows a task, with its notes, to the person', () => {
    const a = actions();
    expect(performLaunchRequest({ kind: 'add-task', title: 'Read', notes: 'Chapter 3' }, a)).toBe(true);
    expect(a.askToAdd).toHaveBeenCalledTimes(1);
    expect(a.askToAdd).toHaveBeenCalledWith({ title: 'Read', notes: 'Chapter 3' });
    expect(a.openAddBar).not.toHaveBeenCalled();
  });

  it('passes no notes when there are none', () => {
    const a = actions();
    performLaunchRequest({ kind: 'add-task', title: 'Plain' }, a);
    expect(a.askToAdd).toHaveBeenCalledWith({ title: 'Plain' });
  });
});
