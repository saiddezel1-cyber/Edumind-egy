import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, cert, getApps, App as AdminApp } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp, Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { AccessToken } from 'livekit-server-sdk';
import { runMigrations } from './scripts/migrations/migrateCore';

dotenv.config();

// ---- Load Firebase project config (non-secret public identifiers) ----
interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

let firebaseCfg: FirebaseAppletConfig = { projectId: 'gen-lang-client-0454823461' };
try {
  const cfgPath = path.resolve('firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebaseCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
} catch (err) {
  console.warn('Warning: could not read firebase-applet-config.json:', err);
}

const PORT = Number(process.env.PORT || 3000);
const ADMIN_EMAIL = 'saiddezel1@gmail.com';

// ---- Configurable AI Models (defaults use verified fast accessible models) ----
// Verified live on this key:
// - gemini-3.5-flash-lite: ~380ms TTFT / ~550ms total (minimal/low thinking)
// - gemini-3-flash-preview: ~943ms total (low/medium thinking)
// - gemini-embedding-2: ~444ms (3072 dims)
// Note: gemini-helium experienced >15s latency on this key/region, so default chat uses gemini-3.5-flash-lite.
const AI_MODELS = {
  chat: process.env.AI_CHAT_MODEL || 'gemini-3.5-flash-lite',
  reasoning: process.env.AI_REASONING_MODEL || 'gemini-3-flash-preview',
  document: process.env.AI_DOCUMENT_MODEL || 'gemini-3-flash-preview',
  grading: process.env.AI_GRADING_MODEL || 'gemini-3-flash-preview',
  exam: process.env.AI_EXAM_MODEL || 'gemini-3-flash-preview',
  embedding: process.env.AI_EMBEDDING_MODEL || 'gemini-embedding-2',
  deepResearch: process.env.AI_DEEP_RESEARCH_AGENT || 'deep-research-preview-04-2026',
};

// ---- Singleton Gemini Client ----
let _aiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  if (!_aiClient) {
    _aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return _aiClient;
}

// ---- Firebase Admin Initialization (Auth verification + optional privileged Firestore/Storage) ----
let adminApp: AdminApp | null = null;
let adminDb: Firestore | null = null;
let adminAuthReady = false;
let adminDbReady = false;
let storageAdminReady = false;

function initFirebaseAdmin() {
  try {
    if (getApps().length > 0) {
      adminApp = getApps()[0];
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      adminApp = initializeApp({
        credential: cert(sa),
        projectId: sa.project_id || firebaseCfg.projectId,
        storageBucket: firebaseCfg.storageBucket,
      });
    } else {
      // Allows real Firebase Auth ID token verification using Google public JWKS without a service account key.
      adminApp = initializeApp({
        projectId: firebaseCfg.projectId,
        storageBucket: firebaseCfg.storageBucket,
      });
    }
    adminAuthReady = true;
    adminDb = firebaseCfg.firestoreDatabaseId
      ? getFirestore(adminApp, firebaseCfg.firestoreDatabaseId)
      : getFirestore(adminApp);
  } catch (err) {
    console.warn('Firebase Admin init warning:', err instanceof Error ? err.message : err);
  }
}

initFirebaseAdmin();

async function probeAdminDb(): Promise<void> {
  if (!adminDb) {
    adminDbReady = false;
    storageAdminReady = false;
    return;
  }
  try {
    await Promise.race([
      adminDb.doc('test/connection').get(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
    ]);
    adminDbReady = true;
  } catch {
    adminDbReady = false;
  }
  if (adminApp && firebaseCfg.storageBucket && adminDbReady) {
    try {
      const bucket = getStorage(adminApp).bucket(firebaseCfg.storageBucket);
      const [exists] = await Promise.race([
        bucket.exists(),
        new Promise<[boolean]>((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
      ]);
      storageAdminReady = Boolean(exists);
    } catch {
      storageAdminReady = false;
    }
  } else {
    storageAdminReady = false;
  }
}

void probeAdminDb();

function getStorageBucket() {
  if (!adminApp || !firebaseCfg.storageBucket || !storageAdminReady) return null;
  return getStorage(adminApp).bucket(firebaseCfg.storageBucket);
}

// ---- Server-side AI Usage Telemetry Ring Buffer (non-PII, never stores secrets/prompts) ----
interface UsageMetric {
  id: string;
  uid: string;
  taskType: string;
  model: string;
  ttftMs: number;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  retries: number;
  status: 'ok' | 'error' | 'aborted' | 'rate_limited';
  createdAt: string;
}

const recentMetrics: UsageMetric[] = [];
function recordMetric(m: UsageMetric) {
  recentMetrics.unshift(m);
  if (recentMetrics.length > 200) recentMetrics.length = 200;
  if (adminDbReady && adminDb) {
    void adminDb
      .collection('aiUsage')
      .add({
        userId: m.uid,
        feature: m.taskType.slice(0, 80),
        model: m.model.slice(0, 80),
        latencyMs: Math.max(0, Math.round(m.totalMs)),
        status: m.status === 'aborted' ? 'ok' : m.status,
        createdAt: FieldValue.serverTimestamp(),
      })
      .catch(() => {});
  }
}

// ---- Auth Middleware ----
interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!adminAuthReady || !adminApp) {
    res.status(503).json({ error: 'خدمة التحقق من الهوية غير مهيأة على الخادم.' });
    return;
  }
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً (رمز التحقق مفقود).' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'رمز التحقق غير صالح.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة أو رمز الدخول غير صالح. يرجى تسجيل الدخول مجدداً.' });
  }
}

function isDecodedAdmin(u?: DecodedIdToken): boolean {
  if (!u) return false;
  return Boolean((u.email_verified && u.email === ADMIN_EMAIL) || (u as any).admin === true);
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً.' });
    return;
  }
  if (isDecodedAdmin(req.user)) {
    next();
    return;
  }
  if (adminDbReady && adminDb) {
    try {
      const snap = await adminDb.doc(`admins/${req.user.uid}`).get();
      if (snap.exists) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'هذا الإجراء متاح للإدارة فقط.' });
}

async function assertApprovedTeacherOrAdmin(uid: string, decoded: DecodedIdToken): Promise<boolean> {
  if (isDecodedAdmin(decoded)) return true;
  if (!adminDbReady || !adminDb) return false;
  const userSnap = await adminDb.doc(`users/${uid}`).get();
  if (!userSnap.exists) return false;
  const data = userSnap.data() as any;
  return (
    data.role === 'admin' ||
    (data.role === 'teacher' && data.status === 'active' && data.teacherVerified === true)
  );
}

async function assertActiveSubscribedTeacherOrAdmin(uid: string, decoded: DecodedIdToken): Promise<boolean> {
  if (isDecodedAdmin(decoded)) return true;
  if (!adminDbReady || !adminDb) return false;
  const userSnap = await adminDb.doc(`users/${uid}`).get();
  if (!userSnap.exists) return false;
  const data = userSnap.data() as any;
  if (data.role === 'admin') return true;
  if (data.role !== 'teacher' || data.status !== 'active' || data.teacherVerified !== true) return false;
  if (data.plan !== 'teacher_pro' && data.plan !== 'institution') return false;
  if (data.subscriptionStatus !== 'active') return false;
  const expMs = data.subscriptionExpiresAt?.toMillis?.() || null;
  if (expMs !== null && expMs <= Date.now()) return false;
  return true;
}

function requireAdminDb(res: Response): Firestore | null {
  if (!adminDbReady || !adminDb) {
    res.status(503).json({
      error:
        'هذه العملية الموثقة من الخادم تتطلب إعداد مفتاح حساب الخدمة FIREBASE_SERVICE_ACCOUNT_JSON في Settings > Secrets.',
      requiresFirebaseServiceAccount: true,
    });
    return null;
  }
  return adminDb;
}

// ---- Per-User Rate Limiter ----
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, res: Response, maxPerMin = 30): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= maxPerMin) {
    res.status(429).json({ error: 'تم تجاوز الحد المسموح من الطلبات لهذا الحساب مؤقتاً. يرجى الانتظار دقيقة.' });
    return false;
  }
  entry.count += 1;
  return true;
}

// ---- Error Formatting & Transient Retry ----
function extractGeminiError(err: unknown): { status: number; message: string; transient: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('API key not valid') || raw.includes('not configured')) {
    return {
      status: 400,
      message: 'مفتاح Gemini API غير صالح أو غير مُعد. يرجى التحقق من Settings > Secrets.',
      transient: false,
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'الوصول مرفوض لهذا النموذج بالمفتاح الحالي. قد يتطلب مفتاحاً مفعّلاً للفوترة.',
      transient: false,
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'تم بلوغ حد الاستخدام (Quota) مؤقتاً. يرجى المحاولة بعد قليل.',
      transient: true,
    };
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503') || raw.includes('500') || raw.includes('DEADLINE_EXCEEDED')) {
    return {
      status: 503,
      message: 'خدمة الذكاء الاصطناعي مشغولة مؤقتاً. يرجى إعادة المحاولة.',
      transient: true,
    };
  }
  return {
    status: 500,
    message: raw.slice(0, 260) || 'حدث خطأ أثناء معالجة الطلب عبر Gemini API.',
    transient: false,
  };
}

async function withTransientRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<{ result: T; retries: number }> {
  let retries = 0;
  while (true) {
    try {
      const result = await fn();
      return { result, retries };
    } catch (err) {
      const info = extractGeminiError(err);
      if (!info.transient || retries >= maxRetries) {
        throw err;
      }
      retries += 1;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, retries)));
    }
  }
}

function getFullInteractionText(interaction: any): string {
  if (interaction?.output_text && typeof interaction.output_text === 'string') {
    return interaction.output_text;
  }
  let text = '';
  for (const step of interaction?.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text' && block.text) text += block.text;
      }
    }
  }
  return text;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    const match = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/([\{\[][\s\S]*[\}\]])/);
    if (match) {
      try {
        return JSON.parse(match[1]) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function getSupportedThinkingLevel(model: string, desired: 'minimal' | 'low' | 'medium' | 'high'): string {
  // gemini-3.5-flash-lite & gemini-helium support minimal; gemini-3-flash-preview supports low/medium/high.
  if (desired === 'minimal' && (model.includes('flash-lite') || model === 'gemini-helium')) {
    return 'minimal';
  }
  if (desired === 'minimal') return 'low';
  return desired;
}

function pickChatRouting(userText: string, requestedMode: 'auto' | 'fast' | 'detailed' | 'deep') {
  const len = userText.trim().length;
  const isComplex =
    requestedMode === 'deep' ||
    (requestedMode === 'auto' &&
      /قارن|برهن|استنتج|اثبت|اشرح بالتفصيل|تحليل|خطة مذاكرة|حلل|compare|derive|prove|explain in detail/i.test(
        userText
      ));
  const isDetailed =
    requestedMode === 'detailed' ||
    (requestedMode === 'auto' &&
      (len > 140 || /اشرح|مسألة|مثال|قانون|شرح|درس|explain|solve|example/i.test(userText)));

  if (isComplex) {
    return {
      taskType: 'complex_explanation',
      model: AI_MODELS.reasoning,
      thinkingLevel: getSupportedThinkingLevel(AI_MODELS.reasoning, 'low'),
      style: 'detailed' as const,
    };
  }
  if (isDetailed) {
    return {
      taskType: 'lesson_explanation',
      model: AI_MODELS.chat,
      thinkingLevel: getSupportedThinkingLevel(AI_MODELS.chat, 'low'),
      style: 'structured' as const,
    };
  }
  return {
    taskType: 'quick_qa',
    model: AI_MODELS.chat,
    thinkingLevel: getSupportedThinkingLevel(AI_MODELS.chat, 'minimal'),
    style: 'concise' as const,
  };
}

// ---- Express App ----
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16mb' }));

// ---- Health Check (booleans & public model names only — ZERO secrets) ----
app.get('/api/health', async (_req, res) => {
  const pinState = await getActivePinHash();
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    firebaseAdminAuthReady: adminAuthReady,
    firebaseAdminDbReady: adminDbReady,
    storageAdminReady,
    livekitConfigured: Boolean(
      process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET
    ),
    turnConfigured: Boolean(process.env.TURN_URLS),
    paymobConfigured: Boolean(process.env.PAYMOB_API_KEY && process.env.PAYMOB_INTEGRATION_ID),
    freeMode: false,
    pinConfigured: pinState.source !== 'unclaimed',
    pinSecretStable: PIN_SECRET_STABLE,
    models: {
      chat: AI_MODELS.chat,
      reasoning: AI_MODELS.reasoning,
      document: AI_MODELS.document,
      grading: AI_MODELS.grading,
      exam: AI_MODELS.exam,
      embedding: AI_MODELS.embedding,
    },
  });
});

