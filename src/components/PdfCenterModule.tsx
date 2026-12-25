import React, { useEffect, useState } from 'react';
import {
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  doc,
  query,
  where,
  limit,
  startAfter,
  writeBatch,
  serverTimestamp,
  QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  FileUp,
  FileText,
  Search,
  Trash2,
  Loader2,
  Eye,
  X,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { uploadWithProgress, safeDeleteStoragePath, sanitizeFileName } from '../lib/storage';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { PdfFileDoc, PdfChunkDoc } from '../types';
import { SUBJECTS, GRADES, formatArDate } from '../lib/constants';
import { handleFirestoreError, OperationType, getFriendlyErrorMessage } from '../lib/firestoreErrors';

const PAGE_SIZE = 12;

export const PdfCenterModule: React.FC = () => {
  const { profile, firebaseUser } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';

  const [files, setFiles] = useState<PdfFileDoc[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState<string>(profile?.subjects?.[0] || SUBJECTS[0]);
  const [grade, setGrade] = useState<string>(profile?.grade || GRADES[2]);
  const [folder, setFolder] = useState('عام');
  const [searchText, setSearchText] = useState('');

  const [inspectFile, setInspectFile] = useState<PdfFileDoc | null>(null);
  const [chunks, setChunks] = useState<PdfChunkDoc[]>([]);
  const [chunkSearch, setChunkSearch] = useState('');
  const [loadingChunks, setLoadingChunks] = useState(false);

  const loadFiles = async (append = false) => {
    if (!uid) return;
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const base = append && lastDoc
        ? query(collection(db, 'pdfFiles'), where('ownerId', '==', uid), startAfter(lastDoc), limit(PAGE_SIZE))
        : query(collection(db, 'pdfFiles'), where('ownerId', '==', uid), limit(PAGE_SIZE));
      const snap = await getDocs(base);
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as PdfFileDoc));
      setFiles((prev) => (append ? [...prev, ...rows] : rows));
      setLastDoc(snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null);
      setHasMore(snap.docs.length === PAGE_SIZE);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'pdfFiles');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadFiles(false);
  }, [uid]);

  const indexExtractedDocument = async (
    docId: string,
    file: File,
    storageUrl: string | undefined
  ) => {
    setStageLabel('جاري تحليل الصفحات واستخراج النص (OCR)...');
    let bodyPayload: Record<string, any>;

    if (storageUrl) {
      bodyPayload = {
        fileName: file.name,
        mimeType: file.type,
        storageUrl,
        mode: 'library_index',
      };
    } else {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('تعذر قراءة الملف محلياً.'));
        reader.readAsDataURL(file);
      });
      bodyPayload = {
        fileName: file.name,
        mimeType: file.type,
        dataBase64: base64,
        mode: 'library_index',
      };
    }

    const resp = await authFetch('/api/ai/extract-pdf', {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'فشل تحليل الملف واستخراج النص.');

    const extractedChunks: Array<{ pageNumber: number; sectionTitle?: string; content: string }> =
      Array.isArray(data.chunks) ? data.chunks.filter((c: any) => c?.content?.trim()) : [];

    if (extractedChunks.length === 0) {
      throw new Error('لم يتم استخراج أي نصوص واضحة من الملف.');
    }

    // Compute semantic embeddings ONCE during indexing (in batches of 20)
    setStageLabel(`جاري إنشاء الفهرس الدلالي (${extractedChunks.length} مقطع)...`);
    const vectors: Array<number[] | undefined> = new Array(extractedChunks.length);
    let embeddingModel = '';
    for (let i = 0; i < extractedChunks.length; i += 20) {
      const slice = extractedChunks.slice(i, i + 20);
      try {
        const eRes = await authFetch('/api/ai/embed', {
          method: 'POST',
          body: JSON.stringify({ texts: slice.map((c) => c.content.slice(0, 4000)) }),
        });
        if (eRes.ok) {
          const eData = await eRes.json();
          embeddingModel = eData.model || '';
          (eData.vectors || []).forEach((v: number[], idx: number) => {
            if (Array.isArray(v)) vectors[i + idx] = v;
          });
        }
      } catch {
        // continue indexing text even if embeddings transiently fail
      }
    }

    // Save ALL chunks atomically in Firestore batches of 400 (NO 50-chunk truncation)
    setStageLabel('جاري حفظ المقاطع والفهرس في قاعدة البيانات...');
    const chunksCol = collection(db, 'pdfFiles', docId, 'chunks');
    for (let i = 0; i < extractedChunks.length; i += 400) {
      const batch = writeBatch(db);
      const group = extractedChunks.slice(i, i + 400);
      group.forEach((ch, idx) => {
        const cRef = doc(chunksCol);
        const vec = vectors[i + idx];
        const payload: Record<string, any> = {
          ownerId: uid,
          pageNumber: Math.max(1, Number(ch.pageNumber) || 1),
          sectionTitle: String(ch.sectionTitle || '').slice(0, 160),
          content: String(ch.content || '').slice(0, 7900),
        };
        if (vec && vec.length > 0 && vec.length <= 4096) {
          payload.embedding = vec;
        }
        batch.set(cRef, payload);
      });
      await batch.commit();
    }

    // Mark READY strictly AFTER every chunk batch succeeds
    await updateDoc(doc(db, 'pdfFiles', docId), {
      pageCount: Math.max(1, Number(data.pageCount) || 1),
      status: 'ready',
      summary: String(data.summary || '').slice(0, 4000),
      chunkCount: extractedChunks.length,
    });
    return { count: extractedChunks.length, embeddingModel };
  };

  const handleUploadAndIndex = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uid || !profile) return;
    if (file.size > 20 * 1024 * 1024) {
      showToast('الحد الأقصى لحجم الملف هو 20 ميجابايت.', 'error');
      return;
    }
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      showToast('يرجى رفع ملف PDF أو صورة (JPG/PNG/WebP).', 'error');
      return;
    }

    setUploading(true);
    setUploadPct(0);
    setStageLabel('جاري إنشاء سجل الملف...');

    let createdDocId = '';
    try {
      const safeName = sanitizeFileName(file.name);
      const docRef = await addDoc(collection(db, 'pdfFiles'), {
        ownerId: uid,
        ownerName: profile.displayName.slice(0, 100),
        title: (title.trim() || file.name.replace(/\.[^.]+$/, '')).slice(0, 180),
        fileName: file.name.slice(0, 200),
        subject,
        grade,
        folder: folder.trim().slice(0, 80) || 'عام',
        groupId: '',
        groupIds: [],
        visibility: 'private',
        mimeType: file.type,
        fileSize: file.size,
        pageCount: 0,
        status: 'uploading',
        summary: '',
        chunkCount: 0,
        createdAt: serverTimestamp(),
      });
      createdDocId = docRef.id;

      // Upload original file to Firebase Storage with resumable progress
      let storageUrl: string | undefined;
      let storagePath: string | undefined;
      try {
        setStageLabel('جاري رفع الملف الأصلي إلى Firebase Storage...');
        const sPath = `pdfs/${uid}/${docRef.id}_${safeName}`;
        const uploaded = await uploadWithProgress(sPath, file, (pct) => setUploadPct(pct));
        storageUrl = uploaded.downloadUrl;
        storagePath = uploaded.storagePath;
      } catch (storageErr: any) {
        // Only fall back to direct payload if file fits safely under Express limit (< 9MB)
        if (file.size > 9 * 1024 * 1024) {
          throw new Error(
            'تعذر رفع الملف الكبير إلى Firebase Storage. تأكد من تفعيل Storage ونشر ملف storage.rules.'
          );
        }
        console.warn('Storage upload unavailable, using authenticated direct extraction:', storageErr?.code);
      }

      await updateDoc(doc(db, 'pdfFiles', docRef.id), {
        status: 'processing',
        ...(storagePath ? { storagePath } : {}),
      });

      const res = await indexExtractedDocument(docRef.id, file, storageUrl);
      setTitle('');
      showToast(
        `تمت فهرسة ${res.count} مقطعاً بنجاح${res.embeddingModel ? ` مع بحث دلالي (${res.embeddingModel})` : ''}!`,
        'success'
      );
      await loadFiles(false);
    } catch (err: any) {
      if (createdDocId) {
        await updateDoc(doc(db, 'pdfFiles', createdDocId), { status: 'failed' }).catch(() => {});
      }
      showToast(err?.message || getFriendlyErrorMessage(err), 'error');
      await loadFiles(false);
    } finally {
      setUploading(false);
      setUploadPct(0);
      setStageLabel('');
      e.target.value = '';
    }
  };

  const openOriginalPdf = async (file: PdfFileDoc) => {
    try {
      const resp = await authFetch(`/api/files/${file.id}/download`);
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر فتح الملف عبر الخادم الآمن.');
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = file.fileName || `${file.title}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    } catch (err: any) {
      showToast(err?.message || 'تعذر تحميل الملف.', 'error');
    }
  };

  const openInspector = async (file: PdfFileDoc) => {
    setInspectFile(file);
    setChunkSearch('');
    setLoadingChunks(true);
    try {
      const q = query(collection(db, 'pdfFiles', file.id, 'chunks'), where('ownerId', '==', uid), limit(200));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as PdfChunkDoc))
        .sort((a, b) => a.pageNumber - b.pageNumber);
      setChunks(list);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleDelete = async (file: PdfFileDoc) => {
    try {
      // Delete ALL child chunks safely in batches
      const chunkSnap = await getDocs(
        query(collection(db, 'pdfFiles', file.id, 'chunks'), where('ownerId', '==', uid))
      );
      for (let i = 0; i < chunkSnap.docs.length; i += 400) {
        const batch = writeBatch(db);
        chunkSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      // Best-effort cleanup of original Storage file
      if (file.storagePath) {
        await safeDeleteStoragePath(file.storagePath);
      }
      await deleteDoc(doc(db, 'pdfFiles', file.id));
      setFiles((prev) => prev.filter((f) => f.id !== file.id));
      if (inspectFile?.id === file.id) setInspectFile(null);
      showToast('تم حذف الملف وجميع مقاطعه المفهرسة بأمان.', 'info');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const filtered = files.filter(
    (f) =>
      f.title.toLowerCase().includes(searchText.toLowerCase()) ||
      f.subject.toLowerCase().includes(searchText.toLowerCase())
  );

  const visibleChunks = chunks.filter(
    (c) =>
      c.content.toLowerCase().includes(chunkSearch.toLowerCase()) ||
      String(c.pageNumber).includes(chunkSearch)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">مركز PDF والمكتبة الدلالية</h1>
        <p className="text-sm text-slate-600 mt-1">
          رفع عبر Firebase Storage مع استخراج OCR وتقسيم دفعي وفهرسة دلالية (Embeddings) لربط كتبك بـ EDU AI.
        </p>
      </div>

      {/* Upload Box */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="grid sm:grid-cols-4 gap-3">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="عنوان الملف أو المذكرة (اختياري)"
            className="sm:col-span-2 px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
          />
          <select value={subject} onChange={(e) => setSubject(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
            {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={grade} onChange={(e) => setGrade(e.target.value)} className="px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white">
            {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="اسم المجلد (مثال: الباب الأول)"
            className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs w-56"
          />
          <label className="cursor-pointer inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors">
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                جاري المعالجة...
              </>
            ) : (
              <>
                <FileUp className="w-4 h-4" />
                رفع ملف PDF أو صورة (حتى 20MB)
              </>
            )}
            <input
              type="file"
              disabled={uploading}
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={handleUploadAndIndex}
              className="hidden"
            />
          </label>
        </div>

        {uploading && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between text-xs font-medium text-blue-900">
              <span>{stageLabel}</span>
              {uploadPct > 0 && uploadPct < 100 && <span className="font-mono">{uploadPct}%</span>}
            </div>
            <div className="h-2 rounded-full bg-blue-100 overflow-hidden">
              <div
                className="h-full bg-blue-700 transition-all duration-300"
                style={{ width: `${uploadPct > 0 ? uploadPct : 35}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* File List */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">ملفاتي ({filtered.length})</h2>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="بحث في المكتبة..."
              className="pr-9 pl-3 py-2 rounded-lg border border-slate-200 text-xs w-56"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">جاري تحميل المكتبة...</div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
            لا توجد ملفات في مكتبتك بعد. ارفع أول كتاب أو مذكرة لتفعيل البحث الدلالي في EDU AI.
          </div>
        ) : (
          <>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((f) => (
                <div key={f.id} className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-4 hover:border-blue-300 transition-colors">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          f.status === 'ready'
                            ? 'bg-teal-50 text-teal-700'
                            : f.status === 'failed'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-blue-50 text-blue-700'
                        }`}>
                          {f.status === 'ready' ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : f.status === 'failed' ? (
                            <AlertCircle className="w-4 h-4" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <span className={`text-[11px] font-bold ${
                          f.status === 'ready' ? 'text-emerald-700' : f.status === 'failed' ? 'text-red-700' : 'text-blue-700'
                        }`}>
                          {f.status === 'ready'
                            ? 'جاهز للبحث الدلالي'
                            : f.status === 'failed'
                              ? 'فشلت الفهرسة'
                              : f.status === 'processing'
                                ? 'جاري التحليل'
                                : 'جاري الرفع'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(f)}
                        className="text-slate-400 hover:text-red-600 p-1"
                        title="حذف الملف ومقاطعه"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 line-clamp-2">{f.title}</h3>
                    <p className="text-xs text-slate-500">
                      {f.subject} · {f.grade} · {f.pageCount} ص · {f.chunkCount} مقطع
                    </p>
                    {f.summary && (
                      <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">{f.summary}</p>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs gap-2">
                    <span className="text-slate-400">{formatArDate(f.createdAt)}</span>
                    <div className="flex items-center gap-3">
                      {f.storagePath && (
                        <button
                          type="button"
                          onClick={() => void openOriginalPdf(f)}
                          className="font-semibold text-teal-700 hover:underline"
                        >
                          تحميل الأصل
                        </button>
                      )}
                      {f.status === 'ready' && (
                        <button
                          type="button"
                          onClick={() => openInspector(f)}
                          className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          عرض الصفحات
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {hasMore && (
              <div className="text-center pt-2">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadFiles(true)}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {loadingMore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  تحميل المزيد
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Inspector Modal */}
      {inspectFile && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" dir="rtl">
          <div className="w-full max-w-3xl max-h-[85vh] bg-white rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">{inspectFile.title}</h3>
                <p className="text-xs text-slate-500">{inspectFile.fileName} · {inspectFile.pageCount} صفحة</p>
              </div>
              <button type="button" onClick={() => setInspectFile(null)} className="p-1.5 text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-100">
              <input
                value={chunkSearch}
                onChange={(e) => setChunkSearch(e.target.value)}
                placeholder="ابحث داخل الصفحات المستخرجة..."
                className="w-full px-3.5 py-2 rounded-lg border border-slate-200 text-sm"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {loadingChunks ? (
                <p className="text-sm text-slate-500 text-center py-8">جاري تحميل المقاطع...</p>
              ) : visibleChunks.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">لا توجد مقاطع مطابقة للبحث.</p>
              ) : (
                visibleChunks.map((ch) => (
                  <div key={ch.id} className="rounded-xl border border-slate-200 p-4 space-y-1.5 bg-slate-50/50">
                    <div className="flex items-center justify-between text-xs font-bold text-teal-800">
                      <span>صفحة {ch.pageNumber} {ch.sectionTitle ? `· ${ch.sectionTitle}` : ''}</span>
                      {ch.embedding && ch.embedding.length > 0 && (
                        <span className="text-[10px] font-mono text-blue-700">مفهرس دلالياً</span>
                      )}
                    </div>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">{ch.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
