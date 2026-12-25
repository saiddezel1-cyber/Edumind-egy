import React, { useEffect, useState } from 'react';
import { X, KeyRound, ShieldCheck, Loader2, Lock, AlertTriangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { getFriendlyErrorMessage } from '../lib/firestoreErrors';

interface AdminPinModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthorized: (pinToken: string) => void;
}

interface PinStatus {
  configured: boolean;
  source: 'env_hash' | 'env_pin' | 'firestore' | 'unclaimed' | string;
  lockedOut: boolean;
  retryAfterSec: number;
}

export const AdminPinModal: React.FC<AdminPinModalProps> = ({ isOpen, onClose, onAuthorized }) => {
  const { firebaseUser, isAdmin, signInGoogle, logout } = useAuth();
  const { showToast } = useToast();

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [status, setStatus] = useState<PinStatus | null>(null);
  const [step, setStep] = useState<'pin' | 'setup' | 'auth'>('pin');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pinToken, setPinToken] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPin('');
      setConfirmPin('');
      setErrorMsg('');
      setRemainingAttempts(null);
      return;
    }
    let active = true;
    const loadStatus = async () => {
      setLoadingStatus(true);
      setErrorMsg('');
      try {
        const res = await fetch('/api/admin/pin-status');
        const data = (await res.json()) as PinStatus;
        if (!active) return;
        setStatus(data);
        if (pinToken) {
          setStep('auth');
        } else if (data.source === 'unclaimed' || !data.configured) {
          setStep('setup');
        } else {
          setStep('pin');
        }
      } catch {
        if (!active) return;
        setErrorMsg('تعذر الاتصال بخادم التحقق حالياً.');
        setStep('pin');
      } finally {
        if (active) setLoadingStatus(false);
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, [isOpen, pinToken]);

  useEffect(() => {
    if (!isOpen || step !== 'auth' || !pinToken) return;
    if (firebaseUser && isAdmin) {
      onAuthorized(pinToken);
    }
  }, [isOpen, step, pinToken, firebaseUser, isAdmin, onAuthorized]);

  if (!isOpen) return null;

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setErrorMsg('يرجى إدخال رمز الدخول الإداري.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.needsSetup) {
          setStep('setup');
          setErrorMsg('لم يتم إعداد رمز الدخول بعد. يمكنك تعيينه الآن.');
          return;
        }
        if (typeof data.remainingAttempts === 'number') {
          setRemainingAttempts(data.remainingAttempts);
        }
        if (data.lockedOut) {
          setStatus((prev) =>
            prev
              ? { ...prev, lockedOut: true, retryAfterSec: data.retryAfterSec || 900 }
              : { configured: true, source: 'env_hash', lockedOut: true, retryAfterSec: data.retryAfterSec || 900 }
          );
        }
        setErrorMsg(data.error || 'رمز الدخول غير صحيح.');
        return;
      }

      const token = String(data.pinToken || '');
      setPinToken(token);
      setPin('');
      setRemainingAttempts(null);

      if (firebaseUser && isAdmin) {
        showToast('تم التحقق من رمز الإدارة بنجاح.', 'success');
        onAuthorized(token);
      } else {
        setStep('auth');
      }
    } catch {
      setErrorMsg('حدث خطأ أثناء التحقق من الرمز.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (!/^[0-9]{4,12}$/.test(clean)) {
      setErrorMsg('يجب أن يتكون رمز الدخول من 4 إلى 12 رقماً فقط.');
      return;
    }
    if (clean !== confirmPin.trim()) {
      setErrorMsg('الرمزان غير متطابقين.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/setup-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: clean }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر إعداد رمز الدخول.');
        return;
      }
      const token = String(data.pinToken || '');
      setPinToken(token);
      setPin('');
      setConfirmPin('');
      showToast('تم تعيين رمز الإدارة وحفظه مشفراً بنجاح.', 'success');
      if (firebaseUser && isAdmin) {
        onAuthorized(token);
      } else {
        setStep('auth');
      }
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لإعداد الرمز.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminGoogleSignIn = async () => {
    setSubmitting(true);
    setErrorMsg('');
    try {
      await signInGoogle();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err, 'auth'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-4"
      dir="rtl"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xl">
        <div className="bg-slate-950 text-white px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center">
              <KeyRound className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">دخول الإدارة</h2>
              <p className="text-[11px] text-slate-400">EDU MIND EGY · Owner Control Gate</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {loadingStatus ? (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-slate-900" />
              جاري فحص حالة بوابة الإدارة...
            </div>
          ) : step === 'setup' ? (
            <form onSubmit={handleSetupPin} className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 leading-relaxed flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">إعداد رمز الإدارة لأول مرة</p>
                  <p className="mt-0.5 text-amber-900">
                    لم يتم ضبط <span dir="ltr" className="font-mono">ADMIN_PIN_HASH</span> على الخادم بعد. عيّن رمزاً رقمياً من 4 إلى 12 رقماً ليتم تشفيره فوراً باستخدام Scrypt.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">رمز الإدارة الجديد (أرقام فقط)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  autoFocus
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
                  placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-xl font-bold tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">تأكيد الرمز</label>
                <input
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
                  placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-xl font-bold tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                />
              </div>

              {errorMsg && (
                <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-slate-950 text-amber-400 text-sm font-bold hover:bg-slate-900 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                تعيين الرمز والمتابعة
              </button>
            </form>
          ) : step === 'pin' ? (
            <form onSubmit={handleVerifyPin} className="space-y-4">
              {status?.lockedOut ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 flex items-start gap-2.5">
                  <Lock className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">تم قفل المحاولات مؤقتاً</p>
                    <p className="text-xs mt-1">
                      لأسباب أمنية تم إيقاف التحقق مؤقتاً. يمكنك المحاولة مرة أخرى بعد{' '}
                      {Math.max(1, Math.ceil((status.retryAfterSec || 60) / 60))} دقيقة.
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-600 leading-relaxed">
                  أدخل رمز الأمان الإداري للمتابعة. يتم التحقق من الرمز على الخادم فقط ثم التحقق من حساب المالك المصرّح به.
                </p>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">رمز الدخول الإداري (PIN)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  autoFocus
                  disabled={status?.lockedOut || submitting}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
                  placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-2xl font-bold tracking-[0.45em] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600 disabled:bg-slate-100"
                />
              </div>

              {errorMsg && (
                <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-0.5">
                  <p>{errorMsg}</p>
                  {typeof remainingAttempts === 'number' && remainingAttempts > 0 && (
                    <p className="text-[11px] text-red-600">المحاولات المتبقية: {remainingAttempts}</p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || status?.lockedOut}
                className="w-full py-3 rounded-xl bg-slate-950 text-amber-400 text-sm font-bold hover:bg-slate-900 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                التحقق من الرمز
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">تم التحقق من رمز الأمان</p>
                  <p className="mt-0.5">الخطوة الأخيرة: تأكيد الهوية بحساب المالك المصرّح به (Admin Firebase Account).</p>
                </div>
              </div>

              {firebaseUser && !isAdmin ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900 space-y-3">
                  <p className="font-bold">الحساب الحالي غير مخوّل بصلاحيات الإدارة ({firebaseUser.email})</p>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-bold hover:bg-red-100"
                  >
                    تسجيل الخروج والتبديل لحساب المالك
                  </button>
                </div>
              ) : null}

              {errorMsg && (
                <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {errorMsg}
                </p>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleAdminGoogleSignIn}
                className="w-full py-3 rounded-xl bg-slate-950 text-white text-sm font-bold hover:bg-slate-800 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                الدخول بحساب Google للمالك
              </button>
            </div>
          )}

          <p className="text-[11px] text-slate-500 text-center border-t border-slate-100 pt-3">
            لا يتم حفظ رمز الدخول في المتصفح أو إظهاره في كود الواجهة.
          </p>
        </div>
      </div>
    </div>
  );
};
