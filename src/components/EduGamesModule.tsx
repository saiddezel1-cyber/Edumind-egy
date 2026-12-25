import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  serverTimestamp,
  QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Gamepad2,
  Volume2,
  VolumeX,
  Timer,
  Trophy,
  RotateCcw,
  Sparkles,
  Loader2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { GameQuestionDoc, LeaderboardEntryDoc } from '../types';
import { SUBJECTS, GRADES, EDUCATION_SYSTEMS, playTone } from '../lib/constants';
import { getFriendlyErrorMessage } from '../lib/firestoreErrors';

type GameMode = 'quick' | 'true_false' | 'mcq' | 'fill_blank' | 'memory' | 'timed';

const GAME_MODES: Array<{ id: GameMode; label: string; desc: string }> = [
  { id: 'quick', label: 'الأسئلة السريعة', desc: 'تنوع سريع عبر كل الأنماط' },
  { id: 'mcq', label: 'اختيار من متعدد', desc: 'ركز على مهارات التمييز الدقيق' },
  { id: 'true_false', label: 'صح أو خطأ', desc: 'سرعة ودقة في المفاهيم' },
  { id: 'fill_blank', label: 'أكمل الفراغ', desc: 'اختبر استدعاء المصطلحات' },
  { id: 'memory', label: 'مطابقة الذاكرة', desc: 'طابق السؤال بإجابته الصحيحة' },
  { id: 'timed', label: 'تحدي الوقت (60ث)', desc: 'أكبر عدد إجابات خلال دقيقة' },
];

