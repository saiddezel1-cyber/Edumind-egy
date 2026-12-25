import React, { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import {
  ArrowLeft,
  BookOpenCheck,
  BrainCircuit,
  Gamepad2,
  Video,
  Check,
  Search,
  ShieldCheck,
  Award,
  ChevronDown,
  KeyRound,
  Wallet,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { SubscriptionPlanDoc } from '../types';
import { HERO_IMG, AI_STUDIO_IMG, GAMES_ARENA_IMG, LIVE_CLASS_IMG, DEFAULT_PLANS, formatArDate } from '../lib/constants';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onOpenAuth: () => void;
  onOpenAdminGate?: () => void;
}

const FAQS = [
  {
    q: 'هل تناسب المنصة طلاب الثانوية العامة ونظام البكالوريا المصرية؟',
    a: 'نعم، تم تصميم المناهج، الشعب، المسارات، وبنوك الأسئلة لتغطية الصف الأول والثاني والثالث الثانوي للنظامين.',
  },
  {
    q: 'كيف يختلف EDU AI عن أي شات بوت عادي؟',
    a: 'يستطيع الطالب والمدرس رفع الكتب والمذكرات PDF ليقوم المساعد باسترجاع الصفحات الدقيقة، ثم يشرح بالفكرة والخطوات والمثال والأخطاء الشائعة مع ذكر اسم الملف ورقم الصفحة.',
  },
  {
    q: 'هل المكالمات المباشرة مدمجة فعلياً داخل الموقع؟',
    a: 'نعم، تستخدم المنصة WebRTC مباشر بالصوت والصورة ومشاركة الشاشة والدردشة ورفع اليد داخل غرفة كل مجموعة مع صلاحيات واضحة للمدرس.',
  },
  {
    q: 'هل شهادات المسابقات معتمدة من وزارة التعليم؟',
    a: 'لا. شهادات EDU MIND EGY صادرة من المنصة نفسها وتحتوي على رمز تحقق رقمي فريد وQR لإثبات إتمام المسابقات أو الدورات داخل المنصة فقط.',
  },
];

export const LandingPage: React.FC<Props> = ({ onOpenAuth, onOpenAdminGate }) => {
  const [certCode, setCertCode] = useState('');
  const [certResult, setCertResult] = useState<{
    found: boolean;
    studentName?: string;
    title?: string;
    scoreLabel?: string;
    issuedAt?: string;
    error?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [plans, setPlans] = useState<SubscriptionPlanDoc[]>(
    DEFAULT_PLANS.map((p) => ({ ...p, active: true }))
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'subscriptions'));
        if (!active || snap.empty) return;
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as SubscriptionPlanDoc)
          .filter(
            (p) =>
              p.active !== false &&
              p.id !== 'student_premium' &&
              (p.id === 'FREE_STUDENT' || p.id === 'free' || p.id === 'teacher_pro' || p.id === 'institution')
          )
          .sort((a, b) => Number(a.priceEgp || 0) - Number(b.priceEgp || 0));
        if (loaded.length > 0) setPlans(loaded);
      } catch {
        // public visitors may fallback cleanly to DEFAULT_PLANS
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleVerifyCert = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = certCode.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
    if (clean.length < 6) {
      setCertResult({ found: false, error: 'يرجى إدخال رمز تحقق صحيح.' });
      return;
    }
    setVerifying(true);
    setCertResult(null);
    try {
      const snap = await getDoc(doc(db, 'certificates', clean));
      if (!snap.exists()) {
        setCertResult({ found: false, error: 'لم يتم العثور على شهادة بهذا الرمز.' });
      } else {
        const d = snap.data();
        setCertResult({
          found: true,
          studentName: d.studentName,
          title: d.title,
          scoreLabel: d.scoreLabel,
          issuedAt: formatArDate(d.issuedAt),
        });
      }
    } catch {
      setCertResult({ found: false, error: 'تعذر التحقق حالياً، حاول مرة أخرى.' });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900" dir="rtl">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            EDU MIND EGY
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#features" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              المميزات
            </a>
            <a href="#teachers" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              للمدرسين
            </a>
            <a href="#pricing" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              الباقات والاشتراك
            </a>
            <a href="#verify" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              التحقق من الشهادة
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenAdminGate && (
              <button
                type="button"
                onClick={onOpenAdminGate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-950 text-white text-xs font-bold border border-amber-500/40 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="دخول الإدارة"
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                <span>دخول الإدارة</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-3.5 sm:px-4 py-2 rounded-lg bg-blue-700 text-white text-xs sm:text-sm font-semibold hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              دخول / تسجيل
            </button>
          </div>
        </div>
      </header>

      {/* Hero Split */}
      <section id="top" className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-20">
        <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-sm font-semibold text-blue-700">
              منصة التعليم الرقمي لجمهورية مصر العربية · By Said Ahmed
            </p>
            <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 leading-[1.2] tracking-tight">
              تعلّم بذكاء، امتحن بثقة، وأدر فصولك من مكان واحد
            </h1>
            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
              منظومة تعليمية متكاملة لطلاب الثانوية العامة ونظام البكالوريا المصرية والمدرسين. تجمع بين
              المعلم الذكي EDU AI، إنشاء الامتحانات وتصحيحها، مكتبة PDF المفهرسة، الألعاب التعليمية، والفصول المباشرة بالصوت والصورة.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 transition-colors"
              >
                ابدأ الآن مجاناً
                <ArrowLeft className="w-4 h-4" />
              </button>
              <a
                href="#features"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors"
              >
                استكشف المنظومة
              </a>
              <PWAInstallButton />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500 pt-2">
              <span>ثانوي عام وبكالوريا مصرية</span>
              <span aria-hidden="true">·</span>
              <span>عربي وإنجليزي</span>
              <span aria-hidden="true">·</span>
              <span>تعمل كتطبيق على الهاتف والكمبيوتر</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[280px] sm:min-h-[380px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <img
                src={HERO_IMG}
                alt="مساحة مذاكرة حديثة لطلاب المرحلة الثانوية في مصر"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/75 via-slate-950/30 to-transparent p-6">
                <p className="text-white text-sm font-semibold">
                  مذاكرة منظمة · اختبارات رقمية · فصول تفاعلية مباشرة
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core Capabilities */}
      <section id="features" className="border-t border-slate-200 bg-white py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-semibold text-teal-700">أقسام المنظومة التعليمية</p>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900">
              أكثر من منصة دروس؛ بيئة عمل وتعلّم يومية حقيقية
            </h2>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-6 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
                <BrainCircuit className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">01. المعلم الذكي EDU AI</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                بث مباشر للإجابات مع استرجاع دقيق من ملفات PDF المرفوعة (RAG) وذكر اسم الملف ورقم الصفحة، ووضع البحث السريع الموثق بروابط حقيقية.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-6 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
                <BookOpenCheck className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">02. إنشاء الامتحانات والتصحيح</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                ثلاث طرق: توليد ذكي من المنهج، استخراج الأسئلة من PDF أو صور الامتحانات مع المراجعة، أو المحرر اليدوي. تصحيح آلي للموضوعي ومساعد rubric للمقالي.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-6 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center">
                <Video className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">03. الفصول المباشرة داخل المجموعات</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                زر CALL بجانب كل مجموعة لبدء مكالمة صوت وصورة حقيقية عبر WebRTC مع مشاركة الشاشة، رفع اليد، الدردشة الفورية، وتحكم المدرس الكامل.
              </p>
            </div>
          </div>

          {/* Alternating Visual Spotlights */}
          <div className="grid lg:grid-cols-2 gap-8 pt-6 items-stretch">
            <div className="rounded-2xl overflow-hidden border border-slate-200 bg-white flex flex-col">
              <div className="aspect-[16/9] bg-slate-100 overflow-hidden">
                <img
                  src={AI_STUDIO_IMG}
                  alt="استوديو الذكاء الاصطناعي التعليمي"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 space-y-2 flex-1">
                <p className="text-xs font-semibold text-teal-700">مكتبة PDF + RAG</p>
                <h3 className="text-xl font-bold text-slate-900">ارفع مذكرتك واسأل أي سؤال داخل صفحاتها</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  لا يعتمد النظام على التخمين. يتم تقسيم الملف وفهرسته واسترجاع المقاطع المرتبطة فقط لتقليل التكلفة وزيادة الدقة العلمية.
                </p>
              </div>
            </div>

            <div className="rounded-2xl overflow-hidden border border-slate-200 bg-white flex flex-col">
              <div className="aspect-[16/9] bg-slate-100 overflow-hidden">
                <img
                  src={GAMES_ARENA_IMG}
                  alt="ساحة الألعاب التعليمية وتحديات XP"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 space-y-2 flex-1">
                <p className="text-xs font-semibold text-amber-700">EDU GAMES & XP</p>
                <h3 className="text-xl font-bold text-slate-900">حوّل المراجعة اليومية إلى تحدٍ ممتع</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  الأسئلة السريعة، صح وخطأ، مطابقة الذاكرة، تحدي الوقت، مهام يومية وأسبوعية، وزر «اجمع XP» مع ترتيب المتصدرين.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* For Teachers Section */}
      <section id="teachers" className="py-16 lg:py-24 bg-slate-50 border-t border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6">
            <div className="rounded-2xl overflow-hidden border border-slate-200 h-full min-h-[280px]">
              <img
                src={LIVE_CLASS_IMG}
                alt="مدرس يشرح في فصل مباشر حديث"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-sm font-semibold text-blue-700">مساحة عمل المدرس</p>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900">
              كل ما تحتاجه لإدارة مجموعاتك في شاشة واحدة
            </h2>
            <ul className="space-y-3 text-sm text-slate-700">
              {[
                'إنشاء مجموعات برمز انضمام فريد، إعلانات، وواجبات، وإدارة قبول الطلاب.',
                'زر CALL مباشر بجانب كل مجموعة لبدء الحصص أو غرف شرح ما بعد الامتحان.',
                'استخراج الامتحانات من أوراق PDF أو صور الامتحانات ومراجعتها قبل النشر.',
                'دعم الامتحانات الكبيرة عبر تخزين الأسئلة في مجموعات فرعية منظمة.',
                'تقارير أداء فعلية مبنية على تسليمات الطلاب مع إبراز الأسئلة الأكثر خطأً.',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-teal-600 shrink-0 mt-1" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="pt-2">
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
              >
                <Gamepad2 className="w-4 h-4 hidden" />
                إنشاء حساب مدرس
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Configurable Subscription Plans & Vodafone Cash Manual Payments */}
      <section id="pricing" className="py-16 lg:py-24 bg-white border-t border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-sm font-semibold text-teal-700">الباقات والاشتراكات</p>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900">
              الطلاب مجاناً 100% دائماً — والباقات المدفوعة للمدرسين فقط
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              كل حساب طالب يحصل تلقائياً على باقة <strong>FREE_STUDENT</strong> النشطة مجاناً للأبد دون أي دفع أو موافقة إدارية. الاشتراكات المدفوعة مخصصة للمدرسين والمؤسسات ويتم تفعيلها يدوياً بعد اعتماد الإدارة والتحقق من تحويل فودافون كاش.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {plans.map((plan) => {
              const isFree = Number(plan.priceEgp || 0) <= 0 || plan.id === 'FREE_STUDENT' || plan.id === 'free';
              const isHighlight = isFree;
              const features =
                plan.features && plan.features.length > 0
                  ? plan.features
                  : [`حد استخدام EDU AI اليومي: ${plan.aiDailyLimit || 20} طلب`];
              return (
                <div
                  key={plan.id}
                  className={`rounded-xl border p-5 flex flex-col justify-between space-y-5 ${
                    isHighlight ? 'border-emerald-600 bg-emerald-50/30' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-slate-900 leading-snug">{plan.name}</h3>
                      {isFree && (
                        <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                          مجانية
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">{plan.audience}</p>
                    <div className="pt-1 flex items-baseline gap-1.5">
                      <span className="text-3xl font-extrabold text-slate-900 tabular-nums">
                        {plan.priceEgp}
                      </span>
                      <span className="text-xs text-slate-500">
                        {isFree ? 'ج.م · متاحة دائماً' : `ج.م / ${plan.durationDays || 30} يوماً`}
                      </span>
                    </div>
                    <ul className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-700">
                      {features.map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className={`w-full py-2.5 rounded-lg text-xs font-bold transition-colors ${
                      isHighlight
                        ? 'bg-blue-700 text-white hover:bg-blue-800'
                        : isFree
                          ? 'bg-slate-900 text-white hover:bg-slate-800'
                          : 'border border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {isFree ? 'ابدأ مجاناً الآن' : 'سجّل واطلب التفعيل عبر فودافون كاش'}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center gap-3 text-xs text-slate-700">
            <Wallet className="w-5 h-5 text-red-600 shrink-0" />
            <span>
              <strong>طريقة الدفع المعتمدة:</strong> فودافون كاش (تحويل يدوي). لا يتم تفعيل أي اشتراك تلقائياً بمجرد رفع الإيصال؛ تتم المراجعة والموافقة يدوياً بواسطة إدارة المنصة بعد تسجيل الدخول في قسم <strong>الاشتراك</strong>.
            </span>
          </div>
        </div>
      </section>

      {/* Public Certificate Verification */}
      <section id="verify" className="py-16 bg-slate-50 border-t border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
          <div className="text-center space-y-2">
            <Award className="w-8 h-8 text-amber-600 mx-auto" />
            <h2 className="text-2xl font-extrabold text-slate-900">التحقق العام من شهادات EDU MIND EGY</h2>
            <p className="text-sm text-slate-600">
              أدخل رمز التحقق المطبوع على الشهادة أو أسفل رمز QR للتحقق من صحتها.
            </p>
          </div>
          <form onSubmit={handleVerifyCert} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                dir="ltr"
                value={certCode}
                onChange={(e) => setCertCode(e.target.value)}
                placeholder="EDU-EGY-XXXXXX"
                className="w-full pr-10 pl-4 py-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-left focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={verifying}
              className="px-6 py-3 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {verifying ? 'جاري الفحص...' : 'تحقق الآن'}
            </button>
          </form>

          {certResult && (
            <div
              className={`rounded-xl border p-5 text-sm ${
                certResult.found
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {certResult.found ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    شهادة صحيحة وصادرة من منصة EDU MIND EGY
                  </div>
                  <p>اسم الطالب: <strong>{certResult.studentName}</strong></p>
                  <p>عنوان الشهادة: <strong>{certResult.title}</strong></p>
                  {certResult.scoreLabel && <p>النتيجة: {certResult.scoreLabel}</p>}
                  <p className="text-xs text-emerald-800">تاريخ الإصدار: {certResult.issuedAt}</p>
                </div>
              ) : (
                <p>{certResult.error}</p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 bg-white border-t border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
          <h2 className="text-2xl font-extrabold text-slate-900 text-center">الأسئلة الشائعة</h2>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            {FAQS.map((item, idx) => (
              <div key={item.q} className="bg-white">
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-right text-sm font-bold text-slate-900 hover:bg-slate-50"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      openFaq === idx ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {openFaq === idx && (
                  <p className="px-5 pb-4 text-sm text-slate-600 leading-relaxed">{item.a}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-slate-900 text-slate-300 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-1">
            <p className="text-lg font-extrabold text-white">EDU MIND EGY</p>
            <p className="text-xs text-slate-400">
              تطوير وإشراف: Said Ahmed · منصة تعليمية مستقلة غير تابعة رسمياً لوزارة التربية والتعليم.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-400">
            <a href="#features" className="hover:text-white">المميزات</a>
            <a href="#pricing" className="hover:text-white">الباقات والاشتراك</a>
            <a href="#verify" className="hover:text-white">التحقق من الشهادة</a>
            <span>© {new Date().getFullYear()} EDU MIND EGY</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
