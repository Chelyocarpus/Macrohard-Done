import { describe, expect, it } from 'vitest';
import type { CleanData } from '../utils/backup.ts';
import { changesBetween, cleanForSync, fromRows, inBatches, toRows, type Change } from './rows.ts';

const NOW = new Date('2027-01-02T00:00:00.000Z');
const row = (id: string, more: object = {}) => JSON.stringify({ id, name: id, title: id, listId: 'all', createdAt: NOW, updatedAt: NOW, ...more });
const read = (entries: [string, string][]) => fromRows(new Map(entries), NOW);

describe('rows', () => {
  it('give the same data back, and the same texts again', () => {
    const data = read([
      ['group:g', row('g')], ['list:l', row('l', { groupId: 'g' })], ['tag:t', row('t', { color: '#ff0000' })], ['hidden_preset:morning', 'true'],
      ['preset:p', JSON.stringify({ id: 'p', label: 'Lunch', hour: 12, minute: 0, createdAt: NOW })],
      ['task:a', row('a', { listId: 'l', categoryIds: ['t'], steps: [{ id: 's', title: 'Step', completed: true, createdAt: NOW }], dueDate: NOW })],
    ]);
    expect(data).toMatchObject({ lists: [{ id: 'l', groupId: 'g' }], tasks: [{ id: 'a', listId: 'l', categoryIds: ['t'], dueDate: NOW }], disabledBuiltInPresets: ['morning'] });
    const rows = toRows(data);
    expect([...rows.keys()]).toEqual(['group:g', 'list:l', 'tag:t', 'preset:p', 'hidden_preset:morning', 'task:a']);
    expect(toRows(cleanForSync(fromRows(rows, NOW), NOW).data)).toEqual(rows);
  });

  it('leave out what can not be read, or belongs to another row', () => {
    expect(read([['task:a', '{'], ['task:b', row('c')], ['task:d', 'null'], ['planet:e', row('e')], ['task:ok', row('ok')]]).tasks.map((task) => task.id)).toEqual(['ok']);
  });

  it('keep an item without a name, long texts, all steps and tags of the same name', () => {
    const steps = Array.from({ length: 600 }, (_, n) => ({ id: `s${n}`, title: 'x', completed: false }));
    const data = read([['task:a', row('a', { title: ' ', notes: 'n'.repeat(200_000), steps })], ['tag:t', row('t', { name: 'Home' })], ['tag:u', row('u', { name: 'home' })]]);
    expect(data.tasks[0]).toMatchObject({ title: 'Untitled' });
    expect([data.tasks[0].notes?.length, data.tasks[0].steps.length, data.categories.length]).toEqual([200_000, 600, 2]);
  });
});

describe('changes', () => {
  it('save what others point at first, and delete it last', () => {
    const before = new Map([['group:old', 'x'], ['list:old', 'x'], ['task:old', 'x'], ['task:same', 'x']]);
    const after = new Map([['task:new', 'x'], ['list:new', 'x'], ['task:same', 'x']]);
    expect(changesBetween(before, after).map(({ kind, id, data }) => `${kind} ${id}${data === null ? ' deleted' : ''}`))
      .toEqual(['list new', 'task new', 'task old deleted', 'list old deleted', 'group old deleted']);
  });

  const change = (id: number, size = 1): Change => ({ kind: 'task', id: String(id), data: 'x'.repeat(size) });
  it('go in portions by number and by size', () => {
    expect(inBatches(Array.from({ length: 1001 }, (_, n) => change(n))).batches.map((batch) => batch.length)).toEqual([500, 500, 1]);
    expect(inBatches([change(1, 600_000), change(2, 400_000), change(3, 1)]).batches.map((batch) => batch.length)).toEqual([2, 1]);
    expect(inBatches([]).batches).toEqual([]);
  });

  it('leave out an item over the limit, counted in bytes', () => {
    const wide = { ...change(3), data: 'ü'.repeat(500_001) };
    const result = inBatches([change(1, 1_000_000), change(2, 1_000_001), wide]);
    expect(result.batches.flat().map((item) => item.id)).toEqual(['1']);
    expect(result.tooLarge.map((item) => item.id)).toEqual(['2', '3']);
  });
});

it('ids the server would refuse are replaced everywhere, the same way each time', () => {
  const long = 'x'.repeat(101);
  const data = { ...read([]), lists: [{ id: long, name: 'L' }], tasks: [{ id: 'a b', title: 'T', listId: long, repeatSpawnedId: 'c d' }, { id: 'c d', title: 'U', listId: 'all' }] } as unknown as CleanData;
  const [first, second] = [cleanForSync(data, NOW), cleanForSync(data, NOW)];
  expect(first).toEqual(second);
  expect(first.renamed).toBe(true);
  expect(first.data.tasks[0].listId).toBe(first.data.lists[0].id);
  expect(first.data.tasks[0].repeatSpawnedId).toBe(first.data.tasks[1].id);
  expect(cleanForSync(first.data, NOW).renamed).toBe(false);
  expect(cleanForSync({ ...data, lists: [{ ...data.lists[0], id: 'x'.repeat(100) }], tasks: [] }, NOW).renamed).toBe(false);
});
