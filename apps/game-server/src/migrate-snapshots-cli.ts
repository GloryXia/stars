import { createDatabasePool } from '@stars/database';
import { migrateDatabaseSnapshots } from './migrate-snapshots.js';

function parseArgs(argv: readonly string[]) {
  let apply = false;
  let dryRun = false;
  let seatId: string | undefined;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--json') json = true;
    else if (arg === '--seat' && argv[i + 1]) {
      seatId = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: pnpm migrate:v12 [-- --dry-run | --apply] [--seat <seat_uuid>] [--json]',
          '',
          'Migrates legacy pre-v12 (v8..v11) civilization snapshots in PostgreSQL to v12',
          'and refreshes seat_knowledge_snapshots.',
          '',
          'Options:',
          '  --dry-run        Inspect and validate without modifying the database (default).',
          '  --apply          Persist migrated v12 snapshots and refreshed projections.',
          '  --seat <uuid>    Restrict migration to a single seat_id (canary rollout).',
          '  --json           Emit full JSON report to stdout.',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (apply && dryRun) {
    console.error('Specify either --dry-run or --apply, not both.');
    process.exit(2);
  }
  return { dryRun: !apply, seatId, json };
}

async function main() {
  const { dryRun, seatId, json } = parseArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is required (set in environment or .env).');
    process.exit(1);
  }

  const pool = createDatabasePool(databaseUrl);
  try {
    const report = await migrateDatabaseSnapshots(pool, { dryRun, seatId });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const mode = report.dry_run ? 'DRY-RUN (no writes)' : 'APPLY (written)';
      console.log(`[migrate:v12] Mode: ${mode}`);
      console.log(
        `[migrate:v12] Scanned=${report.scanned} | Migrated=${report.migrated} | AlreadyV12=${report.already_v12} | Empty=${report.empty} | Failed=${report.failed}`,
      );
      for (const item of report.items) {
        if (item.outcome === 'migrated') {
          console.log(
            `  [MIGRATED v${item.from_version}->v12] ${item.epoch_id}/${item.seat_id}#${item.civ_gen}` +
            (item.notes?.length ? ` (${item.notes.join('; ')})` : ''),
          );
        } else if (item.outcome === 'failed') {
          console.error(
            `  [FAILED] ${item.epoch_id}/${item.seat_id}#${item.civ_gen}: ${item.error ?? 'unknown error'}`,
          );
        }
      }
      if (report.dry_run && report.migrated > 0 && report.failed === 0) {
        console.log('[migrate:v12] Dry-run succeeded cleanly. Re-run with --apply to write changes.');
      }
    }
    if (report.failed > 0) process.exit(1);
  } finally {
    await pool.end();
  }
}

main().catch(err => {
  console.error('[migrate:v12] Fatal error:', err);
  process.exit(1);
});
