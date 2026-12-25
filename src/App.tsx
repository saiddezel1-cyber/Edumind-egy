import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  BookOpenCheck,
  Award,
  Sparkles,
  Gamepad2,
  Trophy,
  FileText,
  Bell,
  Settings,
  ClipboardList,
  LogOut,
  Menu,
  X,
  Gift,
  Activity,
  ShieldCheck,
  Loader2,
  GraduationCap,
  MoreHorizontal,
  Wallet,
  History,
} from 'lucide-react';
import { useAuth } from './context/AuthContext';
import { LandingPage } from './components/LandingPage';
import { AuthModal, OnboardingScreen, EmailVerificationBanner } from './components/AuthModal';
import { AdminPinModal } from './components/AdminPinModal';
import { StudentPortal, StudentTab } from './components/StudentPortal';
import { TeacherWorkspace, TeacherTab } from './components/TeacherWorkspace';
import { AdminPortal, AdminTab } from './components/AdminPortal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

type PortalView = 'student' | 'teacher' | 'admin';

interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const STUDENT_NAV: NavItem<StudentTab>[] = [
  { id: 'overview', label: 'الرئيسية', icon: LayoutDashboard },
  { id: 'groups', label: 'مجموعاتي', icon: Users },
  { id: 'exams', label: 'امتحاناتي', icon: BookOpenCheck },
  { id: 'results', label: 'نتائجي', icon: Activity },
  { id: 'ai', label: 'EDU AI', icon: Sparkles },
  { id: 'games', label: 'EDU GAMES', icon: Gamepad2 },
  { id: 'missions', label: 'مهامي وXP', icon: Award },
  { id: 'competitions', label: 'المسابقات', icon: Trophy },
  { id: 'certificates', label: 'شهاداتي', icon: ShieldCheck },
  { id: 'library', label: 'مكتبتي', icon: FileText },
  { id: 'notifications', label: 'الإشعارات', icon: Bell },
  { id: 'settings', label: 'حسابي', icon: Settings },
];

const TEACHER_NAV: NavItem<TeacherTab>[] = [
  { id: 'overview', label: 'نظرة عامة', icon: LayoutDashboard },
  { id: 'groups', label: 'المجموعات والبث', icon: Users },
  { id: 'exams', label: 'بناء الامتحانات', icon: BookOpenCheck },
  { id: 'grading', label: 'التصحيح الذكي', icon: ClipboardList },
  { id: 'library', label: 'مكتبة PDF', icon: FileText },
  { id: 'ai', label: 'EDU AI', icon: Sparkles },
  { id: 'subscription', label: 'الاشتراك', icon: Wallet },
  { id: 'settings', label: 'الإعدادات', icon: Settings },
];

const ADMIN_NAV: NavItem<AdminTab>[] = [
  { id: 'overview', label: 'نظرة عامة', icon: LayoutDashboard },
  { id: 'users', label: 'المستخدمون', icon: Users },
  { id: 'vodafone_requests', label: 'طلبات فودافون كاش', icon: Wallet },
  { id: 'payment_settings', label: 'إعدادات الدفع والباقات', icon: Gift },
  { id: 'competitions', label: 'المسابقات', icon: Trophy },
  { id: 'questions', label: 'بنك الأسئلة', icon: Gamepad2 },
  { id: 'audit_logs', label: 'سجل التدقيق', icon: History },
  { id: 'ai_logs', label: 'سجل الذكاء الاصطناعي', icon: Activity },
];

