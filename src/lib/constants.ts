import { MissionDef } from '../types';

export const ADMIN_EMAIL = 'saiddezel1@gmail.com';

export const HERO_IMG = '/src/assets/images/hero_edumind_egy_1798165360476.jpg';
export const AI_STUDIO_IMG = '/src/assets/images/edumind_ai_studio_1798165360674.jpg';
export const GAMES_ARENA_IMG = '/src/assets/images/edumind_games_arena_1798165361047.jpg';
export const LIVE_CLASS_IMG = '/src/assets/images/edumind_live_classroom_1798165362289.jpg';

export const EDUCATION_SYSTEMS = ['ثانوي عام', 'بكالوريا مصرية'] as const;

export const GRADES = [
  'الصف الأول الثانوي',
  'الصف الثاني الثانوي',
  'الصف الثالث الثانوي',
] as const;

export const TRACKS = [
  'علمي علوم',
  'علمي رياضة',
  'أدبي',
  'مسار الطب وعلوم الحياة',
  'مسار الهندسة وعلوم الحاسب',
  'مسار الأعمال',
  'مسار الآداب والفنون',
  'عام (الصف الأول)',
] as const;

export const SUBJECTS = [
  'الفيزياء',
  'الكيمياء',
  'الأحياء',
  'الرياضيات البحتة',
  'الرياضيات التطبيقية',
  'اللغة العربية',
  'اللغة الإنجليزية',
  'اللغة الفرنسية',
  'التاريخ',
  'الجغرافيا',
  'الفلسفة والمنطق',
  'علوم الأرض والجيولوجيا',
  'البرمجة وعلوم الحاسب',
] as const;

export const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'الدقهلية', 'الشرقية', 'القليوبية',
  'الغربية', 'المنوفية', 'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد',
  'الإسماعيلية', 'السويس', 'الفيوم', 'بني سويف', 'المنيا', 'أسيوط',
  'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'مطروح',
  'شمال سيناء', 'جنوب سيناء', 'الوادي الجديد',
] as const;

export const LEVEL_XP_STEP = 250;

export function calcLevel(xp: number): number {
  return Math.max(1, Math.floor(xp / LEVEL_XP_STEP) + 1);
}

export function getLevelTitle(level: number): string {
  if (level >= 20) return 'عبقري EduMind';
  if (level >= 12) return 'قائد التفوق';
  if (level >= 7) return 'باحث متميز';
  if (level >= 4) return 'مثابر نشط';
  return 'طالب طموح';
}

