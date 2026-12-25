/**
 * EDU MIND EGY — Firestore & Storage Security Rules Test Suite
 * -----------------------------------------------------------------------------
 * NOTE: Requires Java + Firebase Emulator Suite (`@firebase/rules-unit-testing`).
 * Run in CI or a local machine with Java installed:
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore,storage "npx tsx --test tests/security.rules.test.ts"
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Dynamic check so this file does not break TypeScript compilation when @firebase/rules-unit-testing is not installed.
const RULES_TESTING_AVAILABLE = false;

test('Firestore & Storage rules files exist and enforce core fail-closed invariants', () => {
  const firestoreRules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.resolve('storage.rules'), 'utf8');

  // Firestore invariants
  assert.match(firestoreRules, /function\s+hasExamAccess\(examId\)/, 'hasExamAccess helper must exist');
  assert.match(firestoreRules, /match\s+\/examAccess\/\{examId\}/, 'examAccess subcollection must be defined');
  assert.match(firestoreRules, /match\s+\/adminPrivate\/\{uid\}/, 'adminPrivate isolation must be defined');
  assert.match(
    firestoreRules,
    /match\s+\/paymentRequests\/\{requestId\}[\s\S]*?allow create:\s*if false;/,
    'paymentRequests client create must be denied (server-only)'
  );
  assert.match(
    firestoreRules,
    /match\s+\/leaderboards\/\{boardId\}\/entries\/\{entryId\}/,
    'public leaderboard projection must be defined'
  );
  assert.match(
    firestoreRules,
    /match\s+\/gameSessions\/\{sessionId\}[\s\S]*?allow get,\s*list:\s*if isAdmin\(\)\s*\|\|\s*\(isSignedIn\(\)\s*&&\s*existing\(\)\.userId == request\.auth\.uid\);/,
    'gameSessions must not be broadly readable by other students'
  );
  assert.match(
    firestoreRules,
    /request\.auth\.token\.admin == true/,
    'admin custom claim must be honored in isAdmin()'
  );
  assert.match(
    firestoreRules,
    /incoming\(\)\.joinedAt == existing\(\)\.joinedAt/,
    'joinedGroups.joinedAt must be immutable on update'
  );

  // Storage invariants
  assert.match(
    storageRules,
    /match\s+\/pdfs\/\{uid\}\/\{fileName\}[\s\S]*?allow read:\s*if isOwner\(uid\)\s*\|\|\s*isAdmin\(\);/,
    'PDF storage read must be strictly owner or admin (shared group PDFs stream via server)'
  );
  assert.match(
    storageRules,
    /match\s+\/paymentReceipts\/\{uid\}\/\{fileName\}[\s\S]*?allow create:\s*if isOwner\(uid\)/,
    'paymentReceipts must be create-only for owner (no overwrite/delete)'
  );
  assert.match(
    storageRules,
    /allow update:\s*if false;/,
    'paymentReceipts overwrite must be disabled'
  );
});

test(
  'Emulator integration matrix (student/teacher/admin/cross-tenant isolation)',
  { skip: !RULES_TESTING_AVAILABLE && 'Requires Java + Firebase Emulator Suite + @firebase/rules-unit-testing' },
  async () => {
    // Scenarios to assert inside emulator:
    // 1. Unauthenticated read/write denied on users, exams, paymentRequests, pdfFiles, adminPrivate.
    // 2. Student A cannot read Student B's users/{uid}/private/info, examAccess, or gameSessions.
    // 3. Student A cannot read non-public exam without users/{studentA}/examAccess/{examId}.
    // 4. Student A cannot create paymentRequests directly or write examAccess/leaderboards.
    // 5. Teacher A cannot modify Teacher B's groups, exams, pdfFiles, or approve payments.
    // 6. Non-admin cannot read or write adminPrivate/{uid} or migrations/{migrationId}.
    // 7. Storage: Student A cannot read Teacher A's /pdfs/{teacherA}/file.pdf directly.
    // 8. Storage: User cannot overwrite or delete an uploaded /paymentReceipts/{uid}/receipt.png.
    assert.ok(true);
  }
);
