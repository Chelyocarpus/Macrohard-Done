// Runs the sign-in, sync and plan tests against a real Supabase on this computer: npm run test:e2e:sync
// It also runs Supabase's own security check on the database those tests use.
//   --keep       leave Supabase running afterwards, so the next run starts in seconds
//   --no-build   use the apps built by the last run
//   anything else goes to Playwright, for example: npm run test:e2e:sync -- -g "GitHub"
//
// What is real: Supabase Auth, its REST service, Realtime and Postgres, started by the Supabase CLI in Docker, and this repository's own
// SQL files. What is not: github.com (support/fakeGitHub.mjs) and Supabase's hosted service.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { startFakeGitHub } from './support/fakeGitHub.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = 'npx --yes supabase@3.8.0';
const STACK = '--workdir e2e/stack';
const NOT_NEEDED = 'storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';
const API = 'http://127.0.0.1:55321'; // must match e2e/stack/supabase/config.jsonc, as must the ports below
const DB_CONTAINER = 'supabase_db_macrohard-done-e2e';
const GITHUB_PORT = 55380;
/** 4184 is the same app as 4181. A test opens it as app.localhost, an address that is not on Supabase's list. */
const APPS = [{ dist: 'sync', ports: [4181, 4184] }, { dist: 'plan', ports: [4182] }, { dist: 'own-server', ports: [4183] }];

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const forPlaywright = args.filter((arg) => arg !== '--keep' && arg !== '--no-build');

/** The CLI, with fixed text only (it goes through a shell, because npx is a script on Windows) */
const supabase = (command, options = {}) => spawnSync(`${CLI} ${command} ${STACK}`, { cwd: ROOT, shell: true, encoding: 'utf8', timeout: 900_000, ...options });

/** The running stack's address and public key, or null when it is not running */
function stackStatus() {
  const result = supabase('status -o json');
  if (result.status !== 0) return null;
  try {
    const status = JSON.parse(result.stdout);
    return status.API_URL && status.ANON_KEY ? { url: status.API_URL, anonKey: status.ANON_KEY } : null;
  } catch {
    return null;
  }
}

function runSql(sql, name) {
  // One transaction, stop at the first error: a file is applied completely or not at all
  const result = spawnSync('docker', ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-1'], { input: sql, encoding: 'utf8', timeout: 60_000 });
  if (result.status !== 0) throw new Error(`${name} failed:\n${result.stderr || result.error}`);
}
const runSqlFile = (path) => runSql(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), path);

/**
 * Empties the test database and sets it up the way the README says.
 *
 * Robustness / pitfalls guarded against:
 * - Emptying someone's own database: it only ever talks to the container of this test project, by its fixed name, never to an
 *   address from the environment or a settings file.
 * - Leftovers of an earlier or interrupted run (accounts, the plan rules): everything these files make is dropped first, so
 *   every run starts the same.
 * - "Safe to run again" (README): schema.sql and push-reminders.sql are applied twice, in turns, and an error in any stops the run.
 */
function resetDatabase() {
  runSql(`set client_min_messages = warning;
    drop table if exists public.sync_items, public.sync_profiles cascade;
    drop function if exists public.sync_allowed(), public.save_sync_profile(uuid, text, text, text, timestamptz, boolean), public.save_sync_items(uuid, text, uuid, bigint, jsonb),
      public.delete_sync_profile(uuid, text), public.signal_sync_change() cascade;
    drop table if exists public.push_deliveries, public.push_reminders, public.push_devices, public.push_settings, public.user_snapshots, public.sync_plans cascade;
    drop function if exists public.finish_push_delivery(uuid, integer, text), public.claim_push_deliveries(integer), public.save_push_reminders(text, bigint, jsonb), public.save_push_reminders(text, uuid, bigint, jsonb),
      public.remove_push_device(text), public.register_push_device(text, text, text), public.push_server_key(), public.push_allowed(uuid), public.drop_push_reminders() cascade;
    drop function if exists public.start_free_month(), public.has_sync_plan(), public.delete_own_snapshots(), public.user_snapshots_bump_version() cascade;
    delete from auth.users;`, 'emptying the test database');
  runSqlFile('supabase/schema.sql');
  runSqlFile('supabase/optional/push-reminders.sql');
  runSqlFile('supabase/schema.sql');
  runSqlFile('supabase/optional/push-reminders.sql');
}

/** Warnings of the database check that are known and allowed, as "<rule> <schema>.<name>", each with its issue */
const KNOWN_WARNINGS = new Set([
  'function_search_path_mutable public.user_snapshots_bump_version', // #129
]);

/**
 * Supabase's own security check on the test database, for example for a table without access rules. It can't tell whether a
 * rule lets the right people in: the sync and plan tests do that.
 * A check that fails, stops halfway or answers in another form does not count as passed.
 */
