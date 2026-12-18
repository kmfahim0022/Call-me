import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import { useAuth } from './AuthContext';
import { OperationType, auth, db, handleFirestoreError, storage } from '../services/firebase/config';
import { toneGenerator } from '../services/audio/ToneGenerator';
import { showLocalNotification } from '../services/notifications/NotificationService';
import {
  ChatMessage,
  ChatMessageType,
  Conversation,
  PublicProfile,
  ReplyReference,
  SharedProfilePayload,
} from '../types';
import { buildConversationId, sanitizeText, toMillis } from '../utils/format';

interface QueuedOfflineMessage {
  conversationId: string;
  messageId: string;
  content: string;
  messageType: ChatMessageType;
  replyTo?: ReplyReference;
  forwardedFrom?: string;
  createdAtMs: number;
}

interface ChatContextValue {
  conversations: Conversation[];
  loadingConversations: boolean;
  totalUnreadCount: number;
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  offlineQueue: QueuedOfflineMessage[];
  openOrCreateConversation: (peer: PublicProfile) => Promise<string>;
  sendTextMessage: (
    conversationId: string,
    text: string,
    options?: { messageType?: ChatMessageType; replyTo?: ReplyReference; forwardedFrom?: string }
  ) => Promise<void>;
  sendMediaMessage: (
    conversationId: string,
    file: File,
    onProgress?: (pct: number) => void,
    replyTo?: ReplyReference
  ) => Promise<void>;
  sendVoiceNote: (
    conversationId: string,
    blob: Blob,
    durationSec: number,
    onProgress?: (pct: number) => void,
    replyTo?: ReplyReference
  ) => Promise<void>;
  sendSharedProfile: (
    conversationId: string,
    profile: SharedProfilePayload,
    type: 'contact' | 'profile'
  ) => Promise<void>;
  editMessage: (conversationId: string, messageId: string, newText: string) => Promise<void>;
  deleteMessage: (conversationId: string, messageId: string) => Promise<void>;
  toggleReaction: (conversationId: string, message: ChatMessage, emoji: string) => Promise<void>;
  setTypingStatus: (conversationId: string, isTyping: boolean) => void;
  markConversationRead: (conversationId: string, unreadMessageIds: string[]) => Promise<void>;
  toggleConversationFlag: (
    conversationId: string,
    flag: 'pinned' | 'archived' | 'muted'
  ) => Promise<void>;
  clearChatHistory: (conversationId: string) => Promise<void>;
  deleteConversation: (conversationId: string) => Promise<void>;
}

const OFFLINE_QUEUE_KEY = 'afx_call_offline_chat_queue_v1';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB

const ChatContext = createContext<ChatContextValue | null>(null);

