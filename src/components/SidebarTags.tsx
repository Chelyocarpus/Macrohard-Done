import { Tag } from 'lucide-react';
import { DndContext, type DragEndEvent, type useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useTaskStore } from '../stores/taskStore.ts';
import { useHeldTap } from '../hooks/useHeldTap.ts';
import { HOVER_TINT_CLASS, hoverTintStyle, selectionStyle } from '../utils/accentTheme.ts';
import { withCount } from '../utils/accessibleNames.ts';
import { rowOrderCollision } from '../utils/listDnd.ts';
import { cn } from '../utils/cn.ts';
import type { Category } from '../types/index.ts';
import { TagGlyph } from './SidebarGlyphs.tsx';
import { HeadingAction, ROW_CLASSES, SectionHeading, draggedRowStyle, DRAGGED_ROW_CLASS } from './SidebarRow.tsx';

// Number of tags listed before the "Show more" toggle
const MAX_VISIBLE_TAGS = 5;

interface SidebarTagRowProps {
  tag: Category;
  isActive: boolean;
  taskCount: number;
  darkMode: boolean;
  onOpen: () => void;
}

function SidebarTagRow({ tag, isActive, taskCount, darkMode, onOpen }: SidebarTagRowProps) {
  // Dragging only: the library's own role and tab stop are left off (this is a button already). Without a mouse, tags are
  // put in order with the arrows in "Manage tags".
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tag.id });
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...listeners}
      onClick={onOpen}
      aria-label={withCount(`Tag ${tag.name}`, taskCount)}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        ROW_CLASSES,
        isActive
          ? cn('text-ink font-medium', !selectionStyle(tag.color) && 'bg-hover shadow-[inset_3px_0_0_rgb(var(--c-accent))]')
          : cn('text-ink', HOVER_TINT_CLASS),
        isDragging && DRAGGED_ROW_CLASS
      )}
      style={{ ...(isActive ? selectionStyle(tag.color) : hoverTintStyle(tag.color)), ...draggedRowStyle(transform, transition) }}
    >
      <TagGlyph color={tag.color} darkMode={darkMode} />
      <span className="flex-1 truncate">
        {tag.emoji && <span className="mr-1.5">{tag.emoji}</span>}
        {tag.name}
      </span>
      {taskCount > 0 && <span aria-hidden="true" className="text-xs tabular-nums text-muted font-normal">{taskCount}</span>}
    </button>
  );
}

interface SidebarTagsProps {
  tags: Category[];
  /** The tag whose page is open, if one is */
  openTagId?: string;
  darkMode: boolean;
  sensors: ReturnType<typeof useSensors>;
  getTaskCount: (tagId: string) => number;
  /** "Show more" is open. Kept by the sidebar, so it stays open while the sidebar is only icons. */
  showAll: boolean;
  onShowAllChange: (showAll: boolean) => void;
  onOpen: (tagId: string) => void;
  onManage: () => void;
}

/** The tags at the end of the sidebar: the first few, the rest behind "Show more". Drag one to put them in order. */
export function SidebarTags({ tags, openTagId, darkMode, sensors, getTaskCount, showAll, onShowAllChange, onOpen, onManage }: SidebarTagsProps) {
  // Shown before "Show more": the first few, and always the open one, so the sidebar says where you are
  const isShown = (tag: Category, index: number) => index < MAX_VISIBLE_TAGS || tag.id === openTagId;
  const visibleTags = showAll ? tags : tags.filter(isShown);
  const hiddenCount = tags.length - visibleTags.length;

  const heldTap = useHeldTap();
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const id = String(active.id);
    if (heldTap.end(event)) {
      onOpen(id);
      return;
    }
    if (!over) return;
    useTaskStore.getState().moveCategory(id, String(over.id));
    // A tag dropped past the first few (on the open one, further down) must not vanish behind "Show more"
    const after = useTaskStore.getState().categories;
    const index = after.findIndex((tag) => tag.id === id);
    if (index >= 0 && !isShown(after[index], index)) onShowAllChange(true);
  };

  return (
    <>
      <SectionHeading
        title="Tags"
        actions={<HeadingAction label="Manage tags" onClick={onManage}><Tag size={15} aria-hidden="true" /></HeadingAction>}
      />
      <div className="space-y-0.5">
        <DndContext sensors={sensors} collisionDetection={rowOrderCollision} onDragStart={heldTap.start} onDragMove={heldTap.move} onDragEnd={handleDragEnd} onDragCancel={heldTap.cancel}>
          <SortableContext items={visibleTags.map((tag) => tag.id)} strategy={verticalListSortingStrategy}>
            {visibleTags.map((tag) => (
              <SidebarTagRow
                key={tag.id}
                tag={tag}
                isActive={tag.id === openTagId}
                taskCount={getTaskCount(tag.id)}
                darkMode={darkMode}
                onOpen={() => onOpen(tag.id)}
              />
            ))}
          </SortableContext>
        </DndContext>

        {tags.length > MAX_VISIBLE_TAGS && (
          <button
            type="button"
            onClick={() => onShowAllChange(!showAll)}
            aria-expanded={showAll}
            className={cn(ROW_CLASSES, 'text-xs text-muted hover:bg-hover')}
          >
            {showAll ? 'Show fewer tags' : `Show ${hiddenCount} more tag${hiddenCount === 1 ? '' : 's'}`}
          </button>
        )}

        {tags.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted">No tags yet. Add them in a task's details.</p>
        )}
      </div>
    </>
  );
}
