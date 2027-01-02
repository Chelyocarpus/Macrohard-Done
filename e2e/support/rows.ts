import { expect } from '@playwright/test';
import type { Rest } from './account.ts';

// Plain calls to the tables the app syncs with (supabase/schema.sql), as another device or a person's own program could make them

export interface Saved { status: string; generation: string; seq: number; name?: string; kind?: string; id?: string }
export interface Row { kind: string; item_id: string; data: string | null; seq: number }
export type Change = { kind: string; id: string; data: string } | { kind: string; id: string; deleted: true };

export const task = (id: string, title = id): Change => ({ kind: 'task', id, data: JSON.stringify({ id, title }) });
export const gone = (id: string): Change => ({ kind: 'task', id, deleted: true });

/** The functions that save and delete are told whose data it is */
const FOR_ACCOUNT = ['save_sync_profile', 'save_sync_items', 'delete_sync_profile'];
export const call = (api: Rest, name: string, args: object) => api.send('POST', `rpc/${name}`, FOR_ACCOUNT.includes(name) ? { p_user_id: api.userId, ...args } : args);

export async function saveProfile(api: Rest, profile: string, label: { name?: string; at?: string; restore?: boolean } = {}): Promise<Saved> {
  const { status, body } = await call(api, 'save_sync_profile', {
    p_profile_id: profile, p_name: label.name ?? 'Personal', p_color: '#3b82f6', p_label_updated_at: label.at ?? '2026-01-01T00:00:00Z', p_restore: label.restore ?? false,
  });
  expect(status, JSON.stringify(body)).toBe(200);
  return body as Saved;
}

export const sendItems = (api: Rest, profile: string, seen: { generation: string; seq: number }, items: unknown) =>
  call(api, 'save_sync_items', { p_profile_id: profile, p_generation: seen.generation, p_base: seen.seq, p_items: items });

export async function saveItems(api: Rest, profile: string, seen: { generation: string; seq: number }, items: Change[]): Promise<Saved> {
  const { status, body } = await sendItems(api, profile, seen, items);
  expect(status, JSON.stringify(body)).toBe(200);
  return body as Saved;
}

/** What is new in a profile since a number, a page at a time, as a device would read it */
export async function readSince(api: Rest, profile: string, seq: number, pageSize = 1000): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 0; page < 200; page++) {
    const after = rows.at(-1)?.seq ?? seq;
    const next = (await api.get(`sync_items?profile_id=eq.${profile}&seq=gt.${after}&order=seq&limit=${pageSize}&select=kind,item_id,data,seq`)) as Row[];
    expect(Array.isArray(next), JSON.stringify(next)).toBe(true);
    rows.push(...next);
    if (next.length < pageSize) return rows;
  }
  throw new Error('more pages than expected');
}