// ---- Admin AI Telemetry Snapshot ----
app.get('/api/ai/stats', requireAuth, requireAdmin, (_req, res) => {
  const okItems = recentMetrics.filter((m) => m.status === 'ok');
  const avgTtft = okItems.length
    ? Math.round(okItems.reduce((a, b) => a + b.ttftMs, 0) / okItems.length)
    : 0;
  const avgTotal = okItems.length
    ? Math.round(okItems.reduce((a, b) => a + b.totalMs, 0) / okItems.length)
    : 0;
  res.json({
    models: AI_MODELS,
    totalRecorded: recentMetrics.length,
    errorCount: recentMetrics.filter((m) => m.status === 'error').length,
    avgTtftMs: avgTtft,
    avgTotalMs: avgTotal,
    recent: recentMetrics.slice(0, 40),
  });
});

// ---- 1. EDU AI Streaming Tutor (Authenticated, Task-Routed, Adaptive, Cancellable) ----
const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8000),
      })
    )
    .min(1)
    .max(20),
  mode: z.enum(['auto', 'fast', 'detailed', 'deep']).optional().default('auto'),
  studentContext: z
    .object({
      grade: z.string().max(80).optional(),
      system: z.string().max(80).optional(),
      subject: z.string().max(80).optional(),
      dialect: z.enum(['msa', 'egyptian', 'english']).optional(),
    })
    .optional(),
  ragChunks: z
    .array(
      z.object({
        fileName: z.string().max(200),
        pageNumber: z.number().int().min(0).max(5000),
        content: z.string().max(4000),
      })
    )
    .max(6)
    .optional(),
  attachment: z
    .object({
      mimeType: z.string().max(100),
      dataBase64: z.string().max(12_000_000),
    })
    .optional(),
});

app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`chat:${uid}`, res, 35)) return;

  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات المحادثة غير صالحة.' });
    return;
  }

  const startedAt = Date.now();
  const { messages, mode, studentContext, ragChunks, attachment } = parsed.data;
  const lastMsg = messages[messages.length - 1];
  const routing = pickChatRouting(lastMsg.content, mode);

  // Client disconnect / abort tracking
  let clientAborted = false;
  req.on('close', () => {
    if (!res.writableEnded) clientAborted = true;
  });

  const dialectGuide =
    studentContext?.dialect === 'egyptian'
      ? 'تحدث باللهجة المصرية الراقية والمبسطة مع المصطلحات العلمية الدقيقة.'
      : studentContext?.dialect === 'english'
        ? 'Respond clearly in academic English aligned with Egyptian high-school curriculum.'
        : 'تحدث بالعربية الفصحى السهلة والواضحة.';

  const styleGuide =
    routing.style === 'concise'
      ? 'أجب بإيجاز ووضوح ومباشرة (بدون قوالب أو 6 أقسام مطوّلة لسؤال قصير).'
      : routing.style === 'structured'
        ? 'قدّم شرحاً واضحاً ومنظماً يتضمن الفكرة الأساسية والخطوات ومثالاً عند الحاجة، دون إطالة زائدة.'
        : 'قدّم شرحاً علمياً عميقاً ومنظماً يشمل الفكرة، الخطوات/المقارنة، القوانين، مثالاً تطبيقياً، وأبرز الأخطاء الشائعة.';

  const profileLine = [
    studentContext?.system ? `النظام: ${studentContext.system}` : '',
    studentContext?.grade ? `الصف: ${studentContext.grade}` : '',
    studentContext?.subject ? `المادة: ${studentContext.subject}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const ragBlock =
    ragChunks && ragChunks.length > 0
      ? `\n\nمقاطع مسترجعة من مكتبة الملفات (استند إليها أولاً واذكر اسم الملف ورقم الصفحة الحقيقي؛ وميّز بوضوح بين المعلومة من الملف والمعرفة العامة ولا تختلق أرقام صفحات):\n` +
        ragChunks.map((c, i) => `[مصدر ${i + 1}: ${c.fileName} — ص ${c.pageNumber}]\n${c.content}`).join('\n---\n')
      : '';

  const systemInstruction = `أنت "EDU AI"، المعلم الذكي داخل منصة EDU MIND EGY (By Said Ahmed).
${dialectGuide}
${styleGuide}
${profileLine ? `بيانات الطالب: ${profileLine}` : ''}${ragBlock}`;

  // Keep recent context compact to minimize latency & token cost
  const recentTurns = messages.slice(-8, -1);
  const transcript = recentTurns
    .map((m) => `${m.role === 'user' ? 'الطالب' : 'EDU AI'}: ${m.content.slice(0, 1200)}`)
    .join('\n\n');
  const finalPrompt = transcript ? `السياق القريب:\n${transcript}\n\nالسؤال الحالي:\n${lastMsg.content}` : lastMsg.content;

  const inputPayload: any = attachment
    ? [
        {
          type: attachment.mimeType === 'application/pdf' ? 'document' : 'image',
          mime_type: attachment.mimeType,
          data: attachment.dataBase64,
        },
        { type: 'text', text: finalPrompt },
      ]
    : finalPrompt;

  let ttftMs = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let usedModel = attachment ? AI_MODELS.document : routing.model;
  let retries = 0;

  try {
    const ai = getAiClient();
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({
        type: 'meta',
        model: usedModel,
        taskType: routing.taskType,
        ragCount: ragChunks?.length || 0,
      })}\n\n`
    );

    const { result: stream, retries: rCount } = await withTransientRetry(() =>
      ai.interactions.create({
        model: usedModel,
        input: inputPayload,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: routing.thinkingLevel as any },
        stream: true,
        store: false,
      })
    );
    retries = rCount;

    for await (const event of stream as AsyncIterable<any>) {
      if (clientAborted) break;
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        if (!ttftMs) ttftMs = Date.now() - startedAt;
        res.write(`data: ${JSON.stringify({ type: 'delta', text: event.delta.text })}\n\n`);
      } else if (event.event_type === 'interaction.completed' && event.interaction?.usage) {
        const u = event.interaction.usage;
        inputTokens = Number(u.total_input_tokens || 0);
        outputTokens = Number(u.total_output_tokens || 0);
        totalTokens = Number(u.total_tokens || inputTokens + outputTokens);
      }
    }

    const totalMs = Date.now() - startedAt;
    if (!clientAborted) {
      res.write(
        `data: ${JSON.stringify({
          type: 'done',
          model: usedModel,
          taskType: routing.taskType,
          ttftMs: ttftMs || totalMs,
          totalMs,
          inputTokens,
          outputTokens,
          totalTokens,
          retries,
        })}\n\n`
      );
      res.end();
    }

    recordMetric({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid,
      taskType: routing.taskType,
      model: usedModel,
      ttftMs: ttftMs || totalMs,
      totalMs,
      inputTokens,
      outputTokens,
      retries,
      status: clientAborted ? 'aborted' : 'ok',
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    const totalMs = Date.now() - startedAt;
    const info = extractGeminiError(err);
    recordMetric({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid,
      taskType: routing.taskType,
      model: usedModel,
      ttftMs: 0,
      totalMs,
      inputTokens: 0,
      outputTokens: 0,
      retries,
      status: 'error',
      createdAt: new Date().toISOString(),
    });
    if (!res.headersSent) {
      res.status(info.status).json({ error: info.message });
    } else if (!clientAborted) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: info.message })}\n\n`);
      res.end();
    }
  }
});

// ---- 2. Semantic Embeddings Endpoint (gemini-embedding-2, ~444ms) ----
const embedSchema = z.object({
  texts: z.array(z.string().min(1).max(6000)).min(1).max(24),
});

app.post('/api/ai/embed', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`embed:${uid}`, res, 40)) return;
  const parsed = embedSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات النصوص غير صالحة لتوليد التضمينات.' });
    return;
  }
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const { result, retries } = await withTransientRetry(() =>
      ai.models.embedContent({
        model: AI_MODELS.embedding,
        contents: parsed.data.texts,
      })
    );
    const vectors = (result.embeddings || []).map((e) => e.values || []);
    res.json({
      model: AI_MODELS.embedding,
      dimensions: vectors[0]?.length || 0,
      vectors,
      latencyMs: Date.now() - startedAt,
      retries,
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 3. Smart Exam Batch Generation (supports batching up to 120+ total via client loops) ----
const examGenSchema = z.object({
  title: z.string().min(2).max(160),
  subject: z.string().min(1).max(80),
  grade: z.string().min(1).max(80),
  system: z.string().min(1).max(80),
  topic: z.string().min(2).max(500),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  sourceText: z.string().max(24000).optional(),
  sourceName: z.string().max(200).optional(),
  counts: z.object({
    mcq: z.number().int().min(0).max(40).default(0),
    true_false: z.number().int().min(0).max(40).default(0),
    fill_blank: z.number().int().min(0).max(30).default(0),
    short_answer: z.number().int().min(0).max(20).default(0),
    essay: z.number().int().min(0).max(20).default(0),
  }),
});

app.post('/api/ai/generate-exam', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`examgen:${uid}`, res, 20)) return;
  const parsed = examGenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'إعدادات توليد الامتحان غير صالحة.' });
    return;
  }

  const { title, subject, grade, system, topic, difficulty, sourceText, sourceName, counts } = parsed.data;
  const totalRequested = counts.mcq + counts.true_false + counts.fill_blank + counts.short_answer + counts.essay;
  if (totalRequested < 1 || totalRequested > 40) {
    res.status(400).json({ error: 'الدفعة الواحدة تدعم بين 1 و40 سؤالاً (للأكبر يتم التقسيم تلقائياً).' });
    return;
  }

  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const prompt = `أنشئ امتحاناً تعليمياً دقيقاً للمرحلة الثانوية المصرية:
- النظام: ${system} | الصف: ${grade} | المادة: ${subject}
- العنوان: ${title} | الموضوع: ${topic} | الصعوبة: ${difficulty}

التوزيع المطلوب بدقة:
- mcq: ${counts.mcq} (4 خيارات واضحة وإجابة واحدة تطابق أحد الخيارات حرفياً)
- true_false: ${counts.true_false} (الخيارات: ["صح","خطأ"])
- fill_blank: ${counts.fill_blank}
- short_answer: ${counts.short_answer}
- essay: ${counts.essay} (مع معيار تصحيح rubric واضح)

