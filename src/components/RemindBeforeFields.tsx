import { useState } from 'react';
import { TriangleAlert, Bell } from 'lucide-react';
import { Button } from './ui/Button.tsx';
import { cn } from '../utils/cn.ts';
import { formatDate, formatTime } from '../utils/dateUtils.ts';
import {
  OFFSET_UNITS,
  REMIND_BEFORE_PRESETS,
  offsetFromParts,
  remindMoment,
  splitOffset,
  type OffsetUnit,
} from '../utils/reminderTime.ts';

interface RemindBeforeFieldsProps {
  /** The moment the task is due; null when it has no due date or no due time (there is nothing to count back from) */
  due: Date | null;
  /** Minutes before the due time, or undefined when none is chosen yet */
  value: number | undefined;
  onChange: (minutes: number) => void;
}

const UNIT_LABEL: Record<OffsetUnit, string> = { minutes: 'minutes', hours: 'hours', days: 'days', weeks: 'weeks' };

/**
 * The "Before due time" half of the reminder picker: buttons for the usual amounts, a custom number with a unit, and a
 * line that says exactly when the alert will come. With no due time it only says what is missing.
 *
 * Pitfalls guarded against: a custom amount that is empty, zero, fractional or longer than a year is not accepted (the
 * last valid choice stays, and the field says why); a chosen time that is already over says that no alert will come.
 */
export function RemindBeforeFields({ due, value, onChange }: RemindBeforeFieldsProps) {
  const isPreset = value !== undefined && REMIND_BEFORE_PRESETS.some((preset) => preset.minutes === value);
  const custom = value !== undefined && !isPreset ? splitOffset(value) : null;
  const [amount, setAmount] = useState(custom ? String(custom.value) : '');
  const [unit, setUnit] = useState<OffsetUnit>(custom?.unit ?? 'minutes');
  const [problem, setProblem] = useState('');

  if (!due) {
    return (
      <div className="flex gap-3 rounded-xl border border-line bg-sidebar p-4" role="status">
        <TriangleAlert size={18} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />
        <p className="text-sm text-ink">
          This reminder counts back from the due time. Set a due date with a time first, then come back here.
        </p>
      </div>
    );
  }

  const apply = (nextAmount: string, nextUnit: OffsetUnit) => {
    setAmount(nextAmount);
    setUnit(nextUnit);
    if (nextAmount.trim() === '') {
      setProblem('');
      return;
    }
    const minutes = /^\d+$/.test(nextAmount.trim()) ? offsetFromParts(Number(nextAmount), nextUnit) : undefined;
    if (minutes === undefined) {
      setProblem('Use a whole number, at least 1 and at most 52 weeks.');
      return;
    }
    setProblem('');
    onChange(minutes);
  };

  const at = value === undefined ? null : remindMoment(due, value);
  const passed = at !== null && at.getTime() <= Date.now();

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Due {formatDate(due)} at {formatTime(due)}
      </p>

      <div className="grid grid-cols-2 gap-2" role="group" aria-label="How long before the due time">
        {REMIND_BEFORE_PRESETS.map((preset) => (
          <Button
            key={preset.minutes}
            variant="secondary"
            size="sm"
            aria-pressed={value === preset.minutes}
            onClick={() => {
              setAmount('');
              setProblem('');
              onChange(preset.minutes);
            }}
            className={cn('h-10 justify-start', value === preset.minutes && 'bg-accent/10 text-accent ring-1 ring-accent/40 hover:bg-accent/15')}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      <div>
        <label htmlFor="remind-before-amount" className="mb-2 block text-sm font-medium text-ink">Or a custom amount</label>
        <div className="flex gap-2">
          <input
            id="remind-before-amount"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={amount}
            onChange={(event) => apply(event.target.value, unit)}
            aria-invalid={problem !== ''}
            aria-describedby={problem ? 'remind-before-problem' : undefined}
            placeholder="e.g. 45"
            className="w-28 rounded-lg border border-field bg-canvas p-3 transition-colors focus:border-accent focus:ring-2 focus:ring-accent"
          />
          <select
            aria-label="Unit"
            value={unit}
            onChange={(event) => apply(amount, event.target.value as OffsetUnit)}
            className="rounded-lg border border-field bg-canvas px-3 py-2 text-sm"
          >
            {OFFSET_UNITS.map((name) => <option key={name} value={name}>{UNIT_LABEL[name]} before</option>)}
          </select>
        </div>
        {problem && <p id="remind-before-problem" className="mt-2 text-xs text-overdue" role="alert">{problem}</p>}
      </div>

      {at && (
        <div className={cn('flex gap-3 rounded-xl border p-4', passed ? 'border-important/50' : 'border-accent/30 bg-accent/10')} role="status">
          {passed
            ? <TriangleAlert size={18} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />
            : <Bell size={18} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden="true" />}
          <p className="text-sm text-ink">
            {passed
              ? `That time (${formatDate(at)} at ${formatTime(at)}) has already passed, so there will be no alert.`
              : `You will be reminded ${formatDate(at)} at ${formatTime(at)}.`}
          </p>
        </div>
      )}
    </div>
  );
}
