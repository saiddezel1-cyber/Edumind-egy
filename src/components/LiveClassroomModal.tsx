import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  updateDoc,
  setDoc,
} from 'firebase/firestore';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  PhoneOff,
  Hand,
  MessageSquare,
  Users,
  Send,
  RefreshCw,
  VolumeX,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { authFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { GroupDoc } from '../types';

const DEFAULT_ICE: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
};

interface PeerVideo {
  uid: string;
  name: string;
  stream: MediaStream;
}

interface ChatMsg {
  id: string;
  senderId: string;
  senderName: string;
  role: string;
  text: string;
}

export const LiveClassroomModal: React.FC<{
  group: GroupDoc;
  isTeacher: boolean;
  onClose: () => void;
}> = ({ group, isTeacher, onClose }) => {
  const { firebaseUser, profile } = useAuth();
  const { showToast } = useToast();
  const uid = firebaseUser?.uid || '';
  const myName = profile?.displayName || 'مشارك';

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const rtcConfigRef = useRef<RTCConfiguration>(DEFAULT_ICE);
  const sessionStartRef = useRef<number>(Date.now());
  const mySignalIdsRef = useRef<string[]>([]);

  const [remotePeers, setRemotePeers] = useState<PeerVideo[]>([]);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<string[]>([]);
  const [chatOpen, setChatOpen] = useState(true);
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [connectedCount, setConnectedCount] = useState(0);
  const [turnReady, setTurnReady] = useState(false);
  const [sfuReady, setSfuReady] = useState(false);

  const sendSignal = async (toUid: string, type: string, payload: string) => {
    try {
      const ref = await addDoc(collection(db, 'groups', group.id, 'callSignals'), {
        fromUid: uid,
        fromName: myName.slice(0, 100),
        toUid,
        type,
        payload: payload.slice(0, 11900),
        createdAt: serverTimestamp(),
      });
      mySignalIdsRef.current.push(ref.id);
    } catch (err) {
      console.error('Signal error', err);
    }
  };

  const cleanupPeer = (peerUid: string) => {
    const pc = peersRef.current.get(peerUid);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerUid);
    }
    setRemotePeers((prev) => prev.filter((p) => p.uid !== peerUid));
    setConnectedCount(peersRef.current.size);
  };

  const getOrCreatePeer = (peerUid: string, peerName: string): RTCPeerConnection => {
    const existingPc = peersRef.current.get(peerUid);
    if (existingPc) return existingPc;

    const pc = new RTCPeerConnection(rtcConfigRef.current);
    peersRef.current.set(peerUid, pc);

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        pc.addTrack(track, localStreamRef.current);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) void sendSignal(peerUid, 'ice', JSON.stringify(e.candidate));
    };

    pc.ontrack = (e) => {
      const [stream] = e.streams;
      if (!stream) return;
      setRemotePeers((prev) =>
        prev.some((p) => p.uid === peerUid)
          ? prev.map((p) => (p.uid === peerUid ? { ...p, stream } : p))
          : [...prev, { uid: peerUid, name: peerName, stream }]
      );
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        cleanupPeer(peerUid);
      }
      setConnectedCount(peersRef.current.size);
    };

    return pc;
  };

  useEffect(() => {
    let active = true;
    const initRoom = async () => {
      // Load real ICE/TURN + LiveKit availability from authenticated backend
      try {
        const res = await authFetch('/api/live/ice-config');
        if (res.ok) {
          const cfg = await res.json();
          if (Array.isArray(cfg.iceServers)) {
            rtcConfigRef.current = { iceServers: cfg.iceServers };
          }
          setTurnReady(Boolean(cfg.turnConfigured));
          setSfuReady(Boolean(cfg.livekitConfigured));
        }
      } catch {
        // default STUN
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing },
          audio: true,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        // Record attendance presence
        await setDoc(doc(db, 'groups', group.id, 'callParticipants', uid), {
          uid,
          name: myName.slice(0, 100),
          role: isTeacher ? 'teacher' : 'student',
          joinedAt: serverTimestamp(),
        }).catch(() => {});

        if (isTeacher) {
          await updateDoc(doc(db, 'groups', group.id), {
            callStatus: 'live',
            callRoomId: `room_${group.id}`,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        await sendSignal('all', 'join', myName);
      } catch {
        setPermissionError('تعذر الوصول إلى الكاميرا أو الميكروفون. يرجى منح الإذن من إعدادات المتصفح ثم إعادة المحاولة.');
      }
    };
    void initRoom();

    const sigQ = query(
      collection(db, 'groups', group.id, 'callSignals'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const seen = new Set<string>();
    const unsubSig = onSnapshot(sigQ, async (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type !== 'added') continue;
        const d = change.doc.data() as any;
        const id = change.doc.id;
        if (seen.has(id) || d.fromUid === uid) continue;
        seen.add(id);

        const ts = d.createdAt?.toMillis?.() || Date.now();
        if (ts < sessionStartRef.current - 5000 && d.type !== 'hand') continue;
        if (d.toUid !== 'all' && d.toUid !== uid) continue;

        if (d.type === 'join') {
          const pc = getOrCreatePeer(d.fromUid, d.fromName);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignal(d.fromUid, 'offer', JSON.stringify(offer));
        } else if (d.type === 'offer') {
          const pc = getOrCreatePeer(d.fromUid, d.fromName);
          await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(d.payload)));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendSignal(d.fromUid, 'answer', JSON.stringify(answer));
        } else if (d.type === 'answer') {
          const pc = peersRef.current.get(d.fromUid);
          if (pc) await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(d.payload)));
        } else if (d.type === 'ice') {
          const pc = peersRef.current.get(d.fromUid);
          if (pc) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(JSON.parse(d.payload)));
            } catch {
              // late ice candidate
            }
          }
        } else if (d.type === 'leave') {
          cleanupPeer(d.fromUid);
        } else if (d.type === 'hand') {
          const raised = d.payload === 'up';
          setRaisedHands((prev) =>
            raised ? Array.from(new Set([...prev, d.fromName])) : prev.filter((n) => n !== d.fromName)
          );
        } else if (d.type === 'mute_all' && !isTeacher) {
          localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = false));
          setMicOn(false);
          showToast('قام المدرس بكتم الميكروفون للجميع.', 'info');
        } else if (d.type === 'end' && !isTeacher) {
          showToast('أنهى المدرس المكالمة.', 'info');
          onClose();
        }
      }
    });

    const chatQ = query(
      collection(db, 'groups', group.id, 'callChat'),
      orderBy('createdAt', 'asc'),
      limit(80)
    );
    const unsubChat = onSnapshot(chatQ, (snap) => {
      setChatMessages(snap.docs.map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() as any) })));
    });

    return () => {
      active = false;
      unsubSig();
      unsubChat();
      void sendSignal('all', 'leave', '');
      // Clean up stale signaling docs owned by this user
      mySignalIdsRef.current.slice(-20).forEach((sid) => {
        void deleteDoc(doc(db, 'groups', group.id, 'callSignals', sid)).catch(() => {});
      });
      void deleteDoc(doc(db, 'groups', group.id, 'callParticipants', uid)).catch(() => {});
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
    };
  }, [group.id, uid]);

  const toggleMic = () => {
    const next = !micOn;
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = next));
    setMicOn(next);
  };

  const toggleCam = () => {
    const next = !camOn;
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
    setCamOn(next);
  };

  const switchCamera = async () => {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextFacing } });
      const newTrack = newStream.getVideoTracks()[0];
      const oldTrack = localStreamRef.current?.getVideoTracks()[0];
      if (oldTrack) {
        localStreamRef.current?.removeTrack(oldTrack);
        oldTrack.stop();
      }
      localStreamRef.current?.addTrack(newTrack);
      peersRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) void sender.replaceTrack(newTrack);
      });
      if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
      setFacing(nextFacing);
    } catch {
      showToast('تعذر تبديل الكاميرا على هذا الجهاز.', 'error');
    }
  };

  const toggleScreenShare = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('مشاركة الشاشة غير مدعومة في هذا المتصفح.', 'error');
      return;
    }
    try {
      if (!sharing) {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = screen.getVideoTracks()[0];
        peersRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) void sender.replaceTrack(track);
        });
        if (localVideoRef.current) localVideoRef.current.srcObject = screen;
        track.onended = () => {
          setSharing(false);
          if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        };
        setSharing(true);
      } else {
        const camTrack = localStreamRef.current?.getVideoTracks()[0];
        if (camTrack) {
          peersRef.current.forEach((pc) => {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
            if (sender) void sender.replaceTrack(camTrack);
          });
        }
        if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        setSharing(false);
      }
    } catch {
      showToast('تم إلغاء مشاركة الشاشة.', 'info');
    }
  };

  const toggleHand = async () => {
    const next = !handRaised;
    setHandRaised(next);
    await sendSignal('all', 'hand', next ? 'up' : 'down');
  };

  const handleMuteAll = async () => {
    if (!isTeacher) return;
    await sendSignal('all', 'mute_all', '');
    showToast('تم إرسال أمر كتم الصوت للطلاب.', 'success');
  };

  const handleEndCall = async () => {
    if (isTeacher) {
      await sendSignal('all', 'end', '');
      await updateDoc(doc(db, 'groups', group.id), {
        callStatus: 'ended',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    onClose();
  };

  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    try {
      await addDoc(collection(db, 'groups', group.id, 'callChat'), {
        senderId: uid,
        senderName: myName.slice(0, 100),
        role: isTeacher ? 'teacher' : 'student',
        text: chatInput.trim().slice(0, 1000),
        createdAt: serverTimestamp(),
      });
      setChatInput('');
    } catch {
      showToast('تعذر إرسال الرسالة.', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col" dir="rtl">
      <div className="h-14 px-4 sm:px-6 border-b border-slate-800 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shrink-0" />
          <h2 className="text-sm sm:text-base font-bold truncate">حصة مباشرة: {group.name}</h2>
          <span className="text-xs text-slate-400 hidden sm:inline">· {group.subject}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-300">
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Users className="w-4 h-4" />
            {connectedCount + 1}
          </span>
          {raisedHands.length > 0 && <span className="text-amber-300">✋ {raisedHands.join('، ')}</span>}
        </div>
      </div>

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 p-4 overflow-y-auto flex flex-col gap-4">
          {permissionError && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
              {permissionError}
            </div>
          )}

          <div className={`grid gap-4 flex-1 ${remotePeers.length === 0 ? 'grid-cols-1 max-w-3xl mx-auto w-full' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
            <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 aspect-video">
              <video ref={localVideoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
              <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-xs font-semibold">
                {myName} (أنت) {!micOn && '· مكتوم'}
              </div>
            </div>
            {remotePeers.map((p) => (
              <RemoteVideoCard key={p.uid} peer={p} />
            ))}
          </div>

          <p className="text-[11px] text-slate-400 text-center">
            وضع الاتصال الحالي: WebRTC P2P ({turnReady ? 'TURN مفعّل' : 'STUN فقط'}) ·{' '}
            {sfuReady ? 'LiveKit SFU مهيّأ على الخادم' : 'للمجموعات الكبيرة (+10 طلاب) أضف LiveKit وTURN في متغيرات البيئة.'}
          </p>
        </div>

        {chatOpen && (
          <div className="lg:w-80 border-t lg:border-t-0 lg:border-r border-slate-800 bg-slate-900 flex flex-col max-h-[40vh] lg:max-h-full">
            <div className="p-3 border-b border-slate-800 text-xs font-bold flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-blue-400" />
              دردشة الحصة المباشرة
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
              {chatMessages.length === 0 ? (
                <p className="text-slate-500 text-center py-6">لا توجد رسائل بعد.</p>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="rounded-lg bg-slate-800/80 p-2.5 space-y-0.5">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="font-bold text-slate-200">{m.senderName}</span>
                      <span>{m.role === 'teacher' ? 'مدرس' : 'طالب'}</span>
                    </div>
                    <p className="text-slate-100 leading-relaxed">{m.text}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={sendChat} className="p-3 border-t border-slate-800 flex gap-2">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="اكتب رسالة أو سؤال..."
                className="flex-1 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
              />
              <button type="submit" className="p-2 rounded-lg bg-blue-600 hover:bg-blue-700">
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>

      <div className="p-3 sm:p-4 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
        <button type="button" onClick={toggleMic} className={`p-3 rounded-xl transition-colors ${micOn ? 'bg-slate-800 hover:bg-slate-700' : 'bg-red-600 hover:bg-red-700'}`}>
          {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
        </button>
        <button type="button" onClick={toggleCam} className={`p-3 rounded-xl transition-colors ${camOn ? 'bg-slate-800 hover:bg-slate-700' : 'bg-red-600 hover:bg-red-700'}`}>
          {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
        </button>
        <button type="button" onClick={switchCamera} className="p-3 rounded-xl bg-slate-800 hover:bg-slate-700">
          <RefreshCw className="w-5 h-5" />
        </button>
        <button type="button" onClick={toggleScreenShare} className={`p-3 rounded-xl transition-colors ${sharing ? 'bg-blue-600' : 'bg-slate-800 hover:bg-slate-700'}`}>
          <MonitorUp className="w-5 h-5" />
        </button>
        <button type="button" onClick={toggleHand} className={`p-3 rounded-xl transition-colors ${handRaised ? 'bg-amber-600' : 'bg-slate-800 hover:bg-slate-700'}`}>
          <Hand className="w-5 h-5" />
        </button>
        {isTeacher && (
          <button type="button" onClick={handleMuteAll} className="inline-flex items-center gap-1.5 px-3 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold">
            <VolumeX className="w-4 h-4" />
            <span className="hidden sm:inline">كتم الجميع</span>
          </button>
        )}
        <button type="button" onClick={() => setChatOpen((v) => !v)} className={`p-3 rounded-xl ${chatOpen ? 'bg-blue-600/20 text-blue-300' : 'bg-slate-800'}`}>
          <MessageSquare className="w-5 h-5" />
        </button>
        <button type="button" onClick={handleEndCall} className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-sm font-bold">
          <PhoneOff className="w-4 h-4" />
          {isTeacher ? 'إنهاء الحصة' : 'مغادرة'}
        </button>
      </div>
    </div>
  );
};

const RemoteVideoCard: React.FC<{ peer: PeerVideo }> = ({ peer }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = peer.stream;
  }, [peer.stream]);
  return (
    <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 aspect-video">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-xs font-semibold">
        {peer.name}
      </div>
    </div>
  );
};