${sourceText ? `المصدر (${sourceName || 'ملف مرفوع'}):\n"""\n${sourceText}\n"""\nالتزم بالحقائق الموجودة فيه واذكر المرجع في sourceRef.` : 'اعتمد على المنهج المصري المعتمد واكتب في sourceRef: المنهج المصري.'}`;

    const { result: interaction, retries } = await withTransientRetry(() =>
      ai.interactions.create({
        model: AI_MODELS.exam,
        input: prompt,
        system_instruction: 'أنت خبير وضع امتحانات للمرحلة الثانوية المصرية. تجنب التكرار أو الغموض أو الإجابات الخاطئة.',
        generation_config: { thinking_level: getSupportedThinkingLevel(AI_MODELS.exam, 'low') as any },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string', enum: ['mcq', 'true_false', 'fill_blank', 'short_answer', 'essay'] },
                    text: { type: 'string' },
                    options: { type: 'array', items: { type: 'string' } },
                    correctAnswer: { type: 'string' },
                    rubric: { type: 'string' },
                    explanation: { type: 'string' },
                    sourceRef: { type: 'string' },
                    difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
                    points: { type: 'number' },
                  },
                  required: ['type', 'text', 'correctAnswer', 'explanation', 'difficulty', 'points'],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );

    const parsedJson = safeParseJson<{ questions?: any[] }>(getFullInteractionText(interaction), {});
    const questions = Array.isArray(parsedJson.questions) ? parsedJson.questions : [];
    const totalMs = Date.now() - startedAt;
    recordMetric({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid,
      taskType: 'exam_generation',
      model: AI_MODELS.exam,
      ttftMs: totalMs,
      totalMs,
      inputTokens: Number((interaction as any)?.usage?.total_input_tokens || 0),
      outputTokens: Number((interaction as any)?.usage?.total_output_tokens || 0),
      retries,
      status: 'ok',
      createdAt: new Date().toISOString(),
    });
    res.json({ questions, model: AI_MODELS.exam, latencyMs: totalMs, retries });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 4. Multimodal PDF / Image OCR Extraction (supports direct upload payload or signed Storage URL) ----
const extractSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
  dataBase64: z.string().min(20).max(14_000_000).optional(),
  storageUrl: z.string().url().max(1500).optional(),
  mode: z.enum(['library_index', 'extract_exam']),
});

function isAllowedFirebaseStorageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'firebasestorage.googleapis.com' ||
      parsed.hostname.endsWith('.firebasestorage.app') ||
      parsed.hostname === 'storage.googleapis.com'
    );
  } catch {
    return false;
  }
}

app.post('/api/ai/extract-pdf', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`pdf:${uid}`, res, 12)) return;

  const parsed = extractSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الملف غير صالحة أو أكبر من الحد المسموح.' });
    return;
  }

  const { fileName, mimeType, dataBase64, storageUrl, mode } = parsed.data;
  const allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(mimeType)) {
    res.status(400).json({ error: 'نوع الملف غير مدعوم. يُسمح بـ PDF و JPG/PNG/WebP فقط.' });
    return;
  }

  let base64Payload = dataBase64 || '';
  if (!base64Payload && storageUrl) {
    if (!isAllowedFirebaseStorageUrl(storageUrl)) {
      res.status(400).json({ error: 'رابط التخزين غير مسموح.' });
      return;
    }
    try {
      const dl = await fetch(storageUrl);
      if (!dl.ok) throw new Error(`HTTP ${dl.status}`);
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.byteLength > 25 * 1024 * 1024) {
        res.status(400).json({ error: 'حجم الملف يتجاوز 25 ميجابايت.' });
        return;
      }
      base64Payload = buf.toString('base64');
    } catch {
      res.status(400).json({ error: 'تعذر قراءة الملف من Firebase Storage. تأكد من صلاحيات التخزين.' });
      return;
    }
  }

  if (!base64Payload) {
    res.status(400).json({ error: 'يجب إرفاق الملف أو رابط التخزين الخاص به.' });
    return;
  }

  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const isPdf = mimeType === 'application/pdf';

    if (mode === 'library_index') {
      const { result: interaction, retries } = await withTransientRetry(() =>
        ai.interactions.create({
          model: AI_MODELS.document,
          input: [
            { type: isPdf ? 'document' : 'image', mime_type: mimeType, data: base64Payload },
            {
              type: 'text',
              text: `حلل هذا الملف التعليمي (${fileName}) واستخرج محتواه بدقة (مع OCR للصفحات المصورة). قسّمه إلى مقاطع منظمة مرتبطة بأرقام الصفحات الحقيقية وعناوين الأقسام دون إسقاط أجزاء مهمة، مع ملخص موجز واضح.`,
            },
          ],
          generation_config: { thinking_level: getSupportedThinkingLevel(AI_MODELS.document, 'low') as any },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                pageCount: { type: 'number' },
                chunks: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      pageNumber: { type: 'number' },
                      sectionTitle: { type: 'string' },
                      content: { type: 'string' },
                    },
                    required: ['pageNumber', 'content'],
                  },
                },
              },
              required: ['summary', 'pageCount', 'chunks'],
            },
          },
        })
      );
      const parsedOut = safeParseJson<any>(getFullInteractionText(interaction), { summary: '', pageCount: 1, chunks: [] });
      const totalMs = Date.now() - startedAt;
      recordMetric({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uid,
        taskType: 'pdf_indexing',
        model: AI_MODELS.document,
        ttftMs: totalMs,
        totalMs,
        inputTokens: Number((interaction as any)?.usage?.total_input_tokens || 0),
        outputTokens: Number((interaction as any)?.usage?.total_output_tokens || 0),
        retries,
        status: 'ok',
        createdAt: new Date().toISOString(),
      });
      res.json({ ...parsedOut, model: AI_MODELS.document, latencyMs: totalMs, retries });
      return;
    }

    const { result: interaction, retries } = await withTransientRetry(() =>
      ai.interactions.create({
        model: AI_MODELS.document,
        input: [
          { type: isPdf ? 'document' : 'image', mime_type: mimeType, data: base64Payload },
          {
            type: 'text',
            text: `استخرج جميع الأسئلة والاختيارات من ورقة الامتحان هذه (${fileName}) بنفس الترتيب دون تأليف أسئلة جديدة. إذا لم تكن الإجابة النموذجية موجودة اكتب "" في correctAnswer.`,
          },
        ],
        generation_config: { thinking_level: getSupportedThinkingLevel(AI_MODELS.document, 'low') as any },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string', enum: ['mcq', 'true_false', 'fill_blank', 'short_answer', 'essay'] },
                    text: { type: 'string' },
                    options: { type: 'array', items: { type: 'string' } },
                    correctAnswer: { type: 'string' },
                    difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
                    points: { type: 'number' },
                    sourceRef: { type: 'string' },
                  },
                  required: ['type', 'text', 'points', 'difficulty'],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );
    const parsedOut = safeParseJson<any>(getFullInteractionText(interaction), { questions: [] });
    res.json({
      questions: Array.isArray(parsedOut.questions) ? parsedOut.questions : [],
      model: AI_MODELS.document,
      latencyMs: Date.now() - startedAt,
      retries,
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 5. AI-Assisted Essay Grading ----
const gradeEssaySchema = z.object({
  questionText: z.string().min(2).max(3000),
  modelAnswer: z.string().max(2000).optional(),
  rubric: z.string().max(1500).optional(),
  studentAnswer: z.string().min(1).max(5000),
  maxScore: z.number().min(1).max(100),
});

app.post('/api/ai/grade-essay', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`grade:${uid}`, res, 30)) return;
  const parsed = gradeEssaySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات التصحيح غير مكتملة.' });
    return;
  }
  const { questionText, modelAnswer, rubric, studentAnswer, maxScore } = parsed.data;
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const { result: interaction, retries } = await withTransientRetry(() =>
      ai.interactions.create({
        model: AI_MODELS.grading,
        input: `قيّم إجابة الطالب المقالية بموضوعية (الدرجة العظمى: ${maxScore}):
