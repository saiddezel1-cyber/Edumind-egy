# EDU MIND EGY — Production Deployment Guide (By Said Ahmed)

This guide covers safe production deployment while strictly preserving the existing Firebase project (`gen-lang-client-0454823461`), Firestore database (`ai-studio-0c7e5735-485c-4252-9286-f25989f9fc9c`), Storage bucket (`gen-lang-client-0454823461.firebasestorage.app`), user accounts, and stored records.

---

## 1. Prerequisites & Security Model

EDU MIND EGY runs in **fail-closed** mode:
- **Students** are always `FREE_STUDENT` and automatically `active` — no payments or approvals required.
- **Teachers** require admin approval + active paid subscription (`teacher_pro` / `institution` via manual Vodafone Cash verification).
- Sensitive mutations (payment submission verification, payment approval/rejection, subscription updates, exam publishing, group member decisions/removals, private PDF downloads, private receipt viewing, session revocation, migrations) require **Firebase Admin SDK** (`firebaseAdminDbReady === true` & `storageAdminReady === true`). When unset, those endpoints intentionally return HTTP `503` instead of falling back to client writes.

---

## 2. Build & Start Commands

```bash
npm install
npm run lint
npm run build        # builds Vite SPA -> dist/ and Express server -> dist-server/server.js
npm start            # starts node dist-server/server.js on PORT (default 3000)
```

Verify readiness after start:
```bash
curl -s http://localhost:3000/api/health
```
Confirm all booleans are `true` in production:
- `geminiConfigured: true`
- `firebaseAdminAuthReady: true`
- `firebaseAdminDbReady: true`
- `storageAdminReady: true`
- `pinConfigured: true`
- `pinSecretStable: true`
- `freeMode: false`

---

## 3. Configure Firebase Admin SDK (Choose One)

### Option A — Application Default Credentials (Recommended on Cloud Run / GCP)
Attach a dedicated runtime Service Account to the Cloud Run service with:
- `roles/datastore.user` (Firestore read/write)
- `roles/storage.objectAdmin` (on `gen-lang-client-0454823461.firebasestorage.app` for private PDFs & receipts)
- `roles/firebaseauth.admin` (verify tokens & revoke refresh tokens)

Leave `FIREBASE_SERVICE_ACCOUNT_JSON` unset when using ADC.

### Option B — Service Account JSON Secret
In Firebase Console → Project Settings → Service Accounts → Generate new private key:
1. Minify the JSON onto a single line.
2. Store it in your platform secret manager as `FIREBASE_SERVICE_ACCOUNT_JSON` (never commit it to Git or expose it to Vite/frontend).

---

## 4. Configure Owner Admin Portal PIN (Never Hardcode!)

**Without installing anything (recommended):** open `/pin-hash.html` on the deployed site, or download `public/pin-hash.html` and open it in any modern browser. Enter a new PIN and copy the result. Hashing happens entirely in the browser; the page blocks all network requests.

**With Node.js:** generate the same scrypt hash (`<hex-salt>:<hex-derived-key>`) locally:
```bash
node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex');console.log(s+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" "YOUR_OWNER_PIN"
```
*(Replace `YOUR_OWNER_PIN` with your own private PIN: 8–12 digits, never used elsewhere. Never write the real PIN or its hash in documentation, tests, or source files.)*

Set both secrets in production:
- `ADMIN_PIN_HASH` = the **full value** generated above (`<32 hex chars>:<128 hex chars>`). Do **not** paste the PIN itself here: the server ignores any value that is not in `salt:key` format.
- `ADMIN_PIN_SECRET` = output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

`ADMIN_PANEL_PIN` is only a fallback for when `ADMIN_PIN_HASH` is not set. Leave it unset once the hash is configured. If you do use it, choose 8–12 digits.

These are server-side variables only: never prefix them with `VITE_` or read them from `src/`. On Netlify, mark them as secret. A short value such as a 4-digit PIN also makes Netlify secrets scanning fail on unrelated files, because four digits can occur by chance inside images.

Do **not** leave `ADMIN_PIN_SECRET` unset in production; otherwise sessions invalidate on restart and across multiple instances.

---

## 5. Deploy Firestore Security Rules

```bash
firebase deploy --only firestore:rules --project gen-lang-client-0454823461
```
*(Note: Ensure `firebase.json` points to the named database `ai-studio-0c7e5735-485c-4252-9286-f25989f9fc9c` if deploying from CLI outside AI Studio.)*

---

## 6. Manually Publish Firebase Storage Rules (Required!)

`storage.rules` must be published manually in the Firebase Console:
1. Open Firebase Console → project `gen-lang-client-0454823461` → **Storage** → **Rules**.
2. Paste the full contents of `/storage.rules` from this package.
3. Click **Publish**.

Key protections in `/storage.rules`:
- `/pdfs/{uid}/{fileName}`: owner or admin read/write only. Shared group PDFs stream through authenticated `GET /api/files/:fileId/download`.
- `/paymentReceipts/{uid}/{fileName}`: create-only (`image/jpeg`, `image/png`, `image/webp`, `<= 5 MB`), no user overwrite or delete; read strictly owner or admin.
- `/profilePhotos/{uid}/{fileName}`: authenticated read, owner/admin write (`<= 3 MB`).

---

## 7. Run Non-Destructive Data Migrations

Always run **dry-run** first!

Via CLI (with `FIREBASE_SERVICE_ACCOUNT_JSON` or ADC):
```bash
npx tsx scripts/migrations/migrate.ts --dry-run --only=all
npx tsx scripts/migrations/migrate.ts --apply --only=all
```

Or inside **Owner Control Center → Audit Logs & Migrations** tab (supports Dry-Run and Apply per step: `groups`, `exams`, `pdfs`, `payments`, `teachers`, `students`, `notes`, `leaderboards`).

All migrations are **versioned (`v2`)**, **idempotent**, and **never delete user data, groups, or submissions**.

---

## 8. Configure Vodafone Cash Wallet

1. Sign in as Owner (`saiddezel1@gmail.com`) and unlock the Admin Portal with your PIN.
2. Open **Payment Settings**.
3. Enter your real Vodafone Cash receiving number, account holder name, instructions, and max receipt size (1–10 MB, default 5 MB).
4. Receipt upload is permanently **mandatory** on both frontend and server.
5. Note: Do not hardcode any phone number into frontend source code.

---

## 9. Optional Integrations

- **LiveKit SFU**: Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` only if hosting classes >10 simultaneous participants. Small rooms use built-in P2P WebRTC.
- **TURN Server**: Set `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` for stricter mobile carrier NAT traversal.
- **Paymob**: Reserved for future automated card/wallet checkout (`PAYMOB_*` unused in manual Vodafone Cash flow).
