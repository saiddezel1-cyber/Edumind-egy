import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import {
  Wallet,
  Check,
  Copy,
  Upload,
  Loader2,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Ban,
} from 'lucide-react';
import { db, storage } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { getFriendlyErrorMessage } from '../lib/firestoreErrors';
import {
  DEFAULT_PLANS,
  formatArDate,
  isTeacherSubscriptionActive,
  isTeacherSubscriptionExpired,
} from '../lib/constants';
import { PaymentRequestDoc, PaymentSettingsDoc, PlanId, SubscriptionPlanDoc } from '../types';

export const SubscriptionPanel: React.FC = () => {
  const { firebaseUser, profile } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const teacherDefaults = DEFAULT_PLANS.filter(
    (p) => p.id === 'teacher_pro' || p.id === 'institution'
  ).map((p) => ({ ...p, active: true }));
  const [plans, setPlans] = useState<SubscriptionPlanDoc[]>(teacherDefaults);
  const [settings, setSettings] = useState<PaymentSettingsDoc | null>(null);
  const [requests, setRequests] = useState<PaymentRequestDoc[]>([]);

  const [selectedPlanId, setSelectedPlanId] = useState<PlanId | null>(null);
  const [senderPhone, setSenderPhone] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');
  const [receiptStoragePath, setReceiptStoragePath] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptError, setReceiptError] = useState('');
  const [lastReceiptFile, setLastReceiptFile] = useState<File | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!firebaseUser || profile?.role === 'student') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [plansRes, setRes, reqRes] = await Promise.allSettled([
        getDocs(collection(db, 'subscriptions')),
        getDoc(doc(db, 'paymentSettings', 'vodafoneCash')),
        getDocs(
          query(collection(db, 'paymentRequests'), where('userId', '==', firebaseUser.uid), limit(25))
        ),
      ]);

      if (plansRes.status === 'fulfilled' && !plansRes.value.empty) {
        const list = plansRes.value.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as SubscriptionPlanDoc)
          .filter(
            (p) =>
              p.active !== false && (p.id === 'teacher_pro' || p.id === 'institution')
          )
          .sort((a, b) => Number(a.priceEgp || 0) - Number(b.priceEgp || 0));
        if (list.length > 0) setPlans(list);
      }

      if (setRes.status === 'fulfilled' && setRes.value.exists()) {
        setSettings(setRes.value.data() as PaymentSettingsDoc);
      } else {
        setSettings(null);
      }

      if (reqRes.status === 'fulfilled') {
        const list = reqRes.value.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as PaymentRequestDoc)
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() || 0;
            const tb = b.createdAt?.toMillis?.() || 0;
            return tb - ta;
          });
        setRequests(list);
      }
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'payment'), 'error');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, profile?.role, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) || null;
  const currentPlan = plans.find((p) => p.id === profile?.plan);
  const subActive = isTeacherSubscriptionActive(profile);
  const subExpired = isTeacherSubscriptionExpired(profile);
  const walletReady = Boolean(settings && settings.enabled && settings.recipientNumber.trim());

  const maxReceiptMb = Math.min(10, Math.max(1, Number(settings?.maxReceiptSizeMb || 5)));

  const handleUploadReceipt = async (file: File | null) => {
    if (!file || !firebaseUser) return;
    setReceiptError('');
    setLastReceiptFile(file);
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(file.type.toLowerCase())) {
      setReceiptError('يُسمح فقط بصور الإيصالات بصيغة JPG أو PNG أو WebP.');
      showToast('يرجى رفع صورة واضحة لإيصال التحويل (JPG / PNG / WebP).', 'error');
      return;
    }
    if (file.size <= 0 || file.size > maxReceiptMb * 1024 * 1024) {
      setReceiptError(`الحد الأقصى لحجم صورة الإيصال هو ${maxReceiptMb} ميجابايت.`);
      showToast(`الحد الأقصى لحجم صورة الإيصال هو ${maxReceiptMb} ميجابايت.`, 'error');
      return;
    }
    setUploadingReceipt(true);
    setUploadProgress(0);
    try {
      const localPreview = URL.createObjectURL(file);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
      const path = `paymentReceipts/${firebaseUser.uid}/${Date.now()}_${safeName}`;
      const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type });
      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (s) => setUploadProgress(Math.round((s.bytesTransferred / Math.max(1, s.totalBytes)) * 100)),
          reject,
          () => resolve()
        );
      });
      // Storage path is verified server-side; no public download URL is stored on the request document.
      setReceiptPreviewUrl(localPreview);
      setReceiptStoragePath(path);
      setReceiptFileName(file.name);
      setReceiptError('');
      showToast('تم رفع صورة الإيصال بنجاح وجاهزة للتحقق على الخادم.', 'success');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'payment');
      setReceiptError(msg || 'تعذر رفع صورة الإيصال. يمكنك إعادة المحاولة.');
      showToast(msg, 'error');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || !selectedPlan) return;
    if (profile.role === 'student') {
      showToast('حسابات الطلاب مجانية بالكامل ولا تتطلب أي دفع.', 'info');
      return;
    }
    if (selectedPlan.id !== 'teacher_pro' && selectedPlan.id !== 'institution') {
      showToast('اختر باقة مدرسين صالحة.', 'error');
      return;
    }
    if (!walletReady) {
      showToast('لم يتم تفعيل رقم محفظة فودافون كاش من الإدارة بعد.', 'error');
      return;
    }
    const cleanPhone = senderPhone.trim();
    const cleanRef = transactionRef.trim();
    if (cleanPhone.length < 10) {
      showToast('أدخل رقم الهاتف الذي قمت بالتحويل منه بشكل صحيح.', 'error');
      return;
    }
    if (cleanRef.length < 4) {
      showToast('أدخل الرقم المرجعي أو رقم العملية من رسالة فودافون كاش.', 'error');
      return;
    }
    if (!receiptStoragePath) {
      setReceiptError('إرفاق صورة إثبات التحويل (Screenshot) إلزامي قبل إرسال الطلب.');
      showToast('يرجى رفع صورة إيصال التحويل أولاً (إلزامي).', 'error');
      return;
    }

    setSubmitting(true);
    try {
      // Strictly fail-closed server-authoritative request: verifies real Storage object exists, MIME & size!
      const token = await firebaseUser.getIdToken();
      const res = await fetch('/api/payments/vodafone/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          planId: selectedPlan.id,
          senderPhone: cleanPhone,
          transactionRef: cleanRef,
          receiptStoragePath,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            'تعذر تسجيل طلب الدفع عبر الخادم الآمن. يرجى التأكد من تفعيل صلاحيات الخادم وإعادة المحاولة.'
        );
      }

      showToast('تم التحقق من رفع الإيصال وإرسال طلبك بنجاح! ستراجع الإدارة التحويل يدوياً.', 'success');
      setSelectedPlanId(null);
      setSenderPhone('');
      setTransactionRef('');
      setReceiptPreviewUrl('');
      setReceiptStoragePath('');
      setReceiptFileName('');
      setReceiptError('');
      setLastReceiptFile(null);
      await loadData();
    } catch (err: any) {
      showToast(err?.message || getFriendlyErrorMessage(err, 'payment'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRequest = async (reqId: string) => {
    try {
      await updateDoc(doc(db, 'paymentRequests', reqId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      showToast('تم إلغاء طلب الدفع.', 'info');
      await loadData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'payment'), 'error');
    }
  };

  const copyWallet = () => {
    if (!settings?.recipientNumber) return;
    navigator.clipboard?.writeText(settings.recipientNumber).then(
      () => showToast('تم نسخ رقم فودافون كاش.', 'success'),
      () => showToast(`الرقم: ${settings.recipientNumber}`, 'info')
    );
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
        جاري تحميل بيانات الاشتراك...
      </div>
    );
  }

  if (profile?.role === 'student') {
    return (
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center space-y-2" dir="rtl">
        <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-lg font-extrabold text-emerald-950">حساب الطالب مجاني 100% للأبد</h2>
        <p className="text-sm text-emerald-900">
          باقتك الدائمة هي <strong>FREE_STUDENT</strong>. لا توجد أي رسوم أو اشتراكات أو تجديد على الطلاب.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {/* Current Teacher Subscription Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-slate-500">حالة اشتراك المدرس</p>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-extrabold text-slate-900">
              {currentPlan?.name || 'غير مفعّل باشتراك مدرسين'}
            </h2>
            <span
              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                subActive
                  ? 'bg-emerald-100 text-emerald-800'
                  : subExpired
                    ? 'bg-amber-100 text-amber-800'
                    : profile?.subscriptionStatus === 'revoked'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-slate-100 text-slate-700'
              }`}
            >
              {subActive
                ? 'نشط'
                : subExpired
                  ? 'منتهي'
                  : profile?.subscriptionStatus === 'revoked'
                    ? 'ملغى من الإدارة'
                    : 'يتطلب التفعيل'}
            </span>
          </div>
          {profile?.subscriptionExpiresAt && (profile?.plan === 'teacher_pro' || profile?.plan === 'institution') && (
            <p className="text-xs text-slate-600">
              {subExpired ? 'انتهى في:' : 'تاريخ الانتهاء:'} <strong>{formatArDate(profile.subscriptionExpiresAt)}</strong>
            </p>
          )}
        </div>
        <div className="rounded-xl bg-blue-50 border border-blue-100 px-4 py-2.5 text-xs text-blue-950 max-w-sm">
          الاشتراكات المدفوعة مخصصة للمدرسين والمؤسسات فقط لتفعيل أدوات إنشاء المجموعات ونشر الامتحانات. حسابات الطلاب مجانية تماماً للأبد ولا تتأثر بانتهاء اشتراك المدرس.
        </div>
      </div>

      {/* Plans grid */}
      <div className="space-y-3">
        <h3 className="text-base font-extrabold text-slate-900">باقات المدرسين والمؤسسات</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          {plans.map((plan) => {
            const isFree = Number(plan.priceEgp || 0) <= 0;
            const isCurrent = profile?.plan === plan.id;
            const isSelected = selectedPlanId === plan.id;
            const features =
              plan.features && plan.features.length > 0
                ? plan.features
                : [`حد EDU AI اليومي: ${plan.aiDailyLimit || 20} طلب`];
            return (
              <div
                key={plan.id}
                className={`rounded-xl border p-4 bg-white flex flex-col justify-between gap-4 transition-colors ${
                  isSelected ? 'border-red-600 ring-2 ring-red-600/15' : 'border-slate-200'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-extrabold text-slate-900">{plan.name}</h4>
                    {isCurrent && (
                      <span className="text-[10px] font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full shrink-0">
                        باقتك
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">{plan.audience}</p>
                  <div className="flex items-baseline gap-1">
                    <span className="text-2xl font-extrabold text-slate-900 tabular-nums">{plan.priceEgp}</span>
                    <span className="text-xs text-slate-500">
                      {isFree ? 'ج.م' : `ج.م / ${plan.durationDays || 30} يوم`}
                    </span>
                  </div>
                  <ul className="space-y-1.5 pt-2 border-t border-slate-100 text-xs text-slate-700">
                    {features.map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <Check className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {!isFree ? (
                  <button
                    type="button"
                    onClick={() => setSelectedPlanId(plan.id as PlanId)}
                    className={`w-full py-2 rounded-lg text-xs font-bold transition-colors ${
                      isSelected
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {isCurrent ? 'تجديد عبر فودافون كاش' : 'اختر وادفع بفودافون كاش'}
                  </button>
                ) : (
                  <span className="text-center text-xs font-semibold text-emerald-700 py-2">
                    متاحة تلقائياً للجميع
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Vodafone Cash Payment Form */}
      {selectedPlan && (
        <div className="bg-white border-2 border-red-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
                <Wallet className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  طلب تفعيل: {selectedPlan.name} ({selectedPlan.priceEgp} ج.م)
                </h3>
                <p className="text-xs text-slate-500">
                  المدة: {selectedPlan.durationDays || 30} يوماً · مراجعة يدوية بواسطة الإدارة
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPlanId(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              إلغاء الاختيار
            </button>
          </div>

          {!walletReady ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-2.5 text-sm text-amber-950">
              <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">الدفع عبر فودافون كاش غير مُعدّ بعد</p>
                <p className="text-xs mt-1 text-amber-900">
                  لم يقم مالك المنصة بإدخال رقم محفظة فودافون كاش من لوحة الإدارة حتى الآن. يرجى التواصل مع الإدارة أو المحاولة لاحقاً.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-red-100 bg-red-50/60 p-4 space-y-2.5 text-sm">
                <p className="font-bold text-red-950">بيانات التحويل:</p>
                <div className="flex flex-wrap items-center gap-3">
                  <code dir="ltr" className="px-3.5 py-2 rounded-lg bg-white border border-red-200 font-mono text-lg font-extrabold text-slate-900">
                    {settings!.recipientNumber}
                  </code>
                  <button
                    type="button"
                    onClick={copyWallet}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    نسخ الرقم
                  </button>
                  {settings?.accountHolderName && (
                    <span className="text-xs font-semibold text-slate-700">
                      باسم: <strong>{settings.accountHolderName}</strong>
                    </span>
                  )}
                </div>
                {settings?.instructions && (
                  <p className="text-xs text-red-900 leading-relaxed whitespace-pre-wrap">
                    {settings.instructions}
                  </p>
                )}
              </div>

              <form onSubmit={handleSubmitRequest} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      الرقم المحوّل منه (فودافون كاش) *
                    </label>
                    <input
                      required
                      type="tel"
                      dir="ltr"
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      placeholder="010xxxxxxxx"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-left focus:outline-none focus:border-red-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      الرقم المرجعي للعملية *
                    </label>
                    <input
                      required
                      dir="ltr"
                      value={transactionRef}
                      onChange={(e) => setTransactionRef(e.target.value)}
                      placeholder="مثال: 1234567890"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-left focus:outline-none focus:border-red-600"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    صورة إيصال التحويل / Screenshot (إلزامي · JPG/PNG/WebP · حتى {maxReceiptMb}MB) *
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer">
                      {uploadingReceipt ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                      {uploadingReceipt ? `جاري الرفع (${uploadProgress}%)` : receiptStoragePath ? 'تغيير صورة الإيصال' : 'رفع صورة الإيصال (إلزامي)'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={uploadingReceipt}
                        onChange={(e) => void handleUploadReceipt(e.target.files?.[0] || null)}
                      />
                    </label>
                    {receiptStoragePath && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        تم الرفع: {receiptFileName || 'إيصال مرفق'}
                      </span>
                    )}
                    {receiptError && lastReceiptFile && !uploadingReceipt && (
                      <button
                        type="button"
                        onClick={() => void handleUploadReceipt(lastReceiptFile)}
                        className="text-xs font-bold text-red-700 underline hover:text-red-900"
                      >
                        إعادة المحاولة
                      </button>
                    )}
                  </div>
                  {uploadingReceipt && (
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden max-w-xs">
                      <div
                        className="h-full bg-red-600 transition-all duration-200"
                        style={{ width: `${Math.max(5, uploadProgress)}%` }}
                      />
                    </div>
                  )}
                  {receiptError && (
                    <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {receiptError}
                    </p>
                  )}
                  {receiptPreviewUrl && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 inline-block">
                      <img
                        src={receiptPreviewUrl}
                        alt="معاينة إيصال فودافون كاش"
                        className="max-h-48 rounded-lg object-contain"
                      />
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-500">
                  ملاحظة أمنية: رفع الإيصال لا يفعّل الاشتراك تلقائياً. يتحقق الخادم من وجود الصورة ونوعها وحجمها، وتتم مراجعة كل طلب يدوياً من إدارة المنصة.
                </p>

                <button
                  type="submit"
                  disabled={submitting || uploadingReceipt || !receiptStoragePath}
                  className="px-6 py-2.5 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-2"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  إرسال طلب التحويل للمراجعة
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* User payment history */}
      <div className="space-y-3">
        <h3 className="text-base font-extrabold text-slate-900">سجل طلبات الدفع الخاصة بي</h3>
        {requests.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-xl p-6 text-center text-sm text-slate-500">
            لا توجد طلبات دفع سابقة حتى الآن.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
            {requests.map((r) => (
              <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-slate-900">{r.planName}</p>
                    <span className="text-xs font-extrabold text-slate-700 tabular-nums">{r.amountEgp} ج.م</span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        r.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : r.status === 'rejected'
                            ? 'bg-red-100 text-red-800'
                            : r.status === 'cancelled'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {r.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                      {r.status === 'rejected' && <XCircle className="w-3 h-3" />}
                      {r.status === 'pending' && <Clock className="w-3 h-3" />}
                      {r.status === 'cancelled' && <Ban className="w-3 h-3" />}
                      {r.status === 'approved'
                        ? 'تم التفعيل'
                        : r.status === 'rejected'
                          ? 'مرفوض'
                          : r.status === 'cancelled'
                            ? 'ملغى'
                            : 'قيد المراجعة'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    من: <span dir="ltr">{r.senderPhone}</span> · المرجع: <span dir="ltr" className="font-mono">{r.transactionRef}</span> · {formatArDate(r.createdAt)}
                  </p>
                  {r.adminNote && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1 mt-1">
                      ملاحظة الإدارة: {r.adminNote}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {r.receiptStoragePath ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      تم إرفاق الإيصال
                    </span>
                  ) : null}
                  {r.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelRequest(r.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      إلغاء الطلب
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
