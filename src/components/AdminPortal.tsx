import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Users,
  Trophy,
  CheckCircle2,
  Trash2,
  Plus,
  Loader2,
  Sparkles,
  RefreshCw,
  ShieldCheck,
  Search,
  Edit3,
  Layers,
  Wallet,
  X,
  ExternalLink,
  History,
  Save,
  UserMinus,
  Eye,
  Clock,
  XCircle,
  ZoomIn,
  ZoomOut,
  LogOut,
  Database,
  AlertTriangle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import {
  UserProfile,
  CompetitionDoc,
  GameQuestionDoc,
  SubscriptionPlanDoc,
  PaymentSettingsDoc,
  PaymentRequestDoc,
  AuditLogDoc,
  SubscriptionEventDoc,
  JoinedGroupEntry,
  HealthStatus,
  PlanId,
} from '../types';
import {
  DEFAULT_PLANS,
  EDUCATION_SYSTEMS,
  GRADES,
  SUBJECTS,
  formatArDate,
  isTeacherSubscriptionActive,
  isTeacherSubscriptionExpired,
} from '../lib/constants';
import {
  getFriendlyErrorMessage,
  handleFirestoreError,
  OperationType,
} from '../lib/firestoreErrors';

export type AdminTab =
  | 'overview'
  | 'users'
  | 'vodafone_requests'
  | 'payment_settings'
  | 'competitions'
  | 'questions'
  | 'audit_logs'
  | 'ai_logs';

interface AiUsageRow {
  id: string;
  userId: string;
  feature: string;
  model: string;
  latencyMs?: number;
  status: 'ok' | 'error' | 'rate_limited';
  createdAt?: any;
}

interface PlanDraft {
  name: string;
  audience: string;
  priceEgp: number;
  durationDays: number;
  aiDailyLimit: number;
  featuresText: string;
  active: boolean;
}

