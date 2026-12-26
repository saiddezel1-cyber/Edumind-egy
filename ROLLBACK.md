# EDU MIND EGY — Rollback & Recovery Guide (By Said Ahmed)

All hardening updates and migrations are designed to be **non-destructive**: no Firestore collections, user accounts, groups, submissions, or historical payment requests are deleted.

---

## 1. Quick Application Code Rollback

If a newly deployed build exhibits regressions:

### On Cloud Run / Container Hosting
Route 100% traffic back to the previous healthy container revision immediately from the Cloud Run Revisions tab or CLI:
```bash
gcloud run services update-traffic YOUR_SERVICE_NAME --to-revisions=PREVIOUS_REVISION=100 --region=YOUR_REGION
```

### From Local / Backup Snapshot
A pre-hardening source backup was captured at `/tmp/edumind_backup_pre_hardening` (excludes `node_modules`, `.git`, `dist`, `dist-server`, `.env`).
Copy back only the affected file(s), rebuild, and redeploy:
```bash
cp /tmp/edumind_backup_pre_hardening/<path> ./<path>
npm run build
```

---

## 2. Firestore & Storage Rules Rollback

Do **not** open broad public read/write rules as a rollback. Instead:
- In Firebase Console → **Firestore Database** → **Rules** → History tab → select the previous known-good rules version → click **Restore**.
- In Firebase Console → **Storage** → **Rules** → History tab → select the previous version → click **Restore**.

Wait up to 60 seconds for propagation, then verify legitimate teacher/student login and exam access.

---

## 3. Data Migration Recovery

All migrations under `scripts/migrations/migrateCore.ts` record idempotent status markers in `migrations/{step}_v2` without dropping collections:
- **Notes migration (`notes`)**: Copies legacy `users/{uid}.adminNotes` to `adminPrivate/{uid}` before removing the field on `users/{uid}`. Restore any individual legacy value from `adminPrivate/{uid}` if ever needed.
- **Exams migration (`exams`)**: Moves answer keys to `examAnswerKeys/{examId}` and leaves exam documents intact. Never delete `examAnswerKeys/{examId}` once students have submitted answers.
- **Students migration (`students`)**: Upgrades student records to `plan: "FREE_STUDENT"`, `subscriptionStatus: "free"`, `status: "active"` (preserving `suspended` accounts). No rollback should ever re-paywall students.
- **Payments migration (`payments`)**: Adds normalized `transactionRefLower` without altering amounts, status, or references.
- **Leaderboards migration (`leaderboards`)**: Rebuilds derived projections in `leaderboards/global/entries/{uid}` from `gameSessions` — can always be safely re-run at any time.

---

## 4. Owner PIN Recovery

If you lose your Owner PIN:
1. Generate a new scrypt hash. Open `/pin-hash.html` on the site (no installation needed), or run:
   ```bash
   node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex');console.log(s+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" "NEW_STRONG_PIN"
   ```
2. Update `ADMIN_PIN_HASH` and rotate `ADMIN_PIN_SECRET` (invalidates all old PIN session tokens immediately).
3. Restart / redeploy the backend server.

---

## 5. Emergency Session Revocation

If a user account is compromised:
1. Open **Owner Control Center → Users → Manage**.
2. Click **إنهاء كل الجلسات** (calls `POST /api/admin/users/:uid/revoke-sessions` → Firebase Admin `revokeRefreshTokens`).
3. Optionally suspend the account (`status = 'suspended'`).
