import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  collection,
  doc,
  getDocs,
  addDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  Send,
  Plus,
  Square,
  Copy,
  RotateCcw,
  Trash2,
  Paperclip,
  BookOpen,
  Globe,
  Search,
  Sparkles,
  ExternalLink,
  Loader2,
  AlertCircle,
  X,
  Zap,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch, cosineSimilarity } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { AiConversationDoc, AiMessageDoc, AiTelemetry, PdfFileDoc, PdfChunkDoc } from '../types';
import { SUBJECTS } from '../lib/constants';
import { handleFirestoreError, OperationType, getFriendlyErrorMessage } from '../lib/firestoreErrors';

interface ChatMsg {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  telemetry?: AiTelemetry;
}

function keywordScore(chunk: string, queryText: string): number {
  const tokens = queryText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return 0;
  const hay = chunk.toLowerCase();
  let hits = 0;
  for (const t of tokens) {
    if (hay.includes(t)) hits += 1;
  }
  return hits / tokens.length;
}

export const EduAiModule: React.FC = () => {
  const { profile, firebaseUser } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';

  const [mode, setMode] = useState<'tutor' | 'research'>('tutor');
  const [replyMode, setReplyMode] = useState<'auto' | 'fast' | 'detailed' | 'deep'>('auto');
  const [conversations, setConversations] = useState<AiConversationDoc[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [subject, setSubject] = useState<string>(profile?.subjects?.[0] || SUBJECTS[0]);
  const [dialect, setDialect] = useState<'msa' | 'egyptian' | 'english'>('msa');
  const [searchConv, setSearchConv] = useState('');

  // RAG PDF selection
  const [pdfFiles, setPdfFiles] = useState<PdfFileDoc[]>([]);
  const [selectedPdfId, setSelectedPdfId] = useState<string>('');
  const [attachment, setAttachment] = useState<{ name: string; mimeType: string; dataBase64: string } | null>(null);

  // Streaming state
  const [streaming, setStreaming] = useState(false);
  const [streamPhase, setStreamPhase] = useState<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Research state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchLoading, setResearchLoading] = useState(false);
  const [researchResult, setResearchResult] = useState<{ text: string; sources: Array<{ url: string; title?: string }> } | null>(null);
  const [deepError, setDeepError] = useState<string | null>(null);
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepStatus, setDeepStatus] = useState<string | null>(null);
  const [deepOutput, setDeepOutput] = useState<string>('');
  const [deepThoughts, setDeepThoughts] = useState<string[]>([]);

  useEffect(() => {
    if (!uid) return;
    const loadData = async () => {
      try {
        const [cSnap, pSnap] = await Promise.all([
          getDocs(query(collection(db, 'aiConversations'), where('userId', '==', uid), limit(30))),
          getDocs(query(collection(db, 'pdfFiles'), where('ownerId', '==', uid), limit(40))),
        ]);
        setConversations(cSnap.docs.map((d) => ({ id: d.id, ...d.data() } as AiConversationDoc)));
        setPdfFiles(
          pSnap.docs
            .map((d) => ({ id: d.id, ...d.data() } as PdfFileDoc))
            .filter((f) => f.status === 'ready')
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'aiConversations');
      }
    };
    void loadData();
  }, [uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  const openConversation = async (convId: string) => {
    setActiveConvId(convId);
    try {
      const mq = query(
        collection(db, 'aiConversations', convId, 'messages'),
        orderBy('createdAt', 'asc'),
        limit(60)
      );
      const snap = await getDocs(mq);
      setMessages(
        snap.docs.map((d) => {
          const data = d.data() as AiMessageDoc;
          return {
            id: d.id,
            role: data.role,
            content: data.content,
            sources: data.sources,
            telemetry: data.telemetry,
          };
        })
      );
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setAttachment(null);
  };

  const handleDeleteConv = async (convId: string) => {
    try {
      await deleteDoc(doc(db, 'aiConversations', convId));
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConvId === convId) handleNewChat();
      showToast('تم حذف المحادثة.', 'info');
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handlePickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      showToast('الحد الأقصى للمرفق المباشر هو 8 ميجابايت.', 'error');
      return;
    }
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      showToast('يرجى اختيار ملف PDF أو صورة (JPG/PNG/WebP).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const base64 = res.split(',')[1] || '';
      setAttachment({ name: file.name, mimeType: file.type, dataBase64: base64 });
      showToast(`تم إرفاق: ${file.name}`, 'success');
    };
    reader.readAsDataURL(file);
  };

  const retrieveSemanticChunks = async (queryText: string) => {
    if (!selectedPdfId) return { ragChunks: [], sourceLabels: [] };
    const fileMeta = pdfFiles.find((f) => f.id === selectedPdfId);
    const snap = await getDocs(
      query(collection(db, 'pdfFiles', selectedPdfId, 'chunks'), where('ownerId', '==', uid), limit(150))
    );
    const chunks = snap.docs.map((d) => ({ id: d.id, ...d.data() } as PdfChunkDoc));
    if (chunks.length === 0) return { ragChunks: [], sourceLabels: [] };

    let queryVec: number[] | null = null;
    const hasEmbeddings = chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
    if (hasEmbeddings) {
      try {
        setStreamPhase('جاري البحث الدلالي في صفحات الكتاب...');
        const eRes = await authFetch('/api/ai/embed', {
          method: 'POST',
          body: JSON.stringify({ texts: [queryText.slice(0, 2000)] }),
        });
        if (eRes.ok) {
          const eData = await eRes.json();
          if (Array.isArray(eData.vectors?.[0])) {
            queryVec = eData.vectors[0];
          }
        }
      } catch {
        // fallback gracefully to keyword scoring when embed unavailable
      }
    }

    const scored = chunks
      .map((ch) => {
        const kw = keywordScore(ch.content, queryText);
        const sem = queryVec && ch.embedding ? cosineSimilarity(queryVec, ch.embedding) : 0;
        const hybrid = queryVec && ch.embedding ? sem * 0.72 + kw * 0.28 : kw;
        return { ch, score: hybrid };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const ragChunks = scored.map(({ ch }) => ({
      fileName: fileMeta?.fileName || fileMeta?.title || 'ملف مرفوع',
      pageNumber: ch.pageNumber,
      content: ch.content.slice(0, 3500),
    }));
    const sourceLabels = ragChunks.map((r) => `${r.fileName} (ص ${r.pageNumber})`);
    return { ragChunks, sourceLabels };
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || streaming || !uid) return;
    if (!overrideText) setInput('');

    // Show immediate visible state BEFORE any Firestore reads
    const updatedHistory: ChatMsg[] = [...messages, { role: 'user', content: text }];
    setMessages([...updatedHistory, { role: 'assistant', content: '' }]);
    setStreaming(true);
    setStreamPhase('جاري الاتصال بالمعلم الذكي...');

    const controller = new AbortController();
    abortRef.current = controller;
    const attachToSend = attachment ? { mimeType: attachment.mimeType, dataBase64: attachment.dataBase64 } : undefined;
    setAttachment(null);

    // Kick off conversation persistence in parallel so streaming starts as fast as possible
    let convIdPromise: Promise<string | null>;
    if (!activeConvId) {
      convIdPromise = addDoc(collection(db, 'aiConversations'), {
        userId: uid,
        title: text.slice(0, 70),
        subject,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
        .then(async (ref) => {
          setActiveConvId(ref.id);
          setConversations((prev) => [{ id: ref.id, userId: uid, title: text.slice(0, 70), subject }, ...prev]);
          await addDoc(collection(db, 'aiConversations', ref.id, 'messages'), {
            userId: uid,
            role: 'user',
            content: text.slice(0, 20000),
            createdAt: serverTimestamp(),
          });
          return ref.id;
        })
        .catch(() => null);
    } else {
      const cid = activeConvId;
      convIdPromise = Promise.all([
        updateDoc(doc(db, 'aiConversations', cid), { updatedAt: serverTimestamp() }).catch(() => {}),
        addDoc(collection(db, 'aiConversations', cid, 'messages'), {
          userId: uid,
          role: 'user',
          content: text.slice(0, 20000),
          createdAt: serverTimestamp(),
        }).catch(() => {}),
      ]).then(() => cid);
    }

    let ragChunks: Array<{ fileName: string; pageNumber: number; content: string }> = [];
    let sourceLabels: string[] = [];
    if (selectedPdfId) {
      try {
        const res = await retrieveSemanticChunks(text);
        ragChunks = res.ragChunks;
        sourceLabels = res.sourceLabels;
      } catch {
        // non-fatal
      }
    }

    let assistantText = '';
    let finalTelemetry: AiTelemetry | undefined;

    try {
      const resp = await authFetch('/api/ai/chat', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          messages: updatedHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          mode: replyMode,
          studentContext: {
            grade: profile?.grade,
            system: profile?.system,
            subject,
            dialect,
          },
          ragChunks,
          attachment: attachToSend,
        }),
      });

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({ error: 'تعذر الاتصال بالمساعد الذكي.' }));
        throw new Error(errBody.error || 'حدث خطأ أثناء الاتصال بالخادم.');
      }

      const reader = resp.body?.getReader();
      const decoder = new TextDecoder();
      if (!reader) throw new Error('تعذر قراءة البث المباشر.');

      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        for (const chunk of lines) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const payload = JSON.parse(line.slice(5).trim());
          if (payload.type === 'meta') {
            setStreamPhase(`جاري الإجابة عبر ${payload.model}...`);
          } else if (payload.type === 'delta' && payload.text) {
            setStreamPhase('');
            assistantText += payload.text;
            setMessages((prev) => {
              const copy = [...prev];
              copy[copy.length - 1] = { role: 'assistant', content: assistantText, sources: sourceLabels };
              return copy;
            });
          } else if (payload.type === 'error') {
            throw new Error(payload.error);
          } else if (payload.type === 'done') {
            finalTelemetry = {
              model: payload.model,
              taskType: payload.taskType,
              ttftMs: payload.ttftMs,
              totalMs: payload.totalMs,
              inputTokens: payload.inputTokens,
              outputTokens: payload.outputTokens,
              totalTokens: payload.totalTokens,
              retries: payload.retries,
            };
            setMessages((prev) => {
              const copy = [...prev];
              copy[copy.length - 1] = {
                role: 'assistant',
                content: assistantText,
                sources: sourceLabels,
                telemetry: finalTelemetry,
              };
              return copy;
            });
          }
        }
      }

      const convId = await convIdPromise;
      if (assistantText.trim() && convId) {
        await addDoc(collection(db, 'aiConversations', convId, 'messages'), {
          userId: uid,
          role: 'assistant',
          content: assistantText.slice(0, 20000),
          sources: sourceLabels.slice(0, 10),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setMessages((prev) => {
          const copy = [...prev];
          if (copy[copy.length - 1]?.role === 'assistant' && !copy[copy.length - 1].content) {
            copy[copy.length - 1] = { role: 'assistant', content: 'تم إيقاف التوليد بناءً على طلبك.' };
          }
          return copy;
        });
      } else {
        const msg = err?.message || 'حدث خطأ أثناء التوليد.';
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: 'assistant', content: `تنبيه: ${msg}` };
          return copy;
        });
        showToast(msg, 'error');
      }
    } finally {
      setStreaming(false);
      setStreamPhase('');
      abortRef.current = null;
    }
  };

  const handleQuickResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!researchQuery.trim() || researchLoading) return;
    setResearchLoading(true);
    setResearchResult(null);
    setDeepError(null);
    try {
      const resp = await authFetch('/api/research/quick', {
        method: 'POST',
        body: JSON.stringify({ query: researchQuery.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'تعذر تنفيذ البحث.');
      setResearchResult({ text: data.text || '', sources: data.sources || [] });
    } catch (err: any) {
      showToast(err.message || 'حدث خطأ في البحث.', 'error');
    } finally {
      setResearchLoading(false);
    }
  };

  const handleDeepResearchAgent = async () => {
    if (!researchQuery.trim() || deepLoading) return;
    setDeepLoading(true);
    setDeepError(null);
    setDeepOutput('');
    setDeepThoughts([]);
    setDeepStatus('جاري تشغيل وكيل البحث العميق (deep-research-preview-04-2026)...');
    try {
      const resp = await authFetch('/api/research', {
        method: 'POST',
        body: JSON.stringify({ query: researchQuery.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setDeepError(data.error || 'تعذر تشغيل وكيل البحث العميق.');
        setDeepStatus(null);
        setDeepLoading(false);
        return;
      }
      const id = data.interactionId;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const poll = await authFetch(`/api/research/${id}`);
        const st = await poll.json();
        if (Array.isArray(st.thoughts) && st.thoughts.length > 0) setDeepThoughts(st.thoughts);
        if (st.status === 'completed') {
          setDeepOutput(st.text || '');
          setDeepStatus('اكتمل التقرير.');
          break;
        }
        if (st.status === 'failed' || !poll.ok) {
          setDeepError(st.error || 'فشلت مهمة البحث العميق.');
          setDeepStatus(null);
          break;
        }
        setDeepStatus(`جاري البحث والتحليل... (${st.status})`);
      }
    } catch (err: any) {
      setDeepError(err.message || 'تعذر الاتصال بخدمة البحث العميق.');
    } finally {
      setDeepLoading(false);
    }
  };

  const filteredConvs = conversations.filter((c) =>
    c.title.toLowerCase().includes(searchConv.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">EDU AI — المعلم والباحث الذكي</h1>
          <p className="text-sm text-slate-600">
            توجيه ذكي سريع للأسئلة القصيرة وشرح متعمق للمناهج مرتبط ببحث دلالي في ملفات PDF الخاصة بك.
          </p>
        </div>
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setMode('tutor')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors ${
              mode === 'tutor' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            المعلم الذكي
          </button>
          <button
            type="button"
            onClick={() => setMode('research')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors ${
              mode === 'research' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            البحث العلمي الموثق
          </button>
        </div>
      </div>

      {mode === 'research' ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <form onSubmit={handleQuickResearch} className="space-y-3">
            <label className="block text-sm font-bold text-slate-900">
              ابحث في أي موضوع علمي أو منهجي واحصل على إجابة موثقة بمصادر الويب
            </label>
            <textarea
              rows={3}
              value={researchQuery}
              onChange={(e) => setResearchQuery(e.target.value)}
              placeholder="مثال: قارن بين قوانين كيرشوف وتطبيقاتها في الدوائر الكهربائية الحديثة..."
              className="w-full p-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
            />
            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={researchLoading}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60"
              >
                {researchLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                بحث سريع موثق (Google Search)
              </button>
              <button
                type="button"
                onClick={handleDeepResearchAgent}
                disabled={deepLoading}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                {deepLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-teal-600" />}
                تشغيل وكيل Deep Research (يتطلب مفتاح Gemini مدفوعاً من Google)
              </button>
            </div>
          </form>

          {deepError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">تنبيه حول وكيل Deep Research</p>
                <p>{deepError}</p>
              </div>
            </div>
          )}

          {deepStatus && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900 space-y-2">
              <p className="font-semibold">{deepStatus}</p>
              {deepThoughts.slice(-3).map((th, i) => (
                <p key={i} className="text-xs text-blue-800">{th}</p>
              ))}
            </div>
          )}

          {(deepOutput || researchResult) && (
            <div className="space-y-4 pt-3 border-t border-slate-100">
              <div className="prose prose-sm max-w-none text-slate-800 leading-relaxed">
                <ReactMarkdown>{deepOutput || researchResult?.text || ''}</ReactMarkdown>
              </div>
              {researchResult && researchResult.sources.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <p className="text-xs font-bold text-slate-700">المصادر المسترجعة:</p>
                  <div className="flex flex-wrap gap-2">
                    {researchResult.sources.map((s) => (
                      <a
                        key={s.url}
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-blue-700 hover:bg-blue-50"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span className="max-w-[240px] truncate">{s.title || s.url}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-4 items-stretch min-h-[580px]">
          {/* Conversations Sidebar */}
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-2xl p-3 flex flex-col gap-3">
            <button
              type="button"
              onClick={handleNewChat}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 transition-colors"
            >
              <Plus className="w-4 h-4" />
              محادثة جديدة
            </button>
            <input
              value={searchConv}
              onChange={(e) => setSearchConv(e.target.value)}
              placeholder="بحث في المحادثات..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
            />
            <div className="flex-1 overflow-y-auto space-y-1 max-h-[380px]">
              {filteredConvs.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-8">لا توجد محادثات سابقة بعد.</p>
              ) : (
                filteredConvs.map((c) => (
                  <div
                    key={c.id}
                    className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                      activeConvId === c.id
                        ? 'bg-blue-50 text-blue-900 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openConversation(c.id)}
                      className="flex-1 text-right truncate"
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConv(c.id)}
                      className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 p-0.5"
                      title="حذف المحادثة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Main Chat Workspace */}
          <div className="lg:col-span-9 bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden">
            {/* Toolbar */}
            <div className="p-3 border-b border-slate-100 bg-slate-50/60 flex flex-wrap items-center gap-2">
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
              >
                {SUBJECTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={dialect}
                onChange={(e) => setDialect(e.target.value as any)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
              >
                <option value="msa">فصحى مبسطة</option>
                <option value="egyptian">عامية مصرية</option>
                <option value="english">English</option>
              </select>
              <select
                value={replyMode}
                onChange={(e) => setReplyMode(e.target.value as any)}
                className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 text-xs font-semibold text-blue-900"
              >
                <option value="auto">توجيه تلقائي ذكي</option>
                <option value="fast">إجابة سريعة ومباشرة</option>
                <option value="detailed">شرح منظم بمثال</option>
                <option value="deep">تحليل علمي متعمق</option>
              </select>
              <select
                value={selectedPdfId}
                onChange={(e) => setSelectedPdfId(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-teal-200 bg-teal-50/60 text-xs font-medium text-teal-900 max-w-[220px]"
              >
                <option value="">بدون ملف مرجعي (المنهج العام)</option>
                {pdfFiles.map((f) => (
                  <option key={f.id} value={f.id}>PDF: {f.title}</option>
                ))}
              </select>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 max-h-[460px]">
              {messages.length === 0 ? (
                <div className="py-10 text-center space-y-4">
                  <h3 className="text-lg font-bold text-slate-900">
                    أهلاً {profile?.displayName?.split(' ')[0] || ''}، كيف أساعدك اليوم؟
                  </h3>
                  <p className="text-sm text-slate-500 max-w-md mx-auto">
                    الأسئلة القصيرة تحصل على إجابة مباشرة وسريعة، وأسئلة الدروس والمقارنات تحصل على شرح منظم ومعمّق.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    {[
                      'ما وحدة قياس المقاومة النوعية؟',
                      'اشرح قانون أوم للدائرة المغلقة بمثال وأخطاء شائعة',
                      'قارن بين التفاعل الطارد والماص للحرارة',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-800 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, idx) => (
                  <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-start' : 'items-end'}`}>
                    <div
                      className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-blue-700 text-white'
                          : 'bg-slate-50 border border-slate-200 text-slate-800'
                      }`}
                    >
                      {m.role === 'assistant' ? (
                        <div className="space-y-2">
                          {m.content ? (
                            <div className="prose prose-sm max-w-none break-words">
                              <ReactMarkdown>{m.content}</ReactMarkdown>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 text-slate-500 text-xs py-1">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                              {streamPhase || 'جاري كتابة الإجابة...'}
                            </div>
                          )}
                          {m.sources && m.sources.length > 0 && (
                            <div className="pt-2 border-t border-slate-200 text-[11px] text-teal-800">
                              مصادر مسترجعة دلالياً: {m.sources.join(' · ')}
                            </div>
                          )}
                          {m.telemetry && (
                            <div className="pt-1.5 border-t border-slate-200/70 flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500">
                              <span className="inline-flex items-center gap-1">
                                <Zap className="w-3 h-3 text-blue-600" />
                                {m.telemetry.model}
                              </span>
                              <span>TTFT: {m.telemetry.ttftMs}ms</span>
                              <span>Total: {m.telemetry.totalMs}ms</span>
                              {m.telemetry.totalTokens ? <span>Tokens: {m.telemetry.totalTokens}</span> : null}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap">{m.content}</p>
                      )}
                    </div>
                    {m.role === 'assistant' && m.content && !streaming && (
                      <div className="flex items-center gap-3 mt-1 px-1 text-[11px] text-slate-500">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(m.content);
                            showToast('تم نسخ الإجابة.', 'info');
                          }}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          <Copy className="w-3 h-3" /> نسخ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const prevUser = [...messages.slice(0, idx)].reverse().find((x) => x.role === 'user');
                            if (prevUser) void sendMessage(prevUser.content);
                          }}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          <RotateCcw className="w-3 h-3" /> إعادة التوليد
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <div className="p-3 border-t border-slate-200 bg-white space-y-2">
              {attachment && (
                <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-blue-50 text-xs text-blue-900">
                  <span className="truncate">مرفق: {attachment.name}</span>
                  <button type="button" onClick={() => setAttachment(null)}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="flex items-end gap-2">
                <label className="cursor-pointer p-2.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0" title="إرفاق صورة أو PDF">
                  <Paperclip className="w-4 h-4" />
                  <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={handlePickFile} className="hidden" />
                </label>
                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder="اكتب سؤالك بالعربية أو الإنجليزية..."
                  className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm resize-none focus:outline-none focus:border-blue-600 max-h-32"
                />
                {streaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="p-2.5 rounded-lg bg-red-600 text-white hover:bg-red-700 shrink-0"
                    title="إيقاف التوليد"
                  >
                    <Square className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => sendMessage()}
                    disabled={!input.trim()}
                    className="p-2.5 rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-40 shrink-0"
                    title="إرسال"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
