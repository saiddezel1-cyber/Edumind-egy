import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  addDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import {
  X,
  Video,
  Megaphone,
  FileText,
  BookOpenCheck,
  Users,
  Check,
  Ban,
  Trash2,
  Copy,
  Link2,
  RefreshCw,
  Loader2,
  Send,
  ExternalLink,
  Plus,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { getFriendlyErrorMessage } from '../lib/firestoreErrors';
import { formatArDate, generateJoinCode } from '../lib/constants';
import { ExamDoc, GroupAnnouncement, GroupDoc, GroupMember, PdfFileDoc } from '../types';

type DetailTab = 'announcements' | 'files' | 'exams' | 'members';

interface GroupDetailModalProps {
  group: GroupDoc;
  role: 'student' | 'teacher';
  onClose: () => void;
  onStartCall: (group: GroupDoc) => void;
  onStartExam?: (exam: ExamDoc) => void;
  onGroupUpdated?: () => void;
}

export const GroupDetailModal: React.FC<GroupDetailModalProps> = ({
  group,
  role,
  onClose,
  onStartCall,
  onStartExam,
  onGroupUpdated,
}) => {
  const { firebaseUser, profile } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<DetailTab>('announcements');
  const [loading, setLoading] = useState(true);
  const [localGroup, setLocalGroup] = useState<GroupDoc>(group);

  const [announcements, setAnnouncements] = useState<GroupAnnouncement[]>([]);
  const [files, setFiles] = useState<PdfFileDoc[]>([]);
  const [teacherPdfs, setTeacherPdfs] = useState<PdfFileDoc[]>([]);
  const [exams, setExams] = useState<ExamDoc[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);

  // Teacher announcement composer
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annKind, setAnnKind] = useState<'announcement' | 'assignment' | 'file'>('announcement');
  const [postingAnn, setPostingAnn] = useState(false);

  // Teacher PDF attach
  const [attachPdfId, setAttachPdfId] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    setLocalGroup(group);
  }, [group]);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      // Announcements
      try {
        const annSnap = await getDocs(
          query(collection(db, 'groups', group.id, 'announcements'), orderBy('createdAt', 'desc'), limit(30))
        );
        setAnnouncements(annSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }) as GroupAnnouncement));
      } catch {
        setAnnouncements([]);
      }

      // Group PDFs
      try {
        const pdfSnap = await getDocs(
          query(collection(db, 'pdfFiles'), where('groupId', '==', group.id), limit(40))
        );
        setFiles(pdfSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }) as PdfFileDoc));
      } catch {
        setFiles([]);
      }

      // Exams targeting this group (both targetGroupIds and legacy groupId)
      try {
        const examMap = new Map<string, ExamDoc>();
        const [arrSnap, legacySnap] = await Promise.allSettled([
          getDocs(query(collection(db, 'exams'), where('targetGroupIds', 'array-contains', group.id), limit(40))),
          getDocs(query(collection(db, 'exams'), where('groupId', '==', group.id), limit(40))),
        ]);
        if (arrSnap.status === 'fulfilled') {
          arrSnap.value.docs.forEach((d) => examMap.set(d.id, { id: d.id, ...(d.data() as any) } as ExamDoc));
        }
        if (legacySnap.status === 'fulfilled') {
          legacySnap.value.docs.forEach((d) => examMap.set(d.id, { id: d.id, ...(d.data() as any) } as ExamDoc));
        }
        const list = Array.from(examMap.values()).filter((ex) =>
          role === 'teacher' ? ex.status !== 'archived' : ['live', 'scheduled', 'completed'].includes(ex.status)
        );
        setExams(list);
      } catch {
        setExams([]);
      }

      if (role === 'teacher' && firebaseUser) {
        try {
          const memSnap = await getDocs(query(collection(db, 'groups', group.id, 'members'), limit(200)));
          setMembers(memSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }) as GroupMember));
        } catch {
          setMembers([]);
        }
        try {
          const ownPdfs = await getDocs(
            query(collection(db, 'pdfFiles'), where('ownerId', '==', firebaseUser.uid), limit(50))
          );
          setTeacherPdfs(
            ownPdfs.docs
              .map((d) => ({ id: d.id, ...(d.data() as any) }) as PdfFileDoc)
              .filter((p) => p.groupId !== group.id)
          );
        } catch {
          setTeacherPdfs([]);
        }
      }
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setLoading(false);
    }
  }, [group.id, role, firebaseUser, showToast]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || !annTitle.trim() || !annBody.trim()) return;
    setPostingAnn(true);
    try {
      await addDoc(collection(db, 'groups', group.id, 'announcements'), {
        authorId: firebaseUser.uid,
        authorName: profile.displayName,
        title: annTitle.trim().slice(0, 140),
        body: annBody.trim().slice(0, 3000),
        kind: annKind,
        createdAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnBody('');
      showToast('تم النشر في المجموعة بنجاح.', 'success');
      await loadWorkspace();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setPostingAnn(false);
    }
  };

  const handleAttachPdf = async () => {
    if (!attachPdfId) return;
    setBusyAction('attach_pdf');
    try {
      const target = teacherPdfs.find((p) => p.id === attachPdfId);
      const nextGroupIds = Array.from(new Set([...(target?.groupIds || []), group.id]));
      await updateDoc(doc(db, 'pdfFiles', attachPdfId), {
        groupId: group.id,
        groupIds: nextGroupIds,
        visibility: 'group',
        updatedAt: serverTimestamp(),
      });
      setAttachPdfId('');
      showToast('تم إرفاق الملف بالمجموعة بنجاح.', 'success');
      await loadWorkspace();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDetachPdf = async (pdfId: string) => {
    setBusyAction(`detach_${pdfId}`);
    try {
      const target = files.find((f) => f.id === pdfId);
      const nextGroupIds = (target?.groupIds || []).filter((id) => id !== group.id);
      await updateDoc(doc(db, 'pdfFiles', pdfId), {
        groupId: nextGroupIds[0] || '',
        groupIds: nextGroupIds,
        visibility: nextGroupIds.length > 0 ? 'group' : 'private',
        updatedAt: serverTimestamp(),
      });
      showToast('تم فصل الملف عن المجموعة.', 'info');
      await loadWorkspace();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenSecurePdf = async (f: PdfFileDoc) => {
    setBusyAction(`open_${f.id}`);
    try {
      const resp = await authFetch(`/api/files/${f.id}/download`);
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || 'تعذر فتح الملف بشكل آمن. يتطلب التحميل الآمن إعداد صلاحيات الخادم.');
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = f.fileName || `${f.title}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    } catch (err: any) {
      showToast(err?.message || 'تعذر تحميل الملف.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMemberDecision = async (member: GroupMember, nextStatus: 'approved' | 'rejected') => {
    setBusyAction(`mem_${member.id}`);
    try {
      const res = await authFetch(`/api/groups/${group.id}/members/decision`, {
        method: 'POST',
        body: JSON.stringify({ studentId: member.studentId, decision: nextStatus }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'تعذر تحديث حالة العضو على الخادم.');
      }
      const data = await res.json().catch(() => ({}));
      if (data.newlyApproved) {
        setLocalGroup((prev) => ({ ...prev, memberCount: (prev.memberCount || 0) + 1 }));
      }
      showToast(
        nextStatus === 'approved'
          ? `تم قبول الطالب ومزامنة صلاحيات الامتحانات (${data.grantedExams || 0}).`
          : 'تم رفض الطلب.',
        'success'
      );
      await loadWorkspace();
      onGroupUpdated?.();
    } catch (err: any) {
      showToast(err?.message || getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveMember = async (member: GroupMember) => {
    setBusyAction(`rm_${member.id}`);
    try {
      const res = await authFetch(`/api/groups/${group.id}/members/remove`, {
        method: 'POST',
        body: JSON.stringify({ studentId: member.studentId }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'تعذر إزالة الطالب من المجموعة.');
      }
      if (member.status === 'approved') {
        setLocalGroup((prev) => ({ ...prev, memberCount: Math.max(0, (prev.memberCount || 1) - 1) }));
      }
      showToast('تمت إزالة الطالب من المجموعة ومزامنة صلاحيات الامتحانات دون تعليق حسابه.', 'info');
      await loadWorkspace();
      onGroupUpdated?.();
    } catch (err: any) {
      showToast(err?.message || getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleRequiresApproval = async () => {
    const nextVal = !localGroup.requiresApproval;
    setBusyAction('toggle_approval');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'groups', group.id), {
        requiresApproval: nextVal,
        updatedAt: serverTimestamp(),
      });
      if (localGroup.joinCode) {
        batch.set(
          doc(db, 'groupJoinCodes', localGroup.joinCode),
          {
            groupId: group.id,
            groupName: localGroup.name,
            subject: localGroup.subject,
            grade: localGroup.grade,
            teacherName: localGroup.teacherName,
            requiresApproval: nextVal,
          },
          { merge: true }
        );
      }
      await batch.commit();
      setLocalGroup((prev) => ({ ...prev, requiresApproval: nextVal }));
      showToast(
        nextVal ? 'تم تفعيل الموافقة المسبقة على طلبات الانضمام.' : 'تم السماح بالانضمام الفوري باستخدام الرمز.',
        'success'
      );
      onGroupUpdated?.();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerateCode = async () => {
    if (!firebaseUser) return;
    setBusyAction('regen_code');
    const oldCode = localGroup.joinCode;
    const newCode = generateJoinCode();
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'groupJoinCodes', newCode), {
        groupId: group.id,
        teacherId: firebaseUser.uid,
        groupName: localGroup.name,
        subject: localGroup.subject,
        grade: localGroup.grade,
        teacherName: localGroup.teacherName,
        requiresApproval: Boolean(localGroup.requiresApproval),
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'groups', group.id), {
        joinCode: newCode,
        updatedAt: serverTimestamp(),
      });
      if (oldCode && oldCode !== newCode) {
        batch.delete(doc(db, 'groupJoinCodes', oldCode));
      }
      await batch.commit();
      setLocalGroup((prev) => ({ ...prev, joinCode: newCode }));
      showToast(`تم توليد رمز انضمام جديد: ${newCode}`, 'success');
      onGroupUpdated?.();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, 'group'), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => showToast(`تم نسخ ${label}.`, 'success'),
      () => showToast(`تعذر النسخ التلقائي — النص: ${text}`, 'info')
    );
  };

  const pendingCount = members.filter((m) => m.status === 'pending').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-2 sm:p-4" dir="rtl">
      <div className="w-full max-w-4xl max-h-[92vh] bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0">
            <h2 className="text-lg font-extrabold truncate">{localGroup.name}</h2>
            <p className="text-xs text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{localGroup.subject}</span>
              <span>·</span>
              <span>{localGroup.grade}</span>
              <span>·</span>
              <span>{localGroup.system}</span>
              <span>·</span>
              <span>أ/ {localGroup.teacherName}</span>
              <span>·</span>
              <span>{localGroup.memberCount || 0} طالب</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onStartCall(localGroup)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                localGroup.callStatus === 'live'
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              <Video className="w-4 h-4" />
              {localGroup.callStatus === 'live' ? 'دخول البث المباشر (CALL)' : 'CALL'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Invite bar for teacher */}
        {role === 'teacher' && localGroup.joinCode && (
          <div className="bg-blue-50 border-b border-blue-100 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-bold text-blue-950">رمز الانضمام:</span>
              <code dir="ltr" className="px-2.5 py-1 rounded bg-white border border-blue-200 font-mono font-bold text-blue-900">
                {localGroup.joinCode}
              </code>
              <button
                type="button"
                onClick={() => copyText(localGroup.joinCode!, 'رمز الانضمام')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-blue-200 text-blue-800 font-semibold hover:bg-blue-100"
              >
                <Copy className="w-3.5 h-3.5" />
                نسخ الرمز
              </button>
              <button
                type="button"
                onClick={() => copyText(`${window.location.origin}/?join=${localGroup.joinCode}`, 'رابط الدعوة')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-blue-200 text-blue-800 font-semibold hover:bg-blue-100"
              >
                <Link2 className="w-3.5 h-3.5" />
                نسخ رابط الدعوة
              </button>
            </div>
            <button
              type="button"
              disabled={busyAction === 'regen_code'}
              onClick={() => void handleRegenerateCode()}
              className="inline-flex items-center gap-1 text-blue-800 font-semibold hover:underline disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'regen_code' ? 'animate-spin' : ''}`} />
              توليد رمز جديد
            </button>
          </div>
        )}

        {/* Tabs */}
        <div className="border-b border-slate-200 px-4 flex items-center gap-1 overflow-x-auto bg-white shrink-0">
          {([
            { id: 'announcements' as DetailTab, label: 'الإعلانات والواجبات', icon: Megaphone },
            { id: 'files' as DetailTab, label: `الملفات والكتب (${files.length})`, icon: FileText },
            { id: 'exams' as DetailTab, label: `الامتحانات (${exams.length})`, icon: BookOpenCheck },
            ...(role === 'teacher'
              ? [{ id: 'members' as DetailTab, label: `الأعضاء والطلبات (${members.length}${pendingCount > 0 ? ` · ${pendingCount} جديد` : ''})`, icon: Users }]
              : []),
          ]).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-700 text-blue-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 bg-slate-50 space-y-5">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-700" />
              جاري تحميل مساحة المجموعة...
            </div>
          ) : activeTab === 'announcements' ? (
            <div className="space-y-4">
              {role === 'teacher' && (
                <form onSubmit={handlePostAnnouncement} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">إضافة إعلان أو واجب جديد</h3>
                    <select
                      value={annKind}
                      onChange={(e) => setAnnKind(e.target.value as any)}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="announcement">إعلان</option>
                      <option value="assignment">واجب منزلي</option>
                      <option value="file">تنبيه ملف / مراجعة</option>
                    </select>
                  </div>
                  <input
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="عنوان الإعلان أو الواجب..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                  />
                  <textarea
                    required
                    rows={3}
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    placeholder="اكتب التفاصيل أو المطلوب من الطلاب..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={postingAnn}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {postingAnn ? 'جاري النشر...' : 'نشر في المجموعة'}
                  </button>
                </form>
              )}

              {announcements.length === 0 ? (
                <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                  لا توجد إعلانات أو واجبات في هذه المجموعة حتى الآن.
                </div>
              ) : (
                <div className="space-y-3">
                  {announcements.map((a) => (
                    <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span
                            className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full mb-1 ${
                              a.kind === 'assignment'
                                ? 'bg-amber-100 text-amber-800'
                                : a.kind === 'file'
                                  ? 'bg-teal-100 text-teal-800'
                                  : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {a.kind === 'assignment' ? 'واجب' : a.kind === 'file' ? 'ملف' : 'إعلان'}
                          </span>
                          <h4 className="text-sm font-bold text-slate-900">{a.title}</h4>
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">{formatArDate(a.createdAt)}</span>
                      </div>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">{a.body}</p>
                      <p className="text-[11px] text-slate-500">بواسطة: {a.authorName}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'files' ? (
            <div className="space-y-4">
              {role === 'teacher' && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <select
                    value={attachPdfId}
                    onChange={(e) => setAttachPdfId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">اختر ملف PDF من مكتبتك لإرفاقه بالمجموعة...</option>
                    {teacherPdfs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.subject} · {p.pageCount} صفحة)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!attachPdfId || busyAction === 'attach_pdf'}
                    onClick={() => void handleAttachPdf()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    إرفاق الملف
                  </button>
                </div>
              )}

              {files.length === 0 ? (
                <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                  لا توجد كتب أو مذكرات PDF مرفقة بهذه المجموعة بعد.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-3">
                  {files.map((f) => (
                    <div key={f.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{f.title}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {f.subject} · {f.pageCount || 0} صفحة
                          </p>
                          {f.summary && (
                            <p className="text-xs text-slate-600 mt-1 line-clamp-2">{f.summary}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                        {f.storagePath ? (
                          <button
                            type="button"
                            disabled={busyAction === `open_${f.id}`}
                            onClick={() => void handleOpenSecurePdf(f)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 disabled:opacity-60"
                          >
                            {busyAction === `open_${f.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ExternalLink className="w-3.5 h-3.5" />
                            )}
                            فتح / تحميل آمن
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">مسار التخزين غير مسجل</span>
                        )}
                        {role === 'teacher' && (
                          <button
                            type="button"
                            disabled={busyAction === `detach_${f.id}`}
                            onClick={() => void handleDetachPdf(f.id)}
                            className="mr-auto text-xs text-red-600 font-semibold hover:underline"
                          >
                            فصل عن المجموعة
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'exams' ? (
            exams.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                لا توجد امتحانات موجهة لهذه المجموعة حالياً.
              </div>
            ) : (
              <div className="space-y-3">
                {exams.map((ex) => (
                  <div key={ex.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            ex.status === 'live'
                              ? 'bg-emerald-100 text-emerald-800'
                              : ex.status === 'scheduled'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {ex.status === 'live'
                            ? 'متاح الآن'
                            : ex.status === 'scheduled'
                              ? 'مجدول'
                              : ex.status === 'draft'
                                ? 'مسودة'
                                : 'منتهي'}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900">{ex.title}</h4>
                      </div>
                      <p className="text-xs text-slate-500">
                        {ex.subject} · {ex.questionCount} سؤال · {ex.durationMinutes} دقيقة · {ex.totalPoints} درجة
                      </p>
                    </div>
                    {role === 'student' && ex.status === 'live' && onStartExam && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onStartExam(ex);
                        }}
                        className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800"
                      >
                        ابدأ الامتحان
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-slate-900">الموافقة المسبقة على طلبات الانضمام</p>
                    <p className="text-xs text-slate-500">
                      {localGroup.requiresApproval
                        ? 'مفعّلة: يجب قبول الطالب يدوياً قبل دخوله إلى محتوى المجموعة.'
                        : 'معطّلة: ينضم أي طالب يمتلك رمز المجموعة فوراً.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'toggle_approval'}
                  onClick={() => void handleToggleRequiresApproval()}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                    localGroup.requiresApproval
                      ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {localGroup.requiresApproval ? 'إلغاء الموافقة المسبقة' : 'تفعيل الموافقة المسبقة'}
                </button>
              </div>

              {members.length === 0 ? (
                <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                  لا يوجد طلاب في هذه المجموعة بعد. شارك رمز الانضمام مع طلابك.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  {members.map((m) => (
                    <div key={m.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-700 font-bold text-sm flex items-center justify-center">
                          {(m.studentName || 'ط').charAt(0)}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900">{m.studentName}</p>
                          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                            {m.status === 'pending' ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
                                <Clock className="w-3 h-3" />
                                بانتظار موافقتك
                              </span>
                            ) : m.status === 'approved' ? (
                              <span className="text-emerald-700 font-bold">مقبول</span>
                            ) : (
                              <span className="text-red-700 font-bold">مرفوض</span>
                            )}
                            <span>·</span>
                            <span>{formatArDate(m.joinedAt)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {m.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={busyAction === `mem_${m.id}`}
                            onClick={() => void handleMemberDecision(m, 'approved')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <Check className="w-3.5 h-3.5" />
                            قبول
                          </button>
                        )}
                        {m.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyAction === `mem_${m.id}`}
                            onClick={() => void handleMemberDecision(m, 'rejected')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 text-xs font-bold hover:bg-amber-200 disabled:opacity-60"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            رفض
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyAction === `rm_${m.id}`}
                          onClick={() => void handleRemoveMember(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-60"
                          title="إزالة من المجموعة دون تعليق الحساب"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          إزالة
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
