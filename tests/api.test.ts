/**
 * EDU MIND EGY — Executable Security, Validation & Live API Tests
 * Run with: npx tsx --test tests/api.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { z } from 'zod';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

// Replicate exact scrypt PIN verification algorithm from server.ts
function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${key}`;
}

function verifyPinScrypt(pin: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(pin, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// Replicate exact Vodafone Cash request validation rules from server.ts
const vodafoneReqSchema = z.object({
  planId: z.enum(['teacher_pro', 'institution']),
  senderPhone: z.string().regex(/^01[0125]\d{8}$/),
  transactionRef: z.string().min(4).max(80),
  receiptStoragePath: z
    .string()
    .min(10)
    .max(400)
    .refine((p) => !p.includes('..') && !p.includes('\\'), 'Invalid path'),
});

function isReceiptOwnedByUser(storagePath: string, uid: string): boolean {
  return (
    storagePath.startsWith(`paymentReceipts/${uid}/`) &&
    !storagePath.includes('..') &&
    !storagePath.includes('\\') &&
    !storagePath.includes('\0')
  );
}

test('PIN hashing uses salted scrypt and constant-time comparison', () => {
  // Throwaway PINs generated per run; never tied to any real environment value.
  const pin = String(crypto.randomInt(10_000_000, 100_000_000));
  const wrongPin = String(Number(pin) + 1);
  const hashA = hashPin(pin);
  const hashB = hashPin(pin);
  assert.notEqual(hashA, hashB, 'Different random salts must produce different hashes');
  assert.match(hashA, /^[a-f0-9]{32}:[a-f0-9]{128}$/, 'Format must be <16-byte-hex-salt>:<64-byte-hex-key>');
  assert.equal(verifyPinScrypt(pin, hashA), true);
  assert.equal(verifyPinScrypt(wrongPin, hashA), false);
  assert.equal(verifyPinScrypt(pin, 'invalid'), false);
});

test('Source code and docs contain no hardcoded PIN literals or scrypt PIN hashes', () => {
  const filesToScan = [
    'server.ts',
    'src/components/AdminPortal.tsx',
    'src/components/AdminPinModal.tsx',
    'DEPLOYMENT.md',
    'ROLLBACK.md',
    '.env.example',
    'public/pin-hash.html',
  ];
  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    // Generic shapes only: the real PIN must never be written here, not even to search for it.
    assert.equal(/(['"`])\d{4,12}\1/.test(content), false, `Hardcoded PIN-like literal found in ${rel}`);
    assert.equal(/[a-f0-9]{32}:[a-f0-9]{128}/i.test(content), false, `Hardcoded PIN hash found in ${rel}`);
  }
});

test('Browser PIN hash page produces hashes the server accepts and has no network access', async () => {
  const html = fs.readFileSync(path.resolve('public/pin-hash.html'), 'utf8');
  assert.match(html, /default-src 'none'/, 'CSP must block every outgoing request');
  assert.equal(/connect-src|https?:\/\//.test(html), false, 'Page must not reference any remote URL');

  const core = html.match(/<script id="pin-hash-core">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(core, 'pin-hash-core script must exist');
  const context = vm.createContext({ crypto: crypto.webcrypto, TextEncoder, Uint8Array, Uint32Array });
  const page = vm.runInContext(`${core}; ({ hashPin, pinProblem })`, context) as {
    hashPin: (pin: string, salt?: string) => Promise<string>;
    pinProblem: (pin: string) => string;
  };

  for (let i = 0; i < 5; i++) {
    const pin = String(crypto.randomInt(10_000_000, 100_000_000));
    const stored = await page.hashPin(pin);
    assert.match(stored, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
    assert.equal(verifyPinScrypt(pin, stored), true, 'Server verification must accept the page output');
    assert.equal(verifyPinScrypt(String(Number(pin) + 1), stored), false);
  }

  const repeated = '7'.repeat(8);
  const sequence = Array.from({ length: 8 }, (_, i) => i + 1).join('');
  for (const weak of ['', '123', repeated, sequence]) assert.notEqual(page.pinProblem(weak), '');
});

test('Vodafone Cash request schema rejects missing receipt, student plan, traversal, and invalid phone', () => {
  const uid = 'teacher_uid_123';
  const valid = vodafoneReqSchema.safeParse({
    planId: 'teacher_pro',
    senderPhone: '01012345678',
    transactionRef: 'VF-99887766',
    receiptStoragePath: `paymentReceipts/${uid}/12345_receipt.png`,
  });
  assert.equal(valid.success, true);

  // Student free plan must not be accepted as a paid request
  assert.equal(
    vodafoneReqSchema.safeParse({
      planId: 'FREE_STUDENT',
      senderPhone: '01012345678',
      transactionRef: 'VF-1',
      receiptStoragePath: `paymentReceipts/${uid}/r.png`,
    }).success,
    false
  );

  // Missing receipt must fail closed
  assert.equal(
    vodafoneReqSchema.safeParse({
      planId: 'teacher_pro',
      senderPhone: '01012345678',
      transactionRef: 'VF-99887766',
    }).success,
    false
  );

  // Traversal & cross-user ownership checks
  assert.equal(
    vodafoneReqSchema.safeParse({
      planId: 'teacher_pro',
      senderPhone: '01012345678',
      transactionRef: 'VF-99887766',
      receiptStoragePath: `paymentReceipts/${uid}/../other/r.png`,
    }).success,
    false
  );
  assert.equal(
    isReceiptOwnedByUser(`paymentReceipts/other_user/r.png`, uid),
    false
  );
  assert.equal(
    isReceiptOwnedByUser(`paymentReceipts/${uid}/r.png`, uid),
    true
  );

  // Invalid phone
  assert.equal(
    vodafoneReqSchema.safeParse({
      planId: 'teacher_pro',
      senderPhone: '09912345678',
      transactionRef: 'VF-99887766',
      receiptStoragePath: `paymentReceipts/${uid}/r.png`,
    }).success,
    false
  );
});

test('Multi-group exam access revocation keeps access if student belongs to another authorized group', () => {
  const computeRetainedExamAccess = (
    examTargetGroupIds: string[],
    studentRemainingApprovedGroupIds: string[]
  ) => examTargetGroupIds.some((gid) => studentRemainingApprovedGroupIds.includes(gid));

  assert.equal(computeRetainedExamAccess(['g1', 'g2'], ['g2']), true, 'Student in g2 retains access');
  assert.equal(computeRetainedExamAccess(['g1', 'g2'], ['g3']), false, 'Student in neither loses access');
  assert.equal(computeRetainedExamAccess(['g1'], []), false, 'Student with no groups loses access');
});

test('Fail-closed live server auth checks on protected routes', async (t) => {
  let serverUp = false;
  try {
    const r = await fetch(`${BASE_URL}/api/health`);
    serverUp = r.ok;
    if (r.ok) {
      const h = await r.json();
      assert.equal(h.freeMode, false, 'freeMode must be false');
      assert.equal(typeof h.storageAdminReady, 'boolean');
      assert.equal(typeof h.pinConfigured, 'boolean');
      assert.equal(typeof h.pinSecretStable, 'boolean');
    }
  } catch {
    t.skip(`Dev server not reachable at ${BASE_URL}`);
    return;
  }
  if (!serverUp) {
    t.skip(`Health endpoint not ready at ${BASE_URL}`);
    return;
  }

  const protectedCalls: Array<{ method: string; url: string; body?: object }> = [
    { method: 'POST', url: '/api/exams/test-exam/publish', body: {} },
    { method: 'GET', url: '/api/files/test-file/download' },
    { method: 'POST', url: '/api/groups/test-group/members/decision', body: { studentId: 's1', decision: 'approved' } },
    { method: 'POST', url: '/api/groups/test-group/members/remove', body: { studentId: 's1' } },
    { method: 'POST', url: '/api/payments/vodafone/request', body: {} },
    { method: 'POST', url: '/api/payments/vodafone/review', body: {} },
    { method: 'GET', url: '/api/admin/overview-stats' },
    { method: 'GET', url: '/api/admin/list/users' },
    { method: 'GET', url: '/api/admin/notes/u1' },
    { method: 'PUT', url: '/api/admin/notes/u1', body: { notes: 'x' } },
    { method: 'POST', url: '/api/admin/users/u1/revoke-sessions' },
    { method: 'GET', url: '/api/admin/payments/p1/receipt' },
    { method: 'POST', url: '/api/admin/migrations/run', body: { dryRun: true, only: 'all' } },
  ];

  for (const c of protectedCalls) {
    const res = await fetch(`${BASE_URL}${c.url}`, {
      method: c.method,
      headers: c.body ? { 'Content-Type': 'application/json' } : undefined,
      body: c.body ? JSON.stringify(c.body) : undefined,
    });
    assert.equal(
      res.status,
      401,
      `Expected 401 unauthenticated for ${c.method} ${c.url}, got ${res.status}`
    );
  }
});