export const AdminPortal: React.FC<{
  tab: AdminTab;
  onChangeTab: (t: AdminTab) => void;
}> = ({ tab, onChangeTab }) => {
  const { firebaseUser } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';
  const actorEmail = firebaseUser?.email || '';

  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userEmailsMap, setUserEmailsMap] = useState<Record<string, string>>({});
  const [usersCursor, setUsersCursor] = useState<string | null>(null);
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [loadingMoreUsers, setLoadingMoreUsers] = useState(false);
  const [serverStats, setServerStats] = useState<{
    totalUsers: number;
    pendingTeachers: number;
    activePaidTeachers: number;
    suspendedUsers: number;
    totalGroups: number;
    totalExams: number;
    totalSubmissions: number;
    pendingPayments: number;
    totalPayments: number;
    totalCompetitions: number;
    totalQuestions: number;
    pendingQuestions: number;
    totalAuditLogs: number;
    exact: boolean;
  } | null>(null);
  const [groupCount, setGroupCount] = useState(0);
  const [examCount, setExamCount] = useState(0);
  const [submissionCount, setSubmissionCount] = useState(0);
  const [competitions, setCompetitions] = useState<CompetitionDoc[]>([]);
  const [questions, setQuestions] = useState<GameQuestionDoc[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanDoc[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);
  const [subEvents, setSubEvents] = useState<SubscriptionEventDoc[]>([]);
  const [migratingStudents, setMigratingStudents] = useState(false);
  const [aiLogs, setAiLogs] = useState<AiUsageRow[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [aiStats, setAiStats] = useState<{
    totalRecorded: number;
    errorCount: number;
    avgTtftMs: number;
    avgTotalMs: number;
    recent: Array<{
      id: string;
      taskType: string;
      model: string;
      ttftMs: number;
      totalMs: number;
      inputTokens: number;
      outputTokens: number;
      status: string;
      createdAt: string;
    }>;
  } | null>(null);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'student' | 'teacher' | 'admin'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'pending' | 'suspended'>('all');
  const [planFilter, setPlanFilter] = useState<'all' | 'FREE_STUDENT' | 'free' | 'teacher_pro' | 'institution'>('all');
  const [qFilter, setQFilter] = useState<'all' | 'pending' | 'approved'>('all');
  const [reqFilter, setReqFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'cancelled'>('all');
  const [reqSearch, setReqSearch] = useState('');
  const [reqDateFrom, setReqDateFrom] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyReqId, setBusyReqId] = useState<string | null>(null);

  // Receipt Viewer Modal
  const [receiptModal, setReceiptModal] = useState<{
    requestId: string;
    title: string;
    objectUrl: string | null;
    loading: boolean;
    error: string;
    zoomed: boolean;
  } | null>(null);

  // Migration Runner state
  const [migrationStep, setMigrationStep] = useState<
    'all' | 'groups' | 'exams' | 'pdfs' | 'payments' | 'teachers' | 'students' | 'notes' | 'leaderboards'
  >('all');
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationResult, setMigrationResult] = useState<any | null>(null);

  // User Detail Modal state
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [selectedUserEmail, setSelectedUserEmail] = useState('');
  const [selectedUserGroups, setSelectedUserGroups] = useState<JoinedGroupEntry[]>([]);
  const [loadingUserDetail, setLoadingUserDetail] = useState(false);
  const [userAdminNote, setUserAdminNote] = useState('');
  const [subPlanEdit, setSubPlanEdit] = useState<PlanId>('free');
  const [subActionEdit, setSubActionEdit] = useState<'activated' | 'extended' | 'shortened' | 'changed' | 'granted_free' | 'revoked'>('activated');
  const [subDaysEdit, setSubDaysEdit] = useState(30);
  const [subReasonEdit, setSubReasonEdit] = useState('');
  const [savingUserDetail, setSavingUserDetail] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  // Payment settings form (never hardcode wallet number!)
  const [vfEnabled, setVfEnabled] = useState(true);
  const [vfNumber, setVfNumber] = useState('');
  const [vfHolder, setVfHolder] = useState('');
  const [vfInstructions, setVfInstructions] = useState(
    'حوّل قيمة الباقة إلى رقم فودافون كاش أعلاه، ثم أدخل الرقم المحوّل منه والرقم المرجعي وارفع صورة الإيصال الإلزامية وانتظر مراجعة الإدارة.'
  );
  const [vfRequireReceipt, setVfRequireReceipt] = useState(true);
  const [vfMaxReceiptMb, setVfMaxReceiptMb] = useState(5);
  const [savingVf, setSavingVf] = useState(false);

  // Plan drafts
  const [planDrafts, setPlanDrafts] = useState<Record<string, PlanDraft>>({});
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null);

  // Competition form
  const [editingCompId, setEditingCompId] = useState<string | null>(null);
  const [compTitle, setCompTitle] = useState('مسابقة أوائل EduMind');
  const [compDesc, setCompDesc] = useState('مسابقة تنافسية شاملة بنظام الثانوية العامة والبكالوريا المصرية.');
  const [compSystem, setCompSystem] = useState<string>(EDUCATION_SYSTEMS[0]);
  const [compGrade, setCompGrade] = useState<string>(GRADES[2]);
  const [compSubject, setCompSubject] = useState<string>(SUBJECTS[0]);
  const [compMcq, setCompMcq] = useState(75);
  const [compFill, setCompFill] = useState(25);
  const [compEssay, setCompEssay] = useState(20);
  const [compStatus, setCompStatus] = useState<'upcoming' | 'open' | 'closed'>('open');
  const [compStart, setCompStart] = useState('');
  const [compEnd, setCompEnd] = useState('');
  const [savingComp, setSavingComp] = useState(false);

  // AI batch question generator
  const [genSubject, setGenSubject] = useState<string>(SUBJECTS[0]);
  const [genGrade, setGenGrade] = useState<string>(GRADES[2]);
  const [genSystem, setGenSystem] = useState<string>(EDUCATION_SYSTEMS[0]);
  const [genDifficulty, setGenDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [genCount, setGenCount] = useState(5);
  const [generatingQs, setGeneratingQs] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    const failedPaths: string[] = [];
    const safeDocs = async (pathName: string, q: ReturnType<typeof query>) => {
      try {
        const snap = await getDocs(q);
        return snap.docs;
      } catch (err) {
        failedPaths.push(pathName);
        console.warn(`[AdminPortal] failed to list ${pathName}:`, err);
        return [];
      }
    };
    try {
      const [uDocs, cDocs, qDocs, pDocs, reqDocs, vfSnap] = await Promise.all([
        safeDocs('users', query(collection(db, 'users'), limit(150))),
        safeDocs('competitions', query(collection(db, 'competitions'), limit(50))),
        safeDocs('gameQuestions', query(collection(db, 'gameQuestions'), limit(150))),
        safeDocs('subscriptions', query(collection(db, 'subscriptions'), limit(20))),
        safeDocs('paymentRequests', query(collection(db, 'paymentRequests'), limit(150))),
        getDoc(doc(db, 'paymentSettings', 'vodafoneCash')).catch(() => null),
      ]);

      // Fetch real aggregate counts (prefer server Admin SDK; fallback to getCountFromServer read-only)
      let realCountsLoaded = false;
      try {
        const aggRes = await authFetch('/api/admin/overview-stats');
        if (aggRes.ok) {
          const agg = await aggRes.json();
          const uTotal = Number(agg.users ?? 0);
          const gTotal = Number(agg.groups ?? 0);
          const eTotal = Number(agg.exams ?? 0);
          const sTotal = Number(agg.submissions ?? 0);
          setServerStats({
            totalUsers: uTotal,
            pendingTeachers: Number(agg.pendingTeachers ?? 0),
            activePaidTeachers: Number(agg.activePaidTeachers ?? 0),
            suspendedUsers: Number(agg.suspendedUsers ?? 0),
            totalGroups: gTotal,
            totalExams: eTotal,
            totalSubmissions: sTotal,
            pendingPayments: Number(agg.pendingPayments ?? 0),
            totalPayments: Number(agg.totalPayments ?? 0),
            totalCompetitions: cDocs.length,
            totalQuestions: qDocs.length,
            pendingQuestions: qDocs.filter((d) => !(d.data() as any)?.approved).length,
            totalAuditLogs: 0,
            exact: true,
          });
          setGroupCount(gTotal);
          setExamCount(eTotal);
          setSubmissionCount(sTotal);
          realCountsLoaded = true;
        }
      } catch {
        // fallback below
      }

      if (!realCountsLoaded) {
        const safeCount = async (colName: string) => {
          try {
            const snap = await getCountFromServer(collection(db, colName));
            return snap.data().count;
          } catch {
            return null;
          }
        };
        const [uCnt, gCnt, eCnt, sCnt, payCnt, qCnt, cCnt, aCnt] = await Promise.all([
          safeCount('users'),
          safeCount('groups'),
          safeCount('exams'),
          safeCount('submissions'),
          safeCount('paymentRequests'),
          safeCount('gameQuestions'),
          safeCount('competitions'),
          safeCount('auditLogs'),
        ]);
        const fallbackGroup = gCnt ?? 0;
        const fallbackExam = eCnt ?? 0;
        const fallbackSub = sCnt ?? 0;
        setGroupCount(fallbackGroup);
        setExamCount(fallbackExam);
        setSubmissionCount(fallbackSub);
        setServerStats({
          totalUsers: uCnt ?? uDocs.length,
          pendingTeachers: 0,
          activePaidTeachers: 0,
          suspendedUsers: 0,
          totalGroups: fallbackGroup,
          totalExams: fallbackExam,
          totalSubmissions: fallbackSub,
          pendingPayments: 0,
          totalPayments: payCnt ?? reqDocs.length,
          totalCompetitions: cCnt ?? cDocs.length,
          totalQuestions: qCnt ?? qDocs.length,
          pendingQuestions: 0,
          totalAuditLogs: aCnt ?? 0,
          exact: uCnt !== null && gCnt !== null && eCnt !== null,
        });
      }

      let aDocs: any[] = [];
      try {
        const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(150)));
        aDocs = snap.docs;
      } catch {
        aDocs = await safeDocs('auditLogs', query(collection(db, 'auditLogs'), limit(150)));
      }

      let lDocs: any[] = [];
      try {
        const snap = await getDocs(query(collection(db, 'aiUsage'), orderBy('createdAt', 'desc'), limit(100)));
        lDocs = snap.docs;
      } catch {
        lDocs = await safeDocs('aiUsage', query(collection(db, 'aiUsage'), limit(100)));
      }

      let evDocs: any[] = [];
      try {
        const snap = await getDocs(query(collection(db, 'subscriptionEvents'), orderBy('createdAt', 'desc'), limit(100)));
        evDocs = snap.docs;
      } catch {
        evDocs = await safeDocs('subscriptionEvents', query(collection(db, 'subscriptionEvents'), limit(100)));
      }
      setSubEvents(
        evDocs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as SubscriptionEventDoc)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
      );

      // Try server-paginated user list (includes private email for Owner search)
      let loadedServerUsers = false;
      try {
        const srvRes = await authFetch('/api/admin/list/users?limit=100');
        if (srvRes.ok) {
          const payload = await srvRes.json();
          const items = Array.isArray(payload.items) ? payload.items : [];
          const nextEmails: Record<string, string> = {};
          const mapped: UserProfile[] = items.map((item: any) => {
            if (item.email) nextEmails[item.uid || item.id] = String(item.email);
            return { ...item, uid: item.uid || item.id } as UserProfile;
          });
          setUsers(mapped);
          setUserEmailsMap(nextEmails);
          setUsersCursor(payload.nextCursor || null);
          setUsersHasMore(Boolean(payload.hasMore));
          loadedServerUsers = true;
        }
      } catch {
        // fallback to client read
      }
      if (!loadedServerUsers) {
        setUsers(uDocs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id })));
        setUsersCursor(null);
        setUsersHasMore(false);
      }

      setCompetitions(cDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompetitionDoc, 'id'>) })));
      setQuestions(qDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<GameQuestionDoc, 'id'>) })));

      const loadedReqs = reqDocs
        .map((d) => ({ id: d.id, ...(d.data() as any) }) as PaymentRequestDoc)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setPaymentRequests(loadedReqs);

      if (vfSnap && vfSnap.exists()) {
        const d = vfSnap.data() as PaymentSettingsDoc;
        setVfEnabled(d.enabled !== false);
        setVfNumber(d.recipientNumber || '');
        setVfHolder(d.accountHolderName || '');
        setVfInstructions(d.instructions || vfInstructions);
        setVfRequireReceipt(true);
        setVfMaxReceiptMb(
          typeof d.maxReceiptSizeMb === 'number' && d.maxReceiptSizeMb >= 1 && d.maxReceiptSizeMb <= 10
            ? d.maxReceiptSizeMb
            : 5
        );
      }

      setAuditLogs(
        aDocs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as AuditLogDoc)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
      );

      const loadedPlans = pDocs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SubscriptionPlanDoc, 'id'>),
      }));
      setPlans(loadedPlans);

      const drafts: Record<string, PlanDraft> = {};
      for (const dp of DEFAULT_PLANS) {
        const existing = loadedPlans.find((p) => p.id === dp.id);
        drafts[dp.id] = {
          name: existing?.name || dp.name,
          audience: existing?.audience || dp.audience,
          priceEgp: existing ? Number(existing.priceEgp || 0) : dp.priceEgp,
          durationDays: existing?.durationDays || dp.durationDays || 30,
          aiDailyLimit: existing ? Number(existing.aiDailyLimit || 0) : dp.aiDailyLimit,
          featuresText: (existing?.features || dp.features || []).join('\n'),
          active: existing ? existing.active !== false : true,
        };
      }
      setPlanDrafts(drafts);

      setAiLogs(lDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiUsageRow, 'id'>) })));

      if (failedPaths.length > 0) {
        showToast(`تعذر قراءة بعض الأقسام: ${failedPaths.join('، ')}`, 'error');
      }

      try {
        const [healthRes, statsRes] = await Promise.all([
          fetch('/api/health').catch(() => null),
          authFetch('/api/ai/stats').catch(() => null),
        ]);
        if (healthRes && healthRes.ok) setHealth(await healthRes.json());
        if (statsRes && statsRes.ok) setAiStats(await statsRes.json());
      } catch {
        // non-fatal
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, failedPaths.join(',') || 'admin_portal');
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [uid]);

  useEffect(() => {
    return () => {
      if (receiptModal?.objectUrl) URL.revokeObjectURL(receiptModal.objectUrl);
    };
  }, [receiptModal?.objectUrl]);

  const loadMoreUsers = async () => {
    if (!usersCursor || loadingMoreUsers) return;
    setLoadingMoreUsers(true);
    try {
      const res = await authFetch(`/api/admin/list/users?limit=100&cursor=${encodeURIComponent(usersCursor)}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر تحميل المزيد من المستخدمين.');
      }
      const payload = await res.json();
      const items = Array.isArray(payload.items) ? payload.items : [];
      const addedEmails: Record<string, string> = {};
      const mapped: UserProfile[] = items.map((item: any) => {
        if (item.email) addedEmails[item.uid || item.id] = String(item.email);
        return { ...item, uid: item.uid || item.id } as UserProfile;
      });
      setUsers((prev) => {
        const seen = new Set(prev.map((u) => u.uid));
        return [...prev, ...mapped.filter((u) => !seen.has(u.uid))];
      });
      setUserEmailsMap((prev) => ({ ...prev, ...addedEmails }));
      setUsersCursor(payload.nextCursor || null);
      setUsersHasMore(Boolean(payload.hasMore));
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoadingMoreUsers(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (planFilter !== 'all' && (u.plan || 'free') !== planFilter) return false;
      const email = (userEmailsMap[u.uid] || '').toLowerCase();
      if (
        q &&
        !u.displayName.toLowerCase().includes(q) &&
        !email.includes(q) &&
        !(u.governorate || '').toLowerCase().includes(q) &&
        !u.uid.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [users, userEmailsMap, userSearch, roleFilter, statusFilter, planFilter]);

  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    const fromMs = reqDateFrom ? new Date(`${reqDateFrom}T00:00:00`).getTime() : 0;
    return paymentRequests.filter((r) => {
      if (reqFilter !== 'all' && r.status !== reqFilter) return false;
      if (fromMs) {
        const createdMs = r.createdAt?.toMillis?.() || (typeof r.createdAt === 'string' ? new Date(r.createdAt).getTime() : 0);
        if (createdMs && createdMs < fromMs) return false;
      }
      if (
        q &&
        !r.userName.toLowerCase().includes(q) &&
        !(r.userEmail || '').toLowerCase().includes(q) &&
        !(r.transactionRef || '').toLowerCase().includes(q) &&
        !(r.senderPhone || '').toLowerCase().includes(q) &&
        !(r.userId || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [paymentRequests, reqFilter, reqSearch, reqDateFrom]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (qFilter === 'pending') return !q.approved;
      if (qFilter === 'approved') return q.approved;
      return true;
    });
  }, [questions, qFilter]);

  const loadedPendingTeachers = users.filter((u) => u.role === 'teacher' && u.status === 'pending').length;
  const loadedSuspendedCount = users.filter((u) => u.status === 'suspended').length;
  const legacyStudentsNeedingMigration = users.filter(
    (u) => u.role === 'student' && (u.plan !== 'FREE_STUDENT' || u.subscriptionStatus !== 'free' || u.status === 'pending')
  ).length;
  const loadedActivePaidSubs = users.filter((u) => u.role === 'teacher' && isTeacherSubscriptionActive(u)).length;
  const loadedPendingPayments = paymentRequests.filter((r) => r.status === 'pending').length;
  const loadedPendingQuestions = questions.filter((q) => !q.approved).length;

  const totalUsersDisplay = serverStats?.totalUsers ?? users.length;
  const pendingTeachers = serverStats?.exact ? serverStats.pendingTeachers : loadedPendingTeachers;
  const suspendedCount = serverStats?.exact ? serverStats.suspendedUsers : loadedSuspendedCount;
  const activePaidSubs = serverStats?.exact ? serverStats.activePaidTeachers : loadedActivePaidSubs;
  const pendingPayments = serverStats?.exact ? serverStats.pendingPayments : loadedPendingPayments;
  const totalPaymentsDisplay = serverStats?.totalPayments ?? paymentRequests.length;
  const pendingQuestions = serverStats?.exact ? serverStats.pendingQuestions : loadedPendingQuestions;

  const logAuditLocal = async (
    action: string,
    targetType: AuditLogDoc['targetType'],
    targetId: string,
    details: string
  ) => {
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorUid: uid,
        actorEmail,
        action,
        targetType,
        targetId,
        details: details.slice(0, 600),
        createdAt: serverTimestamp(),
      });
    } catch {
      // non-fatal
    }
  };

  const updateUserStatus = async (
    target: UserProfile,
    nextStatus: 'active' | 'pending' | 'suspended',
    teacherVerified?: boolean
  ) => {
    if (target.uid === uid && nextStatus === 'suspended') {
      showToast('لا يمكنك تعليق حساب الإدارة الخاص بك.', 'error');
      return;
    }
    try {
      const batch = writeBatch(db);
      const patch: Record<string, any> = {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      };
      if (typeof teacherVerified === 'boolean') {
        patch.teacherVerified = teacherVerified;
      }
      batch.update(doc(db, 'users', target.uid), patch);
      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: uid,
        actorEmail,
        action:
          target.role === 'teacher' && teacherVerified === true
            ? 'teacher_approved'
            : nextStatus === 'suspended'
              ? 'user_suspended'
              : 'user_status_updated',
        targetType: target.role === 'teacher' ? 'teacher' : 'user',
        targetId: target.uid,
        details: `${target.displayName} → status=${nextStatus}${typeof teacherVerified === 'boolean' ? `, verified=${teacherVerified}` : ''}`,
        createdAt: serverTimestamp(),
      });
      if (target.role === 'teacher' && typeof teacherVerified === 'boolean') {
        batch.set(doc(collection(db, 'notifications')), {
          userId: target.uid,
          title: teacherVerified ? 'تم اعتماد حساب المدرس الخاص بك!' : 'تحديث على حالة حساب المدرس',
          body: teacherVerified
            ? 'يمكنك الآن إنشاء المجموعات ونشر الامتحانات وبدء البث المباشر.'
            : 'تم تحديث حالة حسابك من قبل الإدارة.',
          type: 'teacher_approval',
          read: false,
          linkTab: 'overview',
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === target.uid
            ? { ...u, status: nextStatus, teacherVerified: teacherVerified ?? u.teacherVerified }
            : u
        )
      );
      if (selectedUser?.uid === target.uid) {
        setSelectedUser((prev) =>
          prev ? { ...prev, status: nextStatus, teacherVerified: teacherVerified ?? prev.teacherVerified } : prev
        );
      }
      showToast('تم تحديث حالة المستخدم وتسجيل الإجراء في سجل التدقيق.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleMigrateStudentsFree = async () => {
    setMigratingStudents(true);
    try {
      const res = await authFetch('/api/admin/migrate-students-free', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            (res.status === 503
              ? 'الترحيل الخادمي متوقف لحين ضبط FIREBASE_SERVICE_ACCOUNT_JSON أو صلاحيات ADC على الخادم.'
              : 'تعذر ترحيل حسابات الطلاب.')
        );
      }
      showToast(`تم ترحيل ${data.migrated ?? 0} حساب طالب إلى FREE_STUDENT بنجاح دون مساس بأي بيانات.`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setMigratingStudents(false);
    }
  };

  const handleRunMigration = async (dryRun: boolean) => {
    setMigrationBusy(true);
    setMigrationResult(null);
    try {
      const res = await authFetch('/api/admin/migrations/run', {
        method: 'POST',
        body: JSON.stringify({ only: migrationStep, dryRun }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            (res.status === 503
              ? 'تشغيل الترحيل الآمن يتطلب تفعيل Admin Firestore (FIREBASE_SERVICE_ACCOUNT_JSON أو ADC).'
              : 'تعذر تنفيذ عملية الترحيل.')
        );
      }
      setMigrationResult(data);
      showToast(
        dryRun ? 'اكتمل الفحص التجريبي (Dry-Run) دون تعديل أي بيانات.' : 'تم تنفيذ الترحيل المتكرر الآمن بنجاح.',
        'success'
      );
      if (!dryRun) await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setMigrationBusy(false);
    }
  };

  const openUserDetail = async (target: UserProfile) => {
    setSelectedUser(target);
    setUserAdminNote('');
    setSubPlanEdit(target.role === 'student' ? 'FREE_STUDENT' : ((target.plan === 'FREE_STUDENT' ? 'free' : target.plan || 'free') as PlanId));
    setSubActionEdit(target.role === 'student' ? 'granted_free' : 'activated');
    setSubDaysEdit(30);
    setSubReasonEdit('');
    setSelectedUserEmail(userEmailsMap[target.uid] || '');
    setSelectedUserGroups([]);
    setLoadingUserDetail(true);
    try {
      const [privSnap, jgSnap, noteRes] = await Promise.allSettled([
        getDoc(doc(db, 'users', target.uid, 'private', 'info')),
        getDocs(query(collection(db, 'users', target.uid, 'joinedGroups'), limit(50))),
        authFetch(`/api/admin/notes/${target.uid}`),
      ]);
      if (privSnap.status === 'fulfilled' && privSnap.value.exists()) {
        setSelectedUserEmail(String(privSnap.value.data()?.email || ''));
      }
      if (jgSnap.status === 'fulfilled') {
        setSelectedUserGroups(
          jgSnap.value.docs.map((d) => ({ groupId: d.id, ...(d.data() as any) }) as JoinedGroupEntry)
        );
      }
      if (noteRes.status === 'fulfilled' && noteRes.value.ok) {
        const noteData = await noteRes.value.json().catch(() => ({}));
        setUserAdminNote(String(noteData.notes ?? noteData.note ?? ''));
      } else {
        // Admin-only private collection (strictly protected by isAdmin() in firestore.rules)
        const noteSnap = await getDoc(doc(db, 'adminPrivate', target.uid)).catch(() => null);
        if (noteSnap && noteSnap.exists()) {
          setUserAdminNote(String(noteSnap.data()?.notes ?? noteSnap.data()?.note ?? ''));
        }
      }
    } finally {
      setLoadingUserDetail(false);
    }
  };

  const saveUserAdminNote = async () => {
    if (!selectedUser) return;
    setSavingUserDetail(true);
    try {
      const cleanNote = userAdminNote.slice(0, 4000);
      const res = await authFetch(`/api/admin/notes/${selectedUser.uid}`, {
        method: 'PUT',
        body: JSON.stringify({ notes: cleanNote }),
      });
      if (!res.ok) {
        if (res.status === 503) {
          // Safe admin-only isolation: adminPrivate/{uid} is strictly isAdmin() in Firestore rules
          await setDoc(doc(db, 'adminPrivate', selectedUser.uid), {
            uid: selectedUser.uid,
            notes: cleanNote,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
          await logAuditLocal('user_note_updated', 'user', selectedUser.uid, `تحديث ملاحظة adminPrivate للمستخدم ${selectedUser.displayName}`);
        } else {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'تعذر حفظ ملاحظة الإدارة.');
        }
      }
      showToast('تم حفظ ملاحظة الإدارة الخاصة بنجاح.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingUserDetail(false);
    }
  };

  const handleRevokeUserSessions = async () => {
    if (!selectedUser) return;
    setRevokingSessions(true);
    try {
      const res = await authFetch(`/api/admin/users/${selectedUser.uid}/revoke-sessions`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            (res.status === 503
              ? 'إلغاء الجلسات يتطلب تفعيل Firebase Admin Auth على الخادم.'
              : 'تعذر إلغاء جلسات المستخدم.')
        );
      }
      showToast('تم إلغاء جميع جلسات الدخول النشطة للمستخدم بنجاح.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleUpdateUserSubscription = async () => {
    if (!selectedUser) return;
    if (selectedUser.role === 'student' && subPlanEdit !== 'FREE_STUDENT' && subPlanEdit !== 'free') {
      showToast('حسابات الطلاب مجانية دائماً (FREE_STUDENT) ولا يمكن فرض باقة مدفوعة عليها.', 'error');
      return;
    }
    setSavingUserDetail(true);
    try {
      const res = await authFetch('/api/admin/subscription/update', {
        method: 'POST',
        body: JSON.stringify({
          targetUid: selectedUser.uid,
          planId: selectedUser.role === 'student' ? 'FREE_STUDENT' : subPlanEdit,
          action: selectedUser.role === 'student' ? 'granted_free' : subActionEdit,
          durationDays: selectedUser.role === 'student' ? 0 : subDaysEdit,
          reason: subReasonEdit,
        }),
      });
      const errData = res.ok ? null : await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          errData?.error ||
            (res.status === 503
              ? 'تعديل الاشتراكات متوقف لحين تفعيل الخادم (FIREBASE_SERVICE_ACCOUNT_JSON أو ADC). لا يتم التعديل مباشرة من المتصفح حفاظاً على الأمان.'
              : 'تعذر تحديث الاشتراك.')
        );
      }
      showToast('تم تحديث استحقاق المستخدم بنجاح من الخادم.', 'success');
      await loadAll();
      setSelectedUser(null);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingUserDetail(false);
    }
  };

  const handleRemoveUserFromGroup = async (groupId: string) => {
    if (!selectedUser) return;
    setSavingUserDetail(true);
    try {
      const res = await authFetch(`/api/admin/groups/${groupId}/remove-member`, {
        method: 'POST',
        body: JSON.stringify({ studentId: selectedUser.uid }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          errData.error ||
            (res.status === 503
              ? 'إزالة العضو مع مزامنة صلاحيات الامتحانات تتطلب تفعيل الخادم (FIREBASE_SERVICE_ACCOUNT_JSON أو ADC).'
              : 'تعذر إزالة الطالب من المجموعة.')
        );
      }
      setSelectedUserGroups((prev) => prev.filter((g) => g.groupId !== groupId));
      showToast('تمت إزالة الطالب من المجموعة ومزامنة صلاحيات الامتحانات دون تعليق حسابه.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setSavingUserDetail(false);
    }
  };

  const openReceiptViewer = async (req: PaymentRequestDoc) => {
    if (receiptModal?.objectUrl) URL.revokeObjectURL(receiptModal.objectUrl);
    setReceiptModal({
      requestId: req.id,
      title: `إيصال تحويل: ${req.userName} (${req.transactionRef})`,
      objectUrl: null,
      loading: true,
      error: '',
      zoomed: false,
    });
    try {
      const res = await authFetch(`/api/admin/payments/${req.id}/receipt`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.error ||
            (res.status === 503
              ? 'عرض الإيصالات الخاصة يتطلب تفعيل Firebase Storage Admin على الخادم.'
              : 'تعذر تحميل صورة الإيصال.')
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setReceiptModal((prev) =>
        prev && prev.requestId === req.id ? { ...prev, objectUrl: url, loading: false } : prev
      );
    } catch (err: any) {
      setReceiptModal((prev) =>
        prev && prev.requestId === req.id
          ? { ...prev, loading: false, error: err?.message || 'تعذر تحميل الإيصال.' }
          : prev
      );
    }
  };

  const closeReceiptViewer = () => {
    if (receiptModal?.objectUrl) URL.revokeObjectURL(receiptModal.objectUrl);
    setReceiptModal(null);
  };

  const handleReviewPayment = async (req: PaymentRequestDoc, decision: 'approved' | 'rejected') => {
    const adminNote = (reviewNotes[req.id] || '').trim().slice(0, 1000);
    setBusyReqId(req.id);
    try {
      const res = await authFetch('/api/payments/vodafone/review', {
        method: 'POST',
        body: JSON.stringify({ requestId: req.id, decision, adminNote }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          errData.error ||
            (res.status === 503
              ? 'مراجعة واعتماد طلبات فودافون كاش متوقفة لحين تفعيل الخادم (FIREBASE_SERVICE_ACCOUNT_JSON أو ADC). لا يتم التفعيل من المتصفح.'
              : 'تعذر مراجعة طلب الدفع.')
        );
      }
      showToast(
        decision === 'approved' ? 'تم اعتماد التحويل وتفعيل الاشتراك بنجاح!' : 'تم رفض طلب الدفع.',
        'success'
      );
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'payment'), 'error');
    } finally {
      setBusyReqId(null);
    }
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVf(true);
    try {
      const safeMaxMb = Math.max(1, Math.min(10, Number(vfMaxReceiptMb) || 5));
      await setDoc(doc(db, 'paymentSettings', 'vodafoneCash'), {
        enabled: vfEnabled,
        recipientNumber: vfNumber.trim().slice(0, 30),
        accountHolderName: vfHolder.trim().slice(0, 120),
        instructions: vfInstructions.trim().slice(0, 1500),
        requireReceipt: true,
        maxReceiptSizeMb: safeMaxMb,
        updatedAt: serverTimestamp(),
      });
      await logAuditLocal(
        'payment_settings_updated',
        'system',
        'vodafoneCash',
        `enabled=${vfEnabled} · number=${vfNumber.trim() ? 'configured' : 'empty'} · maxReceiptSizeMb=${safeMaxMb}`
      );
      showToast('تم حفظ إعدادات محفظة فودافون كاش بنجاح.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'payment'), 'error');
    } finally {
      setSavingVf(false);
    }
  };

  const savePlan = async (defPlan: (typeof DEFAULT_PLANS)[number]) => {
    const draft = planDrafts[defPlan.id];
    if (!draft) return;
    setSavingPlanId(defPlan.id);
    try {
      const features = draft.featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);
      const isStudentFree = defPlan.id === 'FREE_STUDENT';
      const finalPrice = isStudentFree ? 0 : Math.max(0, Math.min(100000, Number(draft.priceEgp) || 0));
      await setDoc(doc(db, 'subscriptions', defPlan.id), {
        name: draft.name.trim().slice(0, 80) || defPlan.name,
        audience: draft.audience.trim().slice(0, 120) || defPlan.audience,
        priceEgp: finalPrice,
        durationDays: isStudentFree ? 3650 : Math.max(1, Math.min(3650, Number(draft.durationDays) || 30)),
        aiDailyLimit: Math.max(0, Math.min(100000, Number(draft.aiDailyLimit) || 0)),
        features,
        active: isStudentFree ? true : Boolean(draft.active),
        updatedAt: serverTimestamp(),
      });
      await logAuditLocal('plan_updated', 'subscription', defPlan.id, `${draft.name} · ${finalPrice} EGP / ${draft.durationDays}d`);
      showToast(`تم حفظ إعدادات باقة "${draft.name}".`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingPlanId(null);
    }
  };

  const resetCompForm = () => {
    setEditingCompId(null);
    setCompTitle('مسابقة أوائل EduMind');
    setCompDesc('مسابقة تنافسية شاملة بنظام الثانوية العامة والبكالوريا المصرية.');
    setCompSystem(EDUCATION_SYSTEMS[0]);
    setCompGrade(GRADES[2]);
    setCompSubject(SUBJECTS[0]);
    setCompMcq(75);
    setCompFill(25);
    setCompEssay(20);
    setCompStatus('open');
    setCompStart('');
    setCompEnd('');
  };

  const startEditComp = (c: CompetitionDoc) => {
    setEditingCompId(c.id);
    setCompTitle(c.title);
    setCompDesc(c.description || '');
    setCompSystem(c.system);
    setCompGrade(c.grade);
    setCompSubject(c.subject);
    setCompMcq(c.mcqCount);
    setCompFill(c.fillCount);
    setCompEssay(c.essayCount);
    setCompStatus(c.status);
    setCompStart(c.startDate || '');
    setCompEnd(c.endDate || '');
  };

  const handleSaveCompetition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (compTitle.trim().length < 2) {
      showToast('يرجى إدخال عنوان المسابقة.', 'error');
      return;
    }
    setSavingComp(true);
    try {
      const payload = {
        title: compTitle.trim().slice(0, 160),
        description: compDesc.trim().slice(0, 1000),
        system: compSystem,
        grade: compGrade,
        subject: compSubject,
        mcqCount: Math.max(0, Math.min(500, Number(compMcq) || 0)),
        fillCount: Math.max(0, Math.min(500, Number(compFill) || 0)),
        essayCount: Math.max(0, Math.min(500, Number(compEssay) || 0)),
        status: compStatus,
        startDate: compStart.slice(0, 40),
        endDate: compEnd.slice(0, 40),
        updatedAt: serverTimestamp(),
      };
      if (editingCompId) {
        await updateDoc(doc(db, 'competitions', editingCompId), payload);
        showToast('تم تحديث المسابقة بنجاح.', 'success');
      } else {
        await addDoc(collection(db, 'competitions'), payload);
        showToast('تم إنشاء المسابقة بنجاح.', 'success');
      }
      resetCompForm();
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingComp(false);
    }
  };

  const handleDeleteComp = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'competitions', id));
      setCompetitions((prev) => prev.filter((c) => c.id !== id));
      showToast('تم حذف المسابقة.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const toggleQuestionApproval = async (q: GameQuestionDoc) => {
    try {
      await updateDoc(doc(db, 'gameQuestions', q.id), { approved: !q.approved });
      setQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, approved: !item.approved } : item)));
      showToast(!q.approved ? 'تم اعتماد السؤال.' : 'تم سحب اعتماد السؤال.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const deleteQuestion = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'gameQuestions', id));
      setQuestions((prev) => prev.filter((item) => item.id !== id));
      showToast('تم حذف السؤال.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const generateQuestionsBatch = async () => {
    if (!uid) return;
    setGeneratingQs(true);
    try {
      const res = await authFetch('/api/ai/generate-questions', {
        method: 'POST',
        body: JSON.stringify({
          subject: genSubject,
          grade: genGrade,
          system: genSystem,
          difficulty: genDifficulty,
          count: genCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر توليد الأسئلة.');
      const items: any[] = Array.isArray(data.questions) ? data.questions : [];
      if (items.length === 0) {
        showToast('لم يُرجع النموذج أسئلة صالحة.', 'error');
        return;
      }
      let added = 0;
      for (const item of items) {
        const type = item.type === 'true_false' || item.type === 'fill_blank' ? item.type : 'mcq';
        await addDoc(collection(db, 'gameQuestions'), {
          subject: genSubject,
          grade: genGrade,
          system: genSystem,
          lesson: String(item.lesson || '').slice(0, 120),
          difficulty: genDifficulty,
          type,
          text: String(item.text || '').slice(0, 1000),
          options: Array.isArray(item.options) ? item.options.slice(0, 6).map(String) : [],
          correctAnswer: String(item.correctAnswer || '').slice(0, 400),
          explanation: String(item.explanation || '').slice(0, 1000),
          approved: true,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
        added++;
      }
      showToast(`تم توليد وإضافة ${added} سؤالاً معتمداً.`, 'success');
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'حدث خطأ أثناء التوليد.', 'error');
    } finally {
      setGeneratingQs(false);
    }
  };

  if (loading && users.length === 0) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
        <span className="text-sm font-medium">جارٍ تحميل مركز تحكم الإدارة...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">مركز تحكم الإدارة</h1>
          <p className="text-sm text-slate-500 mt-1">
            إدارة المستخدمين، الاشتراكات، طلبات فودافون كاش، الباقات، وسجل التدقيق.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          تحديث البيانات
        </button>
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'إجمالي المستخدمين', value: totalUsersDisplay, sub: `${pendingTeachers} مدرس بانتظار التفعيل`, icon: Users, accent: 'bg-blue-50 text-blue-700' },
              { label: 'طلبات فودافون كاش معلقة', value: pendingPayments, sub: `من إجمالي ${totalPaymentsDisplay} طلب`, icon: Wallet, accent: 'bg-red-50 text-red-700' },
              { label: 'اشتراكات مدفوعة نشطة', value: activePaidSubs, sub: `${suspendedCount} حساب معلّق`, icon: ShieldCheck, accent: 'bg-emerald-50 text-emerald-700' },
              { label: 'المجموعات والامتحانات', value: `${groupCount} / ${examCount}`, sub: `${submissionCount} تسليم طالب`, icon: Layers, accent: 'bg-indigo-50 text-indigo-700' },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                    <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpi.value}</p>
                    <p className="text-xs text-slate-500 mt-1">{kpi.sub}</p>
                  </div>
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${kpi.accent}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">طلبات تفعيل المدرسين</h2>
                <button
                  type="button"
                  onClick={() => {
                    setRoleFilter('teacher');
                    setStatusFilter('pending');
                    onChangeTab('users');
                  }}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  عرض الكل
                </button>
              </div>
              {pendingTeachers === 0 ? (
                <p className="text-sm text-slate-500 py-4">لا توجد طلبات مدرسين معلقة حالياً.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {users
                    .filter((u) => u.role === 'teacher' && u.status === 'pending')
                    .slice(0, 5)
                    .map((t) => (
                      <div key={t.uid} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">{t.displayName}</p>
                          <p className="text-xs text-slate-500">{t.governorate || 'مصر'} · {formatArDate(t.createdAt)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void updateUserStatus(t, 'active', true)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shrink-0"
                        >
                          تفعيل وتوثيق
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">حالة الأنظمة وفودافون كاش</h2>
                <button
                  type="button"
                  onClick={() => onChangeTab('payment_settings')}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  إعدادات الدفع
                </button>
              </div>
              <div className={`p-4 rounded-lg border text-xs space-y-1 ${vfNumber.trim() ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-amber-50 border-amber-200 text-amber-950'}`}>
                <p className="font-bold">
                  {vfNumber.trim()
                    ? `محفظة فودافون كاش مُعدّة (${vfNumber})`
                    : 'تنبيه: لم يتم إدخال رقم محفظة فودافون كاش بعد.'}
                </p>
                <p>
                  المسابقات: {competitions.length} · بنك الأسئلة: {questions.length} ({pendingQuestions} قيد المراجعة) · سجل التدقيق: {auditLogs.length}
                </p>
              </div>
              {health && (
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-700">
                  <span>Gemini API: <strong>{health.geminiConfigured ? 'متصل' : 'مفقود'}</strong></span>
                  <span>Admin Auth: <strong>{health.firebaseAdminAuthReady ? 'جاهز' : 'مفقود'}</strong></span>
                  <span>Admin DB: <strong>{health.firebaseAdminDbReady ? 'جاهز' : 'يتطلب Service Account'}</strong></span>
                  <span>Storage Admin: <strong>{health.storageAdminReady ? 'جاهز' : 'مفقود'}</strong></span>
                  <span>LiveKit SFU: <strong>{health.livekitConfigured ? 'مُفعّل' : 'غير مُعد'}</strong></span>
                  <span>PIN Secret: <strong>{health.pinSecretStable ? 'ثابت' : 'غير ثابت'}</strong></span>
                  <span>الدردشة: <strong className="font-mono">{health.models.chat}</strong></span>
                  <span>التضمين: <strong className="font-mono">{health.models.embedding}</strong></span>
                </div>
              )}
              {health && !health.firebaseAdminDbReady && (
                <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    العمليات الحساسة (اعتماد المدفوعات، تعديل الاشتراكات، نشر الامتحانات، الترحيل، عرض الإيصالات الخاصة) تتوقف تلقائياً (Fail-Closed) لحين ضبط <span className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span> أو صلاحيات ADC على الخادم.
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* USERS */}
      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="بحث بالاسم، البريد، المحافظة، أو UID..."
                className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="all">كل الأدوار</option>
              <option value="student">طالب</option>
              <option value="teacher">مدرس</option>
              <option value="admin">إدارة</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="all">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="pending">بانتظار التفعيل</option>
              <option value="suspended">معلّق</option>
            </select>
            <select value={planFilter} onChange={(e) => setPlanFilter(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="all">كل الباقات</option>
              <option value="FREE_STUDENT">FREE_STUDENT</option>
              <option value="free">free</option>
              <option value="teacher_pro">teacher_pro</option>
              <option value="institution">institution</option>
            </select>
            <button
              type="button"
              disabled={migratingStudents}
              onClick={() => void handleMigrateStudentsFree()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
            >
              {migratingStudents ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              ترحيل الطلاب لـ FREE_STUDENT ({legacyStudentsNeedingMigration})
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 text-xs text-slate-500 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">الاسم</th>
                  <th className="py-3 px-4">الدور</th>
                  <th className="py-3 px-4">الباقة</th>
                  <th className="py-3 px-4">الحالة</th>
                  <th className="py-3 px-4">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{u.displayName}</p>
                      <p className="text-xs text-slate-500">
                        {userEmailsMap[u.uid] ? <span dir="ltr" className="font-mono">{userEmailsMap[u.uid]} · </span> : null}
                        {u.governorate || '—'} · {formatArDate(u.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {u.role === 'admin' ? 'إدارة' : u.role === 'teacher' ? 'مدرس' : 'طالب'}
                      {u.role === 'teacher' && u.teacherVerified && (
                        <span className="block text-[11px] text-emerald-700 font-medium">موثّق</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {u.role === 'student' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold">
                          FREE_STUDENT (مجاني دائماً)
                        </span>
                      ) : (
                        <>
                          <span className="font-bold text-slate-800">{u.plan || 'free'}</span>
                          {isTeacherSubscriptionExpired(u) ? (
                            <span className="block text-[11px] text-amber-700 font-semibold">منتهي</span>
                          ) : u.subscriptionExpiresAt && (u.plan === 'teacher_pro' || u.plan === 'institution') ? (
                            <span className="block text-[11px] text-slate-500">حتى {formatArDate(u.subscriptionExpiresAt)}</span>
                          ) : null}
                        </>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span className={u.status === 'active' ? 'text-emerald-700' : u.status === 'pending' ? 'text-amber-700' : 'text-red-700'}>
                        {u.status === 'active' ? 'نشط' : u.status === 'pending' ? 'بانتظار التفعيل' : 'معلّق'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openUserDetail(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          إدارة
                        </button>
                        {u.status !== 'active' && (
                          <button
                            type="button"
                            onClick={() => void updateUserStatus(u, 'active', u.role === 'teacher' ? true : undefined)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            تفعيل
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      لا يوجد مستخدمون مطابقون للبحث.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>معروض {filteredUsers.length} من إجمالي {totalUsersDisplay} مستخدم مسجل</span>
            {usersHasMore && (
              <button
                type="button"
                disabled={loadingMoreUsers}
                onClick={() => void loadMoreUsers()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
              >
                {loadingMoreUsers && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                تحميل المزيد
              </button>
            )}
          </div>
        </div>
      )}

      {/* VODAFONE CASH REQUESTS */}
      {tab === 'vodafone_requests' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder="بحث بالاسم، البريد، رقم الهاتف، أو الرقم المرجعي..."
                className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-200 text-sm"
              />
            </div>
            <select value={reqFilter} onChange={(e) => setReqFilter(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="all">الكل ({paymentRequests.length})</option>
              <option value="pending">قيد المراجعة ({pendingPayments})</option>
              <option value="approved">تم الاعتماد</option>
              <option value="rejected">مرفوض</option>
              <option value="cancelled">ملغى</option>
            </select>
            <input
              type="date"
              value={reqDateFrom}
              onChange={(e) => setReqDateFrom(e.target.value)}
              aria-label="من تاريخ"
              className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white"
            />
          </div>

          {filteredRequests.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-sm text-slate-500">
              لا توجد طلبات فودافون كاش مطابقة للبحث.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((r) => (
                <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-slate-900">{r.userName}</h3>
                        <span className="text-xs text-slate-500" dir="ltr">{r.userEmail}</span>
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
                          {r.status === 'approved' ? 'معتمد' : r.status === 'rejected' ? 'مرفوض' : r.status === 'cancelled' ? 'ملغى' : 'قيد المراجعة'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        الباقة: <strong>{r.planName}</strong> · المبلغ: <strong>{r.amountEgp} ج.م</strong> · المدة: <strong>{r.durationDays} يوم</strong>
                      </p>
                      <p className="text-xs text-slate-500">
                        من رقم: <span dir="ltr" className="font-mono font-bold text-slate-800">{r.senderPhone}</span> · المرجع: <span dir="ltr" className="font-mono font-bold text-slate-800">{r.transactionRef}</span> · {formatArDate(r.createdAt)}
                      </p>
                    </div>
                    {r.receiptStoragePath ? (
                      <button
                        type="button"
                        onClick={() => void openReceiptViewer(r)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        عرض الإيصال الخاص
                      </button>
                    ) : r.receiptUrl ? (
                      <a
                        href={r.receiptUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        إيصال قديم
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                        بدون إيصال مرفوع
                      </span>
                    )}
                  </div>

                  {r.status === 'pending' ? (
                    <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row gap-2.5">
                      <input
                        value={reviewNotes[r.id] || ''}
                        onChange={(e) => setReviewNotes((p) => ({ ...p, [r.id]: e.target.value }))}
                        placeholder="ملاحظة للمستخدم (سبب الرفض أو رقم التأكيد)..."
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyReqId === r.id}
                          onClick={() => void handleReviewPayment(r, 'approved')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {busyReqId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          اعتماد وتفعيل الاشتراك
                        </button>
                        <button
                          type="button"
                          disabled={busyReqId === r.id}
                          onClick={() => void handleReviewPayment(r, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-bold hover:bg-red-100 disabled:opacity-60"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          رفض
                        </button>
                      </div>
                    </div>
                  ) : r.adminNote ? (
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      ملاحظة المراجعة: {r.adminNote}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PAYMENT SETTINGS & CONFIGURABLE PLANS */}
      {tab === 'payment_settings' && (
        <div className="space-y-6">
          <form onSubmit={handleSavePaymentSettings} className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-red-600" />
              <h2 className="text-base font-extrabold text-slate-900">إعدادات محفظة فودافون كاش</h2>
            </div>
            <p className="text-xs text-slate-500">
              يُحفظ هذا الرقم في قاعدة البيانات ويظهر فقط للمستخدمين المسجلين داخل صفحة الاشتراك. لا يتم وضع أي رقم محفظة ثابت داخل كود الواجهة.
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">رقم محفظة فودافون كاش المستقبلة</label>
                <input
                  dir="ltr"
                  value={vfNumber}
                  onChange={(e) => setVfNumber(e.target.value)}
                  placeholder="010xxxxxxxx"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-left font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم صاحب المحفظة (اختياري)</label>
                <input
                  value={vfHolder}
                  onChange={(e) => setVfHolder(e.target.value)}
                  placeholder="مثال: سعيد أحمد"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">تعليمات التحويل للمستخدمين</label>
              <textarea
                rows={3}
                value={vfInstructions}
                onChange={(e) => setVfInstructions(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-5 text-xs font-semibold text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={vfEnabled} onChange={(e) => setVfEnabled(e.target.checked)} />
                تفعيل استقبال طلبات فودافون كاش
              </label>
              <label className="inline-flex items-center gap-2 text-emerald-800">
                <input type="checkbox" checked readOnly disabled />
                رفع صورة الإيصال إلزامي دائماً (مقفل أمنياً)
              </label>
              <label className="inline-flex items-center gap-2">
                <span>الحد الأقصى لحجم الإيصال (MB):</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={vfMaxReceiptMb}
                  onChange={(e) => setVfMaxReceiptMb(Math.max(1, Math.min(10, Number(e.target.value) || 5)))}
                  className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-xs tabular-nums"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={savingVf}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 disabled:opacity-60"
            >
              {savingVf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              حفظ إعدادات فودافون كاش
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {DEFAULT_PLANS.map((dp) => {
              const draft = planDrafts[dp.id] || {
                name: dp.name,
                audience: dp.audience,
                priceEgp: dp.priceEgp,
                durationDays: dp.durationDays || 30,
                aiDailyLimit: dp.aiDailyLimit,
                featuresText: dp.features.join('\n'),
                active: true,
              };
              return (
                <div key={dp.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">اسم الباقة ({dp.id})</label>
                      <input
                        value={draft.name}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, name: e.target.value } }))}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">الفئة المستهدفة</label>
                      <input
                        value={draft.audience}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, audience: e.target.value } }))}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {dp.id === 'FREE_STUDENT' ? 'السعر (مقفل: مجاني للأبد)' : 'السعر (ج.م)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={dp.id === 'FREE_STUDENT'}
                        value={dp.id === 'FREE_STUDENT' ? 0 : draft.priceEgp}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, priceEgp: Number(e.target.value) } }))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs tabular-nums disabled:bg-emerald-50 disabled:text-emerald-800 disabled:font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">المدة (يوم)</label>
                      <input
                        type="number"
                        min={1}
                        value={draft.durationDays}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, durationDays: Number(e.target.value) } }))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">حد AI يومي</label>
                      <input
                        type="number"
                        min={0}
                        value={draft.aiDailyLimit}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, aiDailyLimit: Number(e.target.value) } }))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">مميزات الباقة (كل ميزة في سطر)</label>
                    <textarea
                      rows={3}
                      value={draft.featuresText}
                      onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, featuresText: e.target.value } }))}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        onChange={(e) => setPlanDrafts((p) => ({ ...p, [dp.id]: { ...draft, active: e.target.checked } }))}
                      />
                      مفعّلة ومعروضة
                    </label>
                    <button
                      type="button"
                      disabled={savingPlanId === dp.id}
                      onClick={() => void savePlan(dp)}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-60"
                    >
                      {savingPlanId === dp.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      حفظ الباقة
                    </button>
                  </div>
                  {plans.some((p) => p.id === dp.id) && (
                    <p className="text-[11px] text-emerald-700">متزامنة مع قاعدة البيانات</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* COMPETITIONS */}
      {tab === 'competitions' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <form onSubmit={handleSaveCompetition} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingCompId ? 'تعديل المسابقة' : 'إنشاء مسابقة جديدة'}
              </h2>
              {editingCompId && (
                <button type="button" onClick={resetCompForm} className="text-xs text-slate-500 hover:text-slate-800">
                  إلغاء التعديل
                </button>
              )}
            </div>
            <input type="text" value={compTitle} onChange={(e) => setCompTitle(e.target.value)} required placeholder="اسم المسابقة" className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" />
            <textarea rows={2} value={compDesc} onChange={(e) => setCompDesc(e.target.value)} placeholder="الوصف" className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <select value={compSystem} onChange={(e) => setCompSystem(e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={compGrade} onChange={(e) => setCompGrade(e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select value={compSubject} onChange={(e) => setCompSubject(e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={compStatus} onChange={(e) => setCompStatus(e.target.value as any)} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                <option value="open">مفتوحة</option>
                <option value="upcoming">قريباً</option>
                <option value="closed">مغلقة</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" min={0} value={compMcq} onChange={(e) => setCompMcq(Number(e.target.value))} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm tabular-nums" title="اختياري" />
              <input type="number" min={0} value={compFill} onChange={(e) => setCompFill(Number(e.target.value))} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm tabular-nums" title="أكمل" />
              <input type="number" min={0} value={compEssay} onChange={(e) => setCompEssay(Number(e.target.value))} className="px-2.5 py-2 rounded-lg border border-slate-200 text-sm tabular-nums" title="مقالي" />
            </div>
            <button type="submit" disabled={savingComp} className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60">
              {savingComp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {editingCompId ? 'حفظ التعديلات' : 'نشر المسابقة'}
            </button>
          </form>

          <div className="lg:col-span-3 space-y-3">
            {competitions.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
                لا توجد مسابقات حالياً.
              </div>
            ) : (
              competitions.map((c) => (
                <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-amber-600 shrink-0" />
                      <h3 className="text-base font-bold text-slate-900">{c.title}</h3>
                    </div>
                    <p className="text-xs text-slate-500">
                      {c.subject} · {c.grade} · {c.system} — {c.mcqCount} اختياري، {c.fillCount} أكمل، {c.essayCount} مقالي
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" onClick={() => startEditComp(c)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">
                      <Edit3 className="w-3.5 h-3.5" /> تعديل
                    </button>
                    <button type="button" onClick={() => void handleDeleteComp(c.id)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-xs font-semibold text-red-700">
                      <Trash2 className="w-3.5 h-3.5" /> حذف
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* GAME QUESTIONS */}
      {tab === 'questions' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-700" />
              <h2 className="text-base font-bold text-slate-900">توليد دفعة أسئلة معتمدة بالذكاء الاصطناعي</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <select value={genSubject} onChange={(e) => setGenSubject(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={genGrade} onChange={(e) => setGenGrade(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select value={genSystem} onChange={(e) => setGenSystem(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={genDifficulty} onChange={(e) => setGenDifficulty(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
                <option value="easy">سهل</option>
                <option value="medium">متوسط</option>
                <option value="hard">متقدم</option>
              </select>
              <input type="number" min={3} max={20} value={genCount} onChange={(e) => setGenCount(Math.max(3, Math.min(20, Number(e.target.value) || 5)))} className="px-3 py-2 rounded-lg border border-slate-200 text-sm tabular-nums" />
              <button type="button" disabled={generatingQs} onClick={() => void generateQuestionsBatch()} className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60">
                {generatingQs ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                توليد الآن
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">بنك الأسئلة ({filteredQuestions.length})</h3>
              <select value={qFilter} onChange={(e) => setQFilter(e.target.value as any)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white">
                <option value="all">الكل</option>
                <option value="pending">بانتظار الاعتماد</option>
                <option value="approved">معتمد</option>
              </select>
            </div>
            <div className="divide-y divide-slate-100">
              {filteredQuestions.map((q) => (
                <div key={q.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1 flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{q.text}</p>
                    <p className="text-xs text-slate-500">
                      {q.subject} · {q.grade} · الإجابة: <span className="font-semibold text-slate-700">{q.correctAnswer}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" onClick={() => void toggleQuestionApproval(q)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${q.approved ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                      {q.approved ? 'معتمد' : 'اعتماد الآن'}
                    </button>
                    <button type="button" onClick={() => void deleteQuestion(q.id)} className="p-1.5 rounded-lg text-red-600 hover:bg-red-50">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOGS, MIGRATIONS & SUBSCRIPTION EVENTS */}
      {tab === 'audit_logs' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-700" />
                <h2 className="text-base font-bold text-slate-900">أداة ترحيل البيانات الآمنة (Versioned Idempotent Migrations)</h2>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">لا تحذف أي بيانات أو مجموعات</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={migrationStep}
                onChange={(e) => setMigrationStep(e.target.value as any)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white font-semibold"
              >
                <option value="all">الكل (all)</option>
                <option value="groups">groups — أعضاء المجموعات</option>
                <option value="exams">exams — عزل مفاتيح الإجابة</option>
                <option value="pdfs">pdfs — ملكية وظهور الملفات</option>
                <option value="payments">payments — توحيد المراجع</option>
                <option value="teachers">teachers — حالات المدرسين</option>
                <option value="students">students — FREE_STUDENT</option>
                <option value="notes">notes — نقل ملاحظات الإدارة لـ adminPrivate</option>
                <option value="leaderboards">leaderboards — بناء لوحة الصدارة العامة</option>
              </select>
              <button
                type="button"
                disabled={migrationBusy}
                onClick={() => void handleRunMigration(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
              >
                {migrationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                فحص تجريبي (Dry-Run)
              </button>
              <button
                type="button"
                disabled={migrationBusy}
                onClick={() => void handleRunMigration(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-60"
              >
                {migrationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                تنفيذ الترحيل (Apply)
              </button>
            </div>
            {migrationResult && (
              <pre dir="ltr" className="text-[11px] bg-slate-950 text-emerald-300 p-3 rounded-lg overflow-x-auto max-h-60">
                {JSON.stringify(migrationResult, null, 2)}
              </pre>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-teal-700" />
              <h2 className="text-base font-bold text-slate-900">سجل تفعيل وتعديلات الاشتراكات ({subEvents.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 text-xs text-slate-500 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">المستخدم (UID)</th>
                    <th className="py-3 px-4">الباقة</th>
                    <th className="py-3 px-4">الإجراء</th>
                    <th className="py-3 px-4">المدة / الانتهاء</th>
                    <th className="py-3 px-4">السبب</th>
                    <th className="py-3 px-4">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {subEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-3 px-4 font-mono text-slate-600">{ev.userId.slice(0, 12)}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{ev.planId}</td>
                      <td className="py-3 px-4 text-slate-700">{ev.action}</td>
                      <td className="py-3 px-4 text-slate-600">
                        {ev.durationDays ? `${ev.durationDays} يوم` : '—'}
                        {ev.expiresAt ? ` (${formatArDate(ev.expiresAt)})` : ''}
                      </td>
                      <td className="py-3 px-4 text-slate-700 max-w-xs truncate">{ev.reason || '—'}</td>
                      <td className="py-3 px-4 text-slate-500">{formatArDate(ev.createdAt)}</td>
                    </tr>
                  ))}
                  {subEvents.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        لا توجد أحداث اشتراك مسجّلة بعد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-700" />
              <h2 className="text-base font-bold text-slate-900">سجل التدقيق غير القابل للتعديل ({auditLogs.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 text-xs text-slate-500 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">الإجراء</th>
                    <th className="py-3 px-4">الهدف</th>
                    <th className="py-3 px-4">التفاصيل</th>
                    <th className="py-3 px-4">المنفّذ</th>
                    <th className="py-3 px-4">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{log.action}</td>
                      <td className="py-3 px-4 text-slate-600">{log.targetType}: {log.targetId.slice(0, 18)}</td>
                      <td className="py-3 px-4 text-slate-700 max-w-xs truncate">{log.details || '—'}</td>
                      <td className="py-3 px-4 text-slate-500" dir="ltr">{log.actorEmail || log.actorUid.slice(0, 10)}</td>
                      <td className="py-3 px-4 text-slate-500">{formatArDate(log.createdAt)}</td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        لا توجد أحداث مسجّلة في سجل التدقيق بعد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* AI USAGE LOGS */}
      {tab === 'ai_logs' && (
        <div className="space-y-4">
          {aiStats && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">طلبات الجلسة الحالية</p>
                <p className="text-xl font-bold text-slate-900 tabular-nums mt-1">{aiStats.totalRecorded}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">متوسط TTFT</p>
                <p className="text-xl font-bold text-blue-700 tabular-nums mt-1">{aiStats.avgTtftMs} ms</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">متوسط الزمن الكلي</p>
                <p className="text-xl font-bold text-slate-900 tabular-nums mt-1">{aiStats.avgTotalMs} ms</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">الأخطاء</p>
                <p className="text-xl font-bold text-red-600 tabular-nums mt-1">{aiStats.errorCount}</p>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">سجل استخدام الذكاء الاصطناعي المخزّن ({aiLogs.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 text-xs text-slate-500 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">الميزة</th>
                    <th className="py-3 px-4">النموذج</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4">الزمن</th>
                    <th className="py-3 px-4">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {aiLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-4 font-medium text-slate-900">{log.feature}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">{log.model}</td>
                      <td className="py-3 px-4 text-xs font-semibold">{log.status === 'ok' ? 'ناجح' : log.status === 'rate_limited' ? 'حد الطلبات' : 'خطأ'}</td>
                      <td className="py-3 px-4 font-mono text-xs">{typeof log.latencyMs === 'number' ? `${log.latencyMs} ms` : '—'}</td>
                      <td className="py-3 px-4 text-xs text-slate-500">{formatArDate(log.createdAt)}</td>
                    </tr>
                  ))}
                  {aiLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        لا توجد سجلات استخدام مخزنة بعد (يتطلب الكتابة الخادمية ضبط FIREBASE_SERVICE_ACCOUNT_JSON).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* USER DETAIL MODAL */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4" dir="rtl">
          <div className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold">{selectedUser.displayName}</h2>
                <p className="text-xs text-slate-300">
                  {selectedUser.role === 'teacher' ? 'مدرس' : selectedUser.role === 'admin' ? 'إدارة' : 'طالب'}
                  {selectedUserEmail ? ` · ${selectedUserEmail}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedUser(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50">
              {loadingUserDetail ? (
                <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-blue-700" /></div>
              ) : (
                <>
                  {/* Status actions */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs space-y-0.5">
                      <p className="font-bold text-slate-900">حالة الحساب: {selectedUser.status === 'active' ? 'نشط' : selectedUser.status === 'pending' ? 'بانتظار التفعيل' : 'معلّق'}</p>
                      <p className="text-slate-500">المحافظة: {selectedUser.governorate || '—'} · الصف: {selectedUser.grade || '—'}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedUser.role === 'teacher' && !selectedUser.teacherVerified && (
                        <button type="button" onClick={() => void updateUserStatus(selectedUser, 'active', true)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                          اعتماد وتوثيق المدرس
                        </button>
                      )}
                      {selectedUser.status !== 'active' && (
                        <button type="button" onClick={() => void updateUserStatus(selectedUser, 'active')} className="px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-bold">
                          استعادة وتفعيل
                        </button>
                      )}
                      {selectedUser.role !== 'admin' && selectedUser.status !== 'suspended' && (
                        <button type="button" onClick={() => void updateUserStatus(selectedUser, 'suspended')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">
                          تعليق الحساب
                        </button>
                      )}
                      {selectedUser.role !== 'admin' && (
                        <button
                          type="button"
                          disabled={revokingSessions}
                          onClick={() => void handleRevokeUserSessions()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100 disabled:opacity-60"
                        >
                          {revokingSessions ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                          إنهاء كل الجلسات
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Role-aware Subscription Editor */}
                  {selectedUser.role === 'student' ? (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-sm">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        حساب طالب — مجاني 100% دائماً (FREE_STUDENT)
                      </div>
                      <p className="text-xs text-emerald-900 leading-relaxed">
                        حسابات الطلاب لا تتطلب أبداً دفعاً أو تجديداً أو تفعيل اشتراك يدوي، ولا يمكن فرض باقة مدفوعة عليها من لوحة الإدارة.
                      </p>
                      {(selectedUser.plan !== 'FREE_STUDENT' || selectedUser.subscriptionStatus !== 'free' || selectedUser.status === 'pending') && (
                        <button
                          type="button"
                          disabled={savingUserDetail}
                          onClick={() => void handleUpdateUserSubscription()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60"
                        >
                          {savingUserDetail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          تثبيت FREE_STUDENT وتفعيل الحساب
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                      <h3 className="text-sm font-extrabold text-slate-900">إدارة اشتراك المدرس والباقة</h3>
                      <p className="text-xs text-slate-500">
                        الباقة الحالية: <strong>{selectedUser.plan || 'free'}</strong> · الحالة: <strong>{isTeacherSubscriptionExpired(selectedUser) ? 'منتهي' : selectedUser.subscriptionStatus || 'free'}</strong>
                        {selectedUser.subscriptionExpiresAt ? ` · تنتهي: ${formatArDate(selectedUser.subscriptionExpiresAt)}` : ''}
                      </p>
                      <div className="grid sm:grid-cols-3 gap-2.5">
                        <select value={subPlanEdit} onChange={(e) => setSubPlanEdit(e.target.value as PlanId)} className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                          <option value="free">free (بدون اشتراك مدفوع)</option>
                          <option value="teacher_pro">teacher_pro (المدرس المحترف)</option>
                          <option value="institution">institution (المدارس والسناتر)</option>
                        </select>
                        <select value={subActionEdit} onChange={(e) => setSubActionEdit(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                          <option value="activated">تفعيل باقة جديدة</option>
                          <option value="extended">تمديد المدة</option>
                          <option value="shortened">تقليص المدة</option>
                          <option value="changed">تغيير الباقة</option>
                          <option value="granted_free">منح مجاني مؤقت</option>
                          <option value="revoked">إلغاء الاشتراك</option>
                        </select>
                        <input type="number" min={0} max={3650} value={subDaysEdit} onChange={(e) => setSubDaysEdit(Number(e.target.value))} placeholder="عدد الأيام" className="px-3 py-2 rounded-lg border border-slate-300 text-xs tabular-nums" />
                      </div>
                      <input value={subReasonEdit} onChange={(e) => setSubReasonEdit(e.target.value)} placeholder="سبب التعديل (يُسجّل في سجل التدقيق)..." className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                      <button type="button" disabled={savingUserDetail} onClick={() => void handleUpdateUserSubscription()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-60">
                        {savingUserDetail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        حفظ تحديث اشتراك المدرس
                      </button>
                    </div>
                  )}

                  {/* Joined Groups — remove WITHOUT suspending account */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <h3 className="text-sm font-extrabold text-slate-900">المجموعات المنضم إليها ({selectedUserGroups.length})</h3>
                    {selectedUserGroups.length === 0 ? (
                      <p className="text-xs text-slate-500">غير منضم لأي مجموعة حالياً.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {selectedUserGroups.map((jg) => (
                          <div key={jg.groupId} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <div>
                              <p className="font-bold text-slate-900">{jg.groupName || jg.groupId}</p>
                              <p className="text-slate-500">{jg.subject || '—'} · الحالة: {jg.status || 'approved'}</p>
                            </div>
                            <button
                              type="button"
                              disabled={savingUserDetail}
                              onClick={() => void handleRemoveUserFromGroup(jg.groupId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 font-bold hover:bg-red-50"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              إزالة من المجموعة
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Admin notes (adminPrivate/{uid}) */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <h3 className="text-sm font-extrabold text-slate-900">ملاحظات الإدارة (معزولة في adminPrivate للمالك فقط)</h3>
                    <textarea rows={2} value={userAdminNote} onChange={(e) => setUserAdminNote(e.target.value)} placeholder="أضف ملاحظة داخلية حول هذا الحساب..." className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                    <button type="button" disabled={savingUserDetail} onClick={() => void saveUserAdminNote()} className="px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 hover:bg-slate-50">
                      حفظ الملاحظة الخاصة
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* OWNER AUTHENTICATED RECEIPT VIEWER MODAL */}
      {receiptModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4" dir="rtl">
          <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3">
              <h3 className="text-sm font-extrabold truncate">{receiptModal.title}</h3>
              <div className="flex items-center gap-2 shrink-0">
                {receiptModal.objectUrl && (
                  <button
                    type="button"
                    onClick={() => setReceiptModal((p) => (p ? { ...p, zoomed: !p.zoomed } : null))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-semibold hover:bg-slate-700"
                  >
                    {receiptModal.zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                    {receiptModal.zoomed ? 'تصغير' : 'تكبير'}
                  </button>
                )}
                <button type="button" onClick={closeReceiptViewer} className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[320px]">
              {receiptModal.loading ? (
                <div className="flex items-center gap-2 text-slate-600 text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
                  جارٍ جلب الإيصال بشكل آمن...
                </div>
              ) : receiptModal.error ? (
                <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-semibold px-4 py-3 rounded-lg max-w-md text-center">
                  {receiptModal.error}
                </div>
              ) : receiptModal.objectUrl ? (
                <img
                  src={receiptModal.objectUrl}
                  alt={receiptModal.title}
                  className={`rounded-lg shadow-md transition-transform ${receiptModal.zoomed ? 'max-w-none w-[160%]' : 'max-h-[72vh] max-w-full object-contain'}`}
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