async function compressImageIfNeeded(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.size < 900_000 || file.type === 'image/gif') {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => resolve(blob || file),
        'image/jpeg',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

function detectFileMessageType(file: File): ChatMessageType {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'document';
}

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, authReady, userAccount } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineMessage[]>(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      return raw ? (JSON.parse(raw) as QueuedOfflineMessage[]) : [];
    } catch {
      return [];
    }
  });

  const lastKnownTimestamps = useRef<Map<string, number>>(new Map());
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef<{ convId: string; state: boolean; at: number }>({
    convId: '',
    state: false,
    at: 0,
  });

  // Persist offline queue
  useEffect(() => {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
    } catch {
      // Ignore storage quota errors
    }
  }, [offlineQueue]);

  const userSettingsRef = useRef(userAccount?.settings);
  userSettingsRef.current = userAccount?.settings;
  const hasUserAccount = Boolean(userAccount);

  // Real-time conversations listener (dual scalar equality queries for participantA and participantB)
  useEffect(() => {
    if (!authReady || !uid || !hasUserAccount) {
      setConversations([]);
      return;
    }

    setLoadingConversations(true);
    const docsA = new Map<string, Conversation>();
    const docsB = new Map<string, Conversation>();

    const mergeAndPublish = () => {
      const mergedMap = new Map<string, Conversation>();
      docsA.forEach((conv, id) => mergedMap.set(id, conv));
      docsB.forEach((conv, id) => mergedMap.set(id, conv));
      const list = Array.from(mergedMap.values());

      // Sort: pinned first, then most recent message
      list.sort((a, b) => {
        const aPinned = a.participantA === uid ? a.pinnedByA : a.pinnedByB;
        const bPinned = b.participantA === uid ? b.pinnedByA : b.pinnedByB;
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
        return toMillis(b.lastMessageAt || b.updatedAt) - toMillis(a.lastMessageAt || a.updatedAt);
      });

      const currentSettings = userSettingsRef.current;

      // Trigger chime & notification for newly received messages
      for (const conv of list) {
        const ts = toMillis(conv.lastMessageAt);
        const prevTs = lastKnownTimestamps.current.get(conv.conversationId) || 0;
        if (prevTs > 0 && ts > prevTs && conv.lastMessageSenderId && conv.lastMessageSenderId !== uid) {
          const isMutedConv = conv.participantA === uid ? conv.mutedByA : conv.mutedByB;
          if (
            currentSettings &&
            !isMutedConv &&
            !currentSettings.muteAllNotifications &&
            !currentSettings.dndMode &&
            currentSettings.messageNotifications
          ) {
            if (currentSettings.notificationSound) {
              toneGenerator.playMessageChime();
            }
            const senderMeta = conv.participantMeta?.[conv.lastMessageSenderId];
            showLocalNotification(
              senderMeta?.name || 'New AFX CALL Message',
              conv.lastMessageText || 'Sent a message',
              `msg-${conv.conversationId}`
            );
          }
        }
        if (ts > 0) {
          lastKnownTimestamps.current.set(conv.conversationId, ts);
        }
      }

      setConversations(list);
      setLoadingConversations(false);
    };

    const qA = query(
      collection(db, 'conversations'),
      where('participantA', '==', uid),
      limit(50)
    );
    const qB = query(
      collection(db, 'conversations'),
      where('participantB', '==', uid),
      limit(50)
    );

    const unsubA = onSnapshot(
      qA,
      (snapshot) => {
        docsA.clear();
        snapshot.docs.forEach((d) => docsA.set(d.id, d.data() as Conversation));
        mergeAndPublish();
      },
      (err) => {
        setLoadingConversations(false);
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      }
    );

    const unsubB = onSnapshot(
      qB,
      (snapshot) => {
        docsB.clear();
        snapshot.docs.forEach((d) => docsB.set(d.id, d.data() as Conversation));
        mergeAndPublish();
      },
      (err) => {
        setLoadingConversations(false);
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      }
    );

    return () => {
      unsubA();
      unsubB();
    };
  }, [authReady, uid, hasUserAccount]);

  const totalUnreadCount = useMemo(() => {
    if (!uid) return 0;
    return conversations.reduce((sum, conv) => {
      const isA = conv.participantA === uid;
      const archived = isA ? conv.archivedByA : conv.archivedByB;
      const muted = isA ? conv.mutedByA : conv.mutedByB;
      if (archived || muted) return sum;
      return sum + (isA ? conv.unreadCountA || 0 : conv.unreadCountB || 0);
    }, 0);
  }, [conversations, uid]);

  const openOrCreateConversation = useCallback(
    async (peer: PublicProfile): Promise<string> => {
      if (!uid || !userAccount) throw new Error('Not signed in');
      const convId = buildConversationId(uid, peer.uid);
      const convRef = doc(db, 'conversations', convId);

      const existing = await getDoc(convRef);
      if (!existing.exists()) {
        const [pA, pB] = [uid, peer.uid].sort();
        const newConv: Conversation = {
          conversationId: convId,
          participantA: pA,
          participantB: pB,
          participantIds: [pA, pB],
          participantMeta: {
            [uid]: {
              name: userAccount.displayName.slice(0, 80),
              afxId: userAccount.afxId,
              photo: (userAccount.photoURL || '').slice(0, 1000),
              username: userAccount.username.slice(0, 32),
            },
            [peer.uid]: {
              name: peer.displayName.slice(0, 80),
              afxId: peer.afxId,
              photo: (peer.photoURL || '').slice(0, 1000),
              username: peer.username.slice(0, 32),
            },
          },
          lastMessageText: '',
          lastMessageType: '',
          lastMessageSenderId: '',
          unreadCountA: 0,
          unreadCountB: 0,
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
        };
        try {
          await setDoc(convRef, newConv);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `conversations/${convId}`);
        }
      }

      setActiveConversationId(convId);
      return convId;
    },
    [uid, userAccount]
  );

  const commitMessageToFirestore = useCallback(
    async (
      conversationId: string,
      messageId: string,
      payload: Omit<ChatMessage, 'messageId' | 'senderId' | 'createdAt'>,
      previewText: string
    ) => {
      if (!uid) return;
      const conv = conversations.find((c) => c.conversationId === conversationId);
      const isA = conv ? conv.participantA === uid : conversationId.startsWith(`${uid}_`);

      const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);
      const convRef = doc(db, 'conversations', conversationId);

      const batch = writeBatch(db);
      batch.set(msgRef, {
        ...payload,
        messageId,
        senderId: uid,
        createdAt: serverTimestamp(),
      });

      const convUpdate: Record<string, unknown> = {
        lastMessageText: sanitizeText(previewText, 290),
        lastMessageType: payload.messageType,
        lastMessageSenderId: uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (isA) {
        convUpdate.unreadCountB = increment(1);
        convUpdate.typingA = false;
      } else {
        convUpdate.unreadCountA = increment(1);
        convUpdate.typingB = false;
      }
      batch.update(convRef, convUpdate);

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}/messages/${messageId}`);
      }
    },
    [uid, conversations]
  );

  const sendTextMessage = useCallback(
    async (
      conversationId: string,
      text: string,
      options?: { messageType?: ChatMessageType; replyTo?: ReplyReference; forwardedFrom?: string }
    ) => {
      const clean = sanitizeText(text, 4000);
      if (!clean || !uid) return;

      const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msgType = options?.messageType || 'text';

      if (!navigator.onLine) {
        setOfflineQueue((prev) => [
          ...prev,
          {
            conversationId,
            messageId,
            content: clean,
            messageType: msgType,
            replyTo: options?.replyTo,
            forwardedFrom: options?.forwardedFrom,
            createdAtMs: Date.now(),
          },
        ]);
        return;
      }

      const payload: Omit<ChatMessage, 'messageId' | 'senderId' | 'createdAt'> = {
        messageType: msgType,
        content: clean,
        deliveryStatus: 'sent',
        isEdited: false,
        isDeleted: false,
        ...(options?.replyTo ? { replyTo: options.replyTo } : {}),
        ...(options?.forwardedFrom ? { forwardedFrom: options.forwardedFrom.slice(0, 80) } : {}),
      };

      await commitMessageToFirestore(conversationId, messageId, payload, clean);
    },
    [uid, commitMessageToFirestore]
  );

  // Automatically flush offline queue when connectivity returns
  useEffect(() => {
    const flushQueue = async () => {
      if (!navigator.onLine || !uid || offlineQueue.length === 0) return;
      const items = [...offlineQueue];
      const remaining: QueuedOfflineMessage[] = [];
      for (const item of items) {
        try {
          await commitMessageToFirestore(
            item.conversationId,
            item.messageId,
            {
              messageType: item.messageType,
              content: item.content,
              deliveryStatus: 'sent',
              isEdited: false,
              isDeleted: false,
              ...(item.replyTo ? { replyTo: item.replyTo } : {}),
              ...(item.forwardedFrom ? { forwardedFrom: item.forwardedFrom } : {}),
            },
            item.content
          );
        } catch {
          remaining.push(item);
        }
      }
      setOfflineQueue(remaining);
    };

    window.addEventListener('online', flushQueue);
    if (navigator.onLine && offlineQueue.length > 0) {
      void flushQueue();
    }
    return () => window.removeEventListener('online', flushQueue);
  }, [uid, offlineQueue, commitMessageToFirestore]);

  const uploadToFirebaseStorage = useCallback(
    async (
      conversationId: string,
      messageId: string,
      blob: Blob,
      fileName: string,
      onProgress?: (pct: number) => void
    ): Promise<string> => {
      if (blob.size > MAX_UPLOAD_BYTES) {
        throw new Error('File exceeds the 15MB maximum upload size.');
      }
      const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const fileRef = storageRef(storage, `conversations/${conversationId}/${messageId}_${safeName}`);

      return new Promise((resolve, reject) => {
        const task = uploadBytesResumable(fileRef, blob, {
          contentType: blob.type || 'application/octet-stream',
        });
        task.on(
          'state_changed',
          (snap) => {
            if (onProgress && snap.totalBytes > 0) {
              onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            }
          },
          (error) => {
            const msg = error.message.includes('unauthorized') || error.message.includes('storage/unauthorized')
              ? 'Firebase Storage upload denied. Enable Firebase Storage & security rules in Firebase Console.'
              : `Upload failed: ${error.message}`;
            reject(new Error(msg));
          },
          async () => {
            try {
              const url = await getDownloadURL(task.snapshot.ref);
              resolve(url);
            } catch (err) {
              reject(err);
            }
          }
        );
      });
    },
    []
  );

  const sendMediaMessage = useCallback(
    async (
      conversationId: string,
      file: File,
      onProgress?: (pct: number) => void,
      replyTo?: ReplyReference
    ) => {
      if (!uid) return;
      if (!navigator.onLine) {
        throw new Error('Cannot upload media while offline.');
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error('File exceeds 15MB maximum limit.');
      }

      const msgType = detectFileMessageType(file);
      const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const uploadBlob = await compressImageIfNeeded(file);
      const downloadUrl = await uploadToFirebaseStorage(
        conversationId,
        messageId,
        uploadBlob,
        file.name,
        onProgress
      );

      const preview =
        msgType === 'image'
          ? 'Photo'
          : msgType === 'video'
            ? 'Video'
            : msgType === 'audio'
              ? `Audio: ${file.name}`
              : `Document: ${file.name}`;

      await commitMessageToFirestore(
        conversationId,
        messageId,
        {
          messageType: msgType,
          content: preview,
          mediaUrl: downloadUrl,
          mediaName: file.name.slice(0, 255),
          mediaSize: uploadBlob.size,
          deliveryStatus: 'sent',
          isEdited: false,
          isDeleted: false,
          ...(replyTo ? { replyTo } : {}),
        },
        preview
      );
    },
    [uid, uploadToFirebaseStorage, commitMessageToFirestore]
  );

  const uploadVoiceMemoViaApi = useCallback(
    async (blob: Blob, onProgress?: (pct: number) => void): Promise<string> => {
      onProgress?.(25);
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read recorded voice memo.'));
        reader.readAsDataURL(blob);
      });

      onProgress?.(60);
      const token = await auth.currentUser?.getIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/chat/voice-memo', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: blob.type || 'audio/webm',
        }),
      });

      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Unable to upload voice memo.');
      }
      onProgress?.(100);
      return data.url;
    },
    []
  );

  const sendVoiceNote = useCallback(
    async (
      conversationId: string,
      blob: Blob,
      durationSec: number,
      onProgress?: (pct: number) => void,
      replyTo?: ReplyReference
    ) => {
      if (!uid) return;
      if (!navigator.onLine) {
        throw new Error('Cannot send voice memos while offline.');
      }
      const messageId = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const ext = blob.type.includes('mp4')
        ? 'm4a'
        : blob.type.includes('ogg')
          ? 'ogg'
          : 'webm';

      let downloadUrl = '';
      try {
        downloadUrl = await Promise.race([
          uploadToFirebaseStorage(
            conversationId,
            messageId,
            blob,
            `voice_memo.${ext}`,
            onProgress
          ),
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error('storage-timeout')), 8000)
          ),
        ]);
      } catch {
        // Fallback to authenticated server short-clip storage when Firebase Storage is not enabled
        downloadUrl = await uploadVoiceMemoViaApi(blob, onProgress);
      }

      const safeDur = Math.max(1, Math.round(durationSec));
      const preview = `Voice memo (${safeDur}s)`;
      await commitMessageToFirestore(
        conversationId,
        messageId,
        {
          messageType: 'voice',
          content: preview,
          mediaUrl: downloadUrl,
          mediaName: `voice_memo.${ext}`,
          mediaSize: blob.size,
          mediaDurationSec: safeDur,
          deliveryStatus: 'sent',
          isEdited: false,
          isDeleted: false,
          ...(replyTo ? { replyTo } : {}),
        },
        preview
      );
    },
    [uid, uploadToFirebaseStorage, uploadVoiceMemoViaApi, commitMessageToFirestore]
  );

  const sendSharedProfile = useCallback(
    async (conversationId: string, profile: SharedProfilePayload, type: 'contact' | 'profile') => {
      if (!uid) return;
      const messageId = `prof_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const preview = `Shared ${type === 'contact' ? 'contact' : 'AFX profile'}: ${profile.displayName} (${profile.afxId})`;
      await commitMessageToFirestore(
        conversationId,
        messageId,
        {
          messageType: type,
          content: preview,
          sharedProfile: profile,
          deliveryStatus: 'sent',
          isEdited: false,
          isDeleted: false,
        },
        preview
      );
    },
    [uid, commitMessageToFirestore]
  );

  const editMessage = useCallback(
    async (conversationId: string, messageId: string, newText: string) => {
      const clean = sanitizeText(newText, 4000);
      if (!clean) return;
      try {
        await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
          content: clean,
          isEdited: true,
          editedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
      }
    },
    []
  );

  const deleteMessage = useCallback(async (conversationId: string, messageId: string) => {
    try {
      await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
        content: 'This message was deleted',
        isDeleted: true,
        editedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
    }
  }, []);

  const toggleReaction = useCallback(
    async (conversationId: string, message: ChatMessage, emoji: string) => {
      if (!uid) return;
      const current = { ...(message.reactions || {}) };
      const existingUsers = current[emoji] ? [...current[emoji]] : [];
      const idx = existingUsers.indexOf(uid);
      if (idx >= 0) {
        existingUsers.splice(idx, 1);
      } else {
        existingUsers.push(uid);
      }
      if (existingUsers.length === 0) {
        delete current[emoji];
      } else {
        current[emoji] = existingUsers.slice(0, 2);
      }
      try {
        await updateDoc(doc(db, 'conversations', conversationId, 'messages', message.messageId), {
          reactions: current,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}/messages/${message.messageId}`);
      }
    },
    [uid]
  );

  const setTypingStatus = useCallback(
    (conversationId: string, isTyping: boolean) => {
      if (!uid) return;
      const conv = conversations.find((c) => c.conversationId === conversationId);
      if (!conv) return;
      const now = Date.now();
      const last = lastTypingSentRef.current;

      // Debounce typing indicator writes (>= 1.5s) to stay Firestore quota-efficient
      if (last.convId === conversationId && last.state === isTyping && now - last.at < 2500) {
        return;
      }

      const field = conv.participantA === uid ? 'typingA' : 'typingB';
      lastTypingSentRef.current = { convId: conversationId, state: isTyping, at: now };
      void updateDoc(doc(db, 'conversations', conversationId), {
        [field]: isTyping,
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      if (isTyping) {
        typingTimerRef.current = window.setTimeout(() => {
          lastTypingSentRef.current = { convId: conversationId, state: false, at: Date.now() };
          void updateDoc(doc(db, 'conversations', conversationId), {
            [field]: false,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }, 4000);
      }
    },
    [uid, conversations]
  );

  const markConversationRead = useCallback(
    async (conversationId: string, unreadMessageIds: string[]) => {
      if (!uid || !userAccount) return;
      const conv = conversations.find((c) => c.conversationId === conversationId);
      if (!conv) return;
      const isA = conv.participantA === uid;
      const unreadField = isA ? 'unreadCountA' : 'unreadCountB';
      const currentUnread = isA ? conv.unreadCountA : conv.unreadCountB;

      const batch = writeBatch(db);
      let hasOps = false;

      if (currentUnread > 0) {
        batch.update(doc(db, 'conversations', conversationId), {
          [unreadField]: 0,
          updatedAt: serverTimestamp(),
        });
        hasOps = true;
      }

      // Only emit read receipts if user has Read Receipts enabled in Privacy Settings
      const targetStatus = userAccount.settings.readReceipts ? 'read' : 'delivered';
      for (const msgId of unreadMessageIds.slice(0, 25)) {
        batch.update(doc(db, 'conversations', conversationId, 'messages', msgId), {
          deliveryStatus: targetStatus,
          ...(targetStatus === 'read' ? { readAt: serverTimestamp() } : {}),
        });
        hasOps = true;
      }

      if (hasOps) {
        await batch.commit().catch(() => {});
      }
    },
    [uid, userAccount, conversations]
  );

  const toggleConversationFlag = useCallback(
    async (conversationId: string, flag: 'pinned' | 'archived' | 'muted') => {
      if (!uid) return;
      const conv = conversations.find((c) => c.conversationId === conversationId);
      if (!conv) return;
      const isA = conv.participantA === uid;
      const fieldMap = {
        pinned: isA ? 'pinnedByA' : 'pinnedByB',
        archived: isA ? 'archivedByA' : 'archivedByB',
        muted: isA ? 'mutedByA' : 'mutedByB',
      } as const;
      const field = fieldMap[flag];
      const currentVal = Boolean(conv[field]);

      try {
        await updateDoc(doc(db, 'conversations', conversationId), {
          [field]: !currentVal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}`);
      }
    },
    [uid, conversations]
  );

  const clearChatHistory = useCallback(async (conversationId: string) => {
    const snap = await getDocs(query(collection(db, 'conversations', conversationId, 'messages'), limit(200)));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    batch.update(doc(db, 'conversations', conversationId), {
      lastMessageText: '',
      lastMessageType: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  }, []);

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      await clearChatHistory(conversationId);
      await deleteDoc(doc(db, 'conversations', conversationId));
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
      }
    },
    [clearChatHistory, activeConversationId]
  );

  return (
    <ChatContext.Provider
      value={{
        conversations,
        loadingConversations,
        totalUnreadCount,
        activeConversationId,
        setActiveConversationId,
        offlineQueue,
        openOrCreateConversation,
        sendTextMessage,
        sendMediaMessage,
        sendVoiceNote,
        sendSharedProfile,
        editMessage,
        deleteMessage,
        toggleReaction,
        setTypingStatus,
        markConversationRead,
        toggleConversationFlag,
        clearChatHistory,
        deleteConversation,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used within ChatProvider');
  return ctx;
}