export function getPeriodKey(period: 'daily' | 'weekly'): string {
  const d = new Date();
  if (period === 'daily') {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const startOfYear = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - startOfYear.getTime()) / 86400000 + startOfYear.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

export const PLATFORM_MISSIONS: MissionDef[] = [
  {
    id: 'daily_game_1',
    title: 'تحدي سريع في الألعاب',
    description: 'أكمل جولة واحدة اليوم في قسم EDU GAMES.',
    xpReward: 40,
    period: 'daily',
    target: 1,
    metric: 'games',
  },
  {
    id: 'daily_ai_1',
    title: 'جلسة فهم مع EDU AI',
    description: 'ابدأ محادثة تعليمية أو اسأل سؤالاً في منهجك اليوم.',
    xpReward: 30,
    period: 'daily',
    target: 1,
    metric: 'ai',
  },
  {
    id: 'daily_exam_1',
    title: 'حل امتحان تفاعلي',
    description: 'سلّم امتحاناً واحداً على الأقل اليوم.',
    xpReward: 60,
    period: 'daily',
    target: 1,
    metric: 'exams',
  },
  {
    id: 'weekly_exam_3',
    title: 'إنجاز الأسبوع: 3 امتحانات',
    description: 'أكمل 3 امتحانات بنجاح خلال الأسبوع.',
    xpReward: 150,
    period: 'weekly',
    target: 3,
    metric: 'exams',
  },
  {
    id: 'weekly_score_80',
    title: 'نجم التفوق (80%+)',
    description: 'احصل على درجة 80% أو أكثر في أي امتحان.',
    xpReward: 100,
    period: 'weekly',
    target: 1,
    metric: 'score80',
  },
];

export const DEFAULT_PLANS = [
  {
    id: 'FREE_STUDENT' as const,
    name: 'باقة الطالب المجانية (FREE_STUDENT)',
    audience: 'لجميع الطلاب — مجانية 100% وتُفعّل تلقائياً للأبد',
    priceEgp: 0,
    durationDays: 3650,
    aiDailyLimit: 0,
    features: [
      'حساب نشط تلقائياً فور التسجيل دون موافقة أو دفع',
      'الانضمام لمجموعات المدرسين وحل الامتحانات وعرض النتائج والملفات مجاناً',
      'مساعد EDU AI، الألعاب التعليمية، المهام، ونظام XP',
      'المسابقات والشهادات الرقمية والإشعارات وتقارير التقدم',
    ],
  },
  {
    id: 'teacher_pro' as const,
    name: 'المدرس المحترف (Teacher Pro)',
    audience: 'للمدرسين المعتمدين وإدارة المجموعات والامتحانات',
    priceEgp: 299,
    durationDays: 30,
    aiDailyLimit: 300,
    features: [
      'إنشاء مجموعات غير محدودة وروابط دعوة وموافقة مسبقة',
      'توليد ونشر الامتحانات المخصصة للمجموعات من PDF أو AI',
      'مساعد تصحيح الأسئلة المقالية وفق معايير Rubric',
      'بث حصص مباشرة وتقارير أداء شاملة للطلاب',
    ],
  },
  {
    id: 'institution' as const,
    name: 'المدارس والسناتر (Institution)',
    audience: 'للمؤسسات التعليمية والمراكز الكبرى',
    priceEgp: 990,
    durationDays: 30,
    aiDailyLimit: 1000,
    features: [
      'سعة أعلى للمجموعات والامتحانات والملفات التعليمية',
      'أولوية في معالجة الملفات وتقارير الإدارة',
      'دعم غرف المراجعة المباشرة واسعة النطاق',
      'تخصيص ودعم فني مباشر من إدارة المنصة',
    ],
  },
];

export const TEACHER_PAID_PLAN_IDS = ['teacher_pro', 'institution'] as const;

export function timestampToMs(val: any): number | null {
  if (!val) return null;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  if (val instanceof Date) return val.getTime();
  const parsed = new Date(val).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

export function isTeacherSubscriptionActive(
  profile?: {
    role?: string;
    plan?: string;
    subscriptionStatus?: string;
    subscriptionExpiresAt?: any;
  } | null
): boolean {
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  if (profile.role !== 'teacher') return false;
  if (profile.plan !== 'teacher_pro' && profile.plan !== 'institution') return false;
  if (profile.subscriptionStatus !== 'active') return false;
  const expMs = timestampToMs(profile.subscriptionExpiresAt);
  if (expMs !== null && expMs <= Date.now()) return false;
  return true;
}

export function isTeacherSubscriptionExpired(
  profile?: {
    role?: string;
    plan?: string;
    subscriptionStatus?: string;
    subscriptionExpiresAt?: any;
  } | null
): boolean {
  if (!profile || profile.role !== 'teacher') return false;
  if (profile.subscriptionStatus === 'expired') return true;
  if (profile.plan === 'teacher_pro' || profile.plan === 'institution') {
    const expMs = timestampToMs(profile.subscriptionExpiresAt);
    if (expMs !== null && expMs <= Date.now()) return true;
  }
  return false;
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || `id_${Date.now()}`;
}

export function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'EM-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function generateCertCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'EDU-EGY-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function formatArDate(val: any): string {
  if (!val) return 'الآن';
  try {
    const date = typeof val?.toDate === 'function' ? val.toDate() : new Date(val);
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return '—';
  }
}

export function playTone(type: 'correct' | 'wrong' | 'xp', enabled: boolean) {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === 'correct') {
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
    } else if (type === 'wrong') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.setValueAtTime(160, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
    } else {
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.08);
      osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    }
  } catch {
    // ignore audio block
  }
}
