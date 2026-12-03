import { beforeEach, describe, expect, it, vi } from 'vitest';

const addTaskFromText = vi.hoisted(() => vi.fn<(text: string) => boolean>(() => true));
vi.mock('../utils/addTaskFromText.ts', () => ({ addTaskFromText }));

import { useWelcomeStore } from './welcomeStore.ts';
import { WELCOME_DISMISSED_KEY, WELCOME_EXAMPLE_TEXT } from '../utils/welcome.ts';

class FakeLocalStorage {
  data = new Map<string, string>();
  failWrites = false;
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('quota exceeded');
    this.data.set(key, value);
  }
  removeItem(key: string) { this.data.delete(key); }
}

let fake: FakeLocalStorage;

beforeEach(() => {
  fake = new FakeLocalStorage();
  vi.stubGlobal('localStorage', fake);
  addTaskFromText.mockReset();
  addTaskFromText.mockReturnValue(true);
  useWelcomeStore.setState({ dismissed: false });
});

describe('welcome store', () => {
  it('dismisses the card and remembers it on this device', () => {
    useWelcomeStore.getState().dismiss();
    expect(useWelcomeStore.getState().dismissed).toBe(true);
    expect(fake.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('still hides the card for this visit when the choice cannot be saved', () => {
    fake.failWrites = true;
    expect(() => useWelcomeStore.getState().dismiss()).not.toThrow();
    expect(useWelcomeStore.getState().dismissed).toBe(true);
    expect(fake.data.size).toBe(0);
  });

  it('adds the example task, then hides the card', () => {
    useWelcomeStore.getState().addExample();
    expect(addTaskFromText).toHaveBeenCalledTimes(1);
    expect(addTaskFromText).toHaveBeenCalledWith(WELCOME_EXAMPLE_TEXT);
    expect(useWelcomeStore.getState().dismissed).toBe(true);
    expect(fake.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('adds the example only once when the button is pressed twice', () => {
    const { addExample } = useWelcomeStore.getState();
    addExample();
    addExample();
    expect(addTaskFromText).toHaveBeenCalledTimes(1);
  });

  it('adds nothing, and hides the card, when another window has already dismissed it', () => {
    fake.data.set(WELCOME_DISMISSED_KEY, '1'); // saved by another window; this window's flag was read at start
    useWelcomeStore.getState().addExample();
    expect(addTaskFromText).not.toHaveBeenCalled();
    expect(useWelcomeStore.getState().dismissed).toBe(true);
  });

  it('adds nothing when the card was already dismissed', () => {
    useWelcomeStore.getState().dismiss();
    useWelcomeStore.getState().addExample();
    expect(addTaskFromText).not.toHaveBeenCalled();
  });

  it('keeps the card when the task could not be added', () => {
    addTaskFromText.mockReturnValue(false);
    useWelcomeStore.getState().addExample();
    expect(useWelcomeStore.getState().dismissed).toBe(false);
    expect(fake.data.size).toBe(0);

    addTaskFromText.mockReturnValue(true); // a second try works
    useWelcomeStore.getState().addExample();
    expect(addTaskFromText).toHaveBeenCalledTimes(2);
    expect(useWelcomeStore.getState().dismissed).toBe(true);
  });
});
