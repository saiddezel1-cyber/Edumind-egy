import React, { useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import QRCode from 'qrcode';
import {
  collection,
  addDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  Video,
  Award,
  Sparkles,
  CheckCircle2,
  Clock,
  BookOpen,
  Trophy,
  Users,
  Printer,
  Gamepad2,
  Camera,
  Trash2,
  Loader2,
  Flame,
  AlertCircle,
  TrendingUp,
  FolderOpen,
  Lock,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { sanitizeFileName, uploadWithProgress, safeDeleteStoragePath } from '../lib/storage';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import {
  GroupDoc,
  ExamDoc,
  ExamQuestionDoc,
  SubmissionDoc,
  CompetitionDoc,
  CertificateDoc,
  NotificationDoc,
  JoinedGroupEntry,
} from '../types';
import {
  PLATFORM_MISSIONS,
  getPeriodKey,
  getLevelTitle,
  LEVEL_XP_STEP,
  generateCertCode,
  formatArDate,
  playTone,
  GRADES,
  EDUCATION_SYSTEMS,
  TRACKS,
  GOVERNORATES,
  SUBJECTS,
} from '../lib/constants';
import { handleFirestoreError, OperationType, getFriendlyErrorMessage } from '../lib/firestoreErrors';
import { EduAiModule } from './EduAiModule';
import { EduGamesModule } from './EduGamesModule';
import { PdfCenterModule } from './PdfCenterModule';
import { LiveClassroomModal } from './LiveClassroomModal';
import { PWAInstallButton } from './PWAInstallButton';
import { GroupDetailModal } from './GroupDetailModal';

export type StudentTab =
  | 'overview'
  | 'groups'
  | 'exams'
  | 'results'
  | 'ai'
  | 'games'
  | 'missions'
  | 'competitions'
  | 'certificates'
  | 'library'
  | 'notifications'
  | 'settings';

export const StudentPortal: React.FC<{
  tab: StudentTab;
  onChangeTab: (t: StudentTab) => void;
}> = ({ tab, onChangeTab }) => {
  const { profile, privateInfo, firebaseUser, updateProfileInfo, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';

  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<GroupDoc[]>([]);
  const [pendingGroups, setPendingGroups] = useState<JoinedGroupEntry[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<GroupDoc | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joiningGroup, setJoiningGroup] = useState(false);
  const [activeCallGroup, setActiveCallGroup] = useState<GroupDoc | null>(null);

  const [exams, setExams] = useState<ExamDoc[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionDoc[]>([]);
  const [claimedIds, setClaimedIds] = useState<string[]>([]);
  const [claimingMissionId, setClaimingMissionId] = useState<string | null>(null);
  const [competitions, setCompetitions] = useState<CompetitionDoc[]>([]);
  const [certificates, setCertificates] = useState<CertificateDoc[]>([]);
  const [certQrs, setCertQrs] = useState<Record<string, string>>({});
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);

  // Active exam runner state
  const [preStartExam, setPreStartExam] = useState<ExamDoc | null>(null);
  const [loadingExam, setLoadingExam] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [takingExam, setTakingExam] = useState<ExamDoc | null>(null);
  const [examQuestions, setExamQuestions] = useState<ExamQuestionDoc[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tabLeaves, setTabLeaves] = useState(0);
  const [submittingExam, setSubmittingExam] = useState(false);

  // Full student profile settings state
  const [editName, setEditName] = useState(profile?.displayName || '');
  const [editAge, setEditAge] = useState<string>(privateInfo?.age ? String(privateInfo.age) : '');
  const [editSystem, setEditSystem] = useState(profile?.system || EDUCATION_SYSTEMS[0]);
  const [editGrade, setEditGrade] = useState(profile?.grade || GRADES[2]);
  const [editTrack, setEditTrack] = useState(profile?.track || TRACKS[0]);
  const [editGovernorate, setEditGovernorate] = useState(profile?.governorate || GOVERNORATES[0]);
  const [editPhone, setEditPhone] = useState(privateInfo?.phone || '');
  const [editSubjects, setEditSubjects] = useState<string[]>(privateInfo?.subjects || []);
  const [savingProfile, setSavingProfile] = useState(false);

  // Avatar upload state
  const [avatarProgress, setAvatarProgress] = useState<number | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditName(profile?.displayName || '');
    if (profile?.system) setEditSystem(profile.system);
    if (profile?.grade) setEditGrade(profile.grade);
    if (profile?.track) setEditTrack(profile.track);
    if (profile?.governorate) setEditGovernorate(profile.governorate);
  }, [profile?.displayName, profile?.system, profile?.grade, profile?.track, profile?.governorate]);

  useEffect(() => {
    setEditAge(privateInfo?.age ? String(privateInfo.age) : '');
    setEditPhone(privateInfo?.phone || '');
    setEditSubjects(Array.isArray(privateInfo?.subjects) ? privateInfo.subjects : []);
  }, [privateInfo?.age, privateInfo?.phone, privateInfo?.subjects]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('join');
    if (code) {
      setJoinCodeInput(code.trim().toUpperCase());
      onChangeTab('groups');
    }
  }, []);

  const loadJoinedGroups = async (): Promise<{ approved: GroupDoc[]; pending: JoinedGroupEntry[] }> => {
    if (!uid) return { approved: [], pending: [] };
    const approved: GroupDoc[] = [];
    const pending: JoinedGroupEntry[] = [];
    const seen = new Set<string>();
    try {
      // Strictly query the student's own joinedGroups index (never attempt blocked global groups list)
      const joinedSnap = await getDocs(
        query(collection(db, 'users', uid, 'joinedGroups'), limit(40))
      );
      for (const jDoc of joinedSnap.docs) {
        const gid = jDoc.id;
        if (seen.has(gid)) continue;
        seen.add(gid);
        const entry = { groupId: gid, ...(jDoc.data() as any) } as JoinedGroupEntry;
        if (entry.status === 'pending') {
          pending.push(entry);
          continue;
        }
        if (entry.status === 'rejected') {
          continue;
        }
        try {
          const gSnap = await getDoc(doc(db, 'groups', gid));
          if (gSnap.exists() && gSnap.data()?.archived !== true) {
            approved.push({ id: gSnap.id, ...(gSnap.data() as any) } as GroupDoc);
          }
        } catch {
          // Membership might still be awaiting teacher approval or group was archived
          pending.push({ ...entry, status: 'pending' });
        }
      }
    } catch {
      // keep whatever was safely loaded
    }
    return { approved, pending };
  };

  const loadAuthorizedExams = async (): Promise<ExamDoc[]> => {
    if (!uid) return [];
    const examMap = new Map<string, ExamDoc>();
    // 1. Explicit public exams only
    try {
      const pubSnap = await getDocs(
        query(
          collection(db, 'exams'),
          where('isPublic', '==', true),
          where('status', 'in', ['live', 'scheduled']),
          limit(40)
        )
      );
      pubSnap.docs.forEach((d) => examMap.set(d.id, { id: d.id, ...(d.data() as any) } as ExamDoc));
    } catch {
      // ignore if index missing or none exist
    }
    // 2. Server-authoritative per-student examAccess registry (group-assigned exams)
    try {
      const accessSnap = await getDocs(query(collection(db, 'users', uid, 'examAccess'), limit(60)));
      const missingIds = accessSnap.docs.map((d) => d.id).filter((id) => !examMap.has(id));
      const fetched = await Promise.allSettled(missingIds.map((id) => getDoc(doc(db, 'exams', id))));
      for (const r of fetched) {
        if (r.status === 'fulfilled' && r.value.exists()) {
          const ex = { id: r.value.id, ...(r.value.data() as any) } as ExamDoc;
          if (['live', 'scheduled', 'completed'].includes(ex.status)) {
            examMap.set(ex.id, ex);
          }
        }
      }
    } catch {
      // student has no examAccess entries yet
    }
    return Array.from(examMap.values());
  };

  const loadAll = async () => {
    if (!uid) return;
    setLoading(true);
    try {
      const [groupData, authorizedExams, sSnap, cSnap, compSnap, certSnap, nSnap] = await Promise.all([
        loadJoinedGroups(),
        loadAuthorizedExams(),
        getDocs(query(collection(db, 'submissions'), where('studentId', '==', uid), limit(60))).catch(() => null),
        getDocs(query(collection(db, 'missionClaims'), where('userId', '==', uid), limit(60))).catch(() => null),
        getDocs(query(collection(db, 'competitions'), where('status', 'in', ['upcoming', 'open', 'closed']), limit(20))).catch(() => null),
        getDocs(query(collection(db, 'certificates'), where('studentId', '==', uid), limit(20))).catch(() => null),
        getDocs(query(collection(db, 'notifications'), where('userId', '==', uid), limit(30))).catch(() => null),
      ]);
      setGroups(groupData.approved);
      setPendingGroups(groupData.pending);
      setExams(authorizedExams);
      setSubmissions(sSnap ? sSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as SubmissionDoc)) : []);
      setClaimedIds(cSnap ? cSnap.docs.map((d) => d.id) : []);
      setCompetitions(compSnap ? compSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as CompetitionDoc)) : []);
      const certs = certSnap ? certSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as CertificateDoc)) : [];
      setCertificates(certs);
      setNotifications(nSnap ? nSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as NotificationDoc)) : []);

      const qrMap: Record<string, string> = {};
      for (const c of certs) {
        try {
          qrMap[c.id] = await QRCode.toDataURL(`${window.location.origin}/#verify?code=${c.verificationCode}`, { width: 120, margin: 1 });
        } catch {
          // ignore
        }
      }
      setCertQrs(qrMap);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'student_portal');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [uid]);

  const submitExamRef = useRef<() => Promise<void>>(async () => {});

  // Exam timer + tab visibility tracking
  useEffect(() => {
    if (!takingExam || examQuestions.length === 0) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(t);
          void submitExamRef.current();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    const onVis = () => {
      if (document.hidden) setTabLeaves((c) => c + 1);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [takingExam, examQuestions.length]);

  const handleJoinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
    if (code.length < 4 || !profile) {
      showToast('يرجى إدخال رمز انضمام صحيح (مثال: EM-XXXXXX).', 'error');
      return;
    }
    setJoiningGroup(true);
    try {
      // Preferred: trusted backend atomic join endpoint
      const resp = await authFetch('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify({ joinCode: code }),
      });

      if (resp.ok) {
        const data = await resp.json();
        setJoinCodeInput('');
        if (data.status === 'pending') {
          showToast('تم إرسال طلب انضمامك وهو الآن في انتظار موافقة المدرس.', 'info');
        } else if (data.alreadyMember) {
          showToast(`أنت منضم بالفعل إلى مجموعة "${data.groupName || ''}".`, 'info');
        } else {
          showToast(`تم الانضمام إلى مجموعة "${data.groupName || ''}" بنجاح!`, 'success');
        }
        await loadAll();
        return;
      }

      // CRITICAL FIX: When Admin DB is not configured (503), read ONLY groupJoinCodes/{code},
      // then commit members/{uid} + joinedGroups/{groupId} FIRST (BEFORE reading groups/{groupId}!).
      if (resp.status === 503) {
        const jSnap = await getDoc(doc(db, 'groupJoinCodes', code));
        if (!jSnap.exists()) {
          showToast('لم يتم العثور على مجموعة بهذا الرمز. تأكد من صحة الرمز مع مدرسك.', 'error');
          return;
        }
        const jData = jSnap.data() as any;
        const groupId = String(jData?.groupId || '');
        const teacherId = String(jData?.teacherId || '');
        if (!groupId) {
          showToast('بيانات رمز الانضمام غير مكتملة. اطلب رمزاً جديداً من مدرسك.', 'error');
          return;
        }
        const existingMem = await getDoc(doc(db, 'groups', groupId, 'members', uid)).catch(() => null);
        if (existingMem && existingMem.exists()) {
          const st = existingMem.data()?.status;
          showToast(
            st === 'pending'
              ? 'لديك طلب انضمام سابق في انتظار موافقة المدرس.'
              : 'أنت منضم بالفعل إلى هذه المجموعة.',
            'info'
          );
          setJoinCodeInput('');
          await loadAll();
          return;
        }
        const requiresApproval = Boolean(jData?.requiresApproval);
        const memberStatus = requiresApproval ? 'pending' : 'approved';
        const batch = writeBatch(db);
        batch.set(doc(db, 'groups', groupId, 'members', uid), {
          groupId,
          teacherId,
          studentId: uid,
          studentName: profile.displayName.slice(0, 100),
          status: memberStatus,
          joinedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'users', uid, 'joinedGroups', groupId), {
          groupId,
          groupName: String(jData?.groupName || '').slice(0, 120),
          subject: String(jData?.subject || '').slice(0, 80),
          teacherName: String(jData?.teacherName || '').slice(0, 100),
          status: memberStatus,
          joinedAt: serverTimestamp(),
        });
        await batch.commit();

        setJoinCodeInput('');
        if (memberStatus === 'pending') {
          showToast('طلب انضمامك في انتظار موافقة المدرس.', 'info');
        } else {
          // Now that the member doc exists, reading groups/{groupId} is 100% authorized!
          const gSnap = await getDoc(doc(db, 'groups', groupId)).catch(() => null);
          const gName = gSnap?.exists() ? gSnap.data()?.name : jData?.groupName || '';
          showToast(`تم الانضمام إلى مجموعة "${gName}" بنجاح!`, 'success');
        }
        await loadAll();
        return;
      }

      const errData = await resp.json().catch(() => ({}));
      showToast(errData.error || 'تعذر الانضمام إلى المجموعة بهذا الرمز.', 'error');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setJoiningGroup(false);
    }
  };

  // Auto-save exam draft answers to localStorage while taking exam
  useEffect(() => {
    if (!takingExam || !uid) return;
    try {
      localStorage.setItem(`edumind_exam_${takingExam.id}_${uid}`, JSON.stringify(answers));
    } catch {
      // ignore storage quota errors
    }
  }, [answers, takingExam, uid]);

  const requestStartExam = (exam: ExamDoc) => {
    setPreStartExam(exam);
  };

  const startExamConfirmed = async (exam: ExamDoc) => {
    setLoadingExam(true);
    try {
      const qSnap = await getDocs(collection(db, 'exams', exam.id, 'questions'));
      let qs = qSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) } as ExamQuestionDoc))
        .sort((a, b) => a.order - b.order);
      if (qs.length === 0) {
        showToast('هذا الامتحان لا يحتوي على أسئلة منشورة بعد.', 'error');
        return;
      }
      if (exam.shuffleQuestions) {
        qs = [...qs].sort(() => Math.random() - 0.5);
      }
      if (exam.shuffleOptions) {
        qs = qs.map((q) =>
          q.type === 'mcq' && Array.isArray(q.options) && q.options.length > 1
            ? { ...q, options: [...q.options].sort(() => Math.random() - 0.5) }
            : q
        );
      }
      // Restore draft answers if present
      let restored: Record<string, string> = {};
      try {
        const raw = localStorage.getItem(`edumind_exam_${exam.id}_${uid}`);
        if (raw) restored = JSON.parse(raw);
      } catch {
        // ignore
      }
      setExamQuestions(qs);
      setAnswers(restored);
      setCurrentIdx(0);
      setTabLeaves(0);
      setSecondsLeft(Math.max(60, exam.durationMinutes * 60));
      setPreStartExam(null);
      setTakingExam(exam);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'exam'), 'error');
    } finally {
      setLoadingExam(false);
    }
  };

  const submitCurrentExam = async () => {
    if (!takingExam || !profile || submittingExam) return;
    setConfirmSubmitOpen(false);
    setSubmittingExam(true);
    try {
      const resp = await authFetch(`/api/exams/${takingExam.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers, tabLeaveCount: tabLeaves }),
      });

      if (resp.ok) {
        const data = await resp.json();
        try {
          localStorage.removeItem(`edumind_exam_${takingExam.id}_${uid}`);
        } catch {}
        confetti({ particleCount: 70, spread: 60, origin: { y: 0.7 } });
        showToast(
          data.needsManualReview
            ? `تم تسليم الامتحان! الدرجة الموضوعية ${data.score}/${data.maxScore} (+${data.xpEarned} XP) وبانتظار مراجعة المدرس للمقالي.`
            : `أحسنت! نتيجتك المعتمدة ${data.score}/${data.maxScore} (+${data.xpEarned} XP).`,
          'success'
        );
        await refreshProfile();
        setTakingExam(null);
        await loadAll();
        return;
      }

      if (resp.status === 503) {
        await addDoc(collection(db, 'submissions'), {
          examId: takingExam.id,
          examTitle: takingExam.title.slice(0, 180),
          subject: takingExam.subject,
          studentId: uid,
          studentName: profile.displayName.slice(0, 100),
          teacherId: takingExam.teacherId,
          groupId: takingExam.groupId || '',
          answers,
          questionScores: {},
          score: 0,
          maxScore: takingExam.totalPoints,
          status: 'submitted',
          needsManualReview: true,
          tabLeaveCount: tabLeaves,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        try {
          localStorage.removeItem(`edumind_exam_${takingExam.id}_${uid}`);
        } catch {}
        showToast(
          'تم حفظ وتسليم إجاباتك بأمان بانتظار تصحيح المدرس (التصحيح الآلي الخادمي يتطلب ضبط FIREBASE_SERVICE_ACCOUNT_JSON).',
          'info'
        );
        setTakingExam(null);
        await loadAll();
        return;
      }

      const errData = await resp.json().catch(() => ({}));
      showToast(errData.error || 'تعذر تسليم الامتحان.', 'error');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'exam'), 'error');
    } finally {
      setSubmittingExam(false);
    }
  };
  submitExamRef.current = submitCurrentExam;

  const claimMission = async (missionId: string, period: 'daily' | 'weekly') => {
    const periodKey = getPeriodKey(period);
    const claimId = `${uid}_${missionId}_${periodKey}`;
    if (claimedIds.includes(claimId) || claimingMissionId) return;
    setClaimingMissionId(missionId);
    try {
      const resp = await authFetch('/api/missions/claim', {
        method: 'POST',
        body: JSON.stringify({ missionId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setClaimedIds((prev) => [...prev, data.claimId || claimId]);
        await refreshProfile();
        confetti({ particleCount: 80, spread: 70, origin: { y: 0.65 } });
        playTone('xp', true);
        showToast(`رائع! تم إضافة +${data.xpReward} XP لحسابك من الخادم.`, 'success');
        return;
      }
      showToast(
        data.error ||
          'جمع نقاط XP يتم عبر الخادم فقط لحماية النزاهة. يتطلب ضبط FIREBASE_SERVICE_ACCOUNT_JSON.',
        resp.status === 503 ? 'info' : 'error'
      );
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setClaimingMissionId(null);
    }
  };

  const registerCompetition = async (comp: CompetitionDoc) => {
    if (!profile) return;
    try {
      await setDoc(doc(db, 'competitions', comp.id, 'entries', uid), {
        studentId: uid,
        studentName: profile.displayName.slice(0, 100),
        score: 0,
        registeredAt: serverTimestamp(),
      });
      const code = generateCertCode();
      await setDoc(doc(db, 'certificates', code), {
        studentId: uid,
        studentName: profile.displayName.slice(0, 100),
        title: `شهادة مشاركة في ${comp.title}`.slice(0, 180),
        competitionTitle: comp.title.slice(0, 180),
        scoreLabel: 'مسجل ومشارك',
        verificationCode: code,
        issuedAt: serverTimestamp(),
      });
      showToast(`تم تسجيلك في "${comp.title}" وإصدار شهادة مشاركة برمز ${code}!`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const markNotifRead = async (n: NotificationDoc) => {
    try {
      await updateDoc(doc(db, 'notifications', n.id), { read: true });
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    } catch {
      // ignore
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uid) return;
    if (!file.type.startsWith('image/')) {
      showToast('يرجى اختيار ملف صورة فقط (JPG أو PNG أو WebP).', 'error');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      showToast('الحد الأقصى لحجم الصورة الشخصية هو 3 ميجابايت.', 'error');
      return;
    }
    setUploadingAvatar(true);
    setAvatarProgress(0);
    const oldPath = profile?.photoStoragePath;
    try {
      const storagePath = `profilePhotos/${uid}/avatar_${Date.now()}_${sanitizeFileName(file.name)}`;
      const result = await uploadWithProgress(storagePath, file, (pct) => setAvatarProgress(pct));
      await updateProfileInfo({
        photoURL: result.downloadUrl,
        photoStoragePath: result.storagePath,
      });
      if (oldPath && oldPath !== result.storagePath) {
        await safeDeleteStoragePath(oldPath);
      }
      showToast('تم تحديث صورتك الشخصية بنجاح!', 'success');
    } catch (err) {
      showToast(
        err instanceof Error && err.message.includes('storage')
          ? 'تعذر رفع الصورة حالياً. تأكد من تفعيل Firebase Storage ونشر قواعد storage.rules.'
          : getFriendlyErrorMessage(err),
        'error'
      );
    } finally {
      setUploadingAvatar(false);
      setAvatarProgress(null);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    if (!profile?.photoURL && !profile?.photoStoragePath) return;
    setUploadingAvatar(true);
    try {
      const oldPath = profile.photoStoragePath;
      await updateProfileInfo({ photoURL: '', photoStoragePath: '' });
      if (oldPath) {
        await safeDeleteStoragePath(oldPath);
      }
      showToast('تمت إزالة الصورة الشخصية.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const toggleSubject = (subj: string) => {
    setEditSubjects((prev) =>
      prev.includes(subj) ? prev.filter((s) => s !== subj) : prev.length < 20 ? [...prev, subj] : prev
    );
  };

  const handleSaveStudentProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = editName.trim();
    if (cleanName.length < 2) {
      showToast('يرجى كتابة الاسم الكامل (حرفين على الأقل).', 'error');
      return;
    }
    const parsedAge = editAge.trim() ? Number(editAge.trim()) : undefined;
    if (parsedAge !== undefined && (Number.isNaN(parsedAge) || parsedAge < 5 || parsedAge > 120)) {
      showToast('يرجى إدخال عمر صحيح بين 5 و120.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateProfileInfo(
        {
          displayName: cleanName,
          system: editSystem,
          grade: editGrade,
          track: editTrack,
          governorate: editGovernorate,
        },
        {
          phone: editPhone.trim(),
          age: parsedAge,
          subjects: editSubjects,
        }
      );
      showToast('تم حفظ ملفك الدراسي الكامل بنجاح!', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  // Real derived analytics (NEVER fabricate data)
  const xp = profile?.xp || 0;
  const level = profile?.level || 1;
  const xpInLevel = xp % LEVEL_XP_STEP;
  const xpPct = Math.min(100, Math.round((xpInLevel / LEVEL_XP_STEP) * 100));

  const gradedSubs = useMemo(
    () => submissions.filter((s) => s.status === 'graded' || s.score > 0),
    [submissions]
  );
  const avgPct = useMemo(() => {
    if (gradedSubs.length === 0) return null;
    return Math.round(
      gradedSubs.reduce((a, s) => a + (s.score / Math.max(1, s.maxScore)) * 100, 0) / gradedSubs.length
    );
  }, [gradedSubs]);

  const subjectProgress = useMemo(() => {
    const map = new Map<string, { subject: string; count: number; totalPct: number; gradedCount: number }>();
    for (const s of submissions) {
      const entry = map.get(s.subject) || { subject: s.subject, count: 0, totalPct: 0, gradedCount: 0 };
      entry.count += 1;
      if (s.status === 'graded') {
        entry.totalPct += (s.score / Math.max(1, s.maxScore)) * 100;
        entry.gradedCount += 1;
      }
      map.set(s.subject, entry);
    }
    return Array.from(map.values())
      .map((item) => ({
        subject: item.subject,
        count: item.count,
        avgPct: item.gradedCount > 0 ? Math.round(item.totalPct / item.gradedCount) : null,
      }))
      .sort((a, b) => b.count - a.count);
  }, [submissions]);

  const chartData = useMemo(
    () =>
      gradedSubs.slice(0, 8).map((s) => ({
        name: s.examTitle.slice(0, 14),
        pct: Math.round((s.score / Math.max(1, s.maxScore)) * 100),
      })),
    [gradedSubs]
  );

  // Strict multi-group visibility filter: show only public exams or exams targeting student's APPROVED groups
  const approvedGroupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups]);
  const visibleExams = useMemo(() => {
    return exams.filter((ex) => {
      if (ex.isPublic === true) return true;
      const targets = Array.isArray(ex.targetGroupIds) ? ex.targetGroupIds.filter(Boolean) : [];
      if (targets.length > 0) {
        return targets.some((gid) => approvedGroupIds.has(gid));
      }
      if (ex.groupId && ex.groupId.trim()) {
        return approvedGroupIds.has(ex.groupId.trim());
      }
      // Legacy exam with no groupId and no targetGroupIds defaults to public
      return true;
    });
  }, [exams, approvedGroupIds]);

  // Active exam takeover screen
  if (takingExam) {
    const q = examQuestions[currentIdx];
    const mins = Math.floor(secondsLeft / 60);
    const secs = secondsLeft % 60;
    const answeredCount = Object.keys(answers).filter((k) => answers[k]?.trim()).length;
    const allowBack = takingExam.allowBackNavigation !== false;

    return (
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{takingExam.title}</h2>
            <p className="text-xs text-slate-500">
              مجاب: {answeredCount}/{examQuestions.length} · مغادرة التبويب: {tabLeaves} · حفظ تلقائي مفعّل
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-amber-700 tabular-nums">
              <Clock className="w-4 h-4" />
              {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              disabled={submittingExam}
              className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              {submittingExam && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              تسليم الامتحان
            </button>
          </div>
        </div>

        {/* Question Navigator */}
        <div className="flex flex-wrap gap-1.5">
          {examQuestions.map((item, i) => {
            const done = Boolean(answers[item.id || '']?.trim());
            const blockedBack = !allowBack && i < currentIdx;
            return (
              <button
                key={item.id || i}
                type="button"
                disabled={blockedBack}
                onClick={() => setCurrentIdx(i)}
                className={`w-9 h-9 rounded-lg text-xs font-mono font-bold transition-colors disabled:opacity-40 ${
                  i === currentIdx
                    ? 'bg-blue-700 text-white'
                    : done
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {i + 1}
              </button>
            );
          })}
        </div>

        {q && (
          <div className="space-y-4">
            <p className="text-xs font-bold text-blue-700">
              سؤال {currentIdx + 1} · {q.points} درجة
            </p>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-relaxed">{q.text}</h3>
            {q.type === 'mcq' || q.type === 'true_false' ? (
              <div className="space-y-2.5">
                {(q.type === 'true_false' ? ['صح', 'خطأ'] : q.options || []).map((opt) => {
                  const chosen = answers[q.id || ''] === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAnswers((p) => ({ ...p, [q.id || '']: opt }))}
                      className={`w-full p-4 rounded-xl border text-right text-sm transition-colors ${
                        chosen
                          ? 'border-blue-700 bg-blue-50 text-blue-950 font-bold'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            ) : (
              <textarea
                rows={q.type === 'essay' ? 5 : 2}
                value={answers[q.id || ''] || ''}
                onChange={(e) => setAnswers((p) => ({ ...p, [q.id || '']: e.target.value }))}
                placeholder="اكتب إجابتك هنا..."
                className="w-full p-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
              />
            )}

            <div className="flex items-center justify-between pt-3">
              <button
                type="button"
                disabled={!allowBack || currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="px-5 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
              >
                {!allowBack && <Lock className="w-3.5 h-3.5" />}
                السابق
              </button>
              <button
                type="button"
                disabled={currentIdx + 1 >= examQuestions.length}
                onClick={() => setCurrentIdx((i) => Math.min(examQuestions.length - 1, i + 1))}
                className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
              >
                التالي
              </button>
            </div>
          </div>
        )}

        {confirmSubmitOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" dir="rtl">
            <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-base font-extrabold text-slate-900">تأكيد تسليم الامتحان</h3>
              <p className="text-sm text-slate-600">
                أجبت عن <strong>{answeredCount}</strong> من أصل <strong>{examQuestions.length}</strong> سؤال.
                {answeredCount < examQuestions.length ? ' لا يزال لديك أسئلة غير مجابة.' : ''} هل تريد التسليم الآن؟
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700"
                >
                  العودة للحل
                </button>
                <button
                  type="button"
                  onClick={() => void submitCurrentExam()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                >
                  نعم، سلّم الآن
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const avatarInitial = (profile?.displayName || 'ط').trim().charAt(0);
  const firstName = profile?.displayName?.split(' ')[0] || '';

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      {tab === 'ai' ? (
        <EduAiModule />
      ) : tab === 'games' ? (
        <EduGamesModule />
      ) : tab === 'library' ? (
        <PdfCenterModule />
      ) : tab === 'overview' ? (
        <div className="space-y-6">
          {/* Personalized Hero Card */}
          <div className="bg-gradient-to-l from-slate-900 via-slate-900 to-blue-950 text-white rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex items-center gap-4 min-w-0">
              {profile?.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-white/20 shrink-0"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-blue-600/80 border-2 border-white/20 flex items-center justify-center text-2xl font-extrabold shrink-0">
                  {avatarInitial}
                </div>
              )}
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs font-semibold text-blue-300 truncate">
                  {[profile?.system, profile?.grade, profile?.track].filter(Boolean).join(' · ') || 'حدد صفك الدراسي من الإعدادات'}
                </p>
                <h1 className="text-xl sm:text-2xl font-extrabold truncate">
                  أهلاً {firstName}، جاهز لرحلة التفوق؟
                </h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Award className="w-3.5 h-3.5 text-amber-400" />
                    المستوى {level} ({getLevelTitle(level)})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-orange-400" />
                    التزام: {profile?.streakDays || 0} يوم
                  </span>
                  {profile?.governorate && <span>{profile.governorate}</span>}
                </div>
              </div>
            </div>

            <div className="lg:w-72 space-y-2.5 shrink-0">
              <div className="flex justify-between text-xs font-mono">
                <span className="text-amber-300 font-bold">{xp} XP</span>
                <span className="text-slate-300">{xpInLevel}/{LEVEL_XP_STEP} للمستوى التالي</span>
              </div>
              <div className="h-2.5 rounded-full bg-white/15 overflow-hidden">
                <div className="h-full bg-amber-400 transition-all duration-500" style={{ width: `${xpPct}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onChangeTab('ai')}
                  className="py-2.5 px-3 rounded-xl bg-blue-600 text-xs font-bold hover:bg-blue-500 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" /> EDU AI
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTab('games')}
                  className="py-2.5 px-3 rounded-xl bg-white/10 text-xs font-bold hover:bg-white/20 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Gamepad2 className="w-3.5 h-3.5" /> EDU GAMES
                </button>
              </div>
            </div>
          </div>

          {/* Complete Profile Prompt if missing key details */}
          {(!profile?.grade || !profile?.governorate) && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-sm text-blue-950">
                <AlertCircle className="w-4 h-4 text-blue-700 shrink-0" />
                <span>أكمل بياناتك الدراسية وموادك وصورتك الشخصية لتحصل على تجربة مخصصة تماماً.</span>
              </div>
              <button
                type="button"
                onClick={() => onChangeTab('settings')}
                className="px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 shrink-0"
              >
                إكمال الملف
              </button>
            </div>
          )}

          {/* Real KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <p className="text-xs text-slate-500">متوسط درجاتك المعتمدة</p>
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums mt-1">
                {avgPct !== null ? `${avgPct}%` : '—'}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <p className="text-xs text-slate-500">امتحانات مُسلَّمة</p>
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums mt-1">{submissions.length}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <p className="text-xs text-slate-500">مجموعاتك النشطة</p>
              <p className="text-2xl font-extrabold text-blue-700 tabular-nums mt-1">{groups.length}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <p className="text-xs text-slate-500">شهاداتي الرقمية</p>
              <p className="text-2xl font-extrabold text-amber-600 tabular-nums mt-1">{certificates.length}</p>
            </div>
          </div>

          {/* Subject Progress (from REAL submissions only) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-700" />
                <h2 className="text-base font-bold text-slate-900">تقدمك في المواد الدراسية</h2>
              </div>
              <button
                type="button"
                onClick={() => onChangeTab('results')}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                تحليل كامل
              </button>
            </div>
            {subjectProgress.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                لم تظهر إحصاءات للمواد بعد. بمجرد تسليم أول امتحان أو تقييم، سيظهر تقدمك الحقيقي هنا تلقائياً.
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {subjectProgress.slice(0, 6).map((item) => (
                  <div key={item.subject} className="rounded-xl border border-slate-200 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-900">{item.subject}</span>
                      <span className="text-xs font-mono font-bold text-blue-700 tabular-nums">
                        {item.avgPct !== null ? `${item.avgPct}%` : 'قيد التصحيح'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${item.avgPct ?? 0}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">إجمالي التسليمات: {item.count}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Upcoming Exams */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">امتحانات متاحة الآن</h2>
                <button type="button" onClick={() => onChangeTab('exams')} className="text-xs font-semibold text-blue-700 hover:underline">
                  عرض الكل
                </button>
              </div>
              {loading ? (
                <div className="py-6 flex justify-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : visibleExams.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">لا توجد امتحانات موجهة لمجموعاتك حالياً.</p>
              ) : (
                visibleExams.slice(0, 4).map((ex) => (
                  <div key={ex.id} className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{ex.title}</p>
                      <p className="text-xs text-slate-500">{ex.subject} · {ex.questionCount} سؤال · {ex.durationMinutes} د</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => requestStartExam(ex)}
                      className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 shrink-0"
                    >
                      ابدأ
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Active Groups */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">مجموعاتي النشطة</h2>
                <button type="button" onClick={() => onChangeTab('groups')} className="text-xs font-semibold text-blue-700 hover:underline">
                  إدارة والانضمام
                </button>
              </div>
              {groups.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">لم تنضم لأي مجموعة بعد. اطلب رمز الانضمام من مدرسك.</p>
              ) : (
                groups.slice(0, 4).map((g) => (
                  <div key={g.id} className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{g.name}</p>
                      <p className="text-xs text-slate-500">{g.subject} · أ. {g.teacherName}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveCallGroup(g)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shrink-0"
                    >
                      <Video className="w-3.5 h-3.5" /> CALL
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Missions & Recent Results / Competitions */}
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">مهام اليوم والأسبوع</h2>
                <button type="button" onClick={() => onChangeTab('missions')} className="text-xs font-semibold text-blue-700 hover:underline">
                  كل المهام
                </button>
              </div>
              {PLATFORM_MISSIONS.slice(0, 3).map((m) => {
                const key = `${uid}_${m.id}_${getPeriodKey(m.period)}`;
                const claimed = claimedIds.includes(key);
                return (
                  <div key={m.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{m.title}</p>
                      <p className="text-xs text-slate-500">+{m.xpReward} XP</p>
                    </div>
                    <button
                      type="button"
                      disabled={claimed || claimingMissionId === m.id}
                      onClick={() => void claimMission(m.id, m.period)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-bold shrink-0 ${
                        claimed
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-60'
                      }`}
                    >
                      {claimed ? 'تم الجمع' : claimingMissionId === m.id ? '...' : 'اجمع XP'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">آخر النتائج والمسابقات</h2>
                <button type="button" onClick={() => onChangeTab('competitions')} className="text-xs font-semibold text-blue-700 hover:underline">
                  المسابقات ({competitions.length})
                </button>
              </div>
              {submissions.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">لا توجد نتائج امتحانات مسجلة بعد.</p>
              ) : (
                submissions.slice(0, 3).map((s) => (
                  <div key={s.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{s.examTitle}</p>
                      <p className="text-xs text-slate-500">
                        {s.subject} · {s.needsManualReview ? 'بانتظار مراجعة المدرس' : 'معتمد'}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                      {s.status === 'graded' ? `${s.score}/${s.maxScore}` : '—'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : tab === 'groups' ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">مجموعاتي الدراسية</h1>
              <p className="text-sm text-slate-600">تظهر هنا فقط المجموعات التي انضممت إليها برمز المجموعة من مدرسك.</p>
            </div>
            <form onSubmit={handleJoinGroup} className="flex gap-2">
              <input
                dir="ltr"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
                placeholder="EM-XXXXXX"
                className="px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono w-36 text-center"
              />
              <button
                type="submit"
                disabled={joiningGroup}
                className="px-4 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 disabled:opacity-60"
              >
                {joiningGroup ? '...' : 'انضمام'}
              </button>
            </form>
          </div>

          {pendingGroups.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold text-amber-900">طلبات انضمام قيد انتظار موافقة المدرس ({pendingGroups.length})</h2>
              <div className="grid md:grid-cols-2 gap-3">
                {pendingGroups.map((pg) => (
                  <div key={pg.groupId} className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-amber-950 truncate">{pg.groupName || 'مجموعة دراسية'}</p>
                      <p className="text-xs text-amber-800">{[pg.subject, pg.teacherName ? `أ. ${pg.teacherName}` : ''].filter(Boolean).join(' · ') || 'في انتظار التفعيل'}</p>
                    </div>
                    <span className="text-[11px] font-bold bg-amber-200/70 text-amber-950 px-2.5 py-1 rounded-full shrink-0">
                      بانتظار الموافقة
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {groups.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500 space-y-2">
              <Users className="w-8 h-8 mx-auto text-slate-400" />
              <p>لم تنضم لأي مجموعة مفعّلة بعد. أدخل رمز الانضمام أعلاه للوصول لمجموعتك.</p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {groups.map((g) => (
                <div key={g.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900 truncate">{g.name}</h3>
                      <p className="text-xs text-slate-500">{g.subject} · {g.grade} · أ. {g.teacherName}</p>
                      <p className="text-xs text-slate-500 mt-1">
                        الحصة: {g.callStatus === 'live' ? 'جارية الآن' : g.callStatus === 'scheduled' ? 'مجدولة' : 'غير نشطة'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveCallGroup(g)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shrink-0"
                    >
                      <Video className="w-4 h-4" /> CALL
                    </button>
                  </div>
                  <div className="pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setSelectedGroup(g)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors"
                    >
                      <FolderOpen className="w-4 h-4" />
                      فتح مساحة المجموعة (الإعلانات · الملفات · الامتحانات)
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'exams' ? (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold text-slate-900">امتحاناتي</h1>
          {visibleExams.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              <BookOpen className="w-8 h-8 mx-auto text-slate-400 mb-2" />
              لا توجد امتحانات منشورة لمجموعاتك حالياً.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {visibleExams.map((ex) => {
                const alreadySubmitted = submissions.some((s) => s.examId === ex.id);
                const isScheduled = ex.status === 'scheduled';
                return (
                  <div key={ex.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${ex.isPublic ? 'bg-blue-100 text-blue-800' : 'bg-teal-100 text-teal-800'}`}>
                          {ex.isPublic ? 'امتحان عام' : 'مخصص للمجموعة'}
                        </span>
                        {isScheduled && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                            مجدول
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{ex.title}</h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {ex.subject} · {ex.grade} · أ. {ex.teacherName}
                      </p>
                      <p className="text-xs text-slate-600 mt-2 tabular-nums">
                        {ex.questionCount} سؤال · {ex.totalPoints} درجة · {ex.durationMinutes} دقيقة
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={alreadySubmitted || isScheduled}
                      onClick={() => requestStartExam(ex)}
                      className={`w-full py-2.5 rounded-lg text-sm font-bold ${
                        alreadySubmitted
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
                          : isScheduled
                            ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                            : 'bg-blue-700 text-white hover:bg-blue-800'
                      }`}
                    >
                      {alreadySubmitted ? 'تم التسليم' : isScheduled ? 'لم يبدأ موعد الامتحان بعد' : 'عرض التعليمات ودخول الامتحان'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'results' ? (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold text-slate-900">نتائجي وتحليل تقدمي</h1>
          {submissions.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              لم تسلّم أي امتحان بعد. بعد تسليم أول امتحان ستظهر تحليلاتك الحقيقية هنا.
            </div>
          ) : (
            <>
              {chartData.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="pct" name="النسبة المئوية %" fill="#1D4ED8" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-sm text-right min-w-[520px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="py-3 px-4">الامتحان</th>
                      <th className="py-3 px-4">المادة</th>
                      <th className="py-3 px-4">الدرجة</th>
                      <th className="py-3 px-4">الحالة</th>
                      <th className="py-3 px-4">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {submissions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-3 px-4 font-bold text-slate-900">{s.examTitle}</td>
                        <td className="py-3 px-4 text-slate-600">{s.subject}</td>
                        <td className="py-3 px-4 font-mono tabular-nums font-bold">
                          {s.status === 'graded' ? `${s.score}/${s.maxScore}` : 'بانتظار التصحيح'}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {s.needsManualReview ? 'بانتظار مراجعة المدرس' : 'معتمد'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500">{formatArDate(s.submittedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : tab === 'missions' ? (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold text-slate-900">مهامي ونقاط XP</h1>
          <p className="text-xs text-slate-500">
            يتم اعتماد نقاط XP عبر الخادم فقط لمنع أي تلاعب بالنقاط أو الترتيب.
          </p>
          <div className="grid md:grid-cols-2 gap-4">
            {PLATFORM_MISSIONS.map((m) => {
              const key = `${uid}_${m.id}_${getPeriodKey(m.period)}`;
              const claimed = claimedIds.includes(key);
              return (
                <div key={m.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-blue-700">{m.period === 'daily' ? 'مهمة يومية' : 'مهمة أسبوعية'}</p>
                    <h3 className="text-base font-bold text-slate-900">{m.title}</h3>
                    <p className="text-xs text-slate-600">{m.description}</p>
                  </div>
                  <button
                    type="button"
                    disabled={claimed || claimingMissionId === m.id}
                    onClick={() => void claimMission(m.id, m.period)}
                    className={`px-4 py-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 ${
                      claimed
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-60'
                    }`}
                  >
                    {claimed ? 'تم الجمع' : claimingMissionId === m.id ? 'جاري التحقق...' : `اجمع +${m.xpReward} XP`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : tab === 'competitions' ? (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold text-slate-900">المسابقات العلمية</h1>
          {competitions.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              لا توجد مسابقات مفتوحة حالياً.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {competitions.map((comp) => (
                <div key={comp.id} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <div className="flex items-start gap-3">
                    <Trophy className="w-6 h-6 text-amber-600 shrink-0" />
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">{comp.title}</h3>
                      <p className="text-xs text-slate-500">{comp.system} · {comp.grade} · {comp.subject}</p>
                    </div>
                  </div>
                  {comp.description && <p className="text-sm text-slate-600">{comp.description}</p>}
                  <p className="text-xs text-slate-700 tabular-nums">
                    التوزيع: {comp.mcqCount} اختيار · {comp.fillCount} أكمل · {comp.essayCount} مقالي
                  </p>
                  <button
                    type="button"
                    onClick={() => void registerCompetition(comp)}
                    className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                  >
                    تسجيل وإصدار شهادة مشاركة
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'certificates' ? (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold text-slate-900">شهاداتي الرقمية</h1>
          <p className="text-xs text-slate-500">
            شهادات صادرة من منصة EDU MIND EGY برمز تحقق رقمي وQR.
          </p>
          {certificates.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              لم تحصل على شهادات بعد.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {certificates.map((c) => (
                <div key={c.id} className="bg-white border-2 border-slate-900 rounded-2xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-blue-700">EDU MIND EGY · By Said Ahmed</p>
                      <h3 className="text-lg font-extrabold text-slate-900">{c.title}</h3>
                      <p className="text-sm text-slate-700">تُمنح للطالب/ة: <strong>{c.studentName}</strong></p>
                      <p className="text-xs text-slate-500 font-mono">رمز التحقق: {c.verificationCode}</p>
                      <p className="text-xs text-slate-500">التاريخ: {formatArDate(c.issuedAt)}</p>
                    </div>
                    {certQrs[c.id] && (
                      <img src={certQrs[c.id]} alt="QR التحقق" className="w-20 h-20 border border-slate-200 rounded-lg p-1 bg-white shrink-0" />
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-blue-700"
                  >
                    <Printer className="w-3.5 h-3.5" /> طباعة / حفظ PDF
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'notifications' ? (
        <div className="space-y-4 max-w-2xl">
          <h1 className="text-2xl font-bold text-slate-900">مركز الإشعارات</h1>
          {notifications.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              لا توجد إشعارات جديدة.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 bg-white rounded-2xl overflow-hidden">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => void markNotifRead(n)}
                  className={`p-4 cursor-pointer transition-colors ${n.read ? 'bg-white' : 'bg-blue-50/50'}`}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-slate-900">{n.title}</p>
                    <span className="text-[11px] text-slate-400">{formatArDate(n.createdAt)}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{n.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="max-w-2xl space-y-6">
          {/* Profile Photo Management (Firebase Storage) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <h1 className="text-xl font-bold text-slate-900">الصورة الشخصية والملف الدراسي</h1>
            <div className="flex flex-wrap items-center gap-4">
              {profile?.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  className="w-20 h-20 rounded-2xl object-cover border border-slate-200"
                />
              ) : (
                <div className="w-20 h-20 rounded-2xl bg-blue-100 text-blue-800 flex items-center justify-center text-3xl font-extrabold">
                  {avatarInitial}
                </div>
              )}
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800">
                    {uploadingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                    {profile?.photoURL ? 'تغيير الصورة' : 'رفع صورة شخصية'}
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={uploadingAvatar}
                      onChange={handleAvatarUpload}
                      className="hidden"
                    />
                  </label>
                  {profile?.photoURL && (
                    <button
                      type="button"
                      disabled={uploadingAvatar}
                      onClick={() => void handleRemoveAvatar()}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> إزالة
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">JPG أو PNG أو WebP · بحد أقصى 3 ميجابايت · محفوظة بأمان في Firebase Storage.</p>
                {avatarProgress !== null && (
                  <div className="space-y-1 w-52">
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-blue-600 transition-all" style={{ width: `${avatarProgress}%` }} />
                    </div>
                    <p className="text-[11px] font-mono text-slate-600">{avatarProgress}%</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Complete Editable Student Settings Form */}
          <form onSubmit={handleSaveStudentProfile} className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
            <h2 className="text-lg font-bold text-slate-900">البيانات الأساسية والدراسية</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">الاسم الكامل بالعربية *</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">العمر</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={editAge}
                  onChange={(e) => setEditAge(e.target.value)}
                  placeholder="مثال: 17"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رقم الهاتف (اختياري)</label>
                <input
                  dir="ltr"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono text-right"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">النظام التعليمي</label>
                <select value={editSystem} onChange={(e) => setEditSystem(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الصف الدراسي</label>
                <select value={editGrade} onChange={(e) => setEditGrade(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الشعبة / المسار</label>
                <select value={editTrack} onChange={(e) => setEditTrack(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {TRACKS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">المحافظة</label>
                <select value={editGovernorate} onChange={(e) => setEditGovernorate(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {GOVERNORATES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">المواد الدراسية ({editSubjects.length})</label>
              <div className="flex flex-wrap gap-2">
                {SUBJECTS.map((subj) => {
                  const selected = editSubjects.includes(subj);
                  return (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => toggleSubject(subj)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        selected
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {subj}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 disabled:opacity-60"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              حفظ جميع التعديلات
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <PWAInstallButton />
          </div>
        </div>
      )}

      {selectedGroup && (
        <GroupDetailModal
          group={selectedGroup}
          role="student"
          onClose={() => setSelectedGroup(null)}
          onStartCall={(g) => setActiveCallGroup(g)}
          onStartExam={(ex) => requestStartExam(ex)}
        />
      )}

      {preStartExam && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4" dir="rtl">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">تعليمات قبل بدء الامتحان</h3>
            <div className="space-y-1.5 text-sm text-slate-700">
              <p><strong>{preStartExam.title}</strong></p>
              <p className="text-xs text-slate-500">
                {preStartExam.subject} · {preStartExam.grade} · أ. {preStartExam.teacherName}
              </p>
            </div>
            <ul className="text-xs text-slate-700 space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <li>• عدد الأسئلة: <strong>{preStartExam.questionCount}</strong> · الدرجة الكلية: <strong>{preStartExam.totalPoints}</strong></li>
              <li>• المدة الزمنية: <strong>{preStartExam.durationMinutes} دقيقة</strong> (لن يبدأ العداد إلا بعد الضغط على «ابدأ الامتحان الآن»).</li>
              <li>• يتم حفظ إجاباتك تلقائياً في جهازك أثناء الحل لتفادي ضياعها.</li>
              {preStartExam.allowBackNavigation === false && (
                <li className="text-amber-800 font-bold">• غير مسموح بالعودة للأسئلة السابقة في هذا الامتحان.</li>
              )}
              {preStartExam.instructions && (
                <li className="pt-1 border-t border-slate-200 whitespace-pre-wrap">{preStartExam.instructions}</li>
              )}
            </ul>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPreStartExam(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={loadingExam}
                onClick={() => void startExamConfirmed(preStartExam)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 disabled:opacity-60"
              >
                {loadingExam && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                ابدأ الامتحان الآن
              </button>
            </div>
          </div>
        </div>
      )}

      {activeCallGroup && (
        <LiveClassroomModal
          group={activeCallGroup}
          isTeacher={false}
          onClose={() => setActiveCallGroup(null)}
        />
      )}
    </div>
  );
};
