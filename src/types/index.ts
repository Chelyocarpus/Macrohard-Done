export interface Task {
  id: string;
  title: string;
  notes?: string;
  completed: boolean;
  important: boolean;
  myDay: boolean;
  myDayDate?: string; // Local day (yyyy-MM-dd) the task was added to My Day; My Day is emptied when that day is over
  pinned: boolean; // Pin task to top of its list
  pinnedGlobally: boolean; // Pin task to top of all views
  dueDate?: Date;
  dueTime?: number; // Time of day the task is due, in minutes after midnight (0-1439, local time). Only meaningful with a due date.
  reminder?: Date; // A fixed reminder time. A task has this or `remindBefore`, not both.
  remindBefore?: number; // Remind this many minutes before the due date and time (0 = at that time). Counts back from `dueDate` + `dueTime`.
  snoozedUntil?: Date; // A snoozed reminder alerts again at this time instead. Cleared when the task is completed or its reminder time changes.
  repeat?: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  repeatDays?: number[]; // 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday
  repeatInterval?: number; // Every N days/weeks/months/years (1 when missing)
  repeatAnchor?: 'due' | 'completion'; // Count the next date from the due date (default) or from the day it was completed
  repeatSpawnedId?: string; // Set on a completed repeating task: the id of the next occurrence that completing it created
  order: number; // Place in its list, smallest first. Not always whole: a moved task gets a number between its neighbours (utils/listOrder.ts)
  createdAt: Date;
  updatedAt: Date;
  listId: string;
  categoryIds: string[]; // Array of category IDs assigned to this task
  steps: SubTask[];
}

export interface SubTask {
  id: string;
  title: string;
  completed: boolean;
  createdAt: Date;
}

export interface TaskList {
  id: string;
  name: string;
  emoji?: string;
  color?: string;
  isSystem: boolean;
  taskCount: number;
  groupId?: string | null;
  order: number;
  createdAt: Date;
  sortMode?: ListSortMode; // How tasks are ordered in this list (manual when missing)
  sortReverse?: boolean;
  showCompleted?: boolean; // false hides the "Completed" section (shown when missing)
  addToTop?: boolean; // New tasks go to the top of the list instead of the bottom
  updatedAt?: Date; // Last change of anything but its place. Two open windows use both times to keep the later change (utils/windowSync.ts)
  movedAt?: Date; // Last time it was put in another place or group
}

export type ListSortMode = 'manual' | 'importance' | 'dueDate' | 'myDay' | 'alphabetical' | 'created';

export interface ListGroup {
  id: string;
  name: string;
  emoji?: string;
  color?: string;
  collapsed: boolean;
  order: number;
  createdAt: Date;
  overrideListIcons?: boolean;
  updatedAt?: Date; // As for lists
  movedAt?: Date;
}

export interface Category {
  id: string;
  name: string;
  color?: string;
  emoji?: string;
  description?: string;
  order: number; // Place among the tags, smallest first, as for tasks. The store keeps its tags sorted by it.
  createdAt: Date;
  updatedAt: Date;
  movedAt?: Date; // Last time it was put in another place
}

export interface TaskFilter {
  listId?: string;
  completed?: boolean;
  important?: boolean;
  dueDate?: 'today' | 'tomorrow' | 'week' | 'overdue';
  search?: string;
  categoryIds?: string[]; // Filter by specific categories
}

export interface TimePreset {
  id: string;
  label: string;
  hour: number;
  minute: number;
  isCustom: boolean;
  createdAt: Date;
}

export type ViewType = 'my-day' | 'important' | 'planned' | 'all' | 'list' | 'category' | 'search' | 'settings' | 'plans';

/** Light, dark, or follow the device */
export type ThemePreference = 'system' | 'light' | 'dark';

/**
 * How much a task card shows (compact is the default). Minimal: the title and due date on one line. Compact: all details
 * on one line under the title. Comfortable: also the note and the next open step. See components/TaskMeta.tsx.
 */
export type RowDensity = 'compact' | 'comfortable' | 'minimal';

export interface ToastButton {
  label: string;
  /** A longer name for screen readers when the label alone is too short ("10 min" -> "Snooze 10 minutes") */
  ariaLabel?: string;
  /** The main answer of its group, drawn as a filled button */
  primary?: boolean;
  onClick: () => void;
}

export interface ToastButtonGroup {
  /** Read out by screen readers for the group, e.g. "Snooze" */
  label: string;
  /** `choice`: one choice among several (a segmented control, e.g. snooze lengths); `actions` (default): separate buttons */
  style?: 'choice' | 'actions';
  buttons: ToastButton[];
}

export interface Toast {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'error' | 'warning' | 'info';
  duration?: number; // Auto-dismiss time in milliseconds, undefined means no auto-dismiss
  action?: { label: string; onClick: () => void }; // Optional button, e.g. "Undo"
  secondaryAction?: { label: string; onClick: () => void }; // Optional second button beside it, e.g. "What's new"
  buttonGroups?: ToastButtonGroup[]; // Rows of buttons under the text, e.g. a reminder's snooze choices, then Done and Open
  icon?: 'alarm'; // Replaces the variant's icon, e.g. an alarm clock for a reminder
  createdAt: Date;
}

export interface AppState {
  tasks: Task[];
  lists: TaskList[];
  listGroups: ListGroup[];
  categories: Category[];
  currentView: ViewType;
  currentListId?: string;
  currentCategoryId?: string; // For category view filtering
  searchQuery: string;
  /** What is shown: follows `themePreference` (and the device, when that is "system") */
  darkMode: boolean;
  themePreference: ThemePreference;
  rowDensity: RowDensity;
  sidebarCollapsed: boolean;
  customTimePresets: TimePreset[];
  disabledBuiltInPresets: string[]; // IDs of built-in presets that have been disabled/removed
}
