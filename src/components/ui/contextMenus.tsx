import { 
  Pencil, 
  Star, 
  Trash2, 
  Copy, 
  Calendar, 
  Sun, 
  Eye, 
  CircleCheck,
  Circle,
  Plus,
  Settings,
  FolderPlus,
  Palette,
  RotateCcw,
  Pin,
  Globe,
  Tag,
  SquareCheck,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import type { Task, TaskList } from '../../types/index.ts';
import { isDueToday, myDayLabel } from '../../utils/myDay.ts';
import type { ContextMenuData } from '../ui/ContextMenu.tsx';

// Task Context Menu
export function createTaskContextMenu(
  task: Task,
  actions: {
    onEdit: () => void;
    onDelete: () => void;
    onToggleComplete: () => void;
    onToggleImportant: () => void;
    onToggleMyDay: () => void;
    onTogglePin: () => void;
    onToggleGlobalPin: () => void;
    onDuplicate: () => void;
    onAddToMyDay?: () => void;
    onSetDueDate?: () => void;
    onManageCategories?: () => void;
    /** Start selecting several tasks with this one */
    onSelect?: () => void;
    /** This task is already selected */
    selected?: boolean;
  }
): ContextMenuData {
  return {
    x: 0,
    y: 0,
    sections: [
      {
        items: [
          {
            id: 'edit',
            label: 'Edit task',
            icon: <Pencil size={16} />,
            onClick: actions.onEdit,
          },
          {
            id: 'duplicate',
            label: 'Duplicate task',
            icon: <Copy size={16} />,
            onClick: actions.onDuplicate,
          },
          ...(actions.onSelect
            ? [{
                id: 'select',
                label: actions.selected ? 'Unselect' : 'Select',
                icon: <SquareCheck size={16} />,
                onClick: actions.onSelect,
              }]
            : []),
        ],
      },
      {
        items: [
          {
            id: 'complete',
            label: task.completed ? 'Mark as incomplete' : 'Mark as complete',
            icon: task.completed ? <Circle size={16} /> : <CircleCheck size={16} />,
            onClick: actions.onToggleComplete,
          },
          {
            id: 'important',
            label: task.important ? 'Remove from Important' : 'Mark as important',
            icon: <Star size={16} className={task.important ? 'fill-current' : ''} />,
            onClick: actions.onToggleImportant,
          },
          {
            id: 'my-day',
            label: myDayLabel(task),
            icon: <Sun size={16} />,
            disabled: isDueToday(task), // it is there by itself, so there is nothing to add or remove
            onClick: actions.onToggleMyDay,
          },
          {
            id: 'pin',
            label: task.pinned ? 'Unpin from list' : 'Pin to list',
            icon: <Pin size={16} className={task.pinned ? 'fill-current' : ''} />,
            onClick: actions.onTogglePin,
          },
          {
            id: 'global-pin',
            label: task.pinnedGlobally ? 'Unpin globally' : 'Pin globally',
            icon: <Globe size={16} className={task.pinnedGlobally ? 'fill-current' : ''} />,
            onClick: actions.onToggleGlobalPin,
          },
        ],
      },
      {
        items: [
          {
            id: 'due-date',
            label: task.dueDate ? 'Change due date' : 'Set due date',
            icon: <Calendar size={16} />,
            onClick: actions.onSetDueDate || actions.onEdit,
          },
        ],
      },
      {
        items: [
          {
            id: 'categories',
            label: 'Manage tags',
            icon: <Tag size={16} />,
            onClick: actions.onManageCategories || actions.onEdit,
          },
        ],
      },
      {
        items: [
          {
            id: 'delete',
            label: 'Remove task',
            icon: <Trash2 size={16} />,
            onClick: actions.onDelete,
            destructive: true,
            divider: true,
          },
        ],
      },
    ],
  };
}

// List Context Menu
export function createListContextMenu(
  list: TaskList,
  actions: {
    onEdit: () => void;
    onDelete: () => void;
    onDuplicate: () => void;
    onChangeColor: () => void;
    onArchive?: () => void;
    onCreateTask: () => void;
    /** Reorder without dragging (keyboard and screen reader users); `undefined` leaves the item out, `null` switches it off */
    onMoveUp?: (() => void) | null;
    onMoveDown?: (() => void) | null;
  }
): ContextMenuData {
  const isSystemList = list.isSystem;
  
  return {
    x: 0,
    y: 0,
    sections: [
      {
        items: [
          {
            id: 'create-task',
            label: 'Add task',
            icon: <Plus size={16} />,
            onClick: actions.onCreateTask,
          },
        ],
      },
      {
        items: [
          {
            id: 'edit',
            label: isSystemList ? 'View details' : 'Edit list',
            icon: isSystemList ? <Eye size={16} /> : <Pencil size={16} />,
            onClick: actions.onEdit,
          },
          ...(isSystemList ? [] : [
            {
              id: 'duplicate',
              label: 'Duplicate list',
              icon: <Copy size={16} />,
              onClick: actions.onDuplicate,
            },
            {
              id: 'change-color',
              label: 'Change color',
              icon: <Palette size={16} />,
              onClick: actions.onChangeColor,
            },
          ]),
        ],
      },
      ...(isSystemList || actions.onMoveUp === undefined || actions.onMoveDown === undefined ? [] : [
        {
          items: [
            { id: 'move-up', label: 'Move up', icon: <ArrowUp size={16} />, onClick: actions.onMoveUp ?? (() => {}), disabled: actions.onMoveUp === null },
            { id: 'move-down', label: 'Move down', icon: <ArrowDown size={16} />, onClick: actions.onMoveDown ?? (() => {}), disabled: actions.onMoveDown === null },
          ],
        },
      ]),
      ...(isSystemList ? [] : [
        {
          items: [
            {
              id: 'delete',
              label: 'Remove list',
              icon: <Trash2 size={16} />,
              onClick: actions.onDelete,
              destructive: true,
              divider: true,
            },
          ],
        },
      ]),
    ],
  };
}

// General App Context Menu
export function createGeneralContextMenu(
  actions: {
    onCreateTask: () => void;
    onCreateList: () => void;
    onSettings: () => void;
    onRefresh: () => void;
  }
): ContextMenuData {
  return {
    x: 0,
    y: 0,
    sections: [
      {
        items: [
          {
            id: 'create-task',
            label: 'Add task',
            icon: <Plus size={16} />,
            onClick: actions.onCreateTask,
          },
          {
            id: 'create-list',
            label: 'Create new list',
            icon: <FolderPlus size={16} />,
            onClick: actions.onCreateList,
          },
        ],
      },
      {
        items: [
          {
            id: 'refresh',
            label: 'Refresh',
            icon: <RotateCcw size={16} />,
            onClick: actions.onRefresh,
          },
          {
            id: 'settings',
            label: 'Settings',
            icon: <Settings size={16} />,
            onClick: actions.onSettings,
          },
        ],
      },
    ],
  };
}

// Empty Area Context Menu (simplified general menu)
export function createEmptyAreaContextMenu(
  actions: {
    onCreateTask: () => void;
    onCreateList: () => void;
  }
): ContextMenuData {
  return {
    x: 0,
    y: 0,
    sections: [
      {
        items: [
          {
            id: 'create-task',
            label: 'Add task',
            icon: <Plus size={16} />,
            onClick: actions.onCreateTask,
          },
          {
            id: 'create-list',
            label: 'Create new list',
            icon: <FolderPlus size={16} />,
            onClick: actions.onCreateList,
          },
        ],
      },
    ],
  };
}
