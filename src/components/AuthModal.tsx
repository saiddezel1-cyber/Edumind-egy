import React, { useState } from 'react';
import {
  X,
  GraduationCap,
  BookOpen,
  ShieldCheck,
  Loader2,
  ArrowRight,
  MailCheck,
  RefreshCw,
  Camera,
} from 'lucide-react';
import { ref as storageRef, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { storage } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { getFriendlyErrorMessage } from '../lib/firestoreErrors';
import { EDUCATION_SYSTEMS, GRADES, TRACKS, GOVERNORATES, SUBJECTS } from '../lib/constants';

export const EmailVerificationBanner: React.FC = () => {
  const { firebaseUser, emailVerified, resendVerificationEmail, checkEmailVerified } = useAuth();
  const { showToast } = useToast();
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);

  if (!firebaseUser || emailVerified) return null;

  return (
    <div
      className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950"
      dir="rtl"
    >
      <div className="flex items-start gap-2.5">
        <MailCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-bold">يرجى تأكيد بريدك الإلكتروني ({firebaseUser.email})</p>
          <p className="text-xs text-amber-800 mt-0.5">
            أرسلنا لك رابط تفعيل إلى بريدك الإلكتروني. بعض الإجراءات المتقدمة تتطلب تأكيد البريد.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={sending}
          onClick={async () => {
            setSending(true);
            try {
              await resendVerificationEmail();
              showToast('تم إرسال رابط التفعيل مجدداً إلى بريدك.', 'success');
            } catch (err) {
              showToast(getFriendlyErrorMessage(err), 'error');
            } finally {
              setSending(false);
            }
          }}
          className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
        >
          {sending ? 'جاري الإرسال...' : 'إعادة الإرسال'}
        </button>
        <button
          type="button"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            try {
              const ok = await checkEmailVerified();
              showToast(
                ok ? 'تم تأكيد بريدك الإلكتروني بنجاح!' : 'لم يتم التأكيد بعد — افتح الرابط في بريدك ثم أعد المحاولة.',
                ok ? 'success' : 'info'
              );
            } finally {
              setChecking(false);
            }
          }}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          تحققت من بريدي
        </button>
      </div>
    </div>
  );
};

