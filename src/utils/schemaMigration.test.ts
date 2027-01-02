import { describe, expect, it } from 'vitest';
import schema from '../../supabase/schema.sql?raw';

const migrations = import.meta.glob<string>('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true });
const plain = (sql: string) => sql.replace(/\r\n/g, '\n');

// `supabase db push` applies supabase/migrations/*, while the README points people at supabase/schema.sql to paste
// into the SQL Editor. They must stay the same text, or one path would set up a different database than the other.
// Each addition is a migration of its own, because `db push` never applies one again that a project already has.
describe('supabase setup files', () => {
  it('schema.sql is all migrations in their order', () => {
    const inOrder = Object.keys(migrations).sort().map((path) => plain(migrations[path]));
    expect(inOrder.length).toBeGreaterThan(1);
    expect(inOrder.join('')).toBe(plain(schema));
  });
});
