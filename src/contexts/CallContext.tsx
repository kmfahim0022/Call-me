import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { OperationType, db, handleFirestoreError } from '../services/firebase/config';
import { toneGenerator } from '../services/audio/ToneGenerator';
import {
  closeCallNotification,
  dispatchCallWindowEvent,
  showIncomingCallNotification,
  showMissedCallNotification,
  showOutgoingCallNotification,
  subscribeToNotificationActions,
  updateDocumentBadgeTitle,
} from '../services/notifications/NotificationService';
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
  CallRecord,
  CallRecordStatus,
  CallSession,
  CallState,
  CallStatsMetrics,
  PublicProfile,
  TranscriptEntry,
  TranscriptLanguage,
} from '../types';
import { buildConversationId, formatDuration, toMillis } from '../utils/format';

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
  isIncomingMinimized: boolean;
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
  setIncomingMinimized: (minimized: boolean) => void;
  toggleLiveTranscript: () => Promise<void>;
  respondToTranscriptRequest: (accept: boolean) => Promise<void>;
  setTranscriptLang: (lang: TranscriptLanguage) => void;
  setTranslationEnabled: (enabled: boolean) => void;
  setTranslationTarget: (target: 'en' | 'bn') => void;
  saveCurrentTranscript: () => Promise<boolean>;
  clearCallError: () => void;
  unseenMissedCalls: CallRecord[];
  unseenMissedCount: number;
  lastSeenMissedAt: number;
  latestMissedAlert: CallRecord | null;
  dismissMissedAlert: () => void;
  markMissedCallsSeen: () => void;
  setMissedNotificationClickHandler: (handler: (() => void) | null) => void;
}

const getMissedSeenStorageKey = (uid: string) => `afx_call_missed_seen_at_${uid}`;