السؤال: ${questionText}
${modelAnswer ? `الإجابة النموذجية: ${modelAnswer}` : ''}
${rubric ? `معيار التصحيح: ${rubric}` : ''}
إجابة الطالب: ${studentAnswer}`,
        system_instruction: 'أنت مصحح تربوي خبير. التقييم المقترح يُعرض للمدرس للمراجعة والاعتماد النهائي.',
        generation_config: { thinking_level: getSupportedThinkingLevel(AI_MODELS.grading, 'medium') as any },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suggestedScore: { type: 'number' },
              maxScore: { type: 'number' },
              explanation: { type: 'string' },
              correctPoints: { type: 'array', items: { type: 'string' } },
              missingPoints: { type: 'array', items: { type: 'string' } },
              improvementTip: { type: 'string' },
              confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            },
            required: ['suggestedScore', 'maxScore', 'explanation', 'correctPoints', 'missingPoints', 'improvementTip', 'confidence'],
          },
        },
      })
    );
    const out = safeParseJson<any>(getFullInteractionText(interaction), {});
    out.suggestedScore = Math.max(0, Math.min(maxScore, Number(out.suggestedScore) || 0));
    out.maxScore = maxScore;
    const totalMs = Date.now() - startedAt;
    recordMetric({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid,
      taskType: 'essay_grading',
      model: AI_MODELS.grading,
      ttftMs: totalMs,
      totalMs,
      inputTokens: Number((interaction as any)?.usage?.total_input_tokens || 0),
      outputTokens: Number((interaction as any)?.usage?.total_output_tokens || 0),
      retries,
      status: 'ok',
      createdAt: new Date().toISOString(),
    });
    res.json({ ...out, model: AI_MODELS.grading, latencyMs: totalMs, retries });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 6. EDU GAMES Question Generation (always enters pending review for non-admins) ----
const gameGenSchema = z.object({
  subject: z.string().min(1).max(80),
  grade: z.string().min(1).max(80),
  system: z.string().min(1).max(80),
  lesson: z.string().max(120).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  count: z.number().int().min(3).max(20).default(8),
});

app.post('/api/ai/generate-questions', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`gamegen:${uid}`, res, 15)) return;
  const parsed = gameGenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات توليد أسئلة الألعاب غير صالحة.' });
    return;
  }
  const { subject, grade, system, lesson, difficulty, count } = parsed.data;
  try {
    const ai = getAiClient();
    const { result: interaction } = await withTransientRetry(() =>
      ai.interactions.create({
        model: AI_MODELS.chat,
        input: `أنشئ ${count} أسئلة تعليمية شيقة ومؤكدة علمياً لبنك أسئلة الألعاب التعليمية لطلاب ${system} - ${grade} في مادة ${subject} ${lesson ? `(${lesson})` : ''} بمستوى صعوبة ${difficulty}. نوّع بين mcq و true_false و fill_blank.`,
        generation_config: { thinking_level: getSupportedThinkingLevel(AI_MODELS.chat, 'low') as any },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string', enum: ['mcq', 'true_false', 'fill_blank'] },
                    text: { type: 'string' },
                    options: { type: 'array', items: { type: 'string' } },
                    correctAnswer: { type: 'string' },
                    explanation: { type: 'string' },
                  },
                  required: ['type', 'text', 'correctAnswer', 'explanation'],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );
    const out = safeParseJson<any>(getFullInteractionText(interaction), { questions: [] });
    res.json({
      questions: Array.isArray(out.questions) ? out.questions : [],
      model: AI_MODELS.chat,
      requiresAdminApproval: !isDecodedAdmin(req.user),
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 7. Web-Grounded Quick Research + Deep Research Agent ----
const researchSchema = z.object({ query: z.string().min(4).max(1200) });

app.post('/api/research/quick', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`res:${uid}`, res, 10)) return;
  const parsed = researchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى كتابة موضوع بحث واضح.' });
    return;
  }
  const startedAt = Date.now();
  try {
    const ai = getAiClient();
    const { result: interaction } = await withTransientRetry(() =>
      ai.interactions.create({
        model: AI_MODELS.reasoning,
        input: parsed.data.query,
        system_instruction: 'أنت باحث تعليمي متخصص في المناهج المصرية والعالمية. قدم تقريراً منظماً وموثقاً بالمصادر.',
        tools: [{ type: 'google_search' }],
        store: false,
      })
    );
    const text = getFullInteractionText(interaction);
    const sources: Array<{ url: string; title?: string }> = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of (step as any).content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !sources.some((s) => s.url === ann.url)) {
                sources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }
    res.json({ text, sources, model: AI_MODELS.reasoning, latencyMs: Date.now() - startedAt });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/research', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!checkRateLimit(`deepres:${uid}`, res, 5)) return;
  const parsed = researchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى إدخال موضوع البحث.' });
    return;
  }
  try {
    const ai = getAiClient();
    const interaction = await ai.interactions.create({
      input: parsed.data.query,
      agent: AI_MODELS.deepResearch,
      background: true,
    });
    res.json({ interactionId: interaction.id, status: interaction.status });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({
      error: info.message,
      requiresPaidKey: info.status === 403 || info.status === 429,
    });
  }
});

app.get('/api/research/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id || !/^[a-zA-Z0-9_\-]+$/.test(id)) {
    res.status(400).json({ error: 'معرف البحث غير صالح.' });
    return;
  }
  try {
    const ai = getAiClient();
    const result = await ai.interactions.get(id);
    const fullText = getFullInteractionText(result);
    const thoughts: string[] = [];
    for (const step of result.steps ?? []) {
      if (step.type === 'thought') {
        const s = (step as any).summary;
        if (Array.isArray(s)) {
          const joined = s.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
          if (joined) thoughts.push(joined);
        }
      }
    }
    res.json({ id: result.id, status: result.status, text: fullText, thoughts, error: (result as any).error || null });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---- 8. Server-Authoritative Exam Submission & Objective Grading ----
const examSubmitSchema = z.object({
  answers: z.record(z.string(), z.string().max(5000)),
  tabLeaveCount: z.number().int().min(0).max(500).default(0),
});

app.post('/api/exams/:examId/submit', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const examId = String(req.params.examId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(examId)) {
    res.status(400).json({ error: 'معرف الامتحان غير صالح.' });
    return;
  }
  const parsed = examSubmitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات تسليم الامتحان غير صالحة.' });
    return;
  }

  try {
    const examSnap = await db.doc(`exams/${examId}`).get();
    if (!examSnap.exists) {
      res.status(404).json({ error: 'الامتحان غير موجود.' });
      return;
    }
    const exam = examSnap.data() as any;
    if (exam.status !== 'live') {
      res.status(400).json({ error: 'هذا الامتحان غير متاح للتسليم حالياً.' });
      return;
    }
    // Check examAccess registry, explicit public exam, or approved group eligibility
    const targetGroups: string[] = Array.isArray(exam.targetGroupIds) && exam.targetGroupIds.length > 0
      ? exam.targetGroupIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0)
      : exam.groupId
        ? [String(exam.groupId)]
        : [];
    const isPublicExam = exam.isPublic === true;
    if (!isPublicExam && !isDecodedAdmin(req.user) && exam.teacherId !== uid) {
      const accessSnap = await db.doc(`users/${uid}/examAccess/${examId}`).get();
      let allowed = accessSnap.exists;
      if (!allowed && targetGroups.length > 0) {
        for (const gid of targetGroups) {
          const mSnap = await db.doc(`groups/${gid}/members/${uid}`).get();
          if (mSnap.exists && mSnap.data()?.status === 'approved') {
            allowed = true;
            break;
          }
        }
      }
      if (!allowed) {
        res.status(403).json({ error: 'أنت لست مخولاً لدخول هذا الامتحان أو لست عضواً معتمداً في المجموعة المستهدفة.' });
        return;
      }
    }
    if (exam.availableFrom) {
      const startMs = new Date(exam.availableFrom).getTime();
      if (!Number.isNaN(startMs) && Date.now() < startMs) {
        res.status(400).json({ error: 'لم يبدأ موعد هذا الامتحان بعد.' });
        return;
      }
    }
    if (exam.availableUntil) {
      const endMs = new Date(exam.availableUntil).getTime();
      if (!Number.isNaN(endMs) && Date.now() > endMs) {
        res.status(400).json({ error: 'انتهى الموعد المحدد لتسليم هذا الامتحان.' });
        return;
      }
    }
    // Attempt limit / idempotency check
    const maxAttempts = Math.max(1, Math.min(10, Number(exam.maxAttempts || 1)));
    const existingSnap = await db
      .collection('submissions')
      .where('examId', '==', examId)
      .where('studentId', '==', uid)
      .limit(maxAttempts + 1)
      .get();
    const completedCount = existingSnap.docs.filter((d) => d.data()?.status !== 'in_progress').length;
    if (completedCount >= maxAttempts) {
      res.status(409).json({
        error: maxAttempts === 1 ? 'تم تسليم هذا الامتحان مسبقاً.' : `لقد استنفدت الحد الأقصى للمحاولات (${maxAttempts}).`,
      });
      return;
    }
    const subId = maxAttempts === 1 ? `${examId}_${uid}` : `${examId}_${uid}_a${completedCount + 1}`;
    const subRef = db.doc(`submissions/${subId}`);

    const keysSnap = await db.collection(`exams/${examId}/answerKeys`).get();
    const userSnap = await db.doc(`users/${uid}`).get();
    const studentName = String(userSnap.data()?.displayName || req.user?.name || 'طالب').slice(0, 100);

    const questionScores: Record<string, number> = {};
    const answerReveal: Record<string, { correctAnswer: string; explanation?: string }> = {};
    let objectiveScore = 0;
    let needsManualReview = false;
    for (const kDoc of keysSnap.docs) {
      const k = kDoc.data() as any;
      const ans = String(parsed.data.answers[kDoc.id] || '').trim().toLowerCase();
      const correct = String(k.correctAnswer || '').trim().toLowerCase();
      if (k.type === 'mcq' || k.type === 'true_false' || k.type === 'fill_blank') {
        const pts = ans && correct && ans === correct ? Number(k.points) || 0 : 0;
        questionScores[kDoc.id] = pts;
        objectiveScore += pts;
      } else {
        questionScores[kDoc.id] = 0;
        needsManualReview = true;
      }
      if (exam.showAnswers === true && !needsManualReview) {
        answerReveal[kDoc.id] = {
          correctAnswer: String(k.correctAnswer || ''),
          ...(k.explanation ? { explanation: String(k.explanation) } : {}),
        };
      }
    }

    const maxScore = Number(exam.totalPoints) || 1;
    const xpReward = Math.min(120, Math.max(15, Math.round((objectiveScore / Math.max(1, maxScore)) * 100)));

    await db.runTransaction(async (tx) => {
      tx.set(subRef, {
        examId,
        examTitle: String(exam.title || '').slice(0, 180),
        subject: String(exam.subject || ''),
        studentId: uid,
        studentName,
        teacherId: String(exam.teacherId || ''),
        groupId: String(exam.groupId || targetGroups[0] || ''),
        answers: parsed.data.answers,
        questionScores,
        score: objectiveScore,
        maxScore,
        status: needsManualReview ? 'submitted' : 'graded',
        needsManualReview,
        tabLeaveCount: parsed.data.tabLeaveCount,
        submittedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const uRef = db.doc(`users/${uid}`);
      const uSnap = await tx.get(uRef);
      const nextXp = Number(uSnap.data()?.xp || 0) + xpReward;
      tx.update(uRef, {
        xp: nextXp,
        level: Math.max(1, Math.floor(nextXp / 250) + 1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    res.json({
      ok: true,
      submissionId: subId,
      score: exam.showResult === false ? undefined : objectiveScore,
      maxScore,
      needsManualReview,
      xpEarned: xpReward,
      ...(exam.showAnswers === true && !needsManualReview ? { answerReveal } : {}),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تصحيح الامتحان.' });
  }
});

// ---- 9. Server-Authoritative Mission Claim & Game Finish ----
const MISSION_REWARDS: Record<string, { xp: number; period: 'daily' | 'weekly' }> = {
  daily_game_1: { xp: 40, period: 'daily' },
  daily_ai_1: { xp: 30, period: 'daily' },
  daily_exam_1: { xp: 60, period: 'daily' },
  weekly_exam_3: { xp: 150, period: 'weekly' },
  weekly_score_80: { xp: 100, period: 'weekly' },
};

function currentPeriodKey(period: 'daily' | 'weekly'): string {
  const d = new Date();
  if (period === 'daily') {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - start.getTime()) / 86400000 + start.getUTCDay() + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

app.post('/api/missions/claim', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const missionId = String(req.body?.missionId || '');
  const def = MISSION_REWARDS[missionId];
  if (!def) {
    res.status(400).json({ error: 'المهمة غير معروفة.' });
    return;
  }
  const periodKey = currentPeriodKey(def.period);
  const claimId = `${uid}_${missionId}_${periodKey}`;
  try {
    await db.runTransaction(async (tx) => {
      const claimRef = db.doc(`missionClaims/${claimId}`);
      const cSnap = await tx.get(claimRef);
      if (cSnap.exists) {
        throw new Error('ALREADY_CLAIMED');
      }
      const userRef = db.doc(`users/${uid}`);
      const uSnap = await tx.get(userRef);
      const nextXp = Number(uSnap.data()?.xp || 0) + def.xp;
      tx.set(claimRef, { userId: uid, missionId, periodKey, xpReward: def.xp, claimedAt: FieldValue.serverTimestamp() });
      tx.update(userRef, {
        xp: nextXp,
        level: Math.max(1, Math.floor(nextXp / 250) + 1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    res.json({ ok: true, xpReward: def.xp, claimId });
  } catch (err: any) {
    if (err?.message === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'تم جمع مكافأة هذه المهمة مسبقاً لهذه الفترة.' });
      return;
    }
    res.status(500).json({ error: 'تعذر جمع مكافأة المهمة.' });
  }
});

const gameFinishSchema = z.object({
  subject: z.string().min(1).max(80),
  gameType: z.string().min(1).max(60),
  answers: z.array(z.object({ questionId: z.string().min(1).max(128), answer: z.string().max(400) })).min(1).max(40),
});

app.post('/api/games/finish', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const parsed = gameFinishSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الجولة غير صالحة.' });
    return;
  }
  try {
    let score = 0;
    for (const item of parsed.data.answers) {
      const qSnap = await db.doc(`gameQuestions/${item.questionId}`).get();
      if (!qSnap.exists) continue;
      const correct = String(qSnap.data()?.correctAnswer || '').trim().toLowerCase();
      if (item.answer.trim().toLowerCase() === correct) score += 1;
    }
    const total = parsed.data.answers.length;
    const xpEarned = Math.min(200, Math.max(10, score * 15));
    const uSnap = await db.doc(`users/${uid}`).get();
    const userName = String(uSnap.data()?.displayName || 'طالب').slice(0, 100);
    const scorePct = Math.round((score / Math.max(1, total)) * 100);
    await db.runTransaction(async (tx) => {
      const lbGlobalRef = db.doc(`leaderboards/global/entries/${uid}`);
      const lbGlobalSnap = await tx.get(lbGlobalRef);
      const uRef = db.doc(`users/${uid}`);
      const nextXp = Number(uSnap.data()?.xp || 0) + xpEarned;

      tx.set(db.collection('gameSessions').doc(), {
        userId: uid,
        userName,
        subject: parsed.data.subject,
        gameType: parsed.data.gameType,
        score,
        total,
        xpEarned,
        createdAt: FieldValue.serverTimestamp(),
      });

      // Maintain minimal public leaderboard projection (NO email/phone/private attempt details)
      const prevPct = Number(lbGlobalSnap.data()?.scorePct ?? -1);
      const prevScore = Number(lbGlobalSnap.data()?.score ?? -1);
      if (!lbGlobalSnap.exists || scorePct > prevPct || (scorePct === prevPct && score > prevScore)) {
        tx.set(lbGlobalRef, {
          userId: uid,
          displayName: userName,
          subject: parsed.data.subject,
          score,
          total,
          scorePct,
          xpEarned,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      tx.update(uRef, {
        xp: nextXp,
        level: Math.max(1, Math.floor(nextXp / 250) + 1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    res.json({ ok: true, score, total, scorePct, xpEarned });
  } catch {
    res.status(500).json({ error: 'تعذر حفظ نتيجة اللعبة.' });
  }
});

// ---- 10. Trusted Atomic Group Join Code Lookup ----
app.post('/api/groups/join', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const code = String(req.body?.joinCode || '').trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
  if (code.length < 4 || code.length > 20) {
    res.status(400).json({ error: 'كود الانضمام غير صحيح. يرجى إدخال رمز مثل EM-XXXXXX.' });
    return;
  }
  try {
    const jSnap = await db.doc(`groupJoinCodes/${code}`).get();
    if (!jSnap.exists) {
      res.status(404).json({ error: 'كود الانضمام غير صحيح أو لم يعد مفعلاً.' });
      return;
    }
    const groupId = String(jSnap.data()?.groupId || '');
    const gSnap = await db.doc(`groups/${groupId}`).get();
    if (!gSnap.exists || gSnap.data()?.archived === true) {
      res.status(404).json({ error: 'هذه المجموعة غير متاحة حالياً.' });
      return;
    }
    const gData = gSnap.data() as any;
    const uSnap = await db.doc(`users/${uid}`).get();
    const uData = uSnap.data() as any;
    if (uData?.status === 'suspended') {
      res.status(403).json({ error: 'حسابك معلّق مؤقتاً ولا يمكن الانضمام لمجموعات.' });
      return;
    }
    const studentName = String(uData?.displayName || req.user?.name || 'طالب').slice(0, 100);
    const memberRef = db.doc(`groups/${groupId}/members/${uid}`);
    const joinedRef = db.doc(`users/${uid}/joinedGroups/${groupId}`);
    const existingMember = await memberRef.get();
    if (existingMember.exists) {
      const exStatus = existingMember.data()?.status;
      if (exStatus === 'approved') {
        await joinedRef.set(
          {
            groupId,
            groupName: String(gData.name || '').slice(0, 120),
            subject: String(gData.subject || '').slice(0, 80),
            teacherName: String(gData.teacherName || '').slice(0, 100),
            status: 'approved',
            ...(existingMember.data()?.joinedAt ? { joinedAt: existingMember.data()?.joinedAt } : {}),
          },
          { merge: true }
        );
        await syncStudentExamAccessForGroup(db, uid, groupId);
        res.json({
          ok: true,
          alreadyMember: true,
          status: 'approved',
          groupId,
          groupName: gData.name,
        });
        return;
      }
      if (exStatus === 'pending') {
        res.status(409).json({
          error: 'طلب انضمامك في انتظار موافقة المدرس.',
          status: 'pending',
          groupId,
          groupName: gData.name,
        });
        return;
      }
    }

    const nextStatus: 'pending' | 'approved' = gData.requiresApproval === true ? 'pending' : 'approved';
    await db.runTransaction(async (tx) => {
      tx.set(memberRef, {
        groupId,
        teacherId: String(gData.teacherId || ''),
        studentId: uid,
        studentName,
        status: nextStatus,
        joinedAt: existingMember.data()?.joinedAt || FieldValue.serverTimestamp(),
      });
      tx.set(joinedRef, {
        groupId,
        groupName: String(gData.name || '').slice(0, 120),
        subject: String(gData.subject || '').slice(0, 80),
        teacherName: String(gData.teacherName || '').slice(0, 100),
        status: nextStatus,
        joinedAt: existingMember.data()?.joinedAt || FieldValue.serverTimestamp(),
      });
      if (nextStatus === 'approved') {
        tx.update(db.doc(`groups/${groupId}`), {
          memberCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      tx.set(db.collection('notifications').doc(), {
        userId: uid,
        title: nextStatus === 'approved' ? `تم الانضمام إلى ${gData.name}` : `تم إرسال طلب انضمام لـ ${gData.name}`,
        body:
          nextStatus === 'approved'
            ? 'يمكنك الآن الدخول إلى المجموعة والاطلاع على الإعلانات والملفات والامتحانات.'
            : 'طلب انضمامك في انتظار موافقة المدرس.',
        type: 'group',
        read: false,
        linkTab: 'groups',
        createdAt: FieldValue.serverTimestamp(),
      });
    });

    if (nextStatus === 'approved') {
      await syncStudentExamAccessForGroup(db, uid, groupId);
    }

    res.json({
      ok: true,
      status: nextStatus,
      groupId,
      groupName: gData.name,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر الانضمام إلى المجموعة.' });
  }
});

// ---- 11. Admin-only Role / Verification Endpoint ----
app.post('/api/admin/set-role', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const targetUid = String(req.body?.targetUid || '').trim();
  const status = req.body?.status;
  const teacherVerified = req.body?.teacherVerified;
  if (!/^[a-zA-Z0-9_\-]+$/.test(targetUid) || !['active', 'pending', 'suspended'].includes(status)) {
    res.status(400).json({ error: 'بيانات المستخدم أو الحالة غير صالحة.' });
    return;
  }
  try {
    const patch: Record<string, any> = { status, updatedAt: FieldValue.serverTimestamp() };
    if (typeof teacherVerified === 'boolean') patch.teacherVerified = teacherVerified;
    await db.doc(`users/${targetUid}`).update(patch);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر تحديث صلاحيات المستخدم.' });
  }
});

// ---- 12. Live Classroom ICE/TURN + Optional LiveKit SFU Token ----
app.get('/api/live/ice-config', requireAuth, (_req, res) => {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (process.env.TURN_URLS) {
    iceServers.push({
      urls: process.env.TURN_URLS.split(',').map((u) => u.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || undefined,
      credential: process.env.TURN_CREDENTIAL || undefined,
    });
  }
  res.json({
    iceServers,
    turnConfigured: Boolean(process.env.TURN_URLS),
    livekitConfigured: Boolean(
      process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET
    ),
  });
});

app.post('/api/livekit/token', requireAuth, async (req: AuthedRequest, res) => {
  const lkUrl = process.env.LIVEKIT_URL;
  const lkKey = process.env.LIVEKIT_API_KEY;
  const lkSecret = process.env.LIVEKIT_API_SECRET;
  if (!lkUrl || !lkKey || !lkSecret) {
    res.status(503).json({
      error: 'خادم LiveKit SFU غير مُعد بعد. أضف LIVEKIT_URL و LIVEKIT_API_KEY و LIVEKIT_API_SECRET في متغيرات البيئة.',
      livekitConfigured: false,
    });
    return;
  }
  const db = requireAdminDb(res);
  if (!db) return;
  const groupId = String(req.body?.groupId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(groupId)) {
    res.status(400).json({ error: 'معرف المجموعة غير صالح.' });
    return;
  }
  const uid = req.user!.uid;
  const gSnap = await db.doc(`groups/${groupId}`).get();
  if (!gSnap.exists || gSnap.data()?.archived === true) {
    res.status(404).json({ error: 'المجموعة غير موجودة أو مؤرشفة.' });
    return;
  }
  const isOwnerTeacher = gSnap.data()?.teacherId === uid;
  const isAdminUser = isDecodedAdmin(req.user);
  let isAllowed = isAdminUser || isOwnerTeacher;
  if (!isAllowed) {
    const mSnap = await db.doc(`groups/${groupId}/members/${uid}`).get();
    isAllowed = mSnap.exists && mSnap.data()?.status === 'approved';
  }
  if (!isAllowed) {
    res.status(403).json({ error: 'غير مصرح لك بدخول البث المباشر لهذه المجموعة.' });
    return;
  }
  const canModerate = isAdminUser || (isOwnerTeacher && (await assertActiveSubscribedTeacherOrAdmin(uid, req.user!)));
  const token = new AccessToken(lkKey, lkSecret, {
    identity: uid,
    name: String(req.user?.name || 'مشارك').slice(0, 80),
    ttl: '2h',
  });
  token.addGrant({
    room: `edumind_${groupId}`,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    roomAdmin: canModerate,
  });
  res.json({ url: lkUrl, token: await token.toJwt(), room: `edumind_${groupId}` });
});

// ---- 13. Owner Admin PIN Gate (Server-Side Scrypt Hash + Rate Limit + Lockout) ----
const PIN_SECRET_STABLE = Boolean(process.env.ADMIN_PIN_SECRET && process.env.ADMIN_PIN_SECRET.trim().length >= 16);
const PIN_HMAC_SECRET = process.env.ADMIN_PIN_SECRET || crypto.randomBytes(32).toString('hex');
let claimedPinHash: string | null = null;
const pinAttempts = new Map<string, { fails: number; lockedUntil: number }>();

function hashPinScrypt(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${key}`;
}