function databaseIsSafe(setup) {
  const result = supabase('issues --type security --severity warning --output-format json');
  let found;
  try {
    const { issues, checks } = JSON.parse(result.stdout);
    if (result.status !== 0 || !checks.some((check) => check.type === 'security' && check.status === 'complete')) throw new Error('incomplete');
    found = issues.flatMap(({ id, affected }) => affected.map(({ resource, detail }) => ({ key: `${id} ${resource.schema}.${resource.name}`, detail })));
  } catch {
    console.error(`The database check (${setup}) did not finish:\n${String(result.stderr || result.error || result.stdout).slice(0, 1000)}`);
    return false;
  }
  const unknown = found.filter(({ key }) => !KNOWN_WARNINGS.has(key));
  for (const { key, detail } of unknown) console.error(`Database check (${setup}): ${detail}\n  ${key}`);
  if (unknown.length === 0) console.log(`Database check (${setup}): no new warnings`);
  return unknown.length === 0;
}

/** Builds one variant of the app. Every VITE_ value is set, also the empty ones, so a developer's .env.local never gets in. */
function buildApp({ dist }, stack) {
  const own = dist === 'own-server';
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: own ? '' : stack.url,
    VITE_SUPABASE_ANON_KEY: own ? '' : stack.anonKey,
    VITE_GITHUB_LOGIN: own ? '' : 'true',
    VITE_SYNC_PLAN_REQUIRED: dist === 'plan' ? 'true' : '',
    VITE_SYNC_PLAN_PRICE: dist === 'plan' ? 'EUR 4, USD 5, GBP 4' : '',
    VITE_SYNC_PLAN_YEAR_PRICE: dist === 'plan' ? 'EUR 36, USD 45, GBP 36' : '',
    VITE_SYNC_PLAN_VAT_INCLUDED: dist === 'plan' ? 'EUR' : '',
    VITE_SYNC_PLAN_FREE_MONTH: dist === 'plan' ? 'true' : '',
    VITE_BUG_REPORT_URL: '',
    VITE_TURNSTILE_SITE_KEY: '',
  };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', `e2e/.dist/${dist}`, '--emptyOutDir', '--logLevel', 'warn'], { cwd: ROOT, env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Building the "${dist}" app failed`))));
  });
}

/** One Playwright run. Not `spawnSync`: this process also serves the apps and the GitHub stand-in, and must keep answering. */
function runTests(project, stack) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '-c', 'playwright.sync.config.ts', `--project=${project}`, '--pass-with-no-tests', ...forPlaywright], {
      cwd: ROOT, stdio: 'inherit', env: { ...process.env, E2E_SUPABASE_URL: stack.url, E2E_SUPABASE_ANON_KEY: stack.anonKey, E2E_PROJECT: project },
    });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code === 0));
  });
}

/**
 * Robustness / pitfalls guarded against:
 * - Testing against someone's real project: the run stops unless the CLI reports exactly the local address above.
 * - Something else on a port: every server uses its port strictly and the run stops, instead of testing another app.
 * - Interrupted or failed anywhere: the servers are closed, and Supabase is stopped, in `finally`. It is stopped only when this run
 *   started it. A run that was killed leaves it running; the next run uses it and empties it first.
 * - A failure hidden by a later success: the run passes only when both database checks and all groups of tests pass, and all
 *   always run.
 */
async function main() {
  let stack = stackStatus();
  const startedHere = !stack;
  const servers = [];
  let passed = false;
  try {
    if (!stack) {
      console.log('Starting Supabase in Docker. The first time this downloads about 2.8 GB.');
      const started = supabase(`start -x ${NOT_NEEDED}`, { stdio: ['ignore', 'ignore', 'inherit'] });
      stack = stackStatus();
      if (started.status !== 0 || !stack) throw new Error('Supabase did not start. Is Docker running?');
    }
    if (stack.url !== API) throw new Error(`Expected the local Supabase at ${API}, but the CLI reports ${stack.url}. Nothing was run.`);

    if (!has('--no-build')) await Promise.all(APPS.map((app) => buildApp(app, stack)));
    for (const { dist, ports } of APPS) {
      const outDir = `e2e/.dist/${dist}`;
      if (!existsSync(new URL(`../${outDir}/index.html`, import.meta.url))) throw new Error(`${outDir} is missing. Run once without --no-build.`);
      for (const port of ports) servers.push(await preview({ root: ROOT, configFile: false, logLevel: 'warn', build: { outDir }, preview: { port, strictPort: true, host: 'localhost' } }));
    }
    servers.push(await startFakeGitHub({ port: GITHUB_PORT, callback: `${API}/auth/v1/callback` }));

    resetDatabase();
    const safe = databaseIsSafe('schema.sql');
    const syncPassed = await runTests('sync', stack);
    // The plan rules change what the whole table allows, so they are added only now, in the order the README gives
    runSqlFile('supabase/optional/hosted-plan.sql');
    runSqlFile('supabase/optional/hosted-plan.sql');
    const planPassed = await runTests('plan', stack);
    // Last, because from here on every new account has a plan
    runSqlFile('supabase/optional/free-first-month.sql');
    runSqlFile('supabase/optional/free-first-month.sql');
    const safeWithPlans = databaseIsSafe('with the plan files');
    const freeMonthPassed = await runTests('free-month', stack);
    passed = safe && safeWithPlans && syncPassed && planPassed && freeMonthPassed;
  } finally {
    await Promise.allSettled(servers.map((server) => server.close()));
    if (startedHere && !has('--keep')) supabase('stop --no-backup', { stdio: 'ignore' });
  }
  return passed;
}

main().then((passed) => process.exit(passed ? 0 : 1), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