function readMissedSeenAt(uid: string): number {
  if (!uid || typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(getMissedSeenStorageKey(uid));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeMissedSeenAt(uid: string, timestampMs: number): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getMissedSeenStorageKey(uid), String(timestampMs));
  } catch {
    // Ignore storage quota errors
  }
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
  const [isIncomingMinimized, setIncomingMinimized] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [stats, setStats] = useState<CallStatsMetrics>(DEFAULT_STATS);

  // Live transcription state
  const [transcriptEntries, setTranscriptEntries] = useState<TranscriptEntry[]>([]);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [transcriptLang, setTranscriptLangState] = useState<TranscriptLanguage>('en');
  const [translationEnabled, setTranslationEnabled] = useState(false);
  const [translationTarget, setTranslationTarget] = useState<'en' | 'bn'>('en');

  // Missed call notification state
  const [missedRecords, setMissedRecords] = useState<CallRecord[]>([]);
  const [lastSeenMissedAt, setLastSeenMissedAt] = useState<number>(() => readMissedSeenAt(uid));
  const [latestMissedAlert, setLatestMissedAlert] = useState<CallRecord | null>(null);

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
  const userSettingsRef = useRef(userAccount?.settings);
  const ringingIncomingIdRef = useRef<string | null>(null);
  const recordedIncomingMissedRef = useRef<Set<string>>(new Set());
  const notifiedMissedIdsRef = useRef<Set<string>>(new Set());
  const missedHydratedRef = useRef(false);
  const lastSeenMissedAtRef = useRef<number>(lastSeenMissedAt);
  const missedNotificationClickRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    userSettingsRef.current = userAccount?.settings;
  }, [userAccount?.settings]);

  useEffect(() => {
    lastSeenMissedAtRef.current = lastSeenMissedAt;
  }, [lastSeenMissedAt]);

  // Reset missed-call tracking when authenticated user changes
  useEffect(() => {
    const stored = readMissedSeenAt(uid);
    setLastSeenMissedAt(stored);
    lastSeenMissedAtRef.current = stored;
    setMissedRecords([]);
    setLatestMissedAlert(null);
    missedHydratedRef.current = false;
    notifiedMissedIdsRef.current.clear();
    recordedIncomingMissedRef.current.clear();
    ringingIncomingIdRef.current = null;
  }, [uid]);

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

  const recordIncomingMissedCall = useCallback(
    async (session: CallSession) => {
      if (!uid || !session.callId || recordedIncomingMissedRef.current.has(session.callId)) {
        return;
      }
      recordedIncomingMissedRef.current.add(session.callId);

      const historyRef = doc(db, 'users', uid, 'callHistory', session.callId);
      try {
        const existingSnap = await getDoc(historyRef);
        if (existingSnap.exists()) return;
        await setDoc(historyRef, {
          callId: session.callId,
          peerUid: session.callerId,
          peerName: (session.callerName || 'AFX User').slice(0, 80),
          peerAfxId: session.callerAfxId,
          peerPhoto: (session.callerPhoto || '').slice(0, 1000),
          direction: 'incoming',
          status: 'missed',
          durationSec: 0,
          quality: 'unavailable',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        recordedIncomingMissedRef.current.delete(session.callId);
        console.warn('Incoming missed call history write skipped:', err);
      }
    },
    [uid]
  );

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
        const settings = userSettingsRef.current;
        let nextIncoming: CallSession | null = null;

        for (const docSnap of snapshot.docs) {
          const data = docSnap.data() as CallSession;
          const created = (data.createdAt as { toMillis?: () => number })?.toMillis?.() || now;

          // Ensure callee records missed calls in personal callHistory even if unanswered before accepting
          if (data.status === 'missed') {
            if (ringingIncomingIdRef.current === data.callId || now - created < 86_400_000) {
              void recordIncomingMissedCall(data);
            }
            continue;
          }

          if (data.status !== 'calling' && data.status !== 'ringing') continue;
          // Ignore stale invitations older than 90 seconds
          if (now - created > 90_000) continue;

          // If we are already on another call or DND, automatically mark busy
          if (callStateRef.current !== 'idle' && activeCallRef.current?.callId !== data.callId) {
            void updateDoc(doc(db, 'calls', data.callId), {
              status: 'busy',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            continue;
          }
          if (settings?.dndMode) {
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
          ringingIncomingIdRef.current = nextIncoming.callId;
          setIncomingCall((prev) => {
            if (prev?.callId !== nextIncoming!.callId) {
              setIncomingMinimized(false);
              dispatchCallWindowEvent('incoming', {
                callId: nextIncoming!.callId,
                peerName: nextIncoming!.callerName,
                peerAfxId: nextIncoming!.callerAfxId,
              });
              if (settings && !settings.muteAllNotifications && settings.callNotifications) {
                toneGenerator.startIncomingRingtone(settings.ringtone, true);
                showIncomingCallNotification(
                  nextIncoming!.callId,
                  nextIncoming!.callerName,
                  nextIncoming!.callerAfxId,
                  () => {
                    setIncomingMinimized(false);
                  }
                );
              }
            }
            return nextIncoming;
          });
        } else {
          const previousId = ringingIncomingIdRef.current;
          ringingIncomingIdRef.current = null;
          setIncomingCall((prev) => {
            if (prev && callStateRef.current === 'idle') {
              toneGenerator.stop();
              closeCallNotification(`call-${prev.callId}`);
              setIncomingMinimized(false);
            } else if (previousId && callStateRef.current === 'idle') {
              closeCallNotification(`call-${previousId}`);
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
  }, [authReady, uid, Boolean(userAccount), recordIncomingMissedCall]);

  // Listen to personal call history to detect & notify on unseen incoming missed calls
  useEffect(() => {
    if (!authReady || !uid || !userAccount) return;

    const q = query(
      collection(db, 'users', uid, 'callHistory'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const incomingMissed = snapshot.docs
          .map((d) => ({ ...(d.data() as CallRecord), id: d.id }))
          .filter((rec) => rec.direction === 'incoming' && rec.status === 'missed');

        setMissedRecords(incomingMissed);

        if (!missedHydratedRef.current) {
          incomingMissed.forEach((rec) => notifiedMissedIdsRef.current.add(rec.id));
          missedHydratedRef.current = true;
          return;
        }

        const freshUnseen = incomingMissed.filter(
          (rec) =>
            !notifiedMissedIdsRef.current.has(rec.id) &&
            toMillis(rec.createdAt) > lastSeenMissedAtRef.current
        );

        if (freshUnseen.length > 0) {
          freshUnseen.forEach((rec) => notifiedMissedIdsRef.current.add(rec.id));
          const newest = freshUnseen[0];
          setLatestMissedAlert(newest);

          const settings = userSettingsRef.current;
          const allowNotify = Boolean(
            settings &&
              settings.callNotifications &&
              !settings.muteAllNotifications &&
              !settings.dndMode
          );
          if (allowNotify) {
            if (settings?.notificationSound) {
              toneGenerator.playMissedCallTone(true);
            }
            showMissedCallNotification(newest.peerName, newest.peerAfxId, () => {
              missedNotificationClickRef.current?.();
            });
          }
        }
      },
      (err) => {
        console.error('Missed call history listener error:', err);
      }
    );

    return unsubscribe;
  }, [authReady, uid, Boolean(userAccount)]);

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
            dispatchCallWindowEvent('ringing', {
              callId: data.callId,
              peerName: data.calleeName,
              peerAfxId: data.calleeAfxId,
            });
            const settings = userSettingsRef.current;
            if (settings && !settings.muteAllNotifications && settings.callNotifications) {
              showOutgoingCallNotification(
                data.callId,
                data.calleeName,
                data.calleeAfxId,
                'Ringing',
                () => setMinimized(false)
              );
            }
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

            closeCallNotification(`call-${data.callId}`);
            dispatchCallWindowEvent(data.status === 'missed' ? 'missed' : 'ended', {
              callId: data.callId,
              peerName: isCaller ? data.calleeName : data.callerName,
              peerAfxId: isCaller ? data.calleeAfxId : data.callerAfxId,
            });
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
              closeCallNotification(`call-${callId}`);
              const active = activeCallRef.current;
              if (active) {
                dispatchCallWindowEvent('connected', {
                  callId,
                  peerName: active.callerId === uid ? active.calleeName : active.callerName,
                  peerAfxId: active.callerId === uid ? active.calleeAfxId : active.callerAfxId,
                });
              }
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
        dispatchCallWindowEvent('calling', {
          callId,
          peerName: target.displayName,
          peerAfxId: target.afxId,
        });
        if (!userAccount.settings.muteAllNotifications && userAccount.settings.callNotifications) {
          showOutgoingCallNotification(
            callId,
            target.displayName,
            target.afxId,
            'Calling',
            () => setMinimized(false)
          );
        }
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
    setIncomingMinimized(false);
    closeCallNotification(`call-${session.callId}`);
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
    setIncomingMinimized(false);
    closeCallNotification(`call-${session.callId}`);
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
      closeCallNotification();
      teardownMediaAndListeners(0);
      return;
    }
    closeCallNotification(`call-${session.callId}`);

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

  const unseenMissedCalls = useMemo(
    () => missedRecords.filter((rec) => toMillis(rec.createdAt) > lastSeenMissedAt),
    [missedRecords, lastSeenMissedAt]
  );

  const unseenMissedCount = unseenMissedCalls.length;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (incomingCall && callState === 'idle') {
      document.title = `Incoming Call · ${incomingCall.callerName} — AFX CALL`;
    } else if (callState === 'calling' && activeCall) {
      document.title = `Calling ${activeCall.calleeName}... — AFX CALL`;
    } else if (callState === 'ringing' && activeCall) {
      document.title = `Ringing ${activeCall.calleeName}... — AFX CALL`;
    } else if (callState === 'connected' && activeCall) {
      const peer = activeCall.callerId === uid ? activeCall.calleeName : activeCall.callerName;
      document.title = `On Call · ${peer} — AFX CALL`;
    } else {
      updateDocumentBadgeTitle(unseenMissedCount);
    }
    return () => {
      updateDocumentBadgeTitle(0);
    };
  }, [unseenMissedCount, incomingCall, callState, activeCall, uid]);

  // Wire Service Worker notification action buttons (Accept / Decline / End Call / Tap)
  const acceptRef = useRef(acceptIncomingCall);
  const rejectRef = useRef(rejectIncomingCall);
  const endRef = useRef(endCall);
  useEffect(() => {
    acceptRef.current = acceptIncomingCall;
  }, [acceptIncomingCall]);
  useEffect(() => {
    rejectRef.current = rejectIncomingCall;
  }, [rejectIncomingCall]);
  useEffect(() => {
    endRef.current = endCall;
  }, [endCall]);

  useEffect(() => {
    return subscribeToNotificationActions((payload) => {
      if (payload.kind === 'missed_call') {
        missedNotificationClickRef.current?.();
        return;
      }
      if (payload.action === 'accept') {
        setIncomingMinimized(false);
        void acceptRef.current();
      } else if (payload.action === 'decline') {
        void rejectRef.current();
      } else if (payload.action === 'hangup') {
        void endRef.current();
      } else {
        setMinimized(false);
        setIncomingMinimized(false);
      }
    });
  }, []);

  const dismissMissedAlert = useCallback(() => {
    setLatestMissedAlert(null);
  }, []);

  const markMissedCallsSeen = useCallback(() => {
    if (!uid) return;
    const now = Date.now();
    setLastSeenMissedAt(now);
    lastSeenMissedAtRef.current = now;
    writeMissedSeenAt(uid, now);
    setLatestMissedAlert(null);
  }, [uid]);

  const setMissedNotificationClickHandler = useCallback((handler: (() => void) | null) => {
    missedNotificationClickRef.current = handler;
  }, []);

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
        isIncomingMinimized,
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
        setIncomingMinimized,
        toggleLiveTranscript,
        respondToTranscriptRequest,
        setTranscriptLang,
        setTranslationEnabled,
        setTranslationTarget,
        saveCurrentTranscript,
        clearCallError,
        unseenMissedCalls,
        unseenMissedCount,
        lastSeenMissedAt,
        latestMissedAlert,
        dismissMissedAlert,
        markMissedCallsSeen,
        setMissedNotificationClickHandler,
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
