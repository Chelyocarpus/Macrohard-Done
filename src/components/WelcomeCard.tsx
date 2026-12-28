import type { ReactNode } from 'react';
import { Keyboard, Plus, Sun } from 'lucide-react';
import { useWelcomeStore } from '../stores/welcomeStore.ts';
import { useSyncStore } from '../stores/syncStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { Button } from './ui/Button.tsx';
import { cn } from '../utils/cn.ts';

const kbd = (key: string) => <kbd className="px-2 py-1 bg-hover rounded text-xs font-mono">{key}</kbd>;

function Hint({ icon, title, children, className }: { icon: ReactNode; title: string; children: ReactNode; className?: string }) {
  return (
    <li className={cn('flex items-start gap-3', className)}>
      <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent" aria-hidden="true">{icon}</span>
      <div className="min-w-0">
        <h4 className="text-sm font-medium text-ink">{title}</h4>
        <p className="text-sm text-muted">{children}</p>
      </div>
    </li>
  );
}

/**
 * What a first, empty My Day page shows in place of the plain empty message: three short hints (the add bar, what My Day is,
 * the shortcuts, which a phone layout leaves out), a button that adds one example task, and a way to dismiss it. It is shown by `useShowWelcome`, which
 * decides when, and never comes back once dismissed on this device.
 */
export function WelcomeCard() {
  const dismiss = useWelcomeStore((state) => state.dismiss);
  const addExample = useWelcomeStore((state) => state.addExample);
  const canSignIn = useSyncStore((state) => state.phase !== 'off' && state.identity === null);

  // The pressed button disappears with the card, which would drop keyboard focus to the top of the page. The page title
  // takes it (it can hold focus by code only), as it does when you move between pages.
  const then = (action: () => void) => () => {
    action();
    document.getElementById('view-title')?.focus();
  };

  return (
    <section aria-labelledby="welcome-title" className="mx-auto my-4 max-w-lg rounded-xl border border-line bg-canvas p-5">
      <h3 id="welcome-title" className="text-xl font-medium text-ink">Welcome to Done</h3>
      <p className="mt-1 text-sm text-muted">Your tasks stay on this device. Here is how to start.</p>

      <ul className="mt-4 space-y-4">
        <Hint icon={<Plus size={18} />} title="Add a task at the bottom of the page">
          Add a day, a time or a ! to the title and it is set for you. "Call Mom tomorrow !" is due tomorrow and marked important.
        </Hint>
        <Hint icon={<Sun size={18} />} title="My Day is your plan for today">
          Tasks due today show up here by themselves. Tap the sun on any other task to add it. Tomorrow it starts empty again.
        </Hint>
        {/* Under 700 px the app is a phone layout: no keyboard to point at */}
        <Hint className="hidden md:flex" icon={<Keyboard size={18} />} title="Keys are faster">
          Press {kbd('N')} for a new task and {kbd('?')} to see all the shortcuts.
        </Hint>
      </ul>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button onClick={then(addExample)}>Add an example task</Button>
        <Button variant="ghost" onClick={then(dismiss)}>Got it</Button>
      </div>
      {/* A quiet extra, only when signing in is possible: it must not compete with the two buttons above */}
      {canSignIn && (
        <p className="mt-4 text-xs text-muted">
          Want your tasks on other devices?{' '}
          <button type="button" className="text-accent underline" onClick={() => useUiStore.getState().setSignInOpen(true)}>Sign in</button>
        </p>
      )}
    </section>
  );
}
