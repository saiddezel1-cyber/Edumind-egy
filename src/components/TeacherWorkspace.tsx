import React, { useEffect, useState } from 'react';
import {
  collection,
  addDoc,
  getDocs,
  updateDoc,
  writeBatch,
  doc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Plus,
  Users,
  Video,
  FileUp,
  Sparkles,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Copy,
  Trash2,
  Send,
  BookOpenCheck,
  CalendarClock,
  FolderOpen,
  Link2,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import {
  GroupDoc,
  ExamDoc,
  ExamQuestionDoc,
  SubmissionDoc,
  PdfFileDoc,
  QuestionType,
} from '../types';
import {
  SUBJECTS,
  GRADES,
  EDUCATION_SYSTEMS,
  generateJoinCode,
  formatArDate,
} from '../lib/constants';
import { handleFirestoreError, OperationType, getFriendlyErrorMessage } from '../lib/firestoreErrors';
import { LiveClassroomModal } from './LiveClassroomModal';
import { EduAiModule } from './EduAiModule';
import { PdfCenterModule } from './PdfCenterModule';
import { GroupDetailModal } from './GroupDetailModal';
import { SubscriptionPanel } from './SubscriptionPanel';

export type TeacherTab =
  | 'overview'
  | 'groups'
  | 'exams'
  | 'grading'
  | 'library'
  | 'ai'
  | 'subscription'
  | 'settings';

export const TeacherWorkspace: React.FC<{
  tab: TeacherTab;
  onChangeTab: (t: TeacherTab) => void;
}> = ({ tab, onChangeTab }) => {
  const { profile, firebaseUser, isApprovedTeacher, hasActiveTeacherSub, isTeacherEntitled, updateProfileInfo } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';

  const [groups, setGroups] = useState<GroupDoc[]>([]);
  const [exams, setExams] = useState<ExamDoc[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionDoc[]>([]);
  const [pdfFiles, setPdfFiles] = useState<PdfFileDoc[]>([]);
  const [activeCallGroup, setActiveCallGroup] = useState<GroupDoc | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<GroupDoc | null>(null);

  // Create group form
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [gName, setGName] = useState('');
  const [gSubject, setGSubject] = useState<string>(SUBJECTS[0]);
  const [gGrade, setGGrade] = useState<string>(GRADES[2]);
  const [gSystem, setGSystem] = useState<string>(EDUCATION_SYSTEMS[0]);
  const [gDesc, setGDesc] = useState('');
  const [gRequiresApproval, setGRequiresApproval] = useState(false);

  // Group announcement
  const [annGroupId, setAnnGroupId] = useState<string | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

  // Exam builder (Step 1: explicit target group selection)
  const [builderMode, setBuilderMode] = useState<'ai' | 'pdf' | 'manual'>('ai');
  const [exTitle, setExTitle] = useState('');
  const [exSubject, setExSubject] = useState<string>(SUBJECTS[0]);
  const [exGrade, setExGrade] = useState<string>(GRADES[2]);
  const [exSystem, setExSystem] = useState<string>(EDUCATION_SYSTEMS[0]);
  const [exTargetGroupIds, setExTargetGroupIds] = useState<string[]>([]);
  const [exIsPublic, setExIsPublic] = useState(false);
  const [exDuration, setExDuration] = useState(45);
  const [exMaxAttempts, setExMaxAttempts] = useState(1);
  const [exAvailableFrom, setExAvailableFrom] = useState('');
  const [exAvailableUntil, setExAvailableUntil] = useState('');
  const [exShuffleQuestions, setExShuffleQuestions] = useState(true);
  const [exShuffleOptions, setExShuffleOptions] = useState(true);
  const [exAllowBack, setExAllowBack] = useState(true);
  const [exShowResult, setExShowResult] = useState(true);
  const [exShowAnswers, setExShowAnswers] = useState(false);
  const [exInstructions, setExInstructions] = useState('');
  const [exTopic, setExTopic] = useState('');
  const [exDiff, setExDiff] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [exPdfId, setExPdfId] = useState('');
  const [counts, setCounts] = useState({ mcq: 5, true_false: 3, fill_blank: 2, short_answer: 0, essay: 2 });
  const [draftQuestions, setDraftQuestions] = useState<ExamQuestionDoc[]>([]);
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [savingExam, setSavingExam] = useState(false);

  // Manual question temp
  const [mType, setMType] = useState<QuestionType>('mcq');
  const [mText, setMText] = useState('');
  const [mOpts, setMOpts] = useState('خيار أ, خيار ب, خيار ج, خيار د');
  const [mCorrect, setMCorrect] = useState('');
  const [mPoints, setMPoints] = useState(2);

  // Grading modal
  const [selectedSub, setSelectedSub] = useState<SubmissionDoc | null>(null);
  const [subQuestions, setSubQuestions] = useState<ExamQuestionDoc[]>([]);
  const [aiGradeLoading, setAiGradeLoading] = useState<string | null>(null);
  const [aiFeedbackMap, setAiFeedbackMap] = useState<Record<string, any>>({});
  const [scoreEdits, setScoreEdits] = useState<Record<string, number>>({});
  const [teacherNote, setTeacherNote] = useState('');

  // Settings
  const [editName, setEditName] = useState(profile?.displayName || '');
  const [editBio, setEditBio] = useState('');

  const loadAll = async () => {
    if (!uid) return;
    try {
      const [gSnap, eSnap, sSnap, pSnap] = await Promise.all([
        getDocs(query(collection(db, 'groups'), where('teacherId', '==', uid), where('archived', '==', false), limit(30))),
        getDocs(query(collection(db, 'exams'), where('teacherId', '==', uid), limit(40))),
        getDocs(query(collection(db, 'submissions'), where('teacherId', '==', uid), limit(60))),
        getDocs(query(collection(db, 'pdfFiles'), where('ownerId', '==', uid), limit(30))),
      ]);
      setGroups(gSnap.docs.map((d) => ({ id: d.id, ...d.data() } as GroupDoc)));
      setExams(eSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ExamDoc)));
      setSubmissions(sSnap.docs.map((d) => ({ id: d.id, ...d.data() } as SubmissionDoc)));
      setPdfFiles(
        pSnap.docs
          .map((d) => ({ id: d.id, ...d.data() } as PdfFileDoc))
          .filter((f) => f.status === 'ready')
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'teacher_workspace');
    }
  };

  useEffect(() => {
    void loadAll();
  }, [uid]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gName.trim() || !uid || !profile) return;
    if (!isApprovedTeacher) {
      showToast('يجب توثيق حساب المدرس من الإدارة أولاً قبل إنشاء المجموعات.', 'error');
      return;
    }
    if (!hasActiveTeacherSub) {
      showToast('تتطلب إنشاء المجموعات الجديدة اشتراك مدرس نشط. توجه إلى تبويب «الاشتراك».', 'error');
      onChangeTab('subscription');
      return;
    }
    try {
      const joinCode = generateJoinCode();
      const groupRef = doc(collection(db, 'groups'));
      const batch = writeBatch(db);
      batch.set(groupRef, {
        name: gName.trim().slice(0, 120),
        subject: gSubject,
        grade: gGrade,
        system: gSystem,
        description: gDesc.trim().slice(0, 600),
        teacherId: uid,
        teacherName: profile.displayName.slice(0, 100),
        joinCode,
        requiresApproval: gRequiresApproval,
        callStatus: 'inactive',
        memberCount: 0,
        archived: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Non-listable lookup record with safe preview fields so students can join atomically without reading groups first
      batch.set(doc(db, 'groupJoinCodes', joinCode), {
        groupId: groupRef.id,
        teacherId: uid,
        groupName: gName.trim().slice(0, 120),
        subject: gSubject,
        grade: gGrade,
        teacherName: profile.displayName.slice(0, 100),
        requiresApproval: gRequiresApproval,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setGName('');
      setGDesc('');
      setGRequiresApproval(false);
      setShowNewGroup(false);
      showToast(`تم إنشاء المجموعة بنجاح! رمز الانضمام: ${joinCode}`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    }
  };

  const handleScheduleCall = async (g: GroupDoc) => {
    const dt = new Date(Date.now() + 60 * 60 * 1000).toLocaleString('ar-EG');
    try {
      await updateDoc(doc(db, 'groups', g.id), {
        callStatus: 'scheduled',
        callScheduledAt: dt.slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      showToast(`تمت جدولة حصة مباشرة للمجموعة (${dt}).`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annGroupId || !annTitle.trim() || !annBody.trim() || !profile) return;
    try {
      await addDoc(collection(db, 'groups', annGroupId, 'announcements'), {
        authorId: uid,
        authorName: profile.displayName.slice(0, 100),
        title: annTitle.trim().slice(0, 140),
        body: annBody.trim().slice(0, 2500),
        kind: 'announcement',
        createdAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnBody('');
      setAnnGroupId(null);
      showToast('تم نشر الإعلان لجميع طلاب المجموعة.', 'success');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleGenerateExamAI = async () => {
    if (!exTitle.trim() || !exTopic.trim()) {
      showToast('يرجى إدخال عنوان الامتحان والموضوع/الدرس أولاً.', 'error');
      return;
    }
    const totalReq =
      counts.mcq + counts.true_false + counts.fill_blank + counts.short_answer + counts.essay;
    if (totalReq < 1 || totalReq > 120) {
      showToast('اختر عدداً بين 1 و120 سؤالاً إجمالياً.', 'error');
      return;
    }
    setGenerating(true);
    setGenProgress('');
    try {
      let sourceText = '';
      let sourceName = '';
      if (exPdfId) {
        const meta = pdfFiles.find((f) => f.id === exPdfId);
        sourceName = meta?.fileName || meta?.title || '';
        const cSnap = await getDocs(
          query(collection(db, 'pdfFiles', exPdfId, 'chunks'), where('ownerId', '==', uid), limit(24))
        );
        sourceText = cSnap.docs
          .map((d) => `[ص ${d.data().pageNumber}] ${d.data().content}`)
          .join('\n\n')
          .slice(0, 22000);
      }

      // Split into safe batches (max 25 questions per request) to support up to 120 questions reliably
      const remaining = { ...counts };
      const batches: Array<typeof counts> = [];
      const MAX_BATCH = 25;
      while (
        remaining.mcq +
          remaining.true_false +
          remaining.fill_blank +
          remaining.short_answer +
          remaining.essay >
        0
      ) {
        const b = { mcq: 0, true_false: 0, fill_blank: 0, short_answer: 0, essay: 0 };
        let used = 0;
        for (const k of ['mcq', 'true_false', 'fill_blank', 'short_answer', 'essay'] as const) {
          if (used >= MAX_BATCH) break;
          const take = Math.min(remaining[k], MAX_BATCH - used);
          b[k] = take;
          remaining[k] -= take;
          used += take;
        }
        batches.push(b);
      }

      const collected: ExamQuestionDoc[] = [];
      for (let bi = 0; bi < batches.length; bi++) {
        setGenProgress(`جارٍ توليد الدفعة ${bi + 1} من ${batches.length}...`);
        const resp = await authFetch('/api/ai/generate-exam', {
          method: 'POST',
          body: JSON.stringify({
            title: exTitle,
            subject: exSubject,
            grade: exGrade,
            system: exSystem,
            topic: exTopic,
            difficulty: exDiff,
            sourceText: sourceText || undefined,
            sourceName: sourceName || undefined,
            counts: batches[bi],
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || `فشل توليد الدفعة ${bi + 1}.`);

        const list: ExamQuestionDoc[] = (data.questions || []).map((q: any, i: number) => ({
          order: draftQuestions.length + collected.length + i + 1,
          type: q.type || 'mcq',
          text: String(q.text || ''),
          options: Array.isArray(q.options) ? q.options.map(String) : [],
          correctAnswer: String(q.correctAnswer || ''),
          rubric: String(q.rubric || ''),
          explanation: String(q.explanation || ''),
          sourceRef: String(q.sourceRef || ''),
          difficulty: q.difficulty || 'medium',
          points: Math.max(1, Number(q.points) || 2),
        }));
        collected.push(...list);
      }

      setDraftQuestions((prev) => [...prev, ...collected]);
      showToast(`تم توليد ${collected.length} سؤالاً! راجعها وعدّلها قبل النشر.`, 'success');
    } catch (err: any) {
      showToast(err.message || getFriendlyErrorMessage(err), 'error');
    } finally {
      setGenerating(false);
      setGenProgress('');
    }
  };

  const handleExtractExamPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 9 * 1024 * 1024) {
      showToast('الحد الأقصى لحجم ملف الامتحان هو 9 ميجابايت.', 'error');
      return;
    }
    setExtracting(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('تعذر قراءة الملف.'));
        reader.readAsDataURL(file);
      });
      const resp = await authFetch('/api/ai/extract-pdf', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          dataBase64: base64,
          mode: 'extract_exam',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'تعذر استخراج الأسئلة من الملف.');
      const list: ExamQuestionDoc[] = (data.questions || []).map((q: any, i: number) => ({
        order: draftQuestions.length + i + 1,
        type: q.type || 'mcq',
        text: String(q.text || ''),
        options: Array.isArray(q.options) ? q.options.map(String) : [],
        correctAnswer: String(q.correctAnswer || ''),
        difficulty: q.difficulty || 'medium',
        points: Math.max(1, Number(q.points) || 2),
        sourceRef: file.name,
      }));
      setDraftQuestions((prev) => [...prev, ...list]);
      if (!exTitle.trim()) setExTitle(file.name.replace(/\.[^.]+$/, ''));
      showToast(`تم استخراج ${list.length} سؤالاً! راجع الإجابات النموذجية قبل النشر.`, 'success');
    } catch (err: any) {
      showToast(err.message || getFriendlyErrorMessage(err), 'error');
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  };

  const handleAddManualQuestion = () => {
    if (!mText.trim()) {
      showToast('اكتب نص السؤال أولاً.', 'error');
      return;
    }
    const opts =
      mType === 'mcq'
        ? mOpts.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8)
        : mType === 'true_false'
          ? ['صح', 'خطأ']
          : [];
    setDraftQuestions((prev) => [
      ...prev,
      {
        order: prev.length + 1,
        type: mType,
        text: mText.trim(),
        options: opts,
        correctAnswer: mCorrect.trim(),
        difficulty: exDiff,
        points: Math.max(1, Number(mPoints) || 1),
      },
    ]);
    setMText('');
    setMCorrect('');
    showToast('تمت إضافة السؤال للمسودة.', 'success');
  };

  const handlePublishExam = async (targetStatus: 'draft' | 'live') => {
    if (!isApprovedTeacher && targetStatus === 'live') {
      showToast('لا يمكن نشر الامتحانات قبل توثيق حساب المدرس من الإدارة.', 'error');
      return;
    }
    if (!isTeacherEntitled) {
      showToast('يتطلب إنشاء ونشر الامتحانات اعتماد الإدارة واشتراك مدرس نشط. توجه إلى تبويب «الاشتراك».', 'error');
      onChangeTab('subscription');
      return;
    }
    if (!exTitle.trim() || draftQuestions.length === 0 || !profile) {
      showToast('أضف عنوان الامتحان وسؤالاً واحداً على الأقل.', 'error');
      return;
    }

    // Step 2: Validate every question strictly before writing
    for (let i = 0; i < draftQuestions.length; i++) {
      const q = draftQuestions[i];
      if (!q.text || q.text.trim().length < 2) {
        showToast(`السؤال رقم ${i + 1} فارغ أو قصير جداً.`, 'error');
        return;
      }
      if ((q.type === 'mcq' || q.type === 'true_false') && targetStatus === 'live') {
        if (!q.options || q.options.length < 2) {
          showToast(`السؤال رقم ${i + 1} يجب أن يحتوي على خيارين على الأقل.`, 'error');
          return;
        }
        if (!q.correctAnswer || !q.correctAnswer.trim()) {
          showToast(`يرجى تحديد الإجابة النموذجية للسؤال رقم ${i + 1} قبل النشر.`, 'error');
          return;
        }
      }
    }

    if (!exIsPublic && exTargetGroupIds.length === 0) {
      showToast('اختر مجموعة واحدة على الأقل أو فعّل خيار «امتحان عام لجميع الطلاب».', 'error');
      return;
    }

    setSavingExam(true);
    try {
      const totalPoints = draftQuestions.reduce((acc, q) => acc + (Number(q.points) || 1), 0);
      // Step 1: Always create exam doc initially as 'draft'
      const examRef = await addDoc(collection(db, 'exams'), {
        title: exTitle.trim().slice(0, 180),
        subject: exSubject,
        grade: exGrade,
        system: exSystem,
        groupId: exIsPublic ? '' : exTargetGroupIds[0] || '',
        targetGroupIds: exIsPublic ? [] : exTargetGroupIds,
        isPublic: exIsPublic,
        teacherId: uid,
        teacherName: profile.displayName.slice(0, 100),
        sourceMode: builderMode,
        durationMinutes: Math.max(5, Number(exDuration) || 30),
        maxAttempts: Math.max(1, Math.min(10, Number(exMaxAttempts) || 1)),
        availableFrom: exAvailableFrom || '',
        availableUntil: exAvailableUntil || '',
        questionCount: draftQuestions.length,
        totalPoints,
        shuffleQuestions: exShuffleQuestions,
        shuffleOptions: exShuffleOptions,
        allowBackNavigation: exAllowBack,
        showResult: exShowResult,
        showAnswers: exShowAnswers,
        instructions: exInstructions.trim().slice(0, 1500),
        status: 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Step 3 & 4: Write student-safe questions (NO answers/rubric/explanation)
      // and separate teacher/server-only answerKeys with identical doc IDs in atomic batches
      const BATCH_LIMIT = 150;
      for (let start = 0; start < draftQuestions.length; start += BATCH_LIMIT) {
        const slice = draftQuestions.slice(start, start + BATCH_LIMIT);
        const batch = writeBatch(db);
        for (let offset = 0; offset < slice.length; offset++) {
          const idx = start + offset;
          const q = slice[offset];
          const qId = `q_${String(idx + 1).padStart(3, '0')}`;

          // Student-safe document (ZERO answer key fields!)
          batch.set(doc(db, 'exams', examRef.id, 'questions', qId), {
            order: idx + 1,
            type: q.type,
            text: q.text.slice(0, 3000),
            options: (q.options || []).slice(0, 10),
            sourceRef: (q.sourceRef || '').slice(0, 300),
            difficulty: q.difficulty || 'medium',
            points: Math.max(1, Number(q.points) || 1),
          });

          // Teacher/Server-only answer key document
          batch.set(doc(db, 'exams', examRef.id, 'answerKeys', qId), {
            order: idx + 1,
            type: q.type,
            correctAnswer: (q.correctAnswer || '').slice(0, 1500),
            rubric: (q.rubric || '').slice(0, 1500),
            explanation: (q.explanation || '').slice(0, 2000),
            sourceRef: (q.sourceRef || '').slice(0, 300),
            points: Math.max(1, Number(q.points) || 1),
          });
        }
        await batch.commit();
      }

      // Step 5: Verify saved counts match intended count
      const [qVerify, kVerify] = await Promise.all([
        getDocs(collection(db, 'exams', examRef.id, 'questions')),
        getDocs(collection(db, 'exams', examRef.id, 'answerKeys')),
      ]);
      const countsMatch =
        qVerify.size === draftQuestions.length && kVerify.size === draftQuestions.length;

      if (!countsMatch) {
        showToast(
          `تم حفظ الامتحان كمسودة لعدم اكتمال التحقق (${qVerify.size}/${draftQuestions.length}).`,
          'error'
        );
        await loadAll();
        return;
      }

      // Step 6: Promote to 'live' strictly through server-authoritative /publish (syncs examAccess!)
      if (targetStatus === 'live') {
        const pubRes = await authFetch(`/api/exams/${examRef.id}/publish`, {
          method: 'POST',
          body: JSON.stringify({ status: 'live' }),
        });
        const pubData = await pubRes.json().catch(() => ({}));
        if (!pubRes.ok) {
          showToast(
            pubData.error ||
              'تم حفظ الامتحان كمسودة بأمان، لكن نشره للطلاب يتطلب تفعيل خدمات الخادم (FIREBASE_SERVICE_ACCOUNT_JSON).',
            'error'
          );
          await loadAll();
          return;
        }
        setDraftQuestions([]);
        setExTitle('');
        setExTopic('');
        showToast(
          `تم التحقق ونشر الامتحان (${qVerify.size} سؤالاً) ومنح الصلاحية لـ ${pubData.grantedStudents ?? 0} طالب في المجموعات المستهدفة!`,
          'success'
        );
        await loadAll();
        return;
      }

      setDraftQuestions([]);
      setExTitle('');
      setExTopic('');
      showToast(`تم حفظ الامتحان كمسودة (${qVerify.size} سؤالاً).`, 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingExam(false);
    }
  };

  const toggleExamStatus = async (exam: ExamDoc, next: 'draft' | 'live' | 'completed' | 'archived') => {
    if (next === 'live' && !isTeacherEntitled) {
      showToast(
        !isApprovedTeacher
          ? 'يجب توثيق حساب المدرس أولاً قبل نشر الامتحان.'
          : 'يتطلب نشر الامتحان اشتراك مدرس نشط. توجه إلى تبويب «الاشتراك».',
        'error'
      );
      if (isApprovedTeacher && !hasActiveTeacherSub) onChangeTab('subscription');
      return;
    }
    try {
      if (next === 'live') {
        const pubRes = await authFetch(`/api/exams/${exam.id}/publish`, {
          method: 'POST',
          body: JSON.stringify({ status: 'live' }),
        });
        const pubData = await pubRes.json().catch(() => ({}));
        if (!pubRes.ok) {
          showToast(
            pubData.error ||
              'تعذر نشر الامتحان من الخادم. تأكد من اكتمال الأسئلة ومفاتيح الإجابة وإعداد صلاحيات الخادم.',
            'error'
          );
          return;
        }
        showToast(`تم نشر الامتحان ومزامنة صلاحيات ${pubData.grantedStudents ?? 0} طالب.`, 'success');
        await loadAll();
        return;
      }
      await updateDoc(doc(db, 'exams', exam.id), {
        status: next,
        updatedAt: serverTimestamp(),
      });
      showToast('تم تحديث حالة الامتحان.', 'success');
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'exam'), 'error');
    }
  };

  const openGrading = async (sub: SubmissionDoc) => {
    setSelectedSub(sub);
    setTeacherNote(sub.teacherNote || '');
    setScoreEdits(sub.questionScores || {});
    setAiFeedbackMap({});
    try {
      const [qSnap, kSnap] = await Promise.all([
        getDocs(collection(db, 'exams', sub.examId, 'questions')),
        getDocs(collection(db, 'exams', sub.examId, 'answerKeys')).catch(() => null),
      ]);
      const keyMap = new Map<string, any>();
      if (kSnap) {
        for (const kDoc of kSnap.docs) keyMap.set(kDoc.id, kDoc.data());
      }
      const qs = qSnap.docs
        .map((d) => {
          const data = d.data() as ExamQuestionDoc;
          const k = keyMap.get(d.id);
          return {
            ...data,
            id: d.id,
            correctAnswer: k?.correctAnswer ?? data.correctAnswer,
            rubric: k?.rubric ?? data.rubric,
            explanation: k?.explanation ?? data.explanation,
          } as ExamQuestionDoc;
        })
        .sort((a, b) => a.order - b.order);
      setSubQuestions(qs);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const runAiGradeEssay = async (q: ExamQuestionDoc) => {
    if (!selectedSub || !q.id) return;
    const ans = selectedSub.answers?.[q.id] || '';
    if (!ans.trim()) {
      showToast('لم يكتب الطالب إجابة لهذا السؤال.', 'info');
      return;
    }
    setAiGradeLoading(q.id);
    try {
      const resp = await authFetch('/api/ai/grade-essay', {
        method: 'POST',
        body: JSON.stringify({
          questionText: q.text,
          modelAnswer: q.correctAnswer || undefined,
          rubric: q.rubric || undefined,
          studentAnswer: ans,
          maxScore: q.points,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'تعذر تقييم السؤال.');
      setAiFeedbackMap((prev) => ({ ...prev, [q.id!]: data }));
      setScoreEdits((prev) => ({ ...prev, [q.id!]: data.suggestedScore }));
      showToast('تم اقتراح الدرجة والتحليل — يمكنك التعديل قبل الاعتماد.', 'success');
    } catch (err: any) {
      showToast(err.message || getFriendlyErrorMessage(err), 'error');
    } finally {
      setAiGradeLoading(null);
    }
  };

  const finalizeGrade = async () => {
    if (!selectedSub) return;
    const total = Object.values(scoreEdits).reduce((a, b) => a + (Number(b) || 0), 0);
    try {
      await updateDoc(doc(db, 'submissions', selectedSub.id), {
        questionScores: scoreEdits,
        score: Math.min(selectedSub.maxScore, Math.max(0, total)),
        status: 'graded',
        needsManualReview: false,
        teacherNote: teacherNote.slice(0, 2000),
        updatedAt: serverTimestamp(),
      });
      showToast('تم اعتماد الدرجة النهائية وإرسالها للطالب.', 'success');
      setSelectedSub(null);
      await loadAll();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const pendingReviews = submissions.filter((s) => s.needsManualReview).length;
  const avgScore =
    submissions.length > 0
      ? Math.round(
          submissions.reduce((acc, s) => acc + (s.score / Math.max(1, s.maxScore)) * 100, 0) /
            submissions.length
        )
      : 0;
  const totalDraftPts = draftQuestions.reduce((acc, q) => acc + (Number(q.points) || 1), 0);

  return (
    <div className="space-y-6">
      {tab !== 'subscription' && !isTeacherEntitled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950">
          <div className="space-y-0.5">
            <p className="font-bold">
              {!isApprovedTeacher
                ? 'حساب المدرس قيد المراجعة والتوثيق من الإدارة'
                : 'اشتراك المدرس غير نشط أو منتهي الصلاحية'}
            </p>
            <p className="text-xs text-amber-900">
              {!isApprovedTeacher
                ? 'بياناتك محفوظة بالكامل. بعد موافقة الإدارة وتفعيل باقة المدرسين يمكنك إنشاء المجموعات ونشر الامتحانات.'
                : 'بياناتك وطلابك محفوظة بالكامل ولا تتأثر حسابات الطلاب المجانية. جدّد اشتراكك عبر فودافون كاش لإعادة تفعيل إنشاء المجموعات ونشر الامتحانات.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChangeTab('subscription')}
            className="px-4 py-2 rounded-lg bg-amber-700 text-white text-xs font-bold hover:bg-amber-800 shrink-0"
          >
            {hasActiveTeacherSub ? 'عرض الباقة' : 'تفعيل / تجديد الاشتراك'}
          </button>
        </div>
      )}

      {tab === 'ai' ? (
        <EduAiModule />
      ) : tab === 'library' ? (
        <PdfCenterModule />
      ) : tab === 'subscription' ? (
        <SubscriptionPanel />
      ) : tab === 'overview' ? (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              أهلاً أ. {profile?.displayName}
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              مساحة عمل المدرس · {profile?.status === 'pending' ? 'الحساب بانتظار توثيق الإدارة' : 'حساب نشط ومفعّل'}
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'المجموعات النشطة', value: groups.length },
              { label: 'إجمالي الامتحانات', value: exams.length },
              { label: 'بانتظار مراجعة المقال', value: pendingReviews },
              { label: 'متوسط الدرجات', value: submissions.length ? `${avgScore}%` : '—' },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <p className="text-xs font-medium text-slate-500">{k.label}</p>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums">{k.value}</p>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">مجموعاتك الدراسية (CALL مباشر)</h2>
                <button
                  type="button"
                  onClick={() => onChangeTab('groups')}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  إدارة المجموعات
                </button>
              </div>
              {groups.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">لم تنشئ أي مجموعة بعد.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {groups.slice(0, 4).map((g) => (
                    <div key={g.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{g.name}</p>
                        <p className="text-xs text-slate-500">{g.subject} · {g.grade} · رمز: {g.joinCode}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveCallGroup(g)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shrink-0"
                      >
                        <Video className="w-3.5 h-3.5" />
                        CALL
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">آخر التسليمات</h2>
                <button
                  type="button"
                  onClick={() => onChangeTab('grading')}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  مركز التصحيح
                </button>
              </div>
              {submissions.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">لا توجد تسليمات طلاب بعد.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {submissions.slice(0, 5).map((s) => (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate">{s.studentName}</p>
                        <p className="text-xs text-slate-500 truncate">{s.examTitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openGrading(s)}
                        className="text-xs font-bold text-blue-700 hover:underline tabular-nums shrink-0"
                      >
                        {s.score}/{s.maxScore} {s.needsManualReview ? '· مراجعة' : ''}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'groups' ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">إدارة المجموعات</h1>
              <p className="text-sm text-slate-600">أنشئ مجموعاتك، شارك رمز الانضمام، وابدأ الحصة المباشرة بزر CALL.</p>
            </div>
            <button
              type="button"
              disabled={!isTeacherEntitled}
              onClick={() => setShowNewGroup((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              مجموعة جديدة
            </button>
          </div>

          {showNewGroup && (
            <form onSubmit={handleCreateGroup} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  required
                  value={gName}
                  onChange={(e) => setGName(e.target.value)}
                  placeholder="اسم المجموعة (مثال: فيزياء 3ث - أ)"
                  className="px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
                <select value={gSubject} onChange={(e) => setGSubject(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select value={gGrade} onChange={(e) => setGGrade(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <select value={gSystem} onChange={(e) => setGSystem(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                  {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <input
                value={gDesc}
                onChange={(e) => setGDesc(e.target.value)}
                placeholder="وصف مختصر للمجموعة أو مواعيد الحصص..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gRequiresApproval}
                  onChange={(e) => setGRequiresApproval(e.target.checked)}
                  className="rounded border-slate-300"
                />
                تفعيل الموافقة المسبقة (لا يدخل الطالب للمجموعة إلا بعد موافقتك)
              </label>
              <div className="flex gap-2">
                <button type="submit" className="px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-bold">
                  حفظ المجموعة
                </button>
                <button type="button" onClick={() => setShowNewGroup(false)} className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-600">
                  إلغاء
                </button>
              </div>
            </form>
          )}

          {groups.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500">
              لا توجد مجموعات حالياً. اضغط «مجموعة جديدة» لإضافة أول مجموعة دراسية.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {groups.map((g) => (
                <div key={g.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{g.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">{g.subject} · {g.grade} · {g.system}</p>
                      <p className="text-xs text-slate-500 mt-1">
                        حالة الغرفة:{' '}
                        <strong>
                          {g.callStatus === 'live'
                            ? 'جارية الآن'
                            : g.callStatus === 'scheduled'
                              ? `مجدولة (${g.callScheduledAt || ''})`
                              : g.callStatus === 'ended'
                                ? 'انتهت'
                                : 'غير نشطة'}
                        </strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveCallGroup(g)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shrink-0"
                    >
                      <Video className="w-4 h-4" />
                      CALL
                    </button>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!g.joinCode) return;
                          navigator.clipboard?.writeText(g.joinCode);
                          showToast(`تم نسخ رمز الانضمام: ${g.joinCode}`, 'info');
                        }}
                        className="inline-flex items-center gap-1 font-mono font-bold text-slate-800 hover:text-blue-700"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {g.joinCode || '—'}
                      </button>
                      {g.joinCode && (
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/?join=${g.joinCode}`;
                            navigator.clipboard?.writeText(url);
                            showToast('تم نسخ رابط الدعوة المباشر للمجموعة.', 'success');
                          }}
                          className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          رابط الدعوة
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleScheduleCall(g)}
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-indigo-700 font-medium"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        جدولة
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnnGroupId(annGroupId === g.id ? null : g.id)}
                        className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline"
                      >
                        <Send className="w-3.5 h-3.5" />
                        إعلان
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedGroup(g)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors"
                  >
                    <FolderOpen className="w-4 h-4" />
                    إدارة المجموعة والأعضاء والملفات ({g.memberCount || 0} طالب)
                  </button>

                  {annGroupId === g.id && (
                    <form onSubmit={handlePostAnnouncement} className="pt-3 border-t border-slate-100 space-y-2">
                      <input
                        required
                        value={annTitle}
                        onChange={(e) => setAnnTitle(e.target.value)}
                        placeholder="عنوان الإعلان أو الواجب"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                      <textarea
                        required
                        rows={2}
                        value={annBody}
                        onChange={(e) => setAnnBody(e.target.value)}
                        placeholder="تفاصيل الإعلان..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                      <button type="submit" className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                        إرسال للطلاب
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'exams' ? (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">منشئ الامتحانات الذكي</h1>
            <p className="text-sm text-slate-600">
              اختر الطريقة المناسبة: توليد بالذكاء الاصطناعي، استخراج من ملف PDF/صورة، أو إدخال يدوي كامل.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            {/* STEP 1: Mandatory Target Group Selection */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-blue-950">الخطوة 1: اختر المجموعة المستهدفة</h2>
                  <p className="text-xs text-blue-800">حدد مجموعة واحدة أو أكثر، أو اختر جعله امتحاناً عاماً لجميع الطلاب.</p>
                </div>
                <div className="flex items-center gap-2">
                  {groups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setExIsPublic(false);
                        setExTargetGroupIds(groups.map((g) => g.id));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[11px] font-bold text-blue-800 hover:bg-blue-100"
                    >
                      تحديد كل مجموعاتي ({groups.length})
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[11px] font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={exIsPublic}
                      onChange={(e) => {
                        setExIsPublic(e.target.checked);
                        if (e.target.checked) setExTargetGroupIds([]);
                      }}
                    />
                    امتحان عام للجميع
                  </label>
                </div>
              </div>

              {!exIsPublic && (
                groups.length === 0 ? (
                  <p className="text-xs text-amber-800 font-semibold">
                    لا توجد مجموعات نشطة بعد — أنشئ مجموعة أولاً أو فعّل «امتحان عام للجميع».
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {groups.map((g) => {
                      const checked = exTargetGroupIds.includes(g.id);
                      return (
                        <label
                          key={g.id}
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                            checked
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setExTargetGroupIds((prev) =>
                                prev.includes(g.id) ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                              )
                            }
                            className="sr-only"
                          />
                          <span>{g.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )
              )}
            </div>

            {/* Common metadata */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input
                value={exTitle}
                onChange={(e) => setExTitle(e.target.value)}
                placeholder="عنوان الامتحان (مثال: اختبار الوحدة الأولى فيزياء)"
                className="sm:col-span-2 lg:col-span-1 px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
              <select value={exSubject} onChange={(e) => setExSubject(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={exGrade} onChange={(e) => setExGrade(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select value={exSystem} onChange={(e) => setExSystem(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 shrink-0">الزمن (د)</label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={exDuration}
                  onChange={(e) => setExDuration(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 shrink-0">المحاولات</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={exMaxAttempts}
                  onChange={(e) => setExMaxAttempts(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                />
              </div>
            </div>

            {/* Advanced Exam Config */}
            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">متاح من (اختياري)</label>
                <input type="datetime-local" value={exAvailableFrom} onChange={(e) => setExAvailableFrom(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">متاح حتى (اختياري)</label>
                <input type="datetime-local" value={exAvailableUntil} onChange={(e) => setExAvailableUntil(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={exShuffleQuestions} onChange={(e) => setExShuffleQuestions(e.target.checked)} />
                خلط الأسئلة
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={exShuffleOptions} onChange={(e) => setExShuffleOptions(e.target.checked)} />
                خلط الاختيارات
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={exAllowBack} onChange={(e) => setExAllowBack(e.target.checked)} />
                السماح بالرجوع للسؤال السابق
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={exShowResult} onChange={(e) => setExShowResult(e.target.checked)} />
                إظهار النتيجة بعد التسليم
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={exShowAnswers} onChange={(e) => setExShowAnswers(e.target.checked)} />
                إظهار نموذج الإجابة لاحقاً
              </label>
            </div>
            <input
              value={exInstructions}
              onChange={(e) => setExInstructions(e.target.value)}
              placeholder="تعليمات إضافية للطالب قبل بدء الامتحان (اختياري)..."
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-xs"
            />

            {/* Mode tabs */}
            <div className="inline-flex p-1 bg-slate-100 rounded-lg gap-1">
              {[
                { id: 'ai', label: 'بالذكاء الاصطناعي' },
                { id: 'pdf', label: 'استخراج من PDF / صورة' },
                { id: 'manual', label: 'إنشاء يدوي' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBuilderMode(m.id as any)}
                  className={`px-4 py-2 rounded-md text-xs font-bold transition-colors ${
                    builderMode === m.id ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {builderMode === 'ai' && (
              <div className="space-y-4 pt-2">
                <div className="grid sm:grid-cols-3 gap-3">
                  <input
                    value={exTopic}
                    onChange={(e) => setExTopic(e.target.value)}
                    placeholder="الموضوع أو الدرس المطلوب..."
                    className="sm:col-span-2 px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                  <select value={exDiff} onChange={(e) => setExDiff(e.target.value as any)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
                    <option value="easy">سهل</option>
                    <option value="medium">متوسط</option>
                    <option value="hard">متقدم</option>
                  </select>
                </div>
                <select value={exPdfId} onChange={(e) => setExPdfId(e.target.value)} className="w-full sm:w-96 px-3 py-2 rounded-lg border border-teal-200 bg-teal-50/50 text-xs font-medium text-teal-900">
                  <option value="">بدون كتاب مرفوع (المنهج العام)</option>
                  {pdfFiles.map((f) => <option key={f.id} value={f.id}>الاستناد إلى PDF: {f.title}</option>)}
                </select>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    { key: 'mcq', label: 'اختيار من متعدد' },
                    { key: 'true_false', label: 'صح / خطأ' },
                    { key: 'fill_blank', label: 'أكمل' },
                    { key: 'short_answer', label: 'إجابة قصيرة' },
                    { key: 'essay', label: 'مقالي' },
                  ].map((item) => (
                    <div key={item.key} className="rounded-lg border border-slate-200 p-2.5">
                      <label className="block text-[11px] text-slate-600 mb-1">{item.label}</label>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={(counts as any)[item.key]}
                        onChange={(e) =>
                          setCounts((prev) => ({ ...prev, [item.key]: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 text-sm font-mono tabular-nums"
                      />
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleGenerateExamAI}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 disabled:opacity-60"
                >
                  {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {genProgress || 'توليد الأسئلة للمراجعة'}
                </button>
              </div>
            )}

            {builderMode === 'pdf' && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-3">
                <p className="text-sm text-slate-700">
                  ارفع ورقة امتحان PDF أو صورة (حتى 9 ميجابايت) ليتم استخراج الأسئلة والاختيارات للمراجعة قبل النشر.
                </p>
                <label className="cursor-pointer inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800">
                  {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                  {extracting ? 'جاري استخراج الأسئلة...' : 'اختر ملف PDF أو صورة'}
                  <input type="file" disabled={extracting} accept="application/pdf,image/jpeg,image/png,image/webp" onChange={handleExtractExamPdf} className="hidden" />
                </label>
              </div>
            )}

            {builderMode === 'manual' && (
              <div className="space-y-3 pt-2">
                <div className="grid sm:grid-cols-3 gap-3">
                  <select value={mType} onChange={(e) => setMType(e.target.value as QuestionType)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
                    <option value="mcq">اختيار من متعدد</option>
                    <option value="true_false">صح أو خطأ</option>
                    <option value="fill_blank">أكمل الفراغ</option>
                    <option value="short_answer">إجابة قصيرة</option>
                    <option value="essay">مقالي</option>
                  </select>
                  <input type="number" min={1} max={100} value={mPoints} onChange={(e) => setMPoints(Number(e.target.value))} placeholder="الدرجة" className="px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  <input value={mCorrect} onChange={(e) => setMCorrect(e.target.value)} placeholder="الإجابة النموذجية" className="px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <textarea rows={2} value={mText} onChange={(e) => setMText(e.target.value)} placeholder="نص السؤال..." className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
                {mType === 'mcq' && (
                  <input value={mOpts} onChange={(e) => setMOpts(e.target.value)} placeholder="الاختيارات مفصولة بفاصلة (,)" className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm" />
                )}
                <button type="button" onClick={handleAddManualQuestion} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                  <Plus className="w-4 h-4" />
                  إضافة السؤال للمسودة
                </button>
              </div>
            )}
          </div>

          {/* Draft Questions Review */}
          {draftQuestions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 tabular-nums">
                    مراجعة الأسئلة ({draftQuestions.length} سؤال · إجمالي {totalDraftPts} درجة)
                  </h2>
                  <p className="text-xs text-slate-500">يمكنك حذف أو تعديل أي سؤال قبل النشر للطلاب.</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={savingExam}
                    onClick={() => handlePublishExam('draft')}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    حفظ كمسودة
                  </button>
                  <button
                    type="button"
                    disabled={savingExam || !isTeacherEntitled}
                    onClick={() => handlePublishExam('live')}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    اعتماد ونشر الامتحان
                  </button>
                </div>
              </div>
              <div className="space-y-3 max-h-[420px] overflow-y-auto">
                {draftQuestions.map((q, idx) => (
                  <div key={idx} className="rounded-xl border border-slate-200 p-4 space-y-2 bg-slate-50/40">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-xs font-bold text-blue-700">
                        سؤال {idx + 1} · {q.type} · {q.points} درجة
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraftQuestions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{q.text}</p>
                    {q.options && q.options.length > 0 && (
                      <p className="text-xs text-slate-600">الاختيارات: {q.options.join(' · ')}</p>
                    )}
                    <p className="text-xs text-emerald-800">الإجابة النموذجية: {q.correctAnswer || 'لم تُحدد بعد — راجعها'}</p>
                    {q.sourceRef && <p className="text-[11px] text-slate-500">المصدر: {q.sourceRef}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Published Exams */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">امتحاناتك ({exams.length})</h2>
            {exams.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-6">لا توجد امتحانات بعد.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 px-3">العنوان</th>
                      <th className="py-2.5 px-3">المادة</th>
                      <th className="py-2.5 px-3">الأسئلة</th>
                      <th className="py-2.5 px-3">الحالة</th>
                      <th className="py-2.5 px-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exams.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50">
                        <td className="py-3 px-3 font-bold text-slate-900">{ex.title}</td>
                        <td className="py-3 px-3 text-slate-600">{ex.subject}</td>
                        <td className="py-3 px-3 font-mono tabular-nums">{ex.questionCount} ({ex.totalPoints}د)</td>
                        <td className="py-3 px-3 text-xs font-semibold">
                          {ex.status === 'live' ? 'مفتوح للطلاب' : ex.status === 'draft' ? 'مسودة' : 'منتهٍ'}
                        </td>
                        <td className="py-3 px-3">
                          {ex.status !== 'live' ? (
                            <button type="button" onClick={() => toggleExamStatus(ex, 'live')} className="text-xs font-bold text-emerald-700 hover:underline">
                              نشر الآن
                            </button>
                          ) : (
                            <button type="button" onClick={() => toggleExamStatus(ex, 'completed')} className="text-xs font-bold text-slate-600 hover:underline">
                              إغلاق
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'grading' ? (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">مركز التصحيح الذكي والتقارير</h1>
            <p className="text-sm text-slate-600">الأسئلة الموضوعية مصححة آلياً، والمقالية تُراجع بمساعدة Rubric والقرار النهائي لك.</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {submissions.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-12">لا توجد تسليمات طلاب بعد.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="py-3 px-4">الطالب</th>
                      <th className="py-3 px-4">الامتحان</th>
                      <th className="py-3 px-4">الدرجة</th>
                      <th className="py-3 px-4">مغادرة التبويب</th>
                      <th className="py-3 px-4">الحالة</th>
                      <th className="py-3 px-4">مراجعة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {submissions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-slate-900">{s.studentName}</td>
                        <td className="py-3 px-4 text-slate-600">{s.examTitle}</td>
                        <td className="py-3 px-4 font-mono tabular-nums font-bold">{s.score}/{s.maxScore}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500">{s.tabLeaveCount}</td>
                        <td className="py-3 px-4 text-xs">
                          {s.needsManualReview ? 'يحتاج مراجعة مقالي' : 'تم التصحيح'}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => openGrading(s)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"
                          >
                            <ClipboardList className="w-3.5 h-3.5" />
                            فتح ورقة الإجابة
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="max-w-xl bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <h1 className="text-xl font-bold text-slate-900">إعدادات حساب المدرس</h1>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">الاسم الكامل</label>
            <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">نبذة تعريفية</label>
            <textarea rows={3} value={editBio} onChange={(e) => setEditBio(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm" />
          </div>
          <button
            type="button"
            onClick={async () => {
              await updateProfileInfo({ displayName: editName }, { bio: editBio });
              showToast('تم حفظ التعديلات.', 'success');
            }}
            className="px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-bold"
          >
            حفظ التغييرات
          </button>
        </div>
      )}

      {/* Grading Modal */}
      {selectedSub && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" dir="rtl">
          <div className="w-full max-w-3xl max-h-[88vh] bg-white rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">تصحيح: {selectedSub.studentName}</h3>
                <p className="text-xs text-slate-500">{selectedSub.examTitle} · {formatArDate(selectedSub.submittedAt)}</p>
              </div>
              <button type="button" onClick={() => setSelectedSub(null)} className="text-sm text-slate-500 hover:text-slate-900">إغلاق</button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {subQuestions.map((q) => {
                const qid = q.id || '';
                const ans = selectedSub.answers?.[qid] || 'لم تتم الإجابة';
                const fb = aiFeedbackMap[qid];
                return (
                  <div key={qid} className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-bold text-blue-700">سؤال {q.order} ({q.type})</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500">الدرجة:</span>
                        <input
                          type="number"
                          min={0}
                          max={q.points}
                          value={scoreEdits[qid] ?? 0}
                          onChange={(e) => setScoreEdits((p) => ({ ...p, [qid]: Math.min(q.points, Math.max(0, Number(e.target.value) || 0)) }))}
                          className="w-16 px-2 py-1 rounded border border-slate-300 text-xs font-mono"
                        />
                        <span className="text-xs text-slate-500">/ {q.points}</span>
                      </div>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{q.text}</p>
                    <p className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800">
                      إجابة الطالب: {ans}
                    </p>
                    {(q.type === 'essay' || q.type === 'short_answer') && (
                      <button
                        type="button"
                        disabled={aiGradeLoading === qid}
                        onClick={() => runAiGradeEssay(q)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-xs font-bold hover:bg-teal-100"
                      >
                        {aiGradeLoading === qid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpenCheck className="w-3.5 h-3.5" />}
                        اقتراح درجة وتحليل بالذكاء الاصطناعي
                      </button>
                    )}
                    {fb && (
                      <div className="rounded-lg bg-teal-50/60 border border-teal-200 p-3 text-xs space-y-1">
                        <p className="font-bold text-teal-900">مقترح AI: {fb.suggestedScore}/{fb.maxScore} (ثقة: {fb.confidence})</p>
                        <p className="text-slate-700">{fb.explanation}</p>
                        {fb.missingPoints?.length > 0 && <p className="text-amber-900">نقاط ناقصة: {fb.missingPoints.join(' · ')}</p>}
                      </div>
                    )}
                  </div>
                );
              })}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظة المدرس للطالب</label>
                <textarea rows={2} value={teacherNote} onChange={(e) => setTeacherNote(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
              </div>
            </div>
            <div className="p-4 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setSelectedSub(null)} className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold">إلغاء</button>
              <button type="button" onClick={finalizeGrade} className="px-5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">
                اعتماد الدرجة النهائية
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedGroup && (
        <GroupDetailModal
          group={selectedGroup}
          role="teacher"
          onClose={() => setSelectedGroup(null)}
          onStartCall={(g) => setActiveCallGroup(g)}
          onGroupUpdated={() => void loadAll()}
        />
      )}

      {/* Live Classroom */}
      {activeCallGroup && (
        <LiveClassroomModal
          group={activeCallGroup}
          isTeacher={true}
          onClose={() => {
            setActiveCallGroup(null);
            void loadAll();
          }}
        />
      )}
    </div>
  );
};