function verifyPinScrypt(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  try {
    const derived = crypto.scryptSync(pin, salt, 64);
    const expected = Buffer.from(hexKey, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function getActivePinHash(): Promise<{ hash: string | null; source: 'env' | 'stored' | 'unclaimed' }> {
  if (process.env.ADMIN_PIN_HASH && process.env.ADMIN_PIN_HASH.includes(':')) {
    return { hash: process.env.ADMIN_PIN_HASH.trim(), source: 'env' };
  }
  if (process.env.ADMIN_PANEL_PIN && process.env.ADMIN_PANEL_PIN.trim().length >= 4) {
    return { hash: hashPinScrypt(process.env.ADMIN_PANEL_PIN.trim()), source: 'env' };
  }
  if (adminDbReady && adminDb) {
    try {
      const snap = await adminDb.doc('adminSettings/pin').get();
      const stored = snap.data()?.hash;
      if (typeof stored === 'string' && stored.includes(':')) {
        claimedPinHash = stored;
        return { hash: stored, source: 'stored' };
      }
    } catch {
      // fall through to memory hash
    }
  }
  if (claimedPinHash) return { hash: claimedPinHash, source: 'stored' };
  return { hash: null, source: 'unclaimed' };
}

function signPinToken(): string {
  const exp = Date.now() + 15 * 60 * 1000;
  const payload = `admin-pin-ok:${exp}`;
  const sig = crypto.createHmac('sha256', PIN_HMAC_SECRET).update(payload).digest('hex');
  return `${exp}.${sig}`;
}

app.get('/api/admin/pin-status', async (req, res) => {
  const ip = req.ip || 'unknown';
  const entry = pinAttempts.get(ip);
  const lockedOut = Boolean(entry && Date.now() < entry.lockedUntil);
  const retryAfterSec = lockedOut && entry ? Math.ceil((entry.lockedUntil - Date.now()) / 1000) : 0;
  const { source } = await getActivePinHash();
  res.json({
    configured: source !== 'unclaimed',
    source,
    lockedOut,
    retryAfterSec,
  });
});

app.post('/api/admin/setup-pin', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`setuppin:${ip}`, res, 10)) return;
  const pin = String(req.body?.pin || '').trim();
  if (!/^[0-9]{4,12}$/.test(pin)) {
    res.status(400).json({ error: 'يجب أن يتكون رمز الدخول من 4 إلى 12 رقماً.' });
    return;
  }
  const active = await getActivePinHash();
  if (active.source !== 'unclaimed') {
    res.status(409).json({ error: 'تم إعداد رمز الدخول الإداري مسبقاً.' });
    return;
  }
  const hash = hashPinScrypt(pin);
  claimedPinHash = hash;
  if (adminDbReady && adminDb) {
    try {
      await adminDb.doc('adminSettings/pin').set({
        hash,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch {
      // keep in memory if write fails
    }
  }
  res.json({ ok: true, pinToken: signPinToken() });
});

app.post('/api/admin/verify-pin', async (req, res) => {
  const ip = req.ip || 'unknown';
  const entry = pinAttempts.get(ip) || { fails: 0, lockedUntil: 0 };
  if (Date.now() < entry.lockedUntil) {
    const secs = Math.ceil((entry.lockedUntil - Date.now()) / 1000);
    res.status(429).json({
      error: `تم قفل المحاولات مؤقتاً لأسباب أمنية. يرجى المحاولة بعد ${Math.ceil(secs / 60)} دقيقة.`,
      lockedOut: true,
      retryAfterSec: secs,
    });
    return;
  }
  const pin = String(req.body?.pin || '').trim();
  if (!pin || pin.length > 20) {
    res.status(400).json({ error: 'يرجى إدخال رمز الدخول.' });
    return;
  }
  const active = await getActivePinHash();
  if (!active.hash) {
    res.status(409).json({ error: 'لم يتم إعداد رمز الدخول بعد.', needsSetup: true });
    return;
  }
  if (!verifyPinScrypt(pin, active.hash)) {
    entry.fails += 1;
    if (entry.fails >= 5) {
      entry.lockedUntil = Date.now() + 15 * 60 * 1000;
      entry.fails = 0;
    }
    pinAttempts.set(ip, entry);
    res.status(401).json({
      error:
        entry.lockedUntil > Date.now()
          ? 'تم تجاوز عدد المحاولات المسموح. تم القفل لمدة 15 دقيقة.'
          : 'رمز الدخول الإداري غير صحيح.',
      remainingAttempts: Math.max(0, 5 - entry.fails),
    });
    return;
  }
  pinAttempts.delete(ip);
  res.json({ ok: true, pinToken: signPinToken() });
});

// ---- 14. Vodafone Cash Manual Payments & Owner Subscription Endpoints ----
app.get('/api/payments/status', async (_req, res) => {
  let vodafoneEnabled = true;
  let recipientConfigured = false;
  if (adminDbReady && adminDb) {
    try {
      const snap = await adminDb.doc('paymentSettings/vodafoneCash').get();
      if (snap.exists) {
        vodafoneEnabled = Boolean(snap.data()?.enabled);
        recipientConfigured = Boolean(String(snap.data()?.recipientNumber || '').trim());
      }
    } catch {
      // ignore
    }
  }
  res.json({
    provider: 'Vodafone Cash (Manual Verification)',
    configured: recipientConfigured,
    vodafoneEnabled,
    message: recipientConfigured
      ? 'الدفع اليدوي عبر فودافون كاش مفعّل ويتم مراجعة كل تحويل يدوياً من الإدارة.'
      : 'يمكن للمالك ضبط رقم فودافون كاش والتعليمات من لوحة الإدارة > إعدادات الدفع.',
  });
});

const vodafoneReqSchema = z.object({
  planId: z.enum(['teacher_pro', 'institution']),
  transactionRef: z.string().trim().min(3).max(120),
  senderPhone: z.string().trim().min(6).max(30),
  receiptStoragePath: z.string().trim().min(10).max(400),
});

app.post('/api/payments/vodafone/request', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  if (!checkRateLimit(`vf:${uid}`, res, 10)) return;
  const parsed = vodafoneReqSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى استكمال بيانات التحويل ورفع صورة إيصال فودافون كاش (إلزامي).' });
    return;
  }
  try {
    const uSnap = await db.doc(`users/${uid}`).get();
    const uData = uSnap.data() as any;
    if (uData?.role === 'student') {
      res.status(403).json({
        error: 'حسابات الطلاب مجانية بالكامل 100% وتعمل تلقائياً بدون أي اشتراك أو دفع.',
      });
      return;
    }
    if (uData?.role !== 'teacher' && !isDecodedAdmin(req.user)) {
      res.status(403).json({ error: 'طلبات الدفع والاشتراك مخصصة لحسابات المدرسين فقط.' });
      return;
    }

    const { planId, transactionRef, senderPhone, receiptStoragePath } = parsed.data;
    // Strict ownership & path traversal check on uploaded receipt path
    const expectedPrefix = `paymentReceipts/${uid}/`;
    if (
      !receiptStoragePath.startsWith(expectedPrefix) ||
      receiptStoragePath.includes('..') ||
      receiptStoragePath.includes('\\')
    ) {
      res.status(400).json({ error: 'مسار صورة الإيصال غير صالح أو لا يخص حسابك.' });
      return;
    }

    const settingsSnap = await db.doc('paymentSettings/vodafoneCash').get();
    if (!settingsSnap.exists || settingsSnap.data()?.enabled === false) {
      res.status(400).json({ error: 'طلبات الدفع عبر فودافون كاش غير مفعّلة حالياً.' });
      return;
    }
    const maxReceiptMb = Math.min(10, Math.max(1, Number(settingsSnap.data()?.maxReceiptSizeMb || process.env.MAX_RECEIPT_SIZE_MB || 5)));
    const maxReceiptBytes = maxReceiptMb * 1024 * 1024;

    // Verify ACTUAL Storage object exists, MIME type is JPG/PNG/WEBP, and size is within bounds
    const bucket = getStorageBucket();
    if (!bucket) {
      res.status(503).json({
        error: 'خدمة التحقق من صور الإيصالات على Firebase Storage غير مهيأة على الخادم حالياً.',
        requiresFirebaseServiceAccount: true,
      });
      return;
    }
    const storageFile = bucket.file(receiptStoragePath);
    const [exists] = await storageFile.exists();
    if (!exists) {
      res.status(400).json({ error: 'لم يتم العثور على صورة الإيصال في التخزين. يرجى إعادة رفع الإيصال والمحاولة مجدداً.' });
      return;
    }
    const [meta] = await storageFile.getMetadata();
    const mimeType = String(meta.contentType || '').toLowerCase();
    const sizeBytes = Number(meta.size || 0);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      res.status(400).json({ error: 'نوع ملف الإيصال غير مسموح. يرجى رفع صورة JPG أو PNG أو WebP فقط.' });
      return;
    }
    if (sizeBytes <= 0 || sizeBytes > maxReceiptBytes) {
      res.status(400).json({ error: `حجم صورة الإيصال يتجاوز الحد الأقصى المسموح (${maxReceiptMb} ميجابايت).` });
      return;
    }

    const planSnap = await db.doc(`subscriptions/${planId}`).get();
    if (!planSnap.exists || planSnap.data()?.active === false) {
      res.status(404).json({ error: 'هذه الباقة غير متاحة حالياً.' });
      return;
    }
    const plan = planSnap.data() as any;
    const amountEgp = Number(plan.priceEgp || 0);
    if (amountEgp <= 0) {
      res.status(400).json({ error: 'الباقة المختارة مجانية ولا تتطلب طلب دفع.' });
      return;
    }

    const refLower = transactionRef.toLowerCase();
    const [dupExact, dupLower, pendingSamePlan] = await Promise.all([
      db.collection('paymentRequests').where('transactionRef', '==', transactionRef).limit(1).get(),
      db.collection('paymentRequests').where('transactionRefLower', '==', refLower).limit(1).get(),
      db.collection('paymentRequests').where('userId', '==', uid).where('status', '==', 'pending').limit(5).get(),
    ]);
    if (!dupExact.empty || !dupLower.empty) {
      res.status(409).json({ error: 'تم تسجيل الرقم المرجعي لهذا التحويل مسبقاً.' });
      return;
    }
    if (pendingSamePlan.docs.some((d) => d.data()?.planId === planId)) {
      res.status(409).json({ error: 'لديك طلب دفع قيد المراجعة لنفس الباقة بالفعل. انتظر مراجعة الإدارة أو ألغِ الطلب السابق.' });
      return;
    }

    const reqRef = db.collection('paymentRequests').doc();
    await reqRef.set({
      userId: uid,
      userName: String(uData?.displayName || req.user?.name || 'مستخدم').slice(0, 100),
      userEmail: String(req.user?.email || '').slice(0, 200),
      userPhotoURL: String(uData?.photoURL || '').slice(0, 600),
      planId,
      planName: String(plan.name || planId).slice(0, 80),
      amountEgp,
      durationDays: Math.max(1, Number(plan.durationDays || 30)),
      transactionRef,
      transactionRefLower: refLower,
      senderPhone,
      receiptStoragePath,
      receiptMimeType: mimeType,
      receiptSizeBytes: sizeBytes,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection('notifications').add({
      userId: uid,
      title: 'تم استلام طلب فودافون كاش',
      body: `تم التحقق من رفع الإيصال وتسجيل طلبك لباقة ${plan.name} بقيمة ${amountEgp} ج.م وهو الآن قيد المراجعة اليدوية من الإدارة.`,
      type: 'payment',
      read: false,
      linkTab: 'subscription',
      createdAt: FieldValue.serverTimestamp(),
    });
    res.json({ ok: true, requestId: reqRef.id });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إرسال طلب الدفع.' });
  }
});

app.post('/api/payments/vodafone/review', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const requestId = String(req.body?.requestId || '').trim();
  const decision = req.body?.decision;
  const adminNote = String(req.body?.adminNote || '').slice(0, 1000);
  if (!/^[a-zA-Z0-9_\-]+$/.test(requestId) || !['approved', 'rejected'].includes(decision)) {
    res.status(400).json({ error: 'بيانات مراجعة الطلب غير صالحة.' });
    return;
  }
  try {
    await db.runTransaction(async (tx) => {
      const reqRef = db.doc(`paymentRequests/${requestId}`);
      const rSnap = await tx.get(reqRef);
      if (!rSnap.exists) throw new Error('NOT_FOUND');
      const r = rSnap.data() as any;
      if (r.status !== 'pending') throw new Error('ALREADY_REVIEWED');

      tx.update(reqRef, {
        status: decision,
        adminNote,
        reviewedBy: req.user!.uid,
        reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (decision === 'approved') {
        const targetRef = db.doc(`users/${r.userId}`);
        const targetSnap = await tx.get(targetRef);
        if (!targetSnap.exists) throw new Error('TARGET_NOT_FOUND');
        const targetRole = targetSnap.data()?.role;
        if (targetRole === 'student') {
          throw new Error('STUDENT_IS_FREE');
        }
        if (r.planId !== 'teacher_pro' && r.planId !== 'institution') {
          throw new Error('INVALID_TEACHER_PLAN');
        }
        const durationDays = Math.max(1, Number(r.durationDays || 30));
        const expiresAt = Timestamp.fromMillis(Date.now() + durationDays * 24 * 60 * 60 * 1000);
        tx.update(targetRef, {
          plan: r.planId,
          subscriptionStatus: 'active',
          subscriptionStart: FieldValue.serverTimestamp(),
          subscriptionExpiresAt: expiresAt,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('subscriptionEvents').doc(), {
          userId: r.userId,
          planId: r.planId,
          action: 'activated',
          durationDays,
          expiresAt,
          reason: adminNote || `تأكيد تحويل فودافون كاش (${r.transactionRef})`,
          paymentRequestId: requestId,
          actorUid: req.user!.uid,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      tx.set(db.collection('auditLogs').doc(), {
        actorUid: req.user!.uid,
        actorEmail: req.user?.email || '',
        action: decision === 'approved' ? 'vodafone_payment_approved' : 'vodafone_payment_rejected',
        targetType: 'payment',
        targetId: requestId,
        details: `${r.userName} · ${r.planName} · ${r.amountEgp} EGP · ref=${r.transactionRef}`,
        createdAt: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection('notifications').doc(), {
        userId: r.userId,
        title: decision === 'approved' ? 'تم تفعيل اشتراكك بنجاح!' : 'تم رفض طلب الدفع',
        body:
          decision === 'approved'
            ? `تم التحقق من تحويل فودافون كاش وتفعيل باقة ${r.planName} لمدة ${r.durationDays || 30} يوماً.`
            : adminNote || 'لم يتم العثور على التحويل أو البيانات غير مطابقة. تواصل مع الإدارة للمراجعة.',
        type: 'payment',
        read: false,
        linkTab: 'subscription',
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'طلب الدفع غير موجود.' });
      return;
    }
    if (err?.message === 'ALREADY_REVIEWED') {
      res.status(409).json({ error: 'تمت مراجعة هذا الطلب مسبقاً.' });
      return;
    }
    if (err?.message === 'STUDENT_IS_FREE') {
      res.status(400).json({ error: 'حسابات الطلاب مجانية بالكامل ولا يمكن تفعيل باقة مدفوعة لها.' });
      return;
    }
    if (err?.message === 'INVALID_TEACHER_PLAN') {
      res.status(400).json({ error: 'هذه الباقة ليست باقة مدرسين صالحة.' });
      return;
    }
    res.status(500).json({ error: 'تعذر مراجعة طلب الدفع.' });
  }
});

app.post('/api/admin/subscription/update', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const targetUid = String(req.body?.targetUid || '').trim();
  const planId = req.body?.planId;
  const action = req.body?.action;
  const durationDays = Number(req.body?.durationDays || 0);
  const reason = String(req.body?.reason || '').slice(0, 500);
  if (
    !/^[a-zA-Z0-9_\-]+$/.test(targetUid) ||
    !['FREE_STUDENT', 'free', 'teacher_pro', 'institution'].includes(planId) ||
    !['activated', 'extended', 'shortened', 'changed', 'revoked', 'granted_free'].includes(action)
  ) {
    res.status(400).json({ error: 'بيانات تحديث الاشتراك غير صالحة.' });
    return;
  }
  try {
    await db.runTransaction(async (tx) => {
      const uRef = db.doc(`users/${targetUid}`);
      const uSnap = await tx.get(uRef);
      if (!uSnap.exists) throw new Error('NOT_FOUND');
      const targetData = uSnap.data() as any;

      // Enforce CRITICAL BUSINESS RULE: students are ALWAYS FREE_STUDENT and active (unless explicitly suspended)
      if (targetData.role === 'student') {
        if (planId !== 'FREE_STUDENT' && planId !== 'free') {
          throw new Error('STUDENT_IS_FREE');
        }
        tx.update(uRef, {
          plan: 'FREE_STUDENT',
          subscriptionStatus: 'free',
          ...(targetData.status === 'pending' ? { status: 'active' } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('subscriptionEvents').doc(), {
          userId: targetUid,
          planId: 'FREE_STUDENT',
          action: 'granted_free',
          durationDays: 0,
          reason: reason || 'تثبيت استحقاق الطالب المجاني الدائم (FREE_STUDENT)',
          actorUid: req.user!.uid,
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('auditLogs').doc(), {
          actorUid: req.user!.uid,
          actorEmail: req.user?.email || '',
          action: 'student_free_entitlement_confirmed',
          targetType: 'subscription',
          targetId: targetUid,
          details: 'تثبيت FREE_STUDENT للطالب.',
          createdAt: FieldValue.serverTimestamp(),
        });
        return;
      }

      const curExp = targetData.subscriptionExpiresAt?.toMillis?.() || Date.now();
      let nextExp: Timestamp | null = null;
      if (action === 'revoked' || planId === 'free') {
        tx.update(uRef, {
          plan: 'free',
          subscriptionStatus: action === 'revoked' ? 'revoked' : 'free',
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        const deltaMs = Math.max(0, Math.min(3650, Math.abs(durationDays))) * 86400000;
        const base = action === 'extended' ? Math.max(curExp, Date.now()) : action === 'shortened' ? curExp : Date.now();
        const targetMs = action === 'shortened' ? Math.max(Date.now(), base - deltaMs) : base + (deltaMs || 30 * 86400000);
        nextExp = Timestamp.fromMillis(targetMs);
        tx.update(uRef, {
          plan: planId,
          subscriptionStatus: 'active',
          subscriptionStart: FieldValue.serverTimestamp(),
          subscriptionExpiresAt: nextExp,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      tx.set(db.collection('subscriptionEvents').doc(), {
        userId: targetUid,
        planId: action === 'revoked' ? 'free' : planId,
        action,
        durationDays: Math.max(0, Math.min(3650, Math.abs(durationDays))),
        ...(nextExp ? { expiresAt: nextExp } : {}),
        reason: reason || `تعديل إداري لاشتراك المدرس (${action})`,
        actorUid: req.user!.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.set(db.collection('auditLogs').doc(), {
        actorUid: req.user!.uid,
        actorEmail: req.user?.email || '',
        action: `subscription_${action}`,
        targetType: 'subscription',
        targetId: targetUid,
        details: `plan=${planId} days=${durationDays} reason=${reason}`,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    if (err?.message === 'STUDENT_IS_FREE') {
      res.status(400).json({ error: 'حسابات الطلاب مجانية دائماً (FREE_STUDENT) ولا يمكن فرض اشتراك مدفوع عليها.' });
      return;
    }
    res.status(500).json({ error: 'تعذر تحديث الاشتراك.' });
  }
});

// Safe non-destructive migration of existing student accounts to FREE_STUDENT
app.post('/api/admin/migrate-students-free', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  try {
    const snap = await db.collection('users').where('role', '==', 'student').get();
    let migrated = 0;
    const batchSize = 350;
    let batch = db.batch();
    let opCount = 0;
    for (const d of snap.docs) {
      const data = d.data() as any;
      const needsFix =
        data.plan !== 'FREE_STUDENT' ||
        data.subscriptionStatus !== 'free' ||
        data.status === 'pending';
      if (!needsFix) continue;
      batch.update(d.ref, {
        plan: 'FREE_STUDENT',
        subscriptionStatus: 'free',
        ...(data.status === 'pending' ? { status: 'active' } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
      migrated += 1;
      opCount += 1;
      if (opCount >= batchSize) {
        await batch.commit();
        batch = db.batch();
        opCount = 0;
      }
    }
    if (opCount > 0) await batch.commit();
    await db.collection('auditLogs').add({
      actorUid: req.user!.uid,
      actorEmail: req.user?.email || '',
      action: 'students_migrated_to_free',
      targetType: 'system',
      targetId: 'FREE_STUDENT',
      details: `تم تحديث ${migrated} حساب طالب إلى FREE_STUDENT دون المساس ببيانات XP أو النتائج أو المجموعات.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    res.json({ ok: true, scanned: snap.size, migrated });
  } catch {
    res.status(500).json({ error: 'تعذر إتمام ترحيل حسابات الطلاب.' });
  }
});

app.post('/api/admin/groups/:groupId/remove-member', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const groupId = String(req.params.groupId || '').trim();
  const studentId = String(req.body?.studentId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(groupId) || !/^[a-zA-Z0-9_\-]+$/.test(studentId)) {
    res.status(400).json({ error: 'بيانات المجموعة أو الطالب غير صالحة.' });
    return;
  }
  try {
    await removeMemberAndSyncAccess(db, groupId, studentId, req.user!.uid, req.user?.email || '', 'admin_remove_group_member');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر إزالة الطالب من المجموعة.' });
  }
});

// ---- 15. Exam Access Sync Helpers & Hardened Exam/Group/File Endpoints ----
async function syncStudentExamAccessForGroup(db: Firestore, studentId: string, groupId: string): Promise<number> {
  const [arrSnap, legacySnap] = await Promise.all([
    db.collection('exams').where('targetGroupIds', 'array-contains', groupId).get(),
    db.collection('exams').where('groupId', '==', groupId).get(),
  ]);
  const examDocs = new Map<string, any>();
  arrSnap.docs.forEach((d) => examDocs.set(d.id, d.data()));
  legacySnap.docs.forEach((d) => examDocs.set(d.id, d.data()));

  let granted = 0;
  let batch = db.batch();
  let ops = 0;
  for (const [examId, ex] of examDocs.entries()) {
    if (!['scheduled', 'live', 'completed'].includes(ex.status)) continue;
    if (ex.isPublic === true) continue;
    batch.set(
      db.doc(`users/${studentId}/examAccess/${examId}`),
      {
        examId,
        groupId,
        groupIds: Array.isArray(ex.targetGroupIds) ? ex.targetGroupIds : [groupId],
        teacherId: String(ex.teacherId || ''),
        status: ex.status,
        grantedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    granted += 1;
    ops += 1;
    if (ops >= 350) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }
  if (ops > 0) await batch.commit();
  return granted;
}

async function removeMemberAndSyncAccess(
  db: Firestore,
  groupId: string,
  studentId: string,
  actorUid: string,
  actorEmail: string,
  auditAction: string
) {
  const memberRef = db.doc(`groups/${groupId}/members/${studentId}`);
  const mSnap = await memberRef.get();
  const wasApproved = mSnap.exists && mSnap.data()?.status === 'approved';

  const batch = db.batch();
  batch.delete(memberRef);
  batch.delete(db.doc(`users/${studentId}/joinedGroups/${groupId}`));
  if (wasApproved) {
    batch.update(db.doc(`groups/${groupId}`), {
      memberCount: FieldValue.increment(-1),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  batch.set(db.collection('auditLogs').doc(), {
    actorUid,
    actorEmail,
    action: auditAction,
    targetType: 'group',
    targetId: `${groupId}/${studentId}`,
    details: 'تمت إزالة الطالب من المجموعة دون تعليق حسابه مع مزامنة صلاحيات الامتحانات.',
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  // Revoke examAccess ONLY for exams where student no longer belongs to ANY other approved target group
  const [arrSnap, legacySnap, otherGroupsSnap] = await Promise.all([
    db.collection('exams').where('targetGroupIds', 'array-contains', groupId).get(),
    db.collection('exams').where('groupId', '==', groupId).get(),
    db.collection(`users/${studentId}/joinedGroups`).where('status', '==', 'approved').get(),
  ]);
  const remainingGroupIds = new Set(otherGroupsSnap.docs.map((d) => d.id));
  const examDocs = new Map<string, any>();
  arrSnap.docs.forEach((d) => examDocs.set(d.id, d.data()));
  legacySnap.docs.forEach((d) => examDocs.set(d.id, d.data()));

  const revokeBatch = db.batch();
  let revokeOps = 0;
  for (const [examId, ex] of examDocs.entries()) {
    if (ex.isPublic === true) continue;
    const targets: string[] = Array.isArray(ex.targetGroupIds) && ex.targetGroupIds.length > 0
      ? ex.targetGroupIds
      : ex.groupId
        ? [String(ex.groupId)]
        : [];
    const stillEligible = targets.some((gid) => remainingGroupIds.has(gid));
    if (!stillEligible) {
      revokeBatch.delete(db.doc(`users/${studentId}/examAccess/${examId}`));
      revokeOps += 1;
    }
  }
  if (revokeOps > 0) await revokeBatch.commit();
}

app.post('/api/exams/:examId/publish', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const examId = String(req.params.examId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(examId)) {
    res.status(400).json({ error: 'معرف الامتحان غير صالح.' });
    return;
  }
  try {
    const canPublish = await assertActiveSubscribedTeacherOrAdmin(uid, req.user!);
    if (!canPublish) {
      res.status(403).json({ error: 'يتطلب نشر الامتحان حساب مدرس موثق واشتراك نشط.' });
      return;
    }
    const examRef = db.doc(`exams/${examId}`);
    const examSnap = await examRef.get();
    if (!examSnap.exists) {
      res.status(404).json({ error: 'الامتحان غير موجود.' });
      return;
    }
    const exam = examSnap.data() as any;
    const isAdminUser = isDecodedAdmin(req.user);
    if (!isAdminUser && exam.teacherId !== uid) {
      res.status(403).json({ error: 'لا يمكنك نشر امتحان لا تملكه.' });
      return;
    }

    const [qSnap, kSnap] = await Promise.all([
      db.collection(`exams/${examId}/questions`).get(),
      db.collection(`exams/${examId}/answerKeys`).get(),
    ]);
    if (qSnap.empty || qSnap.size !== Number(exam.questionCount || 0) || kSnap.size !== qSnap.size) {
      res.status(400).json({
        error: `تعذر النشر: عدد الأسئلة (${qSnap.size}) أو مفاتيح الإجابة (${kSnap.size}) لا يطابق الإجمالي المطلوب (${exam.questionCount}).`,
      });
      return;
    }

    const isPublic = exam.isPublic === true;
    const targetGroups: string[] = isPublic
      ? []
      : Array.from(
          new Set(
            [
              ...(Array.isArray(exam.targetGroupIds) ? exam.targetGroupIds : []),
              ...(exam.groupId ? [String(exam.groupId)] : []),
            ].filter((x) => typeof x === 'string' && /^[a-zA-Z0-9_\-]+$/.test(x))
          )
        );
    if (!isPublic && targetGroups.length === 0) {
      res.status(400).json({ error: 'اختر مجموعة واحدة على الأقل أو فعّل خيار الامتحان العام قبل النشر.' });
      return;
    }

    // Validate ownership of every target group & collect approved members
    const eligibleStudents = new Set<string>();
    for (const gid of targetGroups) {
      const gSnap = await db.doc(`groups/${gid}`).get();
      if (!gSnap.exists) {
        res.status(400).json({ error: `المجموعة المستهدفة (${gid}) غير موجودة.` });
        return;
      }
      if (!isAdminUser && gSnap.data()?.teacherId !== uid) {
        res.status(403).json({ error: 'لا يمكنك توجيه امتحان لمجموعة لا تملكها.' });
        return;
      }
      const mSnap = await db.collection(`groups/${gid}/members`).where('status', '==', 'approved').get();
      mSnap.docs.forEach((d) => eligibleStudents.add(d.id));
    }

    const targetStatus = req.body?.status === 'scheduled' ? 'scheduled' : 'live';
    await examRef.update({
      status: targetStatus,
      isPublic,
      targetGroupIds: targetGroups,
      groupId: isPublic ? '' : targetGroups[0] || '',
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Write per-student examAccess registry for group-assigned exams
    let accessCount = 0;
    if (!isPublic && eligibleStudents.size > 0) {
      let batch = db.batch();
      let ops = 0;
      for (const sid of eligibleStudents) {
        batch.set(
          db.doc(`users/${sid}/examAccess/${examId}`),
          {
            examId,
            groupId: targetGroups[0] || '',
            groupIds: targetGroups,
            teacherId: String(exam.teacherId || ''),
            status: targetStatus,
            grantedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        accessCount += 1;
        ops += 1;
        if (ops >= 350) {
          await batch.commit();
          batch = db.batch();
          ops = 0;
        }
      }
      if (ops > 0) await batch.commit();
    }

    await db.collection('auditLogs').add({
      actorUid: uid,
      actorEmail: req.user?.email || '',
      action: 'exam_published',
      targetType: 'exam',
      targetId: examId,
      details: `status=${targetStatus} isPublic=${isPublic} groups=${targetGroups.length} grantedStudents=${accessCount}`,
      createdAt: FieldValue.serverTimestamp(),
    });

    res.json({ ok: true, status: targetStatus, grantedStudents: accessCount });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر نشر الامتحان.' });
  }
});

app.post('/api/groups/:groupId/members/decision', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const groupId = String(req.params.groupId || '').trim();
  const studentId = String(req.body?.studentId || '').trim();
  const decision = req.body?.decision;
  if (!/^[a-zA-Z0-9_\-]+$/.test(groupId) || !/^[a-zA-Z0-9_\-]+$/.test(studentId) || !['approved', 'rejected'].includes(decision)) {
    res.status(400).json({ error: 'بيانات القرار غير صالحة.' });
    return;
  }
  try {
    const gSnap = await db.doc(`groups/${groupId}`).get();
    if (!gSnap.exists) {
      res.status(404).json({ error: 'المجموعة غير موجودة.' });
      return;
    }
    const gData = gSnap.data() as any;
    if (!isDecodedAdmin(req.user) && gData.teacherId !== uid) {
      res.status(403).json({ error: 'هذا الإجراء متاح لمدرس المجموعة أو الإدارة فقط.' });
      return;
    }
    const memberRef = db.doc(`groups/${groupId}/members/${studentId}`);
    const joinedRef = db.doc(`users/${studentId}/joinedGroups/${groupId}`);
    let newlyApproved = false;
    await db.runTransaction(async (tx) => {
      const mSnap = await tx.get(memberRef);
      if (!mSnap.exists) throw new Error('MEMBER_NOT_FOUND');
      const prevStatus = mSnap.data()?.status;
      const origJoinedAt = mSnap.data()?.joinedAt;
      tx.update(memberRef, { status: decision });
      tx.set(
        joinedRef,
        {
          groupId,
          groupName: String(gData.name || '').slice(0, 120),
          subject: String(gData.subject || '').slice(0, 80),
          teacherName: String(gData.teacherName || '').slice(0, 100),
          status: decision,
          ...(origJoinedAt ? { joinedAt: origJoinedAt } : {}),
        },
        { merge: true }
      );
      if (decision === 'approved' && prevStatus !== 'approved') {
        newlyApproved = true;
        tx.update(db.doc(`groups/${groupId}`), {
          memberCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      tx.set(db.collection('notifications').doc(), {
        userId: studentId,
        title: decision === 'approved' ? 'تم قبولك في المجموعة!' : 'تم رفض طلب الانضمام',
        body:
          decision === 'approved'
            ? `يمكنك الآن دخول مجموعة «${gData.name}» والاطلاع على الملفات والامتحانات.`
            : `لم يتم قبول طلب انضمامك إلى مجموعة «${gData.name}».`,
        type: 'group',
        read: false,
        linkTab: 'groups',
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    const grantedExams = decision === 'approved' ? await syncStudentExamAccessForGroup(db, studentId, groupId) : 0;
    res.json({ ok: true, newlyApproved, grantedExams });
  } catch (err: any) {
    if (err?.message === 'MEMBER_NOT_FOUND') {
      res.status(404).json({ error: 'طلب العضوية غير موجود.' });
      return;
    }
    res.status(500).json({ error: 'تعذر تحديث حالة العضو.' });
  }
});

app.post('/api/groups/:groupId/members/remove', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const uid = req.user!.uid;
  const groupId = String(req.params.groupId || '').trim();
  const studentId = String(req.body?.studentId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(groupId) || !/^[a-zA-Z0-9_\-]+$/.test(studentId)) {
    res.status(400).json({ error: 'بيانات المجموعة أو الطالب غير صالحة.' });
    return;
  }
  try {
    const gSnap = await db.doc(`groups/${groupId}`).get();
    if (!gSnap.exists) {
      res.status(404).json({ error: 'المجموعة غير موجودة.' });
      return;
    }
    if (!isDecodedAdmin(req.user) && gSnap.data()?.teacherId !== uid) {
      res.status(403).json({ error: 'هذا الإجراء متاح لمدرس المجموعة أو الإدارة فقط.' });
      return;
    }
    await removeMemberAndSyncAccess(db, groupId, studentId, uid, req.user?.email || '', 'teacher_remove_group_member');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر إزالة الطالب من المجموعة.' });
  }
});

// ---- 16. Authenticated PDF & Receipt Streaming Endpoints (NO broad public Storage URLs!) ----
app.get('/api/files/:fileId/download', requireAuth, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const fileId = String(req.params.fileId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(fileId)) {
    res.status(400).json({ error: 'معرف الملف غير صالح.' });
    return;
  }
  const uid = req.user!.uid;
  try {
    const fSnap = await db.doc(`pdfFiles/${fileId}`).get();
    if (!fSnap.exists) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }
    const f = fSnap.data() as any;
    const isAdminUser = isDecodedAdmin(req.user);
    let allowed = isAdminUser || f.ownerId === uid;
    if (!allowed && f.visibility !== 'private') {
      const groupIds: string[] = Array.from(
        new Set(
          [
            ...(Array.isArray(f.groupIds) ? f.groupIds : []),
            ...(f.groupId ? [String(f.groupId)] : []),
          ].filter((x) => typeof x === 'string' && x.length > 0)
        )
      );
      for (const gid of groupIds) {
        const mSnap = await db.doc(`groups/${gid}/members/${uid}`).get();
        if (mSnap.exists && mSnap.data()?.status === 'approved') {
          allowed = true;
          break;
        }
      }
    }
    if (!allowed) {
      await db.collection('auditLogs').add({
        actorUid: uid,
        actorEmail: req.user?.email || '',
        action: 'pdf_access_denied',
        targetType: 'system',
        targetId: fileId,
        details: 'رفض محاولة وصول غير مصرح بها إلى ملف PDF.',
        createdAt: FieldValue.serverTimestamp(),
      }).catch(() => {});
      res.status(403).json({ error: 'غير مصرح لك بالوصول إلى هذا الملف.' });
      return;
    }
    const storagePath = String(f.storagePath || '');
    if (!storagePath || storagePath.includes('..') || !storagePath.startsWith('pdfs/')) {
      res.status(404).json({ error: 'المسار التخزيني لهذا الملف غير مسجل بعد.' });
      return;
    }
    const bucket = getStorageBucket();
    if (!bucket) {
      res.status(503).json({ error: 'خدمة التخزين غير مهيأة على الخادم حالياً.' });
      return;
    }
    const gcsFile = bucket.file(storagePath);
    const [exists] = await gcsFile.exists();
    if (!exists) {
      res.status(404).json({ error: 'الملف الأصلي غير موجود في التخزين.' });
      return;
    }
    const [meta] = await gcsFile.getMetadata();
    const totalSize = Number(meta.size || 0);
    const contentType = String(meta.contentType || f.mimeType || 'application/pdf');
    const safeFileName = String(f.fileName || 'document.pdf').replace(/["\r\n]/g, '_');

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(safeFileName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Accept-Ranges', 'bytes');

    const range = req.headers.range;
    if (range && totalSize > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), totalSize - 1) : totalSize - 1;
        if (start >= 0 && start <= end && start < totalSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          gcsFile.createReadStream({ start, end }).pipe(res);
          return;
        }
      }
    }
    if (totalSize > 0) res.setHeader('Content-Length', String(totalSize));
    gcsFile.createReadStream().pipe(res);
  } catch {
    res.status(500).json({ error: 'تعذر تحميل الملف بشكل آمن.' });
  }
});

app.get('/api/admin/payments/:requestId/receipt', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const requestId = String(req.params.requestId || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(requestId)) {
    res.status(400).json({ error: 'معرف الطلب غير صالح.' });
    return;
  }
  try {
    const snap = await db.doc(`paymentRequests/${requestId}`).get();
    if (!snap.exists) {
      res.status(404).json({ error: 'طلب الدفع غير موجود.' });
      return;
    }
    const r = snap.data() as any;
    const storagePath = String(r.receiptStoragePath || '');
    if (!storagePath || storagePath.includes('..') || !storagePath.startsWith('paymentReceipts/')) {
      res.status(404).json({ error: 'مسار صورة الإيصال غير متاح.' });
      return;
    }
    const bucket = getStorageBucket();
    if (!bucket) {
      res.status(503).json({ error: 'خدمة التخزين غير مهيأة على الخادم.' });
      return;
    }
    const gcsFile = bucket.file(storagePath);
    const [exists] = await gcsFile.exists();
    if (!exists) {
      res.status(404).json({ error: 'صورة الإيصال غير موجودة في التخزين.' });
      return;
    }
    const [meta] = await gcsFile.getMetadata();
    res.setHeader('Content-Type', String(meta.contentType || 'image/jpeg'));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    gcsFile.createReadStream().pipe(res);
  } catch {
    res.status(500).json({ error: 'تعذر عرض صورة الإيصال.' });
  }
});

// ---- 17. Owner Control Center: Real Counts, Cursor Pagination, Private Notes, Session Revoke ----
app.get('/api/admin/overview-stats', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  try {
    const [
      usersCount,
      studentsCount,
      teachersCount,
      pendingTeachersCount,
      suspendedUsersCount,
      groupsCount,
      examsCount,
      submissionsCount,
      pendingPaymentsCount,
      totalPaymentsCount,
      activeTeachersSnap,
    ] = await Promise.all([
      db.collection('users').count().get(),
      db.collection('users').where('role', '==', 'student').count().get(),
      db.collection('users').where('role', '==', 'teacher').count().get(),
      db.collection('users').where('role', '==', 'teacher').where('status', '==', 'pending').count().get(),
      db.collection('users').where('status', '==', 'suspended').count().get(),
      db.collection('groups').count().get(),
      db.collection('exams').count().get(),
      db.collection('submissions').count().get(),
      db.collection('paymentRequests').where('status', '==', 'pending').count().get(),
      db.collection('paymentRequests').count().get(),
      db.collection('users').where('role', '==', 'teacher').where('subscriptionStatus', '==', 'active').get(),
    ]);
    const now = Date.now();
    const activePaidTeachers = activeTeachersSnap.docs.filter((d) => {
      const data = d.data() as any;
      if (data.plan !== 'teacher_pro' && data.plan !== 'institution') return false;
      const exp = data.subscriptionExpiresAt?.toMillis?.();
      return !exp || exp > now;
    }).length;
    res.json({
      users: usersCount.data().count,
      students: studentsCount.data().count,
      teachers: teachersCount.data().count,
      pendingTeachers: pendingTeachersCount.data().count,
      suspendedUsers: suspendedUsersCount.data().count,
      activePaidTeachers,
      groups: groupsCount.data().count,
      exams: examsCount.data().count,
      submissions: submissionsCount.data().count,
      pendingPayments: pendingPaymentsCount.data().count,
      totalPayments: totalPaymentsCount.data().count,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل الإحصائيات الفعلية.' });
  }
});

const ADMIN_ALLOWED_COLLECTIONS = new Set([
  'users',
  'groups',
  'exams',
  'paymentRequests',
  'subscriptionEvents',
  'auditLogs',
]);

app.get('/api/admin/list/:collectionName', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const colName = String(req.params.collectionName || '');
  if (!ADMIN_ALLOWED_COLLECTIONS.has(colName)) {
    res.status(400).json({ error: 'مجموعة البيانات غير مسموح بها.' });
    return;
  }
  const pageSize = Math.min(100, Math.max(10, Number(req.query.limit || req.query.pageSize || 40)));
  const cursorId = String(req.query.cursor || '').trim();
  const role = String(req.query.role || 'all');
  const status = String(req.query.status || 'all');
  const plan = String(req.query.plan || 'all');
  const search = String(req.query.search || '').trim().toLowerCase();

  try {
    let q: FirebaseFirestore.Query = db.collection(colName);
    if (colName === 'users') {
      if (role !== 'all') q = q.where('role', '==', role);
      if (status !== 'all') q = q.where('status', '==', status);
      if (plan !== 'all') q = q.where('plan', '==', plan);
    } else if (colName === 'paymentRequests' && status !== 'all') {
      q = q.where('status', '==', status);
    }

    if (cursorId && /^[a-zA-Z0-9_\-]+$/.test(cursorId)) {
      const cSnap = await db.doc(`${colName}/${cursorId}`).get();
      if (cSnap.exists) q = q.startAfter(cSnap);
    }
    const snap = await q.limit(pageSize).get();
    let items: any[] = snap.docs.map((d) => ({ id: d.id, uid: d.id, ...(d.data() as any) }));

    // Enrich users with private email for Owner search (admin-only!)
    if (colName === 'users' && items.length > 0) {
      const emails = await Promise.all(
        items.map((u) => db.doc(`users/${u.id}/private/info`).get().catch(() => null))
      );
      items = items.map((u, idx) => ({
        ...u,
        email: emails[idx]?.data()?.email || '',
        // Strip legacy adminNotes from public user payload in API responses
        adminNotes: undefined,
      }));
    }

    if (search) {
      items = items.filter((it) => {
        const hay = [
          it.displayName,
          it.userName,
          it.userEmail,
          it.email,
          it.title,
          it.name,
          it.transactionRef,
          it.senderPhone,
          it.id,
          it.targetId,
          it.action,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(search);
      });
    }

    const nextCursor = snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1].id : null;
    res.json({ items, nextCursor, hasMore: Boolean(nextCursor) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل الصفحة.' });
  }
});

app.get('/api/admin/notes/:targetUid', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const targetUid = String(req.params.targetUid || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(targetUid)) {
    res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
    return;
  }
  try {
    const snap = await db.doc(`adminPrivate/${targetUid}`).get();
    if (snap.exists) {
      res.json({ uid: targetUid, notes: String(snap.data()?.notes || ''), source: 'adminPrivate' });
      return;
    }
    // Read-only fallback check for unmigrated legacy note
    const uSnap = await db.doc(`users/${targetUid}`).get();
    res.json({ uid: targetUid, notes: String(uSnap.data()?.adminNotes || ''), source: 'legacy' });
  } catch {
    res.status(500).json({ error: 'تعذر قراءة الملاحظة الخاصة.' });
  }
});

app.put('/api/admin/notes/:targetUid', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const targetUid = String(req.params.targetUid || '').trim();
  const notes = String(req.body?.notes || '').slice(0, 4000);
  if (!/^[a-zA-Z0-9_\-]+$/.test(targetUid)) {
    res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
    return;
  }
  try {
    await db.doc(`adminPrivate/${targetUid}`).set({
      uid: targetUid,
      notes,
      updatedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection('auditLogs').add({
      actorUid: req.user!.uid,
      actorEmail: req.user?.email || '',
      action: 'admin_private_note_updated',
      targetType: 'user',
      targetId: targetUid,
      details: 'تم تحديث الملاحظة الإدارية الخاصة في adminPrivate.',
      createdAt: FieldValue.serverTimestamp(),
    });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر حفظ الملاحظة الخاصة.' });
  }
});

app.post('/api/admin/users/:targetUid/revoke-sessions', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db || !adminApp) return;
  const targetUid = String(req.params.targetUid || '').trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(targetUid)) {
    res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
    return;
  }
  try {
    await getAuth(adminApp).revokeRefreshTokens(targetUid);
    await db.collection('auditLogs').add({
      actorUid: req.user!.uid,
      actorEmail: req.user?.email || '',
      action: 'user_sessions_revoked',
      targetType: 'user',
      targetId: targetUid,
      details: 'تم إبطال جميع جلسات تسجيل الدخول لهذا الحساب.',
      createdAt: FieldValue.serverTimestamp(),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إبطال جلسات المستخدم.' });
  }
});

// ---- 18. Versioned Idempotent Migration Runner (Admin Only, Dry-Run Supported) ----
app.post('/api/admin/migrations/run', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = requireAdminDb(res);
  if (!db) return;
  const dryRun = req.body?.dryRun !== false;
  const only = String(req.body?.only || req.body?.step || 'all');
  try {
    const report = await runMigrations(db, {
      dryRun,
      only,
      actorUid: req.user!.uid,
      actorEmail: req.user?.email || '',
    });
    res.json({ ok: true, dryRun, report });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ أداة الترحيل.' });
  }
});

// ---- Vite Dev Middleware / Compiled Static Production Serving ----
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    void probeAdminDb().then(async () => {
      const pinState = await getActivePinHash();
      const readiness = {
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        firebaseAdminAuthReady: adminAuthReady,
        firebaseAdminDbReady: adminDbReady,
        storageAdminReady,
        pinConfigured: pinState.source !== 'unclaimed',
        pinSecretStable: PIN_SECRET_STABLE,
        livekitConfigured: Boolean(
          process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET
        ),
        turnConfigured: Boolean(process.env.TURN_URLS),
      };
      console.log(`EDU MIND EGY server running on http://localhost:${PORT} | readiness=${JSON.stringify(readiness)}`);
      if (!PIN_SECRET_STABLE) {
        console.warn('Warning: ADMIN_PIN_SECRET is not set; admin pin tokens reset on server restart.');
      }
      if (!adminDbReady) {
        console.warn('Notice: Privileged server DB/Storage operations fail closed (503) until FIREBASE_SERVICE_ACCOUNT_JSON or ADC IAM roles are configured.');
      }
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
