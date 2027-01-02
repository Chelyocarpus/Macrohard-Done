import type { Category } from '../../types/index.ts';
import { generateId } from '../../utils/storage.ts';
import { inOrder, moveBetween, moveTo } from '../../utils/listOrder.ts';
import { useToastStore } from '../toastStore.ts';
import { deduplicateCategoryIds, normalizeCategoryName } from './helpers.ts';
import type { StoreContext, TaskStore } from './types.ts';

/** Tag actions (called "categories" in the code): creating, editing, deleting and assigning tags. */
export const createCategoryActions = ({ set, get, saveState }: StoreContext): Pick<TaskStore, 'addCategory' | 'updateCategory' | 'deleteCategory' | 'moveCategory' | 'assignTaskToCategory' | 'removeTaskFromCategory' | 'assignTaskToCategories' | 'getTaskCountForCategory' | 'getCategoriesForTask'> => ({
  addCategory: (name: string, color?: string, emoji?: string, description?: string) => {
    const trimmedName = name.trim();
    
    if (!trimmedName) {
      useToastStore.getState().showError('Invalid tag name', 'Tag name cannot be empty');
      throw new Error('Category name cannot be empty');
    }

    const normalizedName = normalizeCategoryName(trimmedName);
    const existingCategory = get().categories.find(cat => 
      normalizeCategoryName(cat.name) === normalizedName
    );

    if (existingCategory) {
      useToastStore.getState().showError('Tag already exists', `A tag named "${existingCategory.name}" already exists`);
      throw new Error(`Category "${existingCategory.name}" already exists`);
    }

    const newCategory: Category = {
      id: generateId(),
      name: trimmedName,
      color,
      emoji,
      description,
      order: Math.max(-1, ...get().categories.map((category) => category.order)) + 1, // at the end
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    set((state) => ({
      categories: [...state.categories, newCategory],
    }));
    saveState();
    
    // Show success toast
    useToastStore.getState().showSuccess('Tag created', `"${trimmedName}" was created`);
    
    return newCategory;
  },

  updateCategory: (id: string, updates: Partial<Category>) => {
    const category = get().categories.find(c => c.id === id);
    if (!category) {
      useToastStore.getState().showError('Tag not found', 'The tag you are trying to update no longer exists');
      return;
    }
    
    // If name is being updated, check for duplicates
    if (updates.name) {
      const trimmedName = updates.name.trim();
      
      if (!trimmedName) {
        useToastStore.getState().showError('Invalid tag name', 'Tag name cannot be empty');
        throw new Error('Category name cannot be empty');
      }

      const normalizedName = normalizeCategoryName(trimmedName);
      const existingCategory = get().categories.find(cat => 
        cat.id !== id && normalizeCategoryName(cat.name) === normalizedName
      );

      if (existingCategory) {
        useToastStore.getState().showError('Tag already exists', `A tag named "${existingCategory.name}" already exists`);
        throw new Error(`Category "${existingCategory.name}" already exists`);
      }

      updates.name = trimmedName;
    }
    
    set((state) => ({
      categories: state.categories.map((category) =>
        category.id === id
          ? { ...category, ...updates, updatedAt: new Date() }
          : category
      ),
    }));
    saveState();
  },

  deleteCategory: (id: string) => {
    const category = get().categories.find(c => c.id === id);
    const categoryName = category?.name || 'Tag';
    const tasksWithCategory = get().tasks.filter(task => task.categoryIds?.includes(id) || false);
    
    // Remove category from all tasks
    set((state) => ({
      categories: state.categories.filter((category) => category.id !== id),
      tasks: state.tasks.map((task) => ({
        ...task,
        categoryIds: (task.categoryIds || []).filter(categoryId => categoryId !== id),
        updatedAt: (task.categoryIds?.includes(id)) ? new Date() : task.updatedAt,
      })),
    }));
    saveState();
    
    // Show warning toast with count of affected tasks
    const taskCount = tasksWithCategory.length;
    if (taskCount > 0) {
      useToastStore.getState().showWarning(
        'Tag deleted', 
        `"${categoryName}" was removed from ${taskCount} task${taskCount > 1 ? 's' : ''}`
      );
    } else {
      useToastStore.getState().showInfo('Tag deleted', `"${categoryName}" was removed`);
    }
  },

  /**
   * Puts a tag in the place of another one. Only that tag counts as moved, and normally only it gets a new `order` (see
   * `moveBetween`); the store's tags are sorted by it.
   *
   * Robustness / pitfalls guarded against:
   * - Stale order: the tags are read from the store at the moment of the drop, so a tag added or removed meanwhile
   *   (another tab, sync) is neither lost nor brought back; a tag that is gone changes nothing.
   * - Tags out of sight behind "Show more" keep their order among themselves.
   * - Dropped on itself: nothing is written or uploaded.
   * - No room between its new neighbours: the next ones get new numbers too. Only the moved one counts as moved, so a move of
   *   another one made elsewhere is not overruled by it.
   * - Two windows that both put the tags in order: `movedAt` says which order is the later one (utils/windowSync.ts).
   */
  moveCategory: (id: string, overId: string) => {
    const { categories } = get();
    const next = moveTo(categories.map((category) => category.id), id, overId);
    if (!next) return;
    const place = next.indexOf(id);
    const orders = moveBetween(categories, id, next[place - 1], next[place + 1]);
    const now = new Date();
    set({
      categories: inOrder(categories.map((category) => {
        const order = orders.get(category.id);
        if (order === undefined) return category;
        return category.id === id ? { ...category, order, movedAt: now } : { ...category, order };
      })),
    });
    saveState();
  },

  assignTaskToCategory: (taskId: string, categoryId: string) => {
    const task = get().tasks.find(t => t.id === taskId);
    const category = get().categories.find(c => c.id === categoryId);
    
    if (!task) {
      useToastStore.getState().showError('Task not found', 'The task no longer exists');
      return;
    }
    
    if (!category) {
      useToastStore.getState().showError('Tag not found', 'The tag no longer exists');
      return;
    }

    // Check if task already has this category
    if (task.categoryIds?.includes(categoryId)) {
      return;
    }

    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? { ...task, categoryIds: deduplicateCategoryIds([...(task.categoryIds || []), categoryId]), updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
  },

  removeTaskFromCategory: (taskId: string, categoryId: string) => {
    const task = get().tasks.find(t => t.id === taskId);
    
    if (!task) {
      useToastStore.getState().showError('Task not found', 'The task no longer exists');
      return;
    }

    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? { 
              ...task, 
              categoryIds: (task.categoryIds || []).filter(id => id !== categoryId), 
              updatedAt: new Date() 
            }
          : task
      ),
    }));
    saveState();
  },

  assignTaskToCategories: (taskId: string, categoryIds: string[]) => {
    const task = get().tasks.find(t => t.id === taskId);
    
    if (!task) {
      useToastStore.getState().showError('Task not found', 'The task no longer exists');
      return;
    }

    const uniqueCategoryIds = deduplicateCategoryIds(categoryIds);

    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? { ...task, categoryIds: uniqueCategoryIds, updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
  },

  getTaskCountForCategory: (categoryId: string) => {
    const { tasks } = get();
    return tasks.filter(task => (task.categoryIds?.includes(categoryId)) && !task.completed).length;
  },

  getCategoriesForTask: (taskId: string) => {
    const { tasks, categories } = get();
    const task = tasks.find(t => t.id === taskId);
    if (!task) return [];
    
    return categories.filter(category => task.categoryIds?.includes(category.id) || false);
  },
});
