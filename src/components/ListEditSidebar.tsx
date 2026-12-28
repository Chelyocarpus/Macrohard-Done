import { useState, useEffect, useCallback, useMemo } from 'react';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { Trash2 } from 'lucide-react';
import { ListPagePreview } from './ListPagePreview.tsx';
import type { TaskList } from '../types/index.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { useShallow } from 'zustand/react/shallow';
import { Button } from './ui/Button.tsx';
import { SidePanel } from './ui/SidePanel.tsx';
import { EmojiNameField } from './EmojiNameField.tsx';
import { ColorSwatches } from './ColorSwatches.tsx';
import { AutoSaveIndicator } from './ui/AutoSaveIndicator.tsx';
import { useAutoSave } from '../hooks/useAutoSave.ts';
import { useLiveForm } from '../hooks/useLiveForm.ts';
import { getListDisplayInfo, groupIconOverride } from '../utils/emojiUtils.ts';
import { DEFAULT_LIST_COLOR } from '../utils/listColors.ts';

interface ListEditSidebarProps {
  list?: TaskList;
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  groupId?: string | null;
}

/** A list always has a name */
const REQUIRED = ['name'] as const;

export function ListEditSidebar({ list, isOpen, onClose, mode, groupId }: ListEditSidebarProps) {
  const { addList, updateList, deleteList } = useTaskStore(useShallow((state) => ({ addList: state.addList, updateList: state.updateList, deleteList: state.deleteList })));

  const listGroups = useTaskStore((state) => state.listGroups);

  // The list as it is now: another window can change it while this is open. (Deleted: as it was, see below.)
  const current = useTaskStore((state) => state.lists.find(({ id }) => id === list?.id)) ?? list;
  // A list without an icon of its own can have an emoji at the start of its name, which the form shows as the icon
  const saved = useMemo(() => {
    const { displayName, icon } = getListDisplayInfo(current ?? { name: '' });
    return { name: displayName, emoji: icon ?? '', color: current?.color ?? DEFAULT_LIST_COLOR };
  }, [current]);
  const { values, pending, change, written } = useLiveForm(saved, isOpen ? list?.id ?? 'new' : 'closed', REQUIRED);
  const { name, emoji, color } = values;
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  // Writes only what was changed here, so a change made in another window stays
  const saveChanges = useCallback(() => {
    if (mode !== 'edit' || !current || Object.keys(pending).length === 0) return;
    // An emoji that is still in the saved name moves out of it with the first change, or it would show twice. Not when it
    // is the whole name: the list would be left without one.
    const split = saved.name !== current.name && (pending.name ?? saved.name) ? { name: saved.name, emoji: saved.emoji } : {};
    updateList(current.id, { ...split, ...pending });
    written(pending);
  }, [mode, current, saved, pending, updateList, written]);

  // Auto-save: only in edit mode
  const { saveStatus, cancelPendingSave } = useAutoSave(
    saveChanges,
    { ...saved, ...pending },
    saved,
    { enabled: mode === 'edit' && isOpen, resetKey: list?.id }
  );

  // The list can be deleted while this is open, in another window or by sync. Changes would then go nowhere and still
  // show as "Saved", so the panel closes and says why. (Its own "Remove" closes the panel in the same step.)
  const gone = useTaskStore((state) => isOpen && mode === 'edit' && !!list && !state.lists.some(({ id }) => id === list.id));
  useEffect(() => {
    if (!gone) return;
    useToastStore.getState().showInfo('List deleted', `"${name.trim() || saved.name}" no longer exists, so it can't be edited.`);
    onClose();
  }, [gone, name, saved.name, onClose]);

  // Escape closes the emoji picker first, then the panel
  useEscapeKey(isOpen, () => {
    if (showEmojiPicker) setShowEmojiPicker(false);
    else onClose();
  }, { back: true });

  // The emoji picker starts closed every time
  useEffect(() => {
    if (isOpen) setShowEmojiPicker(false);
  }, [isOpen, list?.id]);

  const handleSave = () => {
    if (!name.trim()) return;

    if (mode === 'create') {
      addList(name.trim(), color, emoji, groupId);
    } else {
      saveChanges();
      cancelPendingSave(); // it was this same change
    }

    onClose();
  };

  // Without an icon of its own, a list shows the emoji in its name as the icon: so does the form, as soon as the icon is removed.
  // Not when the emoji is the whole name: the list keeps that.
  const changeEmoji = (value: string) => {
    const { displayName, icon } = getListDisplayInfo({ name, emoji: value });
    change('emoji', displayName ? icon ?? '' : value);
    if (displayName && displayName !== name) change('name', displayName);
  };

  const handleDelete = () => {
    // No confirm: deleting shows an "Undo" toast instead
    if (list) {
      deleteList(list.id);
      onClose();
    }
  };

  if (!isOpen) return null;

  const creating = mode === 'create';
  // The group may set one icon for all its lists; the page then shows that one
  const groupIcon = groupIconOverride(listGroups.find((group) => group.id === (creating ? groupId : current?.groupId)));

  return (
    <SidePanel
      title={creating ? 'New list' : 'Edit list'}
      onClose={onClose}
      footer={
        <>
          <div className="flex min-w-0 items-center gap-2">
            {!creating && list && !list.isSystem && (
              <Button variant="ghost" size="sm" onClick={handleDelete} className="gap-2 text-overdue hover:text-overdue/80">
                <Trash2 size={16} aria-hidden="true" />
                Remove
              </Button>
            )}
            {!creating && list && <AutoSaveIndicator status={saveStatus} />}
          </div>
          <div className="flex gap-2">
            {creating && (
              <Button variant="secondary" size="sm" onClick={onClose}>
                Cancel
              </Button>
            )}
            {/* Changes to an existing list are saved as you make them; "Done" just closes the panel */}
            <Button size="sm" onClick={handleSave} disabled={!name.trim()}>
              {creating ? 'Create list' : 'Done'}
            </Button>
          </div>
        </>
      }
    >
      <EmojiNameField
        name={name}
        emoji={emoji}
        color={color}
        placeholder="List name"
        onNameChange={(value) => change('name', value)}
        onEmojiChange={changeEmoji}
        pickerOpen={showEmojiPicker}
        onPickerOpenChange={setShowEmojiPicker}
        autoFocus={creating}
        onEnter={creating ? handleSave : undefined}
      />

      <section className="space-y-3">
        <h3 className="text-sm font-medium text-ink">Color</h3>
        <ColorSwatches value={color} onChange={(value) => change('color', value)} />
      </section>

      {/* Preview: how the list's page will look in this color */}
      <section className="space-y-3">
        <h3 className="text-sm font-medium text-ink">Preview</h3>
        <ListPagePreview name={name} emoji={groupIcon ?? emoji} color={color} />
      </section>
    </SidePanel>
  );
}
