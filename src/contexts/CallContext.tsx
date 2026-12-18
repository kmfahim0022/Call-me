import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { OperationType, db, handleFirestoreError } from '../services/firebase/config';
import { toneGenerator } from '../services/audio/ToneGenerator';
import { showLocalNotification } from '../services/notifications/NotificationService';
import {
  LiveTranscriber,
  translateTranscriptText,
} from '../services/transcript/LiveTranscriber';
import {
  TranscriptDataPacket,
  WebRTCManager,
  getEffectiveNetworkType,
} from '../services/webrtc/WebRTCManager';
import {
  CallRecordStatus,
  CallSession,
  CallState,
  CallStatsMetrics,
  PublicProfile,
  TranscriptEntry,
  TranscriptLanguage,
} from '../types';
import { buildConversationId, formatDuration } from '../utils/format';

export type AudioOutputMode = 'earpiece' | 'speaker' | 'bluetooth';

interface CallContextValue {
  callState: CallState;
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  callDurationSec: number;
  isMuted: boolean;
  audioOutput: AudioOutputMode;
  availableOutputs: MediaDeviceInfo[];
  selectedOutputId: string;
  isMinimized: boolean;
  callError: string | null;
  stats: CallStatsMetrics;
  transcriptEntries: TranscriptEntry[];
  transcriptError: string | null;
  transcriptLang: TranscriptLanguage;
  translationEnabled: boolean;
  translationTarget: 'en' | 'bn';
  localTranscriptConsent: boolean;
  remoteTranscriptConsent: boolean;
  isTranscriptActive: boolean;
  startCall: (target: PublicProfile) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  rejectIncomingCall: () => Promise<void>;
  endCall: () => Promise<void>;
  toggleMute: () => void;
  setAudioOutputMode: (mode: AudioOutputMode) => Promise<void>;
  selectOutputDevice: (deviceId: string) => Promise<void>;
  setMinimized: (minimized: boolean) => void;
  toggleLiveTranscript: () => Promise<void>;
  respondToTranscriptRequest: (accept: boolean) => Promise<void>;
  setTranscriptLang: (lang: TranscriptLanguage) => void;
  setTranslationEnabled: (enabled: boolean) => void;
  setTranslationTarget: (target: 'en' | 'bn') => void;
  saveCurrentTranscript: () => Promise<boolean>;
  clearCallError: () => void;
}

const DEFAULT_STATS: CallStatsMetrics = {
  rttMs: 0,
  packetLossPct: 0,
  jitterMs: 0,
  bitrateKbps: 0,
  codec: 'Opus 48kHz',
  networkType: 'checking',
  quality: 'good',
};

const TERMINAL_STATES: ReadonlySet<CallState> = new Set([
  'ended',
  'rejected',
  'missed',
  'failed',
  'busy',
]);

