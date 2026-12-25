import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';

export interface MigrationStepResult {
  step: string;
  version: number;
  scanned: number;
  updated: number;
  quarantined: number;
  skipped: number;
  notes: string[];
}

export interface MigrationOptions {
  dryRun: boolean;
  only?: string;
  actorUid: string;
  actorEmail?: string;
}

const MIGRATION_VERSION = 2;

export async function runMigrations(
  db: Firestore,
  opts: MigrationOptions
): Promise<MigrationStepResult[]> {
  const only = (opts.only || 'all').toLowerCase();
  const shouldRun = (name: string) => only === 'all' || only === name;
  const results: MigrationStepResult[] = [];

  // 1. Group memberships <-> users/{uid}/joinedGroups consistency (preserving joinedAt)
  if (shouldRun('groups')) {
    const r: MigrationStepResult = {
      step: 'groups',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const groupsSnap = await db.collection('groups').get();
    for (const gDoc of groupsSnap.docs) {
      const gData = gDoc.data() as any;
      const mSnap = await db.collection(`groups/${gDoc.id}/members`).get();
      let approvedCount = 0;
      for (const mDoc of mSnap.docs) {
        r.scanned += 1;
        const m = mDoc.data() as any;
        if (m.status === 'approved') approvedCount += 1;
        const jRef = db.doc(`users/${mDoc.id}/joinedGroups/${gDoc.id}`);
        const jSnap = await jRef.get();
        const needsSync =
          !jSnap.exists ||
          jSnap.data()?.status !== m.status ||
          jSnap.data()?.groupName !== gData.name;
        if (needsSync) {
          r.updated += 1;
          if (!opts.dryRun) {
            await jRef.set(
              {
                groupId: gDoc.id,
                groupName: String(gData.name || '').slice(0, 120),
                subject: String(gData.subject || '').slice(0, 80),
                teacherName: String(gData.teacherName || '').slice(0, 100),
                status: m.status || 'pending',
                joinedAt: jSnap.data()?.joinedAt || m.joinedAt || FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }
        } else {
          r.skipped += 1;
        }
      }
      if (Number(gData.memberCount || 0) !== approvedCount) {
        r.notes.push(`group ${gDoc.id}: memberCount=${gData.memberCount || 0} -> approved=${approvedCount}`);
        if (!opts.dryRun) {
          await gDoc.ref.update({ memberCount: approvedCount, updatedAt: FieldValue.serverTimestamp() });
        }
      }
    }
    results.push(r);
  }

  // 2. Existing group-targeted exams -> users/{studentId}/examAccess/{examId} (quarantine ambiguous legacy exams)
  if (shouldRun('exams')) {
    const r: MigrationStepResult = {
      step: 'exams',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const examsSnap = await db.collection('exams').get();
    for (const exDoc of examsSnap.docs) {
      r.scanned += 1;
      const ex = exDoc.data() as any;
      if (!['scheduled', 'live', 'completed'].includes(ex.status)) {
        r.skipped += 1;
        continue;
      }
      const targetGroups: string[] = Array.from(
        new Set(
          [
            ...(Array.isArray(ex.targetGroupIds) ? ex.targetGroupIds : []),
            ...(ex.groupId ? [String(ex.groupId)] : []),
          ].filter((x) => typeof x === 'string' && x.length > 0)
        )
      );

      if (ex.isPublic === true) {
        r.skipped += 1;
        continue;
      }
      // Ambiguous legacy exam: neither explicitly public nor assigned to any group!
      if (targetGroups.length === 0) {
        r.quarantined += 1;
        r.notes.push(`quarantined ambiguous exam ${exDoc.id} (${ex.title || 'untitled'}): no isPublic=true and no target groups`);
        if (!opts.dryRun) {
          await exDoc.ref.update({ isPublic: false, status: 'draft', updatedAt: FieldValue.serverTimestamp() });
        }
        continue;
      }

      const eligible = new Set<string>();
      for (const gid of targetGroups) {
        const mSnap = await db.collection(`groups/${gid}/members`).where('status', '==', 'approved').get();
        mSnap.docs.forEach((d) => eligible.add(d.id));
      }
      let batch = db.batch();
      let ops = 0;
      for (const sid of eligible) {
        const accRef = db.doc(`users/${sid}/examAccess/${exDoc.id}`);
        if (!opts.dryRun) {
          batch.set(
            accRef,
            {
              examId: exDoc.id,
              groupId: targetGroups[0] || '',
              groupIds: targetGroups,
              teacherId: String(ex.teacherId || ''),
              status: ex.status,
              grantedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          ops += 1;
          if (ops >= 350) {
            await batch.commit();
            batch = db.batch();
            ops = 0;
          }
        }
        r.updated += 1;
      }
      if (!opts.dryRun && ops > 0) await batch.commit();
    }
    results.push(r);
  }

  // 3. Existing PDF metadata -> normalize visibility & groupIds
  if (shouldRun('pdfs')) {
    const r: MigrationStepResult = {
      step: 'pdfs',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const snap = await db.collection('pdfFiles').get();
    for (const d of snap.docs) {
      r.scanned += 1;
      const f = d.data() as any;
      const groupIds: string[] = Array.from(
        new Set(
          [
            ...(Array.isArray(f.groupIds) ? f.groupIds : []),
            ...(f.groupId ? [String(f.groupId)] : []),
          ].filter((x) => typeof x === 'string' && x.length > 0)
        )
      );
      const nextVis = f.visibility || (groupIds.length > 0 ? 'group' : 'private');
      const needsFix = !f.visibility || !Array.isArray(f.groupIds);
      if (!needsFix) {
        r.skipped += 1;
        continue;
      }
      r.updated += 1;
      if (!f.storagePath) {
        r.notes.push(`pdf ${d.id}: missing storagePath (cannot stream via /api/files/${d.id}/download)`);
      }
      if (!opts.dryRun) {
        await d.ref.update({
          visibility: nextVis,
          groupIds,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    results.push(r);
  }

  // 4. Payment requests & receipts audit (non-destructive)
  if (shouldRun('payments')) {
    const r: MigrationStepResult = {
      step: 'payments',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const snap = await db.collection('paymentRequests').get();
    for (const d of snap.docs) {
      r.scanned += 1;
      const p = d.data() as any;
      if (!p.receiptStoragePath) {
        r.quarantined += 1;
        r.notes.push(`payment ${d.id}: missing receiptStoragePath (legacy record)`);
      }
      if (!p.transactionRefLower && p.transactionRef) {
        r.updated += 1;
        if (!opts.dryRun) {
          await d.ref.update({ transactionRefLower: String(p.transactionRef).trim().toLowerCase() });
        }
      } else {
        r.skipped += 1;
      }
    }
    results.push(r);
  }

  // 5. Teacher subscriptions audit
  if (shouldRun('teachers')) {
    const r: MigrationStepResult = {
      step: 'teachers',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const snap = await db.collection('users').where('role', '==', 'teacher').get();
    const now = Date.now();
    for (const d of snap.docs) {
      r.scanned += 1;
      const u = d.data() as any;
      const exp = u.subscriptionExpiresAt?.toMillis?.();
      if (u.subscriptionStatus === 'active' && exp && exp <= now) {
        r.updated += 1;
        r.notes.push(`teacher ${d.id}: active -> expired`);
        if (!opts.dryRun) {
          await d.ref.update({ subscriptionStatus: 'expired', updatedAt: FieldValue.serverTimestamp() });
        }
      } else {
        r.skipped += 1;
      }
    }
    results.push(r);
  }

  // 6. Free students -> FREE_STUDENT + active (never touches suspended accounts)
  if (shouldRun('students')) {
    const r: MigrationStepResult = {
      step: 'students',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const snap = await db.collection('users').where('role', '==', 'student').get();
    for (const d of snap.docs) {
      r.scanned += 1;
      const u = d.data() as any;
      const needsFix = u.plan !== 'FREE_STUDENT' || u.subscriptionStatus !== 'free' || u.status === 'pending';
      if (!needsFix) {
        r.skipped += 1;
        continue;
      }
      r.updated += 1;
      if (!opts.dryRun) {
        await d.ref.update({
          plan: 'FREE_STUDENT',
          subscriptionStatus: 'free',
          ...(u.status === 'pending' ? { status: 'active' } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    results.push(r);
  }

  // 7. Private admin notes: users/{uid}.adminNotes -> adminPrivate/{uid}
  if (shouldRun('notes')) {
    const r: MigrationStepResult = {
      step: 'notes',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const snap = await db.collection('users').get();
    for (const d of snap.docs) {
      r.scanned += 1;
      const legacyNote = d.data()?.adminNotes;
      if (typeof legacyNote !== 'string' || !legacyNote.trim()) {
        r.skipped += 1;
        continue;
      }
      const privRef = db.doc(`adminPrivate/${d.id}`);
      const privSnap = await privRef.get();
      if (!privSnap.exists) {
        r.updated += 1;
        if (!opts.dryRun) {
          await privRef.set({
            uid: d.id,
            notes: legacyNote.slice(0, 4000),
            updatedBy: opts.actorUid,
            updatedAt: FieldValue.serverTimestamp(),
          });
          // Remove from public-readable user doc ONLY after copying safely to adminPrivate
          await d.ref.update({ adminNotes: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
        }
      } else {
        r.skipped += 1;
      }
    }
    results.push(r);
  }

  // 8. Leaderboards projection from existing gameSessions & competition entries
  if (shouldRun('leaderboards')) {
    const r: MigrationStepResult = {
      step: 'leaderboards',
      version: MIGRATION_VERSION,
      scanned: 0,
      updated: 0,
      quarantined: 0,
      skipped: 0,
      notes: [],
    };
    const bestByUser = new Map<string, { displayName: string; subject: string; score: number; total: number; scorePct: number; xpEarned: number }>();
    const gsSnap = await db.collection('gameSessions').limit(1000).get();
    for (const d of gsSnap.docs) {
      r.scanned += 1;
      const g = d.data() as any;
      if (!g.userId) continue;
      const pct = Math.round((Number(g.score || 0) / Math.max(1, Number(g.total || 1))) * 100);
      const prev = bestByUser.get(g.userId);
      if (!prev || pct > prev.scorePct || (pct === prev.scorePct && Number(g.score || 0) > prev.score)) {
        bestByUser.set(g.userId, {
          displayName: String(g.userName || 'طالب').slice(0, 100),
          subject: String(g.subject || 'عام').slice(0, 80),
          score: Number(g.score || 0),
          total: Number(g.total || 1),
          scorePct: pct,
          xpEarned: Number(g.xpEarned || 0),
        });
      }
    }
    for (const [uid, row] of bestByUser.entries()) {
      r.updated += 1;
      if (!opts.dryRun) {
        await db.doc(`leaderboards/global/entries/${uid}`).set(
          { userId: uid, ...row, updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
      }
    }
    results.push(r);
  }

  // Record versioned migration state & audit log on actual apply runs
  if (!opts.dryRun) {
    const runId = `v${MIGRATION_VERSION}_${only}_${Date.now()}`;
    await db.doc(`migrations/${runId}`).set({
      version: MIGRATION_VERSION,
      only,
      actorUid: opts.actorUid,
      results: results.map((x) => ({
        step: x.step,
        scanned: x.scanned,
        updated: x.updated,
        quarantined: x.quarantined,
        skipped: x.skipped,
      })),
      completedAt: FieldValue.serverTimestamp(),
    });
    await db.collection('auditLogs').add({
      actorUid: opts.actorUid,
      actorEmail: opts.actorEmail || '',
      action: 'migration_applied',
      targetType: 'system',
      targetId: runId,
      details: JSON.stringify(results.map((x) => `${x.step}:+${x.updated}/q${x.quarantined}`)).slice(0, 1400),
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  return results;
}
