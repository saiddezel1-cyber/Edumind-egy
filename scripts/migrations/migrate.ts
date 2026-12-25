import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { runMigrations } from './migrateCore';

dotenv.config();

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const dryRun = !apply;
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.split('=')[1] : 'all';

  const cfgPath = path.resolve('firebase-applet-config.json');
  const cfg = fs.existsSync(cfgPath)
    ? JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
    : { projectId: 'gen-lang-client-0454823461' };

  if (getApps().length === 0) {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      initializeApp({
        credential: cert(sa),
        projectId: sa.project_id || cfg.projectId,
        storageBucket: cfg.storageBucket,
      });
    } else {
      initializeApp({
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket,
      });
    }
  }

  const db = cfg.firestoreDatabaseId ? getFirestore(cfg.firestoreDatabaseId) : getFirestore();
  console.log(`Running EDU MIND EGY migrations | mode=${dryRun ? 'DRY_RUN' : 'APPLY'} | only=${only}`);
  const results = await runMigrations(db, {
    dryRun,
    only,
    actorUid: 'cli_migration',
    actorEmail: process.env.MIGRATION_ACTOR_EMAIL || 'cli@edumindegy',
  });
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