const CallContext = createContext<CallContextValue | null>(null);

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, authReady, userAccount, publicProfile, updatePresence } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [callState, setCallState] = useState<CallState>('idle');
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [callDurationSec, setCallDurationSec] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [audioOutput, setAudioOutput] = useState<AudioOutputMode>('earpiece');
  const [availableOutputs, setAvailableOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState<string>('default');
  const [isMinimized, setMinimized] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [stats, setStats] = useState<CallStatsMetrics>(DEFAULT_STATS);

  // Live transcription state
  const [transcriptEntries, setTranscriptEntries] = useState<TranscriptEntry[]>([]);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [transcriptLang, setTranscriptLangState] = useState<TranscriptLanguage>('en');
  const [translationEnabled, setTranslationEnabled] = useState(false);
  const [translationTarget, setTranslationTarget] = useState<'en' | 'bn'>('en');

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const webrtcRef = useRef<WebRTCManager | null>(null);
  const transcriberRef = useRef<LiveTranscriber | null>(null);
  const callUnsubRef = useRef<(() => void) | null>(null);
  const candidatesUnsubRef = useRef<(() => void) | null>(null);
  const callTimeoutRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const callConnectedAtRef = useRef<number>(0);
  const callStateRef = useRef<CallState>('idle');
  const activeCallRef = useRef<CallSession | null>(null);
  const recordedHistoryCallIdRef = useRef<string | null>(null);
  const transcriptEntriesRef = useRef<TranscriptEntry[]>([]);
  const translationEnabledRef = useRef(false);
  const translationTargetRef = useRef<'en' | 'bn'>('en');
  const transcriptLangRef = useRef<TranscriptLanguage>('en');

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    transcriptEntriesRef.current = transcriptEntries;
  }, [transcriptEntries]);

  useEffect(() => {
    translationEnabledRef.current = translationEnabled;
  }, [translationEnabled]);

  useEffect(() => {
    translationTargetRef.current = translationTarget;
  }, [translationTarget]);

  useEffect(() => {
    transcriptLangRef.current = transcriptLang;
  }, [transcriptLang]);

  // Sync defaults from user settings
  useEffect(() => {
    if (userAccount?.settings) {
      setTranscriptLangState(userAccount.settings.transcriptLanguage);
      setTranslationEnabled(userAccount.settings.translationMode);
      setTranslationTarget(userAccount.settings.translationTarget);
    }
  }, [userAccount?.settings]);

  // Hidden audio element for remote WebRTC voice stream
  useEffect(() => {
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);
    remoteAudioRef.current = audioEl;
    return () => {
      audioEl.srcObject = null;
      audioEl.remove();
      remoteAudioRef.current = null;
    };
  }, []);

  const refreshOutputDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAvailableOutputs(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore
    }
  }, []);

  const logTelemetry = useCallback(
    async (eventType: 'call_connected' | 'call_failed' | 'reconnect_success') => {
      if (!uid) return;
      try {
        await addDoc(collection(db, 'telemetryEvents'), {
          reporterId: uid,
          eventType,
          networkType: getEffectiveNetworkType().slice(0, 32),
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking telemetry
      }
    },
    [uid]
  );

  const persistCallRecordAndChatEvent = useCallback(
    async (session: CallSession, recordStatus: CallRecordStatus, durationSec: number) => {
      if (!uid || recordedHistoryCallIdRef.current === session.callId) return;
      recordedHistoryCallIdRef.current = session.callId;

      const isCaller = session.callerId === uid;
      const peerUid = isCaller ? session.calleeId : session.callerId;
      const peerName = isCaller ? session.calleeName : session.callerName;
      const peerAfxId = isCaller ? session.calleeAfxId : session.callerAfxId;
      const peerPhoto = isCaller ? session.calleePhoto : session.callerPhoto;
      const qualityVal =
        stats.quality === 'reconnecting' ? 'weak' : stats.quality;

      try {
        await setDoc(doc(db, 'users', uid, 'callHistory', session.callId), {
          callId: session.callId,
          peerUid,
          peerName: peerName.slice(0, 80),
          peerAfxId,
          peerPhoto: (peerPhoto || '').slice(0, 1000),
          direction: isCaller ? 'outgoing' : 'incoming',
          status: recordStatus,
          durationSec,
          quality: qualityVal,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Call history write skipped:', err);
      }

      // Caller writes a single call_event message to the shared conversation timeline
      if (isCaller) {
        const convId = session.conversationId || buildConversationId(session.callerId, session.calleeId);
        try {
          const convRef = doc(db, 'conversations', convId);
          const convSnap = await getDoc(convRef);
          const [pA, pB] = [session.callerId, session.calleeId].sort();
          const summaryLabel =
            recordStatus === 'completed'
              ? `Voice call · ${formatDuration(durationSec)}`
              : recordStatus === 'missed'
                ? 'Missed voice call'
                : recordStatus === 'rejected'
                  ? 'Declined voice call'
                  : recordStatus === 'busy'
                    ? 'User busy'
                    : 'Call ended';

          if (!convSnap.exists()) {
            await setDoc(convRef, {
              conversationId: convId,
              participantA: pA,
              participantB: pB,
              participantIds: [pA, pB],
              participantMeta: {
                [session.callerId]: {
                  name: session.callerName,
                  afxId: session.callerAfxId,
                  photo: session.callerPhoto || '',
                  username: '',
                },
                [session.calleeId]: {
                  name: session.calleeName,
                  afxId: session.calleeAfxId,
                  photo: session.calleePhoto || '',
                  username: '',
                },
              },
              lastMessageText: summaryLabel,
              lastMessageType: 'call_event',
              lastMessageSenderId: uid,
              lastMessageAt: serverTimestamp(),
              unreadCountA: pA === uid ? 0 : 1,
              unreadCountB: pB === uid ? 0 : 1,
              typingA: false,
              typingB: false,
              pinnedByA: false,
              pinnedByB: false,
              archivedByA: false,
              archivedByB: false,
              mutedByA: false,
              mutedByB: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(convRef, {
              lastMessageText: summaryLabel,
              lastMessageType: 'call_event',
              lastMessageSenderId: uid,
              lastMessageAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          const msgId = `callevt_${session.callId}`;
          await setDoc(doc(db, 'conversations', convId, 'messages', msgId), {
            messageId: msgId,
            senderId: uid,
            messageType: 'call_event',
            content: summaryLabel,
            callEvent: {
              callId: session.callId,
              status: recordStatus,
              durationSec,
              direction: 'outgoing',
            },
            deliveryStatus: 'delivered',
            isEdited: false,
            isDeleted: false,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn('Chat call_event sync skipped:', err);
        }
      }
    },
    [uid, stats.quality]
  );

  const saveCurrentTranscript = useCallback(async (): Promise<boolean> => {
    const session = activeCallRef.current;
    const entries = transcriptEntriesRef.current;
    if (!uid || !session || entries.length === 0) return false;

    const isCaller = session.callerId === uid;
    const peerName = isCaller ? session.calleeName : session.callerName;
    const peerAfxId = isCaller ? session.calleeAfxId : session.callerAfxId;
    const formatted = entries
      .map((e) => {
        const line = `${e.speakerName} — ${formatDuration(e.offsetSec)}\n${e.text}`;
        return e.translatedText ? `${line}\n[${e.translatedText}]` : line;
      })
      .join('\n\n')
      .slice(0, 79000);

    const transcriptId = `tr_${session.callId}`;
    const trRef = doc(db, 'users', uid, 'transcripts', transcriptId);
    try {
      const existingSnap = await getDoc(trRef);
      if (existingSnap.exists()) {
        await updateDoc(trRef, {
          contentText: formatted,
          entryCount: entries.length,
          durationSec: callDurationSec,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(trRef, {
          transcriptId,
          callId: session.callId,
          peerName: peerName.slice(0, 80),
          peerAfxId,
          language: transcriptLangRef.current,
          contentText: formatted,
          entryCount: entries.length,
          durationSec: callDurationSec,
          consentVerified: Boolean(session.transcriptConsentCaller && session.transcriptConsentCallee),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/transcripts/${transcriptId}`);
    }
  }, [uid, callDurationSec]);

  const teardownMediaAndListeners = useCallback(
    (resetToIdleDelayMs = 0) => {
      toneGenerator.stop();
      if (callTimeoutRef.current !== null) {
        window.clearTimeout(callTimeoutRef.current);
        callTimeoutRef.current = null;
      }
      if (durationTimerRef.current !== null) {
        window.clearInterval(durationTimerRef.current);
        durationTimerRef.current = null;
      }
      if (transcriberRef.current) {
        transcriberRef.current.stop();
        transcriberRef.current = null;
      }
      if (webrtcRef.current) {
        webrtcRef.current.cleanup();
        webrtcRef.current = null;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = null;
      }
      if (callUnsubRef.current) {
        callUnsubRef.current();
        callUnsubRef.current = null;
      }
      if (candidatesUnsubRef.current) {
        candidatesUnsubRef.current();
        candidatesUnsubRef.current = null;
      }

      if (userAccount) {
        void updatePresence(userAccount.settings.dndMode ? 'dnd' : 'online');
      }

      const finishReset = () => {
        setCallState('idle');
        setActiveCall(null);
        setCallDurationSec(0);
        setIsMuted(false);
        setMinimized(false);
        setStats(DEFAULT_STATS);
        setTranscriptEntries([]);
        setTranscriptError(null);
        callConnectedAtRef.current = 0;
      };

      if (resetToIdleDelayMs > 0) {
        window.setTimeout(finishReset, resetToIdleDelayMs);
      } else {
        finishReset();
      }
    },
    [updatePresence, userAccount]
  );

  // Upsert live transcript entry (partial updates in-place + finalized correction + optional translation)
  const upsertTranscriptEntry = useCallback((entry: TranscriptEntry) => {
    setTranscriptEntries((prev) => {
      const idx = prev.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...entry };
        return next;
      }
      return [...prev.slice(-199), entry];
    });
  }, []);

  // Activate or stop LiveTranscriber based on mutual consent
  const isTranscriptActive = Boolean(
    activeCall &&
      callState === 'connected' &&
      activeCall.transcriptConsentCaller &&
      activeCall.transcriptConsentCallee &&
      activeCall.transcriptActive
  );

  useEffect(() => {
    if (!isTranscriptActive || !activeCall || !uid) {
      if (transcriberRef.current) {
        transcriberRef.current.stop();
        transcriberRef.current = null;
      }
      return;
    }

    const myName =
      activeCall.callerId === uid ? activeCall.callerName : activeCall.calleeName;

    const transcriber = new LiveTranscriber(
      (res) => {
        const offsetSec = callConnectedAtRef.current
          ? Math.max(0, Math.floor((Date.now() - callConnectedAtRef.current) / 1000))
          : 0;
        const entry: TranscriptEntry = {
          id: res.id,
          speakerId: uid,
          speakerName: myName,
          isLocal: true,
          text: res.text,
          isFinal: res.isFinal,
          lang: res.lang,
          offsetSec,
          timestamp: Date.now(),
        };
        upsertTranscriptEntry(entry);

        const packet: TranscriptDataPacket = {
          type: 'transcript',
          id: res.id,
          speakerId: uid,
          speakerName: myName,
          text: res.text,
          isFinal: res.isFinal,
          lang: res.lang,
          offsetSec,
          timestamp: entry.timestamp,
        };
        webrtcRef.current?.sendTranscriptPacket(packet);

        if (res.isFinal && translationEnabledRef.current) {
          void translateTranscriptText(
            res.text,
            transcriptLangRef.current,
            translationTargetRef.current
          ).then((translated) => {
            if (translated) {
              upsertTranscriptEntry({ ...entry, translatedText: translated });
              webrtcRef.current?.sendTranscriptPacket({
                ...packet,
                translatedText: translated,
              });
            }
          });
        }
      },
      (errMsg) => setTranscriptError(errMsg)
    );

    transcriberRef.current = transcriber;
    setTranscriptError(null);
    transcriber.start(transcriptLangRef.current);

    return () => {
      transcriber.stop();
      if (transcriberRef.current === transcriber) {
        transcriberRef.current = null;
      }
    };
  }, [isTranscriptActive, activeCall?.callId, uid, upsertTranscriptEntry]);

  // Listen for incoming calls addressed to the authenticated user
  useEffect(() => {
    if (!authReady || !uid || !userAccount) return;

    const q = query(
      collection(db, 'calls'),
      where('calleeId', '==', uid),
      limit(10)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const now = Date.now();
        let nextIncoming: CallSession | null = null;

        for (const docSnap of snapshot.docs) {
          const data = docSnap.data() as CallSession;
          if (data.status !== 'calling' && data.status !== 'ringing') continue;
          // Ignore stale invitations older than 90 seconds
          const created = (data.createdAt as { toMillis?: () => number })?.toMillis?.() || now;
          if (now - created > 90_000) continue;

          // If we are already on another call or DND, automatically mark busy
          if (callStateRef.current !== 'idle' && activeCallRef.current?.callId !== data.callId) {
            void updateDoc(doc(db, 'calls', data.callId), {
              status: 'busy',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }
          if (userAccount.settings.dndMode) {
            void updateDoc(doc(db, 'calls', data.callId), {
              status: 'busy',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }

          nextIncoming = data;
          if (data.status === 'calling') {
            void updateDoc(doc(db, 'calls', data.callId), {
              status: 'ringing',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
          break;
        }

        if (nextIncoming) {
          setIncomingCall((prev) => {
            if (prev?.callId !== nextIncoming!.callId) {
              if (!userAccount.settings.muteAllNotifications && userAccount.settings.callNotifications) {
                toneGenerator.startIncomingRingtone(userAccount.settings.ringtone, true);
                showLocalNotification(
                  `Incoming AFX CALL`,
                  `${nextIncoming!.callerName} (${nextIncoming!.callerAfxId}) is calling...`,
                  `call-${nextIncoming!.callId}`
                );
              }
            }
            return nextIncoming;
          });
        } else {
          setIncomingCall((prev) => {
            if (prev && callStateRef.current === 'idle') {
              toneGenerator.stop();
            }
            return null;
          });
        }
      },
      (err) => {
        console.error('Incoming call listener error:', err);
      }
    );

    return unsubscribe;
  }, [authReady, uid, userAccount]);

  const attachCallSessionWatcher = useCallback(
    (callId: string, isCaller: boolean) => {
      if (callUnsubRef.current) callUnsubRef.current();
      if (candidatesUnsubRef.current) candidatesUnsubRef.current();

      const callRef = doc(db, 'calls', callId);
      callUnsubRef.current = onSnapshot(
        callRef,
        async (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as CallSession;
          setActiveCall(data);

          if (isCaller && data.status === 'ringing' && callStateRef.current === 'calling') {
            setCallState('ringing');
          }

          if (isCaller && data.answer && webrtcRef.current) {
            try {
              await webrtcRef.current.setRemoteAnswer(data.answer);
            } catch (err) {
              console.warn('Error applying remote answer:', err);
            }
          }

          if (TERMINAL_STATES.has(data.status)) {
            const finalDuration = callConnectedAtRef.current
              ? Math.floor((Date.now() - callConnectedAtRef.current) / 1000)
              : 0;
            const histStatus: CallRecordStatus =
              data.status === 'ended'
                ? finalDuration > 0
                  ? 'completed'
                  : 'cancelled'
                : (data.status as CallRecordStatus);

            if (userAccount?.settings.autoSaveTranscript && transcriptEntriesRef.current.length > 0) {
              void saveCurrentTranscript().catch(() => {});
            }
            void persistCallRecordAndChatEvent(data, histStatus, finalDuration);

            setCallState(data.status);
            toneGenerator.playEndCallTone();
            teardownMediaAndListeners(1400);
          }
        },
        (err) => {
          console.error('Active call snapshot error:', err);
        }
      );

      // Watch remote ICE candidates
      const remoteCandidateCol = isCaller ? 'calleeCandidates' : 'callerCandidates';
      candidatesUnsubRef.current = onSnapshot(
        collection(db, 'calls', callId, remoteCandidateCol),
        (snapshot) => {
          snapshot.docChanges().forEach((change) => {
            if (change.type === 'added') {
              const c = change.doc.data();
              void webrtcRef.current?.addRemoteIceCandidate({
                candidate: c.candidate,
                sdpMid: c.sdpMid,
                sdpMLineIndex: c.sdpMLineIndex,
              });
            }
          });
        },
        (err) => {
          console.error('ICE candidate listener error:', err);
        }
      );
    },
    [persistCallRecordAndChatEvent, saveCurrentTranscript, teardownMediaAndListeners, userAccount]
  );

  const createWebRTCInstance = useCallback(
    (callId: string, isCaller: boolean) => {
      const candidateCol = isCaller ? 'callerCandidates' : 'calleeCandidates';

      return new WebRTCManager({
        onIceCandidate: (candidate) => {
          if (!candidate.candidate || !uid) return;
          void addDoc(collection(db, 'calls', callId, candidateCol), {
            senderId: uid,
            candidate: candidate.candidate.slice(0, 2000),
            sdpMid: (candidate.sdpMid || '0').slice(0, 128),
            sdpMLineIndex: typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : 0,
            createdAt: serverTimestamp(),
          }).catch(() => {});
        },
        onRemoteStream: (stream) => {
          if (remoteAudioRef.current) {
            remoteAudioRef.current.srcObject = stream;
            remoteAudioRef.current.play().catch(() => {});
          }
        },
        onConnectionStateChange: (connState, iceState) => {
          if (connState === 'connected' || iceState === 'connected' || iceState === 'completed') {
            if (callStateRef.current !== 'connected') {
              if (callTimeoutRef.current !== null) {
                window.clearTimeout(callTimeoutRef.current);
                callTimeoutRef.current = null;
              }
              const wasReconnecting = callStateRef.current === 'reconnecting';
              setCallState('connected');
              toneGenerator.playConnectedChime();
              if (!callConnectedAtRef.current) {
                callConnectedAtRef.current = Date.now();
                durationTimerRef.current = window.setInterval(() => {
                  setCallDurationSec(Math.floor((Date.now() - callConnectedAtRef.current) / 1000));
                }, 1000);
              }
              void updateDoc(doc(db, 'calls', callId), {
                status: 'connected',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
              void logTelemetry(wasReconnecting ? 'reconnect_success' : 'call_connected');
            }
          } else if (iceState === 'disconnected' || connState === 'disconnected') {
            if (callStateRef.current === 'connected') {
              setCallState('reconnecting');
              void updateDoc(doc(db, 'calls', callId), {
                status: 'reconnecting',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          } else if (connState === 'failed' || iceState === 'failed') {
            setCallError('Unable to establish peer-to-peer voice connection. Please check your network or firewall settings and try again.');
            void logTelemetry('call_failed');
            void updateDoc(doc(db, 'calls', callId), {
              status: 'failed',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        },
        onStatsUpdate: (nextStats) => {
          setStats(nextStats);
        },
        onTranscriptPacket: (packet) => {
          upsertTranscriptEntry({
            id: packet.id,
            speakerId: packet.speakerId,
            speakerName: packet.speakerName,
            isLocal: false,
            text: packet.text,
            translatedText: packet.translatedText,
            isFinal: packet.isFinal,
            lang: packet.lang,
            offsetSec: packet.offsetSec,
            timestamp: packet.timestamp,
          });
        },
      });
    },
    [uid, logTelemetry, upsertTranscriptEntry]
  );

  const startCall = useCallback(
    async (target: PublicProfile) => {
      setCallError(null);
      if (!uid || !userAccount || !publicProfile) {
        setCallError('Please sign in to place a call.');
        return;
      }
      if (target.uid === uid) {
        setCallError('You cannot place a call to your own AFX ID.');
        return;
      }
      if (!navigator.onLine) {
        setCallError('Internet connection lost. Reconnect before placing a call.');
        return;
      }
      if (callStateRef.current !== 'idle') {
        setCallError('Another call is already active.');
        return;
      }

      // Check if blocked locally
      try {
        const blockedSnap = await getDoc(doc(db, 'users', uid, 'blocked', target.uid));
        if (blockedSnap.exists()) {
          setCallError('You have blocked this user. Unblock them in Settings to call.');
          return;
        }
      } catch {
        // Ignore
      }

      // Check latest presence of target
      try {
        const latestTarget = await getDoc(doc(db, 'publicProfiles', target.uid));
        if (!latestTarget.exists()) {
          setCallError('User not found.');
          return;
        }
        const tData = latestTarget.data() as PublicProfile;
        if (tData.status === 'busy' || tData.status === 'dnd') {
          setCallError(`${tData.displayName} is currently busy or in Do Not Disturb mode.`);
          return;
        }
      } catch {
        // Proceed if read fails
      }

      const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      recordedHistoryCallIdRef.current = null;
      setCallState('calling');
      setMinimized(false);
      setTranscriptEntries([]);

      const manager = createWebRTCInstance(callId, true);
      webrtcRef.current = manager;

      try {
        await manager.initPeerConnection(userAccount.settings, true);
        await refreshOutputDevices();

        const offer = await manager.createOffer();
        const convId = buildConversationId(uid, target.uid);

        const sessionDoc: CallSession = {
          callId,
          callerId: uid,
          callerName: userAccount.displayName.slice(0, 80),
          callerAfxId: userAccount.afxId,
          callerPhoto: (userAccount.photoURL || '').slice(0, 1000),
          calleeId: target.uid,
          calleeName: target.displayName.slice(0, 80),
          calleeAfxId: target.afxId,
          calleePhoto: (target.photoURL || '').slice(0, 1000),
          status: 'calling',
          offer,
          answer: null,
          transcriptConsentCaller: userAccount.settings.transcriptEnabledByDefault,
          transcriptConsentCallee: false,
          transcriptActive: false,
          conversationId: convId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        try {
          await setDoc(doc(db, 'calls', callId), sessionDoc);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `calls/${callId}`);
        }

        setActiveCall(sessionDoc);
        void updatePresence('busy');
        toneGenerator.startOutgoingRingback();
        attachCallSessionWatcher(callId, true);

        // 45-second unanswered timeout -> mark as missed
        callTimeoutRef.current = window.setTimeout(() => {
          if (callStateRef.current === 'calling' || callStateRef.current === 'ringing') {
            setCallError('No answer. Call timed out.');
            void updateDoc(doc(db, 'calls', callId), {
              status: 'missed',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }, 45_000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start voice call.';
        setCallError(msg);
        teardownMediaAndListeners(0);
      }
    },
    [
      uid,
      userAccount,
      publicProfile,
      createWebRTCInstance,
      refreshOutputDevices,
      updatePresence,
      attachCallSessionWatcher,
      teardownMediaAndListeners,
    ]
  );

  const acceptIncomingCall = useCallback(async () => {
    setCallError(null);
    if (!incomingCall || !uid || !userAccount) return;

    const session = incomingCall;
    setIncomingCall(null);
    recordedHistoryCallIdRef.current = null;
    toneGenerator.stop();
    setActiveCall(session);
    setCallState('connecting');
    setMinimized(false);
    setTranscriptEntries([]);

    const manager = createWebRTCInstance(session.callId, false);
    webrtcRef.current = manager;

    try {
      await manager.initPeerConnection(userAccount.settings, false);
      await refreshOutputDevices();

      if (!session.offer) {
        throw new Error('Incoming call invitation is missing WebRTC offer.');
      }

      const answer = await manager.setRemoteOfferAndCreateAnswer(session.offer);
      try {
        await updateDoc(doc(db, 'calls', session.callId), {
          status: 'connecting',
          answer,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `calls/${session.callId}`);
      }

      void updatePresence('busy');
      attachCallSessionWatcher(session.callId, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to answer call.';
      setCallError(msg);
      void updateDoc(doc(db, 'calls', session.callId), {
        status: 'failed',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      teardownMediaAndListeners(0);
    }
  }, [
    incomingCall,
    uid,
    userAccount,
    createWebRTCInstance,
    refreshOutputDevices,
    updatePresence,
    attachCallSessionWatcher,
    teardownMediaAndListeners,
  ]);

  const rejectIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    const session = incomingCall;
    setIncomingCall(null);
    toneGenerator.stop();
    try {
      await updateDoc(doc(db, 'calls', session.callId), {
        status: 'rejected',
        updatedAt: serverTimestamp(),
      });
      void persistCallRecordAndChatEvent(session, 'rejected', 0);
    } catch {
      // Ignore if already cancelled
    }
  }, [incomingCall, persistCallRecordAndChatEvent]);

  const endCall = useCallback(async () => {
    const session = activeCallRef.current;
    if (!session) {
      teardownMediaAndListeners(0);
      return;
    }

    const finalDuration = callConnectedAtRef.current
      ? Math.floor((Date.now() - callConnectedAtRef.current) / 1000)
      : 0;

    if (userAccount?.settings.autoSaveTranscript && transcriptEntriesRef.current.length > 0) {
      void saveCurrentTranscript().catch(() => {});
    }

    try {
      await updateDoc(doc(db, 'calls', session.callId), {
        status: 'ended',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Even if remote already terminated, clean up locally
      const histStatus: CallRecordStatus = finalDuration > 0 ? 'completed' : 'cancelled';
      void persistCallRecordAndChatEvent(session, histStatus, finalDuration);
      toneGenerator.playEndCallTone();
      teardownMediaAndListeners(500);
    }
  }, [persistCallRecordAndChatEvent, saveCurrentTranscript, teardownMediaAndListeners, userAccount]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      webrtcRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const selectOutputDevice = useCallback(async (deviceId: string) => {
    setSelectedOutputId(deviceId);
    const el = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el && typeof el.setSinkId === 'function') {
      try {
        await el.setSinkId(deviceId);
      } catch {
        // Browser may restrict setSinkId without permissions
      }
    }
  }, []);

  const setAudioOutputMode = useCallback(
    async (mode: AudioOutputMode) => {
      setAudioOutput(mode);
      await refreshOutputDevices();
      if (mode === 'bluetooth') {
        const bt = availableOutputs.find((d) => /bluetooth|airpods|buds|headset|hands-free/i.test(d.label));
        if (bt) await selectOutputDevice(bt.deviceId);
      } else if (mode === 'speaker') {
        const spk = availableOutputs.find((d) => /speaker|built-in|default/i.test(d.label));
        if (spk) await selectOutputDevice(spk.deviceId);
        if (remoteAudioRef.current) remoteAudioRef.current.volume = 1.0;
      } else {
        const ear = availableOutputs.find((d) => /earpiece|communications/i.test(d.label));
        if (ear) await selectOutputDevice(ear.deviceId);
        if (remoteAudioRef.current) remoteAudioRef.current.volume = 0.78;
      }
    },
    [availableOutputs, refreshOutputDevices, selectOutputDevice]
  );

  const localTranscriptConsent = Boolean(
    activeCall &&
      uid &&
      (activeCall.callerId === uid
        ? activeCall.transcriptConsentCaller
        : activeCall.transcriptConsentCallee)
  );

  const remoteTranscriptConsent = Boolean(
    activeCall &&
      uid &&
      (activeCall.callerId === uid
        ? activeCall.transcriptConsentCallee
        : activeCall.transcriptConsentCaller)
  );

  const toggleLiveTranscript = useCallback(async () => {
    const session = activeCallRef.current;
    if (!session || !uid) return;
    const isCaller = session.callerId === uid;
    const nextLocal = !(isCaller ? session.transcriptConsentCaller : session.transcriptConsentCallee);
    const remoteConsent = isCaller ? session.transcriptConsentCallee : session.transcriptConsentCaller;

    const updates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
      transcriptActive: nextLocal && remoteConsent,
    };
    if (isCaller) {
      updates.transcriptConsentCaller = nextLocal;
    } else {
      updates.transcriptConsentCallee = nextLocal;
    }

    try {
      await updateDoc(doc(db, 'calls', session.callId), updates);
    } catch (err) {
      console.error('Failed to update transcript consent:', err);
    }
  }, [uid]);

  const respondToTranscriptRequest = useCallback(
    async (accept: boolean) => {
      const session = activeCallRef.current;
      if (!session || !uid) return;
      const isCaller = session.callerId === uid;
      const updates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
        transcriptActive: accept,
      };
      if (isCaller) {
        updates.transcriptConsentCaller = accept;
        if (!accept) updates.transcriptConsentCallee = false;
      } else {
        updates.transcriptConsentCallee = accept;
        if (!accept) updates.transcriptConsentCaller = false;
      }
      await updateDoc(doc(db, 'calls', session.callId), updates).catch(() => {});
    },
    [uid]
  );

  const setTranscriptLang = useCallback((lang: TranscriptLanguage) => {
    setTranscriptLangState(lang);
    transcriberRef.current?.setLanguage(lang);
  }, []);

  const clearCallError = useCallback(() => setCallError(null), []);

  return (
    <CallContext.Provider
      value={{
        callState,
        activeCall,
        incomingCall,
        callDurationSec,
        isMuted,
        audioOutput,
        availableOutputs,
        selectedOutputId,
        isMinimized,
        callError,
        stats,
        transcriptEntries,
        transcriptError,
        transcriptLang,
        translationEnabled,
        translationTarget,
        localTranscriptConsent,
        remoteTranscriptConsent,
        isTranscriptActive,
        startCall,
        acceptIncomingCall,
        rejectIncomingCall,
        endCall,
        toggleMute,
        setAudioOutputMode,
        selectOutputDevice,
        setMinimized,
        toggleLiveTranscript,
        respondToTranscriptRequest,
        setTranscriptLang,
        setTranslationEnabled,
        setTranslationTarget,
        saveCurrentTranscript,
        clearCallError,
      }}
    >
      {children}
    </CallContext.Provider>
  );
};

export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used within CallProvider');
  return ctx;
}
