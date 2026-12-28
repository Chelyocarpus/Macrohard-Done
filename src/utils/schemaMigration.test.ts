import { describe, expect, it } from 'vitest';
import schema from '../../supabase/schema.sql?raw';
import migration from '../../supabase/migrations/20261206000000_user_snapshots.sql?raw';

// `supabase db push` applies supabase/migrations/*, while the README points people at supabase/schema.sql to paste
// into the SQL Editor. They must stay the same text, or one path would set up a different database than the other.
describe('supabase setup files', () => {
  it('the migration is a copy of schema.sql', () => {
    expect(migration.replace(/\r\n/g, '\n')).toBe(schema.replace(/\r\n/g, '\n'));
  });
});