export const EduGamesModule: React.FC = () => {
  const { profile, firebaseUser, isAdmin, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';

  const [subject, setSubject] = useState<string>(profile?.subjects?.[0] || SUBJECTS[0]);
  const [grade, setGrade] = useState<string>(profile?.grade || GRADES[2]);
  const [system, setSystem] = useState<string>(profile?.system || EDUCATION_SYSTEMS[0]);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [gameMode, setGameMode] = useState<GameMode>('quick');
  const [soundOn, setSoundOn] = useState(true);

  const [questions, setQuestions] = useState<GameQuestionDoc[]>([]);
  const [lastQDoc, setLastQDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreQs, setHasMoreQs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDoc[]>([]);

  // Active game state
  const [playing, setPlaying] = useState(false);
  const [deck, setDeck] = useState<GameQuestionDoc[]>([]);
  const [idx, setIdx] = useState(0);
  const [recordedAnswers, setRecordedAnswers] = useState<Array<{ questionId: string; answer: string }>>([]);
  const [localScore, setLocalScore] = useState(0);
  const [answered, setAnswered] = useState<string | null>(null);
  const [fillValue, setFillValue] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [finished, setFinished] = useState(false);
  const [serverResult, setServerResult] = useState<{ score: number; total: number; xpEarned: number; note?: string } | null>(null);

  // Memory match state
  const [memSelectedQ, setMemSelectedQ] = useState<string | null>(null);
  const [memMatched, setMemMatched] = useState<string[]>([]);

  const loadLeaderboard = async () => {
    try {
      const lq = query(
        collection(db, 'leaderboards', 'global', 'entries'),
        orderBy('scorePct', 'desc'),
        limit(10)
      );
      const snap = await getDocs(lq);
      setLeaderboard(snap.docs.map((d) => ({ id: d.id, ...d.data() } as LeaderboardEntryDoc)));
    } catch {
      // optional on empty state
    }
  };

  useEffect(() => {
    void loadLeaderboard();
  }, []);

  const finishGame = async (
    finalAnswers: Array<{ questionId: string; answer: string }>,
    clientScore: number,
    totalCount: number
  ) => {
    setFinished(true);
    setServerResult(null);

    if (clientScore / Math.max(1, totalCount) >= 0.7) {
      confetti({ particleCount: 70, spread: 60, origin: { y: 0.7 } });
      playTone('xp', soundOn);
    }

    // ALWAYS submit answers to trusted backend endpoint — never set XP/score directly from browser!
    try {
      const resp = await authFetch('/api/games/finish', {
        method: 'POST',
        body: JSON.stringify({
          subject,
          gameType: gameMode,
          answers: finalAnswers.slice(0, 40),
        }),
      });
      const data = await resp.json();
      if (resp.ok) {
        setServerResult({ score: data.score, total: data.total, xpEarned: data.xpEarned });
        await refreshProfile();
        await loadLeaderboard();
        showToast(`تم تسجيل النتيجة المعتمدة: ${data.score}/${data.total} (+${data.xpEarned} XP)`, 'success');
      } else {
        setServerResult({
          score: clientScore,
          total: totalCount,
          xpEarned: 0,
          note: data.error || 'يتطلب حفظ النقاط والـ XP المعتمدة إعداد مفتاح حساب الخدمة على الخادم.',
        });
      }
    } catch {
      setServerResult({
        score: clientScore,
        total: totalCount,
        xpEarned: 0,
        note: 'تعذر الوصول للخادم لاعتماد النتيجة والـ XP حالياً.',
      });
    }
  };

  useEffect(() => {
    if (!playing || finished || gameMode !== 'timed') return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(t);
          void finishGame(recordedAnswers, localScore, deck.length);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [playing, finished, gameMode, recordedAnswers, localScore, deck.length]);

  const fetchBankAndPlay = async (append = false) => {
    setLoading(true);
    try {
      // Filtered, paginated query on approved public bank ONLY
      const constraints: any[] = [
        where('approved', '==', true),
        where('subject', '==', subject),
        limit(40),
      ];
      const base = append && lastQDoc
        ? query(collection(db, 'gameQuestions'), ...constraints, startAfter(lastQDoc))
        : query(collection(db, 'gameQuestions'), ...constraints);
      const snap = await getDocs(base);
      const batch = snap.docs.map((d) => ({ id: d.id, ...d.data() } as GameQuestionDoc));
      const combined = append ? [...questions, ...batch] : batch;
      setQuestions(combined);
      setLastQDoc(snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null);
      setHasMoreQs(snap.docs.length === 40);

      // Client-side refine by grade/system/difficulty/mode when present (fallback gracefully if sparse)
      let filtered = combined.filter(
        (m) => (!m.grade || m.grade === grade) && (!m.system || m.system === system)
      );
      if (filtered.length === 0) filtered = combined;
      const byDiff = filtered.filter((m) => m.difficulty === difficulty);
      if (byDiff.length >= 3) filtered = byDiff;
      if (gameMode === 'mcq' || gameMode === 'true_false' || gameMode === 'fill_blank') {
        const byType = filtered.filter((m) => m.type === gameMode);
        if (byType.length > 0) filtered = byType;
        else {
          showToast('لا توجد أسئلة معتمدة من هذا النمط لهذه المادة حالياً.', 'info');
          return;
        }
      }

      if (filtered.length === 0) {
        showToast('لا توجد أسئلة معتمدة لهذه المادة بعد. يمكنك اقتراح دفعة أسئلة لمراجعة الإدارة.', 'info');
        return;
      }

      const shuffled = [...filtered].sort(() => Math.random() - 0.5).slice(0, gameMode === 'memory' ? 5 : 8);
      setDeck(shuffled);
      setIdx(0);
      setLocalScore(0);
      setRecordedAnswers([]);
      setAnswered(null);
      setFillValue('');
      setMemMatched([]);
      setMemSelectedQ(null);
      setSecondsLeft(60);
      setFinished(false);
      setServerResult(null);
      setPlaying(true);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateBatch = async () => {
    if (!uid) return;
    setGenerating(true);
    try {
      const resp = await authFetch('/api/ai/generate-questions', {
        method: 'POST',
        body: JSON.stringify({ subject, grade, system, difficulty, count: 6 }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'تعذر توليد الأسئلة.');

      const items = Array.isArray(data.questions) ? data.questions : [];
      // Non-admin generated questions ALWAYS enter pending moderation (approved: false)
      const autoApprove = isAdmin;
      let saved = 0;
      for (const item of items) {
        if (!item?.text || !item?.correctAnswer) continue;
        await addDoc(collection(db, 'gameQuestions'), {
          subject,
          grade,
          system,
          difficulty,
          type: item.type === 'true_false' || item.type === 'fill_blank' ? item.type : 'mcq',
          text: String(item.text).slice(0, 990),
          options: Array.isArray(item.options) ? item.options.slice(0, 6).map(String) : [],
          correctAnswer: String(item.correctAnswer).slice(0, 390),
          explanation: String(item.explanation || '').slice(0, 990),
          approved: autoApprove,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
        saved += 1;
      }
      showToast(
        autoApprove
          ? `تم توليد واعتماد ${saved} سؤالاً في بنك ${subject}.`
          : `تم إرسال ${saved} سؤالاً مقترحاً لقائمة مراجعة الإدارة قبل نشرها للجميع.`,
        'success'
      );
      if (autoApprove) await fetchBankAndPlay(false);
    } catch (err: any) {
      showToast(err.message || getFriendlyErrorMessage(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const submitAnswer = (val: string) => {
    if (answered !== null) return;
    const current = deck[idx];
    if (!current) return;
    setAnswered(val);
    setRecordedAnswers((prev) => [...prev, { questionId: current.id, answer: val }]);
    const isCorrect = val.trim().toLowerCase() === current.correctAnswer.trim().toLowerCase();
    if (isCorrect) {
      setLocalScore((s) => s + 1);
      playTone('correct', soundOn);
    } else {
      playTone('wrong', soundOn);
    }
  };

  const nextQuestion = () => {
    if (idx + 1 >= deck.length) {
      void finishGame(recordedAnswers, localScore, deck.length);
    } else {
      setIdx((i) => i + 1);
      setAnswered(null);
      setFillValue('');
    }
  };

  const currentQ = deck[idx];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">EDU GAMES — ساحة الألعاب التعليمية</h1>
          <p className="text-sm text-slate-600">
            بنك أسئلة معتمد من الإدارة، مصنف حسب النظام والصف والمادة والصعوبة مع احتساب نقاط عادل من الخادم.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSoundOn((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
        >
          {soundOn ? <Volume2 className="w-4 h-4 text-blue-700" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
          {soundOn ? 'الصوت مفعّل' : 'الصوت مكتوم'}
        </button>
      </div>

      {!playing ? (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">المادة</label>
                <select value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
                  {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">النظام</label>
                <select value={system} onChange={(e) => setSystem(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
                  {EDUCATION_SYSTEMS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">الصف</label>
                <select value={grade} onChange={(e) => setGrade(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">الصعوبة</label>
                <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
                  <option value="easy">سهل</option>
                  <option value="medium">متوسط</option>
                  <option value="hard">متقدم</option>
                </select>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-600 mb-2">اختر نمط اللعبة</p>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {GAME_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setGameMode(m.id)}
                    className={`p-3.5 rounded-xl border text-right transition-colors ${
                      gameMode === m.id
                        ? 'border-blue-700 bg-blue-50 text-blue-950'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-sm font-bold">{m.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{m.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={() => void fetchBankAndPlay(false)}
                disabled={loading}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800 disabled:opacity-60"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Gamepad2 className="w-4 h-4" />}
                ابدأ اللعب الآن
              </button>
              <button
                type="button"
                onClick={() => void handleGenerateBatch()}
                disabled={generating}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-teal-300 bg-teal-50 text-teal-900 text-sm font-semibold hover:bg-teal-100 disabled:opacity-60"
              >
                {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {isAdmin ? 'توليد واعتماد أسئلة' : 'اقتراح أسئلة جديدة للمراجعة'}
              </button>
            </div>
            {hasMoreQs && (
              <button
                type="button"
                onClick={() => void fetchBankAndPlay(true)}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                تحميل المزيد من أسئلة البنك
              </button>
            )}
          </div>

          {/* Minimal Fair Leaderboard */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-600" />
              <h2 className="text-base font-bold text-slate-900">أعلى النتائج المعتمدة</h2>
            </div>
            {leaderboard.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">لا توجد نتائج معتمدة مسجلة بعد.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {leaderboard.map((row, i) => {
                  const pct = Number.isFinite(row.scorePct)
                    ? row.scorePct
                    : Math.round((row.score / Math.max(1, row.total)) * 100);
                  return (
                    <div key={row.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono font-bold text-slate-400 w-5">{i + 1}</span>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{row.displayName}</p>
                          <p className="text-[11px] text-slate-500">{row.subject}</p>
                        </div>
                      </div>
                      <span className="font-mono font-bold text-blue-700 tabular-nums shrink-0">
                        {pct}% ({row.score}/{row.total})
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : finished ? (
        <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-5">
          <Trophy className="w-12 h-12 text-amber-500 mx-auto" />
          <h2 className="text-2xl font-extrabold text-slate-900">انتهى التحدي!</h2>
          <p className="text-4xl font-extrabold text-blue-700 tabular-nums">
            {serverResult ? serverResult.score : localScore} / {serverResult ? serverResult.total : deck.length}
          </p>
          {serverResult?.note ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
              {serverResult.note}
            </div>
          ) : serverResult ? (
            <p className="text-sm text-emerald-700 font-semibold">
              تم اعتماد النتيجة من الخادم ومنحك +{serverResult.xpEarned} XP.
            </p>
          ) : (
            <p className="text-xs text-slate-500">جاري التحقق من الإجابات واعتماد النتيجة من الخادم...</p>
          )}
          <div className="flex justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPlaying(false)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              تغيير المادة أو النمط
            </button>
            <button
              type="button"
              onClick={() => void fetchBankAndPlay(false)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-bold hover:bg-blue-800"
            >
              <RotateCcw className="w-4 h-4" />
              العب مجدداً
            </button>
          </div>
        </div>
      ) : gameMode === 'memory' ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">مطابقة الذاكرة — اختر السؤال ثم الإجابة</h2>
            <button type="button" onClick={() => setPlaying(false)} className="text-xs text-slate-500 hover:text-slate-900">خروج</button>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              {deck.map((item) => {
                const matched = memMatched.includes(item.id);
                const selected = memSelectedQ === item.id;
                return (
                  <button
                    key={item.id}
                    disabled={matched}
                    type="button"
                    onClick={() => setMemSelectedQ(item.id)}
                    className={`w-full p-3 rounded-xl border text-right text-sm transition-colors ${
                      matched
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 opacity-70'
                        : selected
                          ? 'border-blue-600 bg-blue-50 text-blue-900 font-semibold'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    {item.text}
                  </button>
                );
              })}
            </div>
            <div className="space-y-2.5">
              {[...deck]
                .sort((a, b) => a.correctAnswer.localeCompare(b.correctAnswer))
                .map((item) => {
                  const matched = memMatched.includes(item.id);
                  return (
                    <button
                      key={`a_${item.id}`}
                      disabled={matched || !memSelectedQ}
                      type="button"
                      onClick={() => {
                        if (memSelectedQ === item.id) {
                          playTone('correct', soundOn);
                          const next = [...memMatched, item.id];
                          const nextAns = [...recordedAnswers, { questionId: item.id, answer: item.correctAnswer }];
                          setMemMatched(next);
                          setRecordedAnswers(nextAns);
                          setLocalScore((s) => s + 1);
                          setMemSelectedQ(null);
                          if (next.length === deck.length) void finishGame(nextAns, localScore + 1, deck.length);
                        } else {
                          playTone('wrong', soundOn);
                          showToast('مطابقة غير صحيحة، حاول مرة أخرى.', 'error');
                        }
                      }}
                      className={`w-full p-3 rounded-xl border text-right text-sm transition-colors ${
                        matched
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 opacity-70'
                          : 'border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50'
                      }`}
                    >
                      {item.correctAnswer}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      ) : currentQ ? (
        <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-semibold tabular-nums">السؤال {idx + 1} من {deck.length}</span>
            <div className="flex items-center gap-3">
              {gameMode === 'timed' && (
                <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-700">
                  <Timer className="w-3.5 h-3.5" /> {secondsLeft}s
                </span>
              )}
              <span className="font-mono font-bold text-blue-700 tabular-nums">النقاط: {localScore}</span>
              <button type="button" onClick={() => setPlaying(false)} className="hover:text-slate-900">خروج</button>
            </div>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-blue-700 transition-all duration-300" style={{ width: `${((idx + 1) / deck.length) * 100}%` }} />
          </div>

          <h2 className="text-lg font-bold text-slate-900 leading-relaxed">{currentQ.text}</h2>

          {currentQ.type === 'fill_blank' ? (
            <div className="flex gap-2">
              <input
                value={fillValue}
                disabled={answered !== null}
                onChange={(e) => setFillValue(e.target.value)}
                placeholder="اكتب الإجابة الصحيحة..."
                className="flex-1 px-4 py-3 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="button"
                disabled={answered !== null || !fillValue.trim()}
                onClick={() => submitAnswer(fillValue)}
                className="px-5 py-3 rounded-xl bg-blue-700 text-white text-sm font-bold disabled:opacity-50"
              >
                تأكيد
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {(currentQ.type === 'true_false'
                ? ['صح', 'خطأ']
                : currentQ.options && currentQ.options.length > 0
                  ? currentQ.options
                  : [currentQ.correctAnswer]
              ).map((opt) => {
                const isSelected = answered === opt;
                const isCorrectOpt = opt.trim().toLowerCase() === currentQ.correctAnswer.trim().toLowerCase();
                let cls = 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50';
                if (answered !== null) {
                  if (isCorrectOpt) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-bold';
                  else if (isSelected) cls = 'border-red-400 bg-red-50 text-red-900';
                  else cls = 'border-slate-200 bg-slate-50 text-slate-400';
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={answered !== null}
                    onClick={() => submitAnswer(opt)}
                    className={`w-full p-3.5 rounded-xl border text-right text-sm flex items-center justify-between gap-3 transition-colors ${cls}`}
                  >
                    <span>{opt}</span>
                    {answered !== null && isCorrectOpt && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
                    {answered !== null && isSelected && !isCorrectOpt && <XCircle className="w-4 h-4 text-red-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {answered !== null && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-sm">
              <p className="font-bold text-slate-900">الإجابة الصحيحة: {currentQ.correctAnswer}</p>
              {currentQ.explanation && <p className="text-slate-600 text-xs leading-relaxed">{currentQ.explanation}</p>}
              <button
                type="button"
                onClick={nextQuestion}
                className="mt-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
              >
                {idx + 1 >= deck.length ? 'إنهاء واعتماد النتيجة' : 'السؤال التالي'}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