export default function App() {
  const { firebaseUser, profile, authReady, needsOnboarding, isAdmin, emailVerified, logout } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [adminPinModalOpen, setAdminPinModalOpen] = useState(false);
  // Kept strictly in React memory — NEVER persisted to localStorage
  const [adminPinToken, setAdminPinToken] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

  const [portalView, setPortalView] = useState<PortalView>('student');
  const [studentTab, setStudentTab] = useState<StudentTab>('overview');
  const [teacherTab, setTeacherTab] = useState<TeacherTab>('overview');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      if (!isAdmin || !adminPinToken) {
        setAdminPinModalOpen(true);
      }
    }
  }, [isAdmin, adminPinToken]);

  useEffect(() => {
    if (!profile) return;
    if (isAdmin) {
      setPortalView('admin');
    } else if (profile.role === 'teacher') {
      setPortalView('teacher');
    } else {
      setPortalView('student');
    }
  }, [profile?.uid, profile?.role, isAdmin]);

  const handleOpenAdminGate = () => {
    if (isAdmin && adminPinToken) {
      setPortalView('admin');
      return;
    }
    setAdminPinModalOpen(true);
  };

  const handleAdminPinAuthorized = (token: string) => {
    setAdminPinToken(token);
    setAdminPinModalOpen(false);
    setPortalView('admin');
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
      try {
        window.history.replaceState({}, '', '/admin');
      } catch {
        // ignore history error
      }
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3" dir="rtl">
        <div className="w-10 h-10 rounded-xl bg-blue-700 text-white flex items-center justify-center">
          <GraduationCap className="w-5 h-5" />
        </div>
        <div className="flex items-center gap-2 text-sm text-slate-600 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          جارٍ تهيئة EDU MIND EGY...
        </div>
      </div>
    );
  }

  // Unauthenticated public view
  if (!firebaseUser) {
    return (
      <>
        <LandingPage
          onOpenAuth={() => setAuthModalOpen(true)}
          onOpenAdminGate={handleOpenAdminGate}
        />
        <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
        <AdminPinModal
          isOpen={adminPinModalOpen}
          onClose={() => setAdminPinModalOpen(false)}
          onAuthorized={handleAdminPinAuthorized}
        />
        <OfflineIndicator />
      </>
    );
  }

  // First-time onboarding
  if (needsOnboarding || !profile) {
    return (
      <>
        <OnboardingScreen />
        <OfflineIndicator />
      </>
    );
  }

  // Suspended account safeguard
  if (profile.status === 'suspended' && !isAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-6 text-center space-y-4">
          <h1 className="text-xl font-bold text-slate-900">الحساب معلّق مؤقتاً</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            تم تعليق هذا الحساب من قبل إدارة منصة EDU MIND EGY. يرجى التواصل مع الإدارة للمراجعة.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" />
            تسجيل الخروج
          </button>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  const activeNav =
    portalView === 'admin' ? ADMIN_NAV : portalView === 'teacher' ? TEACHER_NAV : STUDENT_NAV;
  const activeTabId =
    portalView === 'admin' ? adminTab : portalView === 'teacher' ? teacherTab : studentTab;

  const selectNav = (id: string) => {
    if (portalView === 'admin') setAdminTab(id as AdminTab);
    else if (portalView === 'teacher') setTeacherTab(id as TeacherTab);
    else setStudentTab(id as StudentTab);
    setMobileMenuOpen(false);
  };

  const roleLabel =
    portalView === 'admin' ? 'بوابة الإدارة' : portalView === 'teacher' ? 'بوابة المدرس' : 'بوابة الطالب';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-l border-slate-200">
      <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-slate-900 truncate whitespace-nowrap">EDU MIND EGY</p>
            <p className="text-[11px] text-slate-500 truncate whitespace-nowrap">By Said Ahmed</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900"
          aria-label="إغلاق القائمة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {isAdmin && (
        <div className="px-3 pt-3">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 text-[11px] font-semibold">
            {([
              { id: 'admin', label: 'إدارة' },
              { id: 'teacher', label: 'مدرس' },
              { id: 'student', label: 'طالب' },
            ] as const).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPortalView(p.id);
                  setMobileMenuOpen(false);
                }}
                className={`py-1.5 rounded-md transition-colors whitespace-nowrap ${
                  portalView === p.id
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {activeNav.map((item) => {
          const Icon = item.icon;
          const isActive = activeTabId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectNav(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-2.5">
        <div className="px-2 flex items-center gap-2.5">
          {profile.photoURL ? (
            <img
              src={profile.photoURL}
              alt={profile.displayName}
              className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center text-sm font-bold shrink-0">
              {profile.displayName.charAt(0)}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">{profile.displayName}</p>
            <p className="text-xs text-slate-500 truncate">
              {roleLabel}
              {profile.role === 'teacher' && profile.status === 'pending' ? ' · بانتظار التفعيل' : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          تسجيل الخروج
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex" dir="rtl">
      {/* Desktop right sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full shadow-xl">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -mr-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-bold text-slate-900 truncate whitespace-nowrap">
              {roleLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {portalView === 'student' && (
              <span className="hidden sm:inline text-xs font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                المستوى {profile.level} · {profile.xp} XP
              </span>
            )}
            <PWAInstallButton compact />
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">
          {!emailVerified && <EmailVerificationBanner />}

          {profile.role === 'teacher' && profile.status === 'pending' && portalView === 'teacher' && (
            <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              حساب المدرس الخاص بك قيد المراجعة والتفعيل من إدارة المنصة. يمكنك استكشاف الواجهة وتجهيز إعداداتك حتى يتم التوثيق.
            </div>
          )}

          {portalView === 'admin' && isAdmin ? (
            <AdminPortal tab={adminTab} onChangeTab={setAdminTab} />
          ) : portalView === 'teacher' ? (
            <TeacherWorkspace tab={teacherTab} onChangeTab={setTeacherTab} />
          ) : (
            <StudentPortal tab={studentTab} onChangeTab={setStudentTab} />
          )}
        </main>
      </div>

      {/* Mobile-first bottom navigation bar for students */}
      {portalView === 'student' && (
        <>
          <nav
            className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 h-16 px-1"
            aria-label="التنقل السريع للطالب"
          >
            {[
              { id: 'overview' as StudentTab, label: 'الرئيسية', icon: LayoutDashboard },
              { id: 'groups' as StudentTab, label: 'المجموعات', icon: Users },
              { id: 'exams' as StudentTab, label: 'الامتحانات', icon: BookOpenCheck },
              { id: 'ai' as StudentTab, label: 'EDU AI', icon: Sparkles },
            ].map((item) => {
              const Icon = item.icon;
              const active = studentTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setStudentTab(item.id);
                    setMoreSheetOpen(false);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                    active ? 'text-blue-700' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="truncate max-w-full px-1">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreSheetOpen(true)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                moreSheetOpen ? 'text-blue-700' : 'text-slate-500'
              }`}
            >
              <MoreHorizontal className="w-5 h-5" />
              <span>المزيد</span>
            </button>
          </nav>

          {moreSheetOpen && (
            <div className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end" dir="rtl">
              <div
                className="flex-1 bg-slate-900/40"
                onClick={() => setMoreSheetOpen(false)}
              />
              <div className="bg-white rounded-t-2xl border-t border-slate-200 p-4 space-y-3 max-h-[75vh] overflow-y-auto">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <p className="text-sm font-bold text-slate-900">الأقسام الإضافية</p>
                  <button
                    type="button"
                    onClick={() => setMoreSheetOpen(false)}
                    className="p-1.5 text-slate-500 hover:text-slate-900"
                    aria-label="إغلاق"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {STUDENT_NAV.filter((i) => !['overview', 'groups', 'exams', 'ai'].includes(i.id)).map((item) => {
                    const Icon = item.icon;
                    const active = studentTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setStudentTab(item.id);
                          setMoreSheetOpen(false);
                        }}
                        className={`flex items-center gap-2.5 p-3 rounded-xl border text-right text-xs font-bold transition-colors ${
                          active
                            ? 'bg-blue-50 border-blue-200 text-blue-800'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <OfflineIndicator />
    </div>
  );
}