export const AuthModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { signInGoogle, signInEmail, registerEmail, resetPassword } = useAuth();
  const { showToast } = useToast();

  // Default to login; when registering, step 1 ALWAYS requires choosing Student or Teacher FIRST
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [selectedRole, setSelectedRole] = useState<'student' | 'teacher' | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleGoogle = async () => {
    if (mode === 'register' && !selectedRole) {
      showToast('اختر نوع الحساب (طالب أو مدرس) أولاً.', 'error');
      return;
    }
    setLoading(true);
    try {
      await signInGoogle(mode === 'register' && selectedRole ? selectedRole : undefined);
      showToast('تم تسجيل الدخول بنجاح!', 'success');
      onClose();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'login') {
        await signInEmail(email, password);
        showToast('تم تسجيل الدخول بنجاح!', 'success');
        onClose();
      } else if (mode === 'register') {
        if (!selectedRole) {
          showToast('اختر نوع الحساب أولاً.', 'error');
          setLoading(false);
          return;
        }
        if (name.trim().length < 2) {
          showToast('يرجى إدخال الاسم العربي الكامل.', 'error');
          setLoading(false);
          return;
        }
        await registerEmail(email, password, name, selectedRole);
        showToast('تم إنشاء الحساب! أرسلنا رابط تفعيل إلى بريدك الإلكتروني.', 'success');
        onClose();
      } else {
        await resetPassword(email);
        showToast('تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.', 'success');
        setMode('login');
      }
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const showRolePickerFirst = mode === 'register' && !selectedRole;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4" dir="rtl">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-5 animate-fade-in">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              {showRolePickerFirst
                ? 'أنت مين؟'
                : mode === 'register'
                  ? selectedRole === 'teacher'
                    ? 'إنشاء حساب مدرس'
                    : 'إنشاء حساب طالب'
                  : mode === 'login'
                    ? 'تسجيل الدخول'
                    : 'استعادة كلمة المرور'}
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">EDU MIND EGY · By Said Ahmed</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* STEP 1 FOR REGISTRATION: Role selection BEFORE any auth buttons */}
        {showRolePickerFirst ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              اختر نوع حسابك أولاً لتخصيص خطوات التسجيل وبوابتك التعليمية المناسبة داخل المنصة:
            </p>
            <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => setSelectedRole('student')}
                className="group flex items-center gap-4 p-4 rounded-2xl border-2 border-slate-200 bg-white hover:border-blue-600 hover:bg-blue-50/40 text-right transition-all"
              >
                <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-base font-extrabold text-slate-900">أنا طالب</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    ثانوية عامة أو بكالوريا مصرية · مجموعات، امتحانات، EDU AI، ألعاب ومهام XP
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedRole('teacher')}
                className="group flex items-center gap-4 p-4 rounded-2xl border-2 border-slate-200 bg-white hover:border-teal-600 hover:bg-teal-50/40 text-right transition-all"
              >
                <div className="w-12 h-12 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-base font-extrabold text-slate-900">أنا مدرس</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    إدارة مجموعات، رفع PDF، بناء امتحانات ذكية وتصحيح مقالي (يتطلب اعتماد الإدارة)
                  </p>
                </div>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-1">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
              صلاحيات الإدارة محمية ولا يمكن اختيارها عند التسجيل العام.
            </p>
          </div>
        ) : (
          <>
            {mode === 'register' && selectedRole && (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-blue-50 border border-blue-100 text-xs">
                <span className="font-bold text-blue-900">
                  نوع الحساب المختار: {selectedRole === 'teacher' ? 'مدرس (يتطلب موافقة الإدارة)' : 'طالب'}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedRole(null)}
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                >
                  <ArrowRight className="w-3 h-3" />
                  تغيير
                </button>
              </div>
            )}

            {mode !== 'reset' && (
              <>
                <button
                  type="button"
                  onClick={handleGoogle}
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold text-sm hover:bg-slate-50 transition-colors disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <svg className="w-4 h-4" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M23.7 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.6c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.7z" />
                      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.3 7.3 24 12 24z" />
                      <path fill="#FBBC05" d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.2 0 10.1 0 12s.4 3.8 1.2 5.4l4-3.1z" />
                      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C17.9 1.2 15.2 0 12 0 7.3 0 3.2 2.7 1.2 6.6l4 3.1c1-2.9 3.6-4.9 6.8-4.9z" />
                    </svg>
                  )}
                  المتابعة بحساب Google
                </button>

                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span>أو بالبريد الإلكتروني</span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الاسم العربي الكامل</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثال: أحمد محمد علي"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">البريد الإلكتروني</label>
                <input
                  type="email"
                  required
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-left focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {mode !== 'reset' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">كلمة المرور</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-left focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors disabled:opacity-60"
              >
                {loading
                  ? 'جاري التنفيذ...'
                  : mode === 'login'
                    ? 'دخول إلى المنصة'
                    : mode === 'register'
                      ? 'إنشاء الحساب بالبريد الإلكتروني'
                      : 'إرسال رابط الاستعادة'}
              </button>
            </form>
          </>
        )}

        <div className="flex items-center justify-between text-xs text-slate-600 pt-2 border-t border-slate-100">
          {mode === 'login' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectedRole(null);
                  setMode('register');
                }}
                className="font-semibold text-blue-700 hover:underline"
              >
                ليس لديك حساب؟ سجّل الآن
              </button>
              <button type="button" onClick={() => setMode('reset')} className="text-slate-500 hover:underline">
                نسيت كلمة المرور؟
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelectedRole(null);
                setMode('login');
              }}
              className="font-semibold text-blue-700 hover:underline"
            >
              العودة لتسجيل الدخول
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const OnboardingScreen: React.FC = () => {
  const { firebaseUser, completeOnboarding, logout } = useAuth();
  const { showToast } = useToast();
  const pendingName = (typeof window !== 'undefined' && sessionStorage.getItem('edumind_pending_name')) || '';
  const pendingRole = (typeof window !== 'undefined' && sessionStorage.getItem('edumind_pending_role')) as 'student' | 'teacher' | null;

  const [role, setRole] = useState<'student' | 'teacher'>(pendingRole === 'teacher' ? 'teacher' : 'student');
  const [displayName, setDisplayName] = useState(pendingName || firebaseUser?.displayName || '');
  const [system, setSystem] = useState<string>(EDUCATION_SYSTEMS[0]);
  const [grade, setGrade] = useState<string>(GRADES[2]);
  const [track, setTrack] = useState<string>(TRACKS[0]);
  const [governorate, setGovernorate] = useState<string>(GOVERNORATES[0]);
  const [age, setAge] = useState<string>('17');
  const [phone, setPhone] = useState<string>('');
  const [bio, setBio] = useState<string>('');
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>(['الفيزياء']);
  const [expYears, setExpYears] = useState<string>('3');
  const [photoURL, setPhotoURL] = useState<string>(firebaseUser?.photoURL || '');
  const [photoStoragePath, setPhotoStoragePath] = useState<string>('');
  const [photoProgress, setPhotoProgress] = useState<number>(0);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);

  const toggleSubj = (s: string) => {
    setSelectedSubjects((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s].slice(0, 10)
    );
  };

  const handlePhotoUpload = async (file: File | null) => {
    if (!file || !firebaseUser) return;
    if (!file.type.startsWith('image/')) {
      showToast('يرجى اختيار ملف صورة صالح (JPG / PNG / WebP).', 'error');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      showToast('الحد الأقصى لحجم الصورة الشخصية هو 3 ميجابايت.', 'error');
      return;
    }
    setUploadingPhoto(true);
    setPhotoProgress(0);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
      const path = `profilePhotos/${firebaseUser.uid}/${Date.now()}_${safeName}`;
      const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type });
      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (snap) => setPhotoProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
          reject,
          () => resolve()
        );
      });
      const url = await getDownloadURL(task.snapshot.ref);
      setPhotoURL(url);
      setPhotoStoragePath(path);
      showToast('تم رفع الصورة الشخصية بنجاح.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'auth'), 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2) {
      showToast('يرجى إدخال الاسم العربي الكامل.', 'error');
      return;
    }
    setSaving(true);
    try {
      await completeOnboarding({
        displayName,
        role,
        system: role === 'student' ? system : '',
        grade: role === 'student' ? grade : '',
        track: role === 'student' ? track : '',
        governorate,
        phone,
        bio,
        age: role === 'student' ? Number(age) || undefined : undefined,
        subjects: selectedSubjects,
        experienceYears: role === 'teacher' ? Number(expYears) || 0 : undefined,
        photoURL: photoURL || undefined,
        photoStoragePath: photoStoragePath || undefined,
      });
      showToast(
        role === 'teacher'
          ? 'تم إنشاء حساب المدرس بنجاح وهو الآن بانتظار موافقة الإدارة لتفعيل صلاحيات المدرس.'
          : 'أهلاً بك في EDU MIND EGY! تم تجهيز حسابك بنجاح.',
        'success'
      );
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">أكمل ملفك التعليمي</h1>
            <p className="text-sm text-slate-600 mt-1">
              نخصص لك المناهج والمساعد الذكي EDU AI والألعاب التعليمية حسب بياناتك الحقيقية.
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
          >
            تبديل الحساب
          </button>
        </div>

        <EmailVerificationBanner />

        <form onSubmit={handleSave} className="space-y-5">
          {pendingRole ? (
            <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50 text-sm font-bold text-blue-900 flex items-center justify-between">
              <span>نوع الحساب: {role === 'teacher' ? 'مدرس (قيد مراجعة الإدارة)' : 'طالب'}</span>
              <button
                type="button"
                onClick={() => setRole(role === 'teacher' ? 'student' : 'teacher')}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                تعديل الاختيار
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setRole('student')}
                className={`flex items-center justify-center gap-2.5 p-3.5 rounded-xl border text-sm font-bold transition-colors ${
                  role === 'student'
                    ? 'border-blue-700 bg-blue-50 text-blue-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <GraduationCap className="w-5 h-5" />
                أنا طالب
              </button>
              <button
                type="button"
                onClick={() => setRole('teacher')}
                className={`flex items-center justify-center gap-2.5 p-3.5 rounded-xl border text-sm font-bold transition-colors ${
                  role === 'teacher'
                    ? 'border-blue-700 bg-blue-50 text-blue-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <BookOpen className="w-5 h-5" />
                أنا مدرس
              </button>
            </div>
          )}

          <div className="flex items-center gap-4 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
            {photoURL ? (
              <img
                src={photoURL}
                alt={displayName || 'صورة المستخدم'}
                className="w-16 h-16 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center text-xl font-extrabold shrink-0">
                {(displayName || 'E').charAt(0)}
              </div>
            )}
            <div className="space-y-1.5 flex-1 min-w-0">
              <p className="text-xs font-bold text-slate-800">صورة الملف الشخصي (اختياري)</p>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                {uploadingPhoto ? `جاري الرفع (${photoProgress}%)` : 'رفع صورة شخصية'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingPhoto}
                  onChange={(e) => void handlePhotoUpload(e.target.files?.[0] || null)}
                />
              </label>
              <p className="text-[11px] text-slate-500">JPG / PNG / WebP · بحد أقصى 3 ميجابايت</p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">الاسم العربي الكامل *</label>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">المحافظة</label>
              <select
                value={governorate}
                onChange={(e) => setGovernorate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:border-blue-600"
              >
                {GOVERNORATES.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>
          </div>

          {role === 'student' ? (
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">النظام التعليمي</label>
                <select value={system} onChange={(e) => setSystem(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الصف الدراسي</label>
                <select value={grade} onChange={(e) => setGrade(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الشعبة / المسار</label>
                <select value={track} onChange={(e) => setTrack(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {TRACKS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">سنوات الخبرة</label>
                <input type="number" min={0} max={60} value={expYears} onChange={(e) => setExpYears(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رقم الهاتف (اختياري — خاص)</label>
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              {role === 'student' ? 'المواد الدراسية التي تدرسها' : 'المواد التي تدرسها'}
            </label>
            <div className="flex flex-wrap gap-2">
              {SUBJECTS.map((s) => {
                const active = selectedSubjects.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleSubj(s)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-700 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          </div>

          {role === 'student' && (
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">السن</label>
                <input type="number" min={10} max={80} value={age} onChange={(e) => setAge(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رقم الهاتف (اختياري — خاص)</label>
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
              </div>
            </div>
          )}

          {role === 'teacher' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">نبذة تعريفية عنك</label>
              <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="مثال: مدرس فيزياء للمرحلة الثانوية العامة..." className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
            </div>
          )}

          <button type="submit" disabled={saving} className="w-full py-3 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 transition-colors disabled:opacity-60">
            {saving ? 'جاري حفظ الملف بشكل آمن...' : 'حفظ البيانات والدخول إلى المنصة'}
          </button>
        </form>
      </div>
    </div>
  );
};
