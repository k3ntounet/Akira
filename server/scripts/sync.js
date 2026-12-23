'use strict';
/**
 * Synchronisation RansomLook en ligne de commande (exploitation / première installation).
 *
 *   npm run sync -- incremental
 *   npm run sync -- groups
 *   npm run sync -- group-details [nom1 nom2 ...]
 *   npm run sync -- backfill [--from AAAA-MM] [--to AAAA-MM] [--force]
 *   npm run sync -- status
 */
const { connectDB, disconnectDB } = require('../config/db');
const sync = require('../services/ransomlook/sync.service');

function opt(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const [kind, ...args] = process.argv.slice(2);
  await connectDB();
  try {
    const ctx = { trigger: 'cli' };
    let out;
    switch (kind) {
      case 'incremental': out = (await sync.syncIncremental(ctx)).history; break;
      case 'groups': out = await sync.syncGroups(ctx); break;
      case 'group-details': out = await sync.syncGroupDetails({ ...ctx, names: args.filter((a) => !a.startsWith('--')), limit: 5 }); break;
      case 'backfill': {
        const timer = setInterval(() => {
          const s = sync.getBackfillState();
          process.stdout.write(`\r  ${s.progress}% — mois ${s.current || '-'} (${s.done} traités, ${s.skipped} déjà complets, ${s.failed} échecs)   `);
        }, 2000);
        out = await sync.runBackfill({ ...ctx, from: opt(args, '--from'), to: opt(args, '--to'), force: args.includes('--force') });
        clearInterval(timer);
        process.stdout.write('\n');
        break;
      }
      case 'status': out = await sync.getStatus(); break;
      default:
        console.error('Usage : npm run sync -- incremental | groups | group-details [noms] | backfill [--from AAAA-MM] [--to AAAA-MM] [--force] | status');
        process.exitCode = 2;
        return;
    }
    const plain = out && typeof out.toObject === 'function' ? out.toObject() : out;
    if (plain && plain.calls) delete plain.calls;
    console.log(JSON.stringify(plain, null, 2));
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error(`Échec : ${err.message}`);
  process.exit(1);
});
