import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Ban,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  FileText,
  Flag,
  Forward,
  MoreVertical,
  Paperclip,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  DocumentSnapshot,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useChat } from '../contexts/ChatContext';
import { db } from '../services/firebase/config';
import {
  addContact,
  blockUserAccount,
  fetchPublicProfileByUid,
  searchUsersDirectory,
  submitAbuseReport,
} from '../services/firebase/DirectoryService';
import { Avatar } from '../components/Avatar';
import { VoiceNotePlayer, VoiceNoteRecorder } from '../components/VoiceNoteControls';
import { ChatMessage, Conversation, PublicProfile, ReplyReference } from '../types';
import {
  formatClockTime,
  formatDuration,
  formatFileSize,
  formatRelativeTime,
  toMillis,
} from '../utils/format';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '👏', '🎉', '✅', '👋', '🤝'];
const REACTION_BAR = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const WALLPAPER_CLASS: Record<string, string> = {
  obsidian: 'bg-[#F8F8FA] dark:bg-[#09090C]',
  carbon: 'bg-zinc-100 dark:bg-[#0D0D11]',
  slate: 'bg-slate-100 dark:bg-[#0B0E14]',
  'crimson-subtle': 'bg-red-50/40 dark:bg-[#10090B]',
};

const TEXT_SIZE_CLASS: Record<string, string> = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base',
};

export const ChatsScreen: React.FC = () => {
  const { firebaseUser, userAccount } = useAuth();
  const { startCall } = useCall();
  const {
    conversations,
    loadingConversations,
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
  } = useChat();

  const uid = firebaseUser?.uid || '';
  const settings = userAccount?.settings;

  const [listFilter, setListFilter] = useState<'all' | 'unread' | 'archived'>('all');
  const [listSearch, setListSearch] = useState('');
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatQuery, setNewChatQuery] = useState('');
  const [newChatResults, setNewChatResults] = useState<PublicProfile[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);

  // Active conversation messages & state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [lastVisibleDoc, setLastVisibleDoc] = useState<DocumentSnapshot | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [peerProfile, setPeerProfile] = useState<PublicProfile | null>(null);

  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<ReplyReference | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showMsgSearch, setShowMsgSearch] = useState(false);
  const [msgSearchTerm, setMsgSearchTerm] = useState('');
  const [showConvMenu, setShowConvMenu] = useState(false);
  const [activeMsgActionId, setActiveMsgActionId] = useState<string | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [voiceRecorderActive, setVoiceRecorderActive] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConv = useMemo(
    () => conversations.find((c) => c.conversationId === activeConversationId) || null,
    [conversations, activeConversationId]
  );

  const getPeerInfo = (conv: Conversation) => {
    const peerUid = conv.participantA === uid ? conv.participantB : conv.participantA;
    const meta = conv.participantMeta?.[peerUid];
    return {
      peerUid,
      name: meta?.name || 'AFX User',
      afxId: meta?.afxId || 'AFX-000000',
      photo: meta?.photo || '',
      username: meta?.username || '',
    };
  };

  // Filtered conversation list
  const filteredConversations = useMemo(() => {
    return conversations.filter((conv) => {
      const isA = conv.participantA === uid;
      const archived = isA ? conv.archivedByA : conv.archivedByB;
      const unread = isA ? conv.unreadCountA : conv.unreadCountB;
      if (listFilter === 'archived' && !archived) return false;
      if (listFilter !== 'archived' && archived) return false;
      if (listFilter === 'unread' && unread === 0) return false;
      if (listSearch.trim()) {
        const peer = getPeerInfo(conv);
        const q = listSearch.toLowerCase();
        return (
          peer.name.toLowerCase().includes(q) ||
          peer.afxId.toLowerCase().includes(q) ||
          (conv.lastMessageText || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [conversations, uid, listFilter, listSearch]);

  // Fetch live peer public profile when active conversation changes
  useEffect(() => {
    if (!activeConv || !uid) {
      setPeerProfile(null);
      return;
    }
    const peerUid = activeConv.participantA === uid ? activeConv.participantB : activeConv.participantA;
    const unsubscribe = onSnapshot(
      doc(db, 'publicProfiles', peerUid),
      (snap) => {
        if (snap.exists()) {
          setPeerProfile(snap.data() as PublicProfile);
        }
      },
      () => {}
    );
    return unsubscribe;
  }, [activeConv?.conversationId, uid]);

  // Real-time messages listener for active conversation (paginated latest 40)
  useEffect(() => {
    if (!activeConversationId || !uid) {
      setMessages([]);
      setOlderMessages([]);
      setLastVisibleDoc(null);
      setHasMoreOlder(false);
      return;
    }

    setOlderMessages([]);
    const q = query(
      collection(db, 'conversations', activeConversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => d.data() as ChatMessage).reverse();
        setMessages(docs);
        setLastVisibleDoc(snap.docs[snap.docs.length - 1] || null);
        setHasMoreOlder(snap.docs.length === 40);

        // Mark incoming unread messages as read/delivered
        const unreadIds = docs
          .filter((m) => m.senderId !== uid && m.deliveryStatus !== 'read')
          .map((m) => m.messageId);
        if (unreadIds.length > 0 || (activeConv && (activeConv.participantA === uid ? activeConv.unreadCountA : activeConv.unreadCountB) > 0)) {
          void markConversationRead(activeConversationId, unreadIds);
        }
      },
      (err) => {
        console.error('Messages listener error:', err);
      }
    );

    return unsubscribe;
  }, [activeConversationId, uid]);

  const loadOlderMessages = async () => {
    if (!activeConversationId || !lastVisibleDoc || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const q = query(
        collection(db, 'conversations', activeConversationId, 'messages'),
        orderBy('createdAt', 'desc'),
        startAfter(lastVisibleDoc),
        limit(30)
      );
      const snap = await getDocs(q);
      const batch = snap.docs.map((d) => d.data() as ChatMessage).reverse();
      setOlderMessages((prev) => [...batch, ...prev]);
      setLastVisibleDoc(snap.docs[snap.docs.length - 1] || null);
      setHasMoreOlder(snap.docs.length === 30);
    } finally {
      setLoadingOlder(false);
    }
  };

  // Combine older + live + offline pending messages cleanly (idempotent by messageId)
  const combinedMessages = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of olderMessages) map.set(m.messageId, m);
    for (const m of messages) map.set(m.messageId, m);
    if (activeConversationId) {
      for (const q of offlineQueue) {
        if (q.conversationId === activeConversationId && !map.has(q.messageId)) {
          map.set(q.messageId, {
            messageId: q.messageId,
            senderId: uid,
            messageType: q.messageType,
            content: q.content,
            replyTo: q.replyTo,
            deliveryStatus: 'sent',
            isEdited: false,
            isDeleted: false,
            createdAt: q.createdAtMs,
            pendingOffline: true,
          });
        }
      }
    }
    const all = Array.from(map.values()).sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
    if (!msgSearchTerm.trim()) return all;
    const term = msgSearchTerm.toLowerCase();
    return all.filter((m) => (m.content || '').toLowerCase().includes(term));
  }, [olderMessages, messages, offlineQueue, activeConversationId, uid, msgSearchTerm]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [combinedMessages.length, activeConversationId]);

  const handleSearchNewUsers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChatQuery.trim() || !uid) return;
    setSearchingUsers(true);
    try {
      const found = await searchUsersDirectory(newChatQuery, uid);
      setNewChatResults(found);
    } finally {
      setSearchingUsers(false);
    }
  };

  const handleStartNewChat = async (target: PublicProfile) => {
    await openOrCreateConversation(target);
    setShowNewChatModal(false);
    setNewChatQuery('');
    setNewChatResults([]);
  };

  const handleSendComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversationId || !composerText.trim()) return;
    setChatError(null);
    const text = composerText;
    setComposerText('');
    setShowEmojiPicker(false);

    try {
      if (editingMsg) {
        await editMessage(activeConversationId, editingMsg.messageId, text);
        setEditingMsg(null);
      } else {
        await sendTextMessage(activeConversationId, text, {
          replyTo: replyTo || undefined,
        });
        setReplyTo(null);
      }
      setTypingStatus(activeConversationId, false);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message.');
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeConversationId) return;
    setChatError(null);
    setUploadPct(0);
    try {
      await sendMediaMessage(
        activeConversationId,
        file,
        (pct) => setUploadPct(pct),
        replyTo || undefined
      );
      setReplyTo(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      setUploadPct(null);
    }
  };

  const handleCallPeer = async () => {
    if (!activeConv) return;
    const info = getPeerInfo(activeConv);
    const profile = peerProfile || (await fetchPublicProfileByUid(info.peerUid));
    if (profile) {
      void startCall(profile);
    } else {
      setChatError('Unable to load user profile for calling.');
    }
  };

  const peerIsTyping = Boolean(
    activeConv && (activeConv.participantA === uid ? activeConv.typingB : activeConv.typingA)
  );
  const isPinned = Boolean(
    activeConv && (activeConv.participantA === uid ? activeConv.pinnedByA : activeConv.pinnedByB)
  );
  const isArchived = Boolean(
    activeConv && (activeConv.participantA === uid ? activeConv.archivedByA : activeConv.archivedByB)
  );
  const isMuted = Boolean(
    activeConv && (activeConv.participantA === uid ? activeConv.mutedByA : activeConv.mutedByB)
  );

  return (
    <div className="h-[calc(100vh-7.5rem)] md:h-[calc(100vh-2rem)] flex rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#0E0E12] overflow-hidden">
      {/* LEFT PANE: CONVERSATIONS LIST */}
      <div
        className={`w-full md:w-80 lg:w-96 flex flex-col border-r border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111115] ${
          activeConversationId ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-zinc-200 dark:border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-lg font-bold text-zinc-900 dark:text-white">Chats</h1>
            <button
              onClick={() => setShowNewChatModal(true)}
              className="min-h-[40px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>New Chat</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder="Search chats or AFX ID..."
              className="w-full min-h-[40px] rounded-xl bg-zinc-100 dark:bg-[#191920] border border-transparent focus:border-red-500/50 focus:outline-none pl-9 pr-3 text-xs text-zinc-900 dark:text-white placeholder:text-zinc-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#18181E]">
            {(['all', 'unread', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setListFilter(tab)}
                className={`py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                  listFilter === tab
                    ? 'bg-white dark:bg-[#25252E] text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/5">
          {loadingConversations ? (
            <div className="p-8 text-center text-xs text-zinc-500">Loading conversations...</div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                {listFilter === 'archived' ? 'No archived chats' : 'No conversations yet'}
              </p>
              <p className="text-xs text-zinc-500">
                Start a private chat by searching an AFX ID (e.g. AFX-829451) or username.
              </p>
              <button
                onClick={() => setShowNewChatModal(true)}
                className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-medium"
              >
                Start Conversation
              </button>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const peer = getPeerInfo(conv);
              const isA = conv.participantA === uid;
              const unread = isA ? conv.unreadCountA : conv.unreadCountB;
              const pinned = isA ? conv.pinnedByA : conv.pinnedByB;
              const muted = isA ? conv.mutedByA : conv.mutedByB;
              const typing = isA ? conv.typingB : conv.typingA;
              const selected = conv.conversationId === activeConversationId;

              return (
                <button
                  key={conv.conversationId}
                  onClick={() => {
                    setActiveConversationId(conv.conversationId);
                    setShowConvMenu(false);
                  }}
                  className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors ${
                    selected
                      ? 'bg-red-600/10 dark:bg-red-600/15'
                      : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <Avatar src={peer.photo} name={peer.name} size="md" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{peer.name}</span>
                        {pinned && <Pin className="w-3 h-3 text-zinc-400 shrink-0" />}
                        {muted && <BellOff className="w-3 h-3 text-zinc-400 shrink-0" />}
                      </p>
                      <span className="text-[11px] font-mono text-zinc-500 shrink-0 tabular-nums">
                        {formatRelativeTime(conv.lastMessageAt || conv.updatedAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {typing ? (
                          <span className="text-red-500 font-medium">typing...</span>
                        ) : (
                          conv.lastMessageText || `Start chatting · ${peer.afxId}`
                        )}
                      </p>
                      {unread > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 tabular-nums">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANE: ACTIVE CONVERSATION */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          activeConversationId ? 'flex' : 'hidden md:flex'
        }`}
      >
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-4">
            <img
              src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
              alt="AFX CALL"
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-2xl object-cover border border-white/10 opacity-90"
            />
            <div className="space-y-1 max-w-sm">
              <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                Private Real-Time Messaging
              </h2>
              <p className="text-xs text-zinc-500 leading-relaxed">
                Select a conversation or start a new chat by AFX ID. Send instant messages, voice notes, images, files, and launch HD voice calls directly from any thread.
              </p>
            </div>
            <button
              onClick={() => setShowNewChatModal(true)}
              className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
            >
              Start a New Chat
            </button>
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111115] flex items-center justify-between gap-3 relative shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => setActiveConversationId(null)}
                  className="md:hidden min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center rounded-xl hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-600 dark:text-zinc-300"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar
                  src={peerProfile?.photoURL || getPeerInfo(activeConv).photo}
                  name={peerProfile?.displayName || getPeerInfo(activeConv).name}
                  size="sm"
                  status={peerProfile?.status}
                />
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white truncate">
                    {peerProfile?.displayName || getPeerInfo(activeConv).name}
                  </h2>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {peerIsTyping ? (
                      <span className="text-red-500 font-medium">typing...</span>
                    ) : peerProfile?.status === 'online' ? (
                      <span className="text-emerald-500">Online · {peerProfile.afxId}</span>
                    ) : peerProfile?.status === 'busy' ? (
                      <span className="text-amber-500">On a call · {peerProfile.afxId}</span>
                    ) : peerProfile?.showLastSeen && peerProfile?.lastSeen ? (
                      <span>Last seen {formatRelativeTime(peerProfile.lastSeen)} · {peerProfile.afxId}</span>
                    ) : (
                      <span className="font-mono">{getPeerInfo(activeConv).afxId}</span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => void handleCallPeer()}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-red-600/10 hover:bg-red-600 text-red-500 hover:text-white transition-colors"
                  title="Start HD Voice Call"
                  aria-label="Start Voice Call"
                >
                  <Phone className="w-4 h-4" />
                </button>
                <button
                  onClick={() => {
                    setShowMsgSearch((s) => !s);
                    setMsgSearchTerm('');
                  }}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-600 dark:text-zinc-300"
                  title="Search messages"
                  aria-label="Search messages"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setShowConvMenu((s) => !s)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-600 dark:text-zinc-300"
                  aria-label="Conversation options"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </div>

              {/* Conversation Options Menu */}
              {showConvMenu && (
                <div className="absolute right-4 top-14 z-30 w-56 rounded-2xl bg-white dark:bg-[#191920] border border-zinc-200 dark:border-white/10 shadow-xl py-1.5 text-xs">
                  <button
                    onClick={() => {
                      void toggleConversationFlag(activeConv.conversationId, 'pinned');
                      setShowConvMenu(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-zinc-800 dark:text-zinc-200"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>{isPinned ? 'Unpin conversation' : 'Pin conversation'}</span>
                  </button>
                  <button
                    onClick={() => {
                      void toggleConversationFlag(activeConv.conversationId, 'muted');
                      setShowConvMenu(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-zinc-800 dark:text-zinc-200"
                  >
                    <BellOff className="w-3.5 h-3.5" />
                    <span>{isMuted ? 'Unmute notifications' : 'Mute notifications'}</span>
                  </button>
                  <button
                    onClick={() => {
                      void toggleConversationFlag(activeConv.conversationId, 'archived');
                      setShowConvMenu(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-zinc-800 dark:text-zinc-200"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>{isArchived ? 'Unarchive chat' : 'Archive chat'}</span>
                  </button>
                  {userAccount && (
                    <button
                      onClick={async () => {
                        await sendSharedProfile(
                          activeConv.conversationId,
                          {
                            uid: userAccount.uid,
                            afxId: userAccount.afxId,
                            displayName: userAccount.displayName,
                            username: userAccount.username,
                            photoURL: userAccount.photoURL,
                          },
                          'profile'
                        );
                        setShowConvMenu(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-zinc-800 dark:text-zinc-200"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Share my AFX profile card</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-zinc-200 dark:border-white/10" />
                  <button
                    onClick={async () => {
                      await clearChatHistory(activeConv.conversationId);
                      setShowConvMenu(false);
                      setChatNotice('Chat history cleared.');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-amber-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear chat history</span>
                  </button>
                  <button
                    onClick={async () => {
                      await deleteConversation(activeConv.conversationId);
                      setShowConvMenu(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete conversation</span>
                  </button>
                  <button
                    onClick={async () => {
                      const peer = getPeerInfo(activeConv);
                      await blockUserAccount(uid, {
                        uid: peer.peerUid,
                        afxId: peer.afxId,
                        displayName: peer.name,
                      });
                      setShowConvMenu(false);
                      setChatNotice(`Blocked ${peer.name}.`);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-red-500"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Block user</span>
                  </button>
                  <button
                    onClick={async () => {
                      const peer = getPeerInfo(activeConv);
                      await submitAbuseReport(uid, peer.peerUid, peer.afxId, 'spam', 'Reported from chat conversation');
                      setShowConvMenu(false);
                      setChatNotice('Report submitted to AFX Tech moderation.');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-red-400"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report abuse</span>
                  </button>
                </div>
              )}
            </div>

            {/* In-chat Search Bar */}
            {showMsgSearch && (
              <div className="px-4 py-2 border-b border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-[#141419] flex items-center gap-2">
                <Search className="w-4 h-4 text-zinc-400" />
                <input
                  type="text"
                  autoFocus
                  value={msgSearchTerm}
                  onChange={(e) => setMsgSearchTerm(e.target.value)}
                  placeholder="Filter messages in this conversation..."
                  className="flex-1 bg-transparent text-xs text-zinc-900 dark:text-white focus:outline-none"
                />
                <button onClick={() => { setShowMsgSearch(false); setMsgSearchTerm(''); }} className="text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Notices / Errors */}
            {chatError && (
              <div className="px-4 py-2 bg-red-600/15 border-b border-red-500/30 text-xs text-red-400 flex items-center justify-between">
                <span>{chatError}</span>
                <button onClick={() => setChatError(null)}><X className="w-3.5 h-3.5" /></button>
              </div>
            )}
            {chatNotice && (
              <div className="px-4 py-2 bg-emerald-600/15 border-b border-emerald-500/30 text-xs text-emerald-400 flex items-center justify-between">
                <span>{chatNotice}</span>
                <button onClick={() => setChatNotice(null)}><X className="w-3.5 h-3.5" /></button>
              </div>
            )}

            {/* Messages Timeline */}
            <div
              className={`flex-1 overflow-y-auto px-4 py-4 space-y-3 ${
                WALLPAPER_CLASS[settings?.chatWallpaper || 'obsidian']
              }`}
              onClick={() => {
                setShowConvMenu(false);
                setActiveMsgActionId(null);
              }}
            >
              {hasMoreOlder && (
                <div className="text-center pb-2">
                  <button
                    onClick={() => void loadOlderMessages()}
                    disabled={loadingOlder}
                    className="px-3.5 py-1.5 rounded-lg bg-zinc-200 dark:bg-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300 dark:hover:bg-white/15"
                  >
                    {loadingOlder ? 'Loading...' : 'Load older messages'}
                  </button>
                </div>
              )}

              {combinedMessages.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  No messages yet. Say hello or start an encrypted voice call.
                </div>
              ) : (
                combinedMessages.map((msg) => {
                  const isMine = msg.senderId === uid;
                  const textCls = TEXT_SIZE_CLASS[settings?.chatTextSize || 'md'];

                  // Call Event Timeline Entry
                  if (msg.messageType === 'call_event' && msg.callEvent) {
                    const missed = msg.callEvent.status === 'missed' || msg.callEvent.status === 'rejected';
                    return (
                      <div key={msg.messageId} className="flex justify-center py-1">
                        <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-zinc-200/80 dark:bg-[#17171D] border border-zinc-300/60 dark:border-white/10 text-xs">
                          {missed ? (
                            <PhoneMissed className="w-4 h-4 text-red-500 shrink-0" />
                          ) : isMine ? (
                            <PhoneOutgoing className="w-4 h-4 text-emerald-500 shrink-0" />
                          ) : (
                            <PhoneIncoming className="w-4 h-4 text-emerald-500 shrink-0" />
                          )}
                          <div>
                            <p className="font-medium text-zinc-800 dark:text-zinc-200">
                              {missed
                                ? msg.callEvent.status === 'rejected'
                                  ? 'Declined voice call'
                                  : 'Missed voice call'
                                : `${isMine ? 'Outgoing' : 'Incoming'} voice call`}
                            </p>
                            <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                              {msg.callEvent.durationSec > 0
                                ? `Duration ${formatDuration(msg.callEvent.durationSec)}`
                                : msg.callEvent.status}
                              {' · '}
                              {formatClockTime(msg.createdAt)}
                            </p>
                          </div>
                          <button
                            onClick={() => void handleCallPeer()}
                            className="px-2.5 py-1 rounded-lg bg-red-600/15 text-red-500 hover:bg-red-600 hover:text-white text-[11px] font-medium transition-colors"
                          >
                            Call back
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.messageId}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} group`}
                    >
                      <div className={`relative max-w-[82%] sm:max-w-[70%]`}>
                        {/* Message Bubble */}
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMsgActionId(activeMsgActionId === msg.messageId ? null : msg.messageId);
                          }}
                          className={`rounded-2xl px-3.5 py-2.5 cursor-pointer transition-colors ${
                            isMine
                              ? 'bg-red-600 text-white rounded-br-sm'
                              : 'bg-white dark:bg-[#18181F] text-zinc-900 dark:text-zinc-100 border border-zinc-200 dark:border-white/10 rounded-bl-sm'
                          }`}
                        >
                          {msg.forwardedFrom && (
                            <p className="text-[10px] opacity-75 italic mb-1 flex items-center gap-1">
                              <Forward className="w-3 h-3" /> Forwarded from {msg.forwardedFrom}
                            </p>
                          )}

                          {msg.replyTo && (
                            <div
                              className={`mb-2 px-2.5 py-1.5 rounded-lg text-xs border ${
                                isMine
                                  ? 'bg-black/20 border-white/20 text-white/90'
                                  : 'bg-zinc-100 dark:bg-black/30 border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              <p className="font-semibold text-[11px]">{msg.replyTo.senderName}</p>
                              <p className="truncate opacity-80">{msg.replyTo.snippet}</p>
                            </div>
                          )}

                          {msg.isDeleted ? (
                            <p className="text-xs italic opacity-70">This message was deleted</p>
                          ) : msg.messageType === 'image' && msg.mediaUrl ? (
                            <div className="space-y-1.5">
                              <img
                                src={msg.mediaUrl}
                                alt={msg.mediaName || 'Shared image'}
                                loading="lazy"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightboxImage(msg.mediaUrl || null);
                                }}
                                className="max-h-64 rounded-xl object-cover cursor-zoom-in"
                              />
                              {msg.mediaName && (
                                <p className="text-[11px] opacity-75 truncate">{msg.mediaName}</p>
                              )}
                            </div>
                          ) : msg.messageType === 'video' && msg.mediaUrl ? (
                            <video
                              src={msg.mediaUrl}
                              controls
                              preload="metadata"
                              className="max-h-64 rounded-xl w-full bg-black"
                            />
                          ) : msg.messageType === 'voice' && msg.mediaUrl ? (
                            <VoiceNotePlayer
                              url={msg.mediaUrl}
                              durationSec={msg.mediaDurationSec}
                              isMine={isMine}
                              fileName={msg.mediaName}
                            />
                          ) : msg.messageType === 'audio' && msg.mediaUrl ? (
                            <audio src={msg.mediaUrl} controls className="max-w-[260px]" />
                          ) : msg.messageType === 'document' && msg.mediaUrl ? (
                            <a
                              href={msg.mediaUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-3 p-2 rounded-xl bg-black/15 hover:bg-black/25 transition-colors"
                            >
                              <FileText className="w-6 h-6 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-medium truncate">{msg.mediaName || 'Document'}</p>
                                {msg.mediaSize && (
                                  <p className="text-[10px] opacity-75 font-mono">
                                    {formatFileSize(msg.mediaSize)}
                                  </p>
                                )}
                              </div>
                            </a>
                          ) : (msg.messageType === 'profile' || msg.messageType === 'contact') &&
                            msg.sharedProfile ? (
                            <div className="p-2.5 rounded-xl bg-black/15 space-y-2.5 min-w-[210px]">
                              <div className="flex items-center gap-2.5">
                                <Avatar
                                  src={msg.sharedProfile.photoURL}
                                  name={msg.sharedProfile.displayName}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold truncate">
                                    {msg.sharedProfile.displayName}
                                  </p>
                                  <p className="text-[11px] font-mono opacity-80">
                                    {msg.sharedProfile.afxId}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    const p = await fetchPublicProfileByUid(msg.sharedProfile!.uid);
                                    if (p) {
                                      await addContact(uid, p);
                                      setChatNotice(`Added ${p.displayName} to contacts.`);
                                    }
                                  }}
                                  className="flex-1 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-medium"
                                >
                                  Save Contact
                                </button>
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    const p = await fetchPublicProfileByUid(msg.sharedProfile!.uid);
                                    if (p) void startCall(p);
                                  }}
                                  className="flex-1 py-1.5 rounded-lg bg-white text-zinc-900 text-[11px] font-semibold"
                                >
                                  Call
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className={`${textCls} whitespace-pre-wrap break-words leading-relaxed`}>
                              {msg.content}
                            </p>
                          )}

                          {/* Timestamp + Delivery / Read Receipt */}
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] font-mono tabular-nums ${
                              isMine ? 'text-white/75' : 'text-zinc-500'
                            }`}
                          >
                            {msg.isEdited && !msg.isDeleted && <span>edited ·</span>}
                            <span>{formatClockTime(msg.createdAt)}</span>
                            {isMine && (
                              msg.pendingOffline ? (
                                <Clock className="w-3 h-3" />
                              ) : msg.deliveryStatus === 'read' ? (
                                <CheckCheck className="w-3.5 h-3.5 text-sky-200" />
                              ) : msg.deliveryStatus === 'delivered' ? (
                                <CheckCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )
                            )}
                          </div>
                        </div>

                        {/* Message Reactions */}
                        {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                          <div className={`flex flex-wrap gap-1 mt-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                            {Object.entries(msg.reactions).map(([emoji, users]) => (
                              <button
                                key={emoji}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void toggleReaction(activeConv.conversationId, msg, emoji);
                                }}
                                className="px-1.5 py-0.5 rounded-lg bg-zinc-200 dark:bg-[#1E1E26] border border-zinc-300 dark:border-white/10 text-xs inline-flex items-center gap-1"
                              >
                                <span>{emoji}</span>
                                <span className="text-[10px] font-mono text-zinc-500">{users.length}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Interactive Action Popover on Click */}
                        {activeMsgActionId === msg.messageId && !msg.isDeleted && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`mt-1.5 p-1.5 rounded-xl bg-white dark:bg-[#1C1C24] border border-zinc-200 dark:border-white/10 shadow-xl space-y-1.5 z-20 ${
                              isMine ? 'ml-auto' : 'mr-auto'
                            }`}
                          >
                            <div className="flex items-center gap-1 px-1">
                              {REACTION_BAR.map((emoji) => (
                                <button
                                  key={emoji}
                                  onClick={() => {
                                    void toggleReaction(activeConv.conversationId, msg, emoji);
                                    setActiveMsgActionId(null);
                                  }}
                                  className="w-7 h-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 text-sm flex items-center justify-center"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 border-t border-zinc-200 dark:border-white/10 pt-1 text-[11px]">
                              <button
                                onClick={() => {
                                  setReplyTo({
                                    messageId: msg.messageId,
                                    senderId: msg.senderId,
                                    senderName: isMine ? 'You' : getPeerInfo(activeConv).name,
                                    snippet: msg.content.slice(0, 120),
                                  });
                                  setActiveMsgActionId(null);
                                }}
                                className="px-2 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-200"
                              >
                                <Reply className="w-3 h-3" /> Reply
                              </button>
                              <button
                                onClick={() => {
                                  void navigator.clipboard.writeText(msg.content);
                                  setChatNotice('Copied message text.');
                                  setActiveMsgActionId(null);
                                }}
                                className="px-2 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-200"
                              >
                                <Copy className="w-3 h-3" /> Copy
                              </button>
                              <button
                                onClick={() => {
                                  setForwardingMsg(msg);
                                  setActiveMsgActionId(null);
                                }}
                                className="px-2 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-200"
                              >
                                <Forward className="w-3 h-3" /> Forward
                              </button>
                              {isMine && msg.messageType === 'text' && (
                                <button
                                  onClick={() => {
                                    setEditingMsg(msg);
                                    setComposerText(msg.content);
                                    setActiveMsgActionId(null);
                                  }}
                                  className="px-2 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-200"
                                >
                                  <Edit3 className="w-3 h-3" /> Edit
                                </button>
                              )}
                              {isMine && (
                                <button
                                  onClick={() => {
                                    void deleteMessage(activeConv.conversationId, msg.messageId);
                                    setActiveMsgActionId(null);
                                  }}
                                  className="px-2 py-1 rounded-lg hover:bg-red-600/15 inline-flex items-center gap-1 text-red-500"
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Upload Progress Bar */}
            {uploadPct !== null && (
              <div className="px-4 py-2 bg-[#141418] border-t border-white/10 flex items-center gap-3 text-xs text-zinc-300">
                <span className="shrink-0">Uploading media...</span>
                <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full bg-red-600 transition-all" style={{ width: `${uploadPct}%` }} />
                </div>
                <span className="font-mono tabular-nums">{uploadPct}%</span>
              </div>
            )}

            {/* Reply or Edit Preview Strip */}
            {(replyTo || editingMsg) && (
              <div className="px-4 py-2 border-t border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-[#141419] flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-red-500">
                    {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
                  </p>
                  <p className="text-zinc-500 truncate">
                    {editingMsg ? editingMsg.content : replyTo?.snippet}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    if (editingMsg) setComposerText('');
                  }}
                  className="p-1 text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Emoji Picker Strip */}
            {showEmojiPicker && (
              <div className="px-4 py-2 border-t border-zinc-200 dark:border-white/10 bg-white dark:bg-[#141419] flex flex-wrap gap-1.5">
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => setComposerText((prev) => `${prev}${emoji}`)}
                    className="w-9 h-9 rounded-lg hover:bg-zinc-100 dark:hover:bg-white/10 text-lg flex items-center justify-center"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {/* Message Composer */}
            <form
              onSubmit={handleSendComposer}
              className="px-3 py-2.5 border-t border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111115] flex items-center gap-1.5 shrink-0"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt,.zip"
                onChange={handleFileSelected}
                className="hidden"
              />

              {!voiceRecorderActive && (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5 shrink-0"
                    title="Attach image, video, audio, or document"
                    aria-label="Attach file"
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((s) => !s)}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5 shrink-0"
                    title="Emoji picker"
                    aria-label="Toggle emoji picker"
                  >
                    <Smile className="w-5 h-5" />
                  </button>

                  <input
                    type="text"
                    maxLength={4000}
                    value={composerText}
                    onChange={(e) => {
                      setComposerText(e.target.value);
                      if (activeConversationId) {
                        setTypingStatus(activeConversationId, e.target.value.trim().length > 0);
                      }
                    }}
                    placeholder="Type a message..."
                    className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-zinc-100 dark:bg-[#1A1A22] px-3.5 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-red-500/60"
                  />
                </>
              )}

              {composerText.trim() && !voiceRecorderActive ? (
                <button
                  type="submit"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-red-600 hover:bg-red-700 text-white transition-colors shrink-0"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              ) : (
                <VoiceNoteRecorder
                  onActiveChange={(active) => {
                    setVoiceRecorderActive(active);
                    if (active) setShowEmojiPicker(false);
                  }}
                  onSend={async (blob, dur) => {
                    if (!activeConversationId) return;
                    setChatError(null);
                    setUploadPct(0);
                    try {
                      await sendVoiceNote(
                        activeConversationId,
                        blob,
                        dur,
                        (pct) => setUploadPct(pct),
                        replyTo || undefined
                      );
                      setReplyTo(null);
                    } finally {
                      setUploadPct(null);
                    }
                  }}
                  onError={(msg) => setChatError(msg)}
                />
              )}
            </form>
          </>
        )}
      </div>

      {/* NEW CHAT BY AFX ID MODAL */}
      {showNewChatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141418] border border-zinc-200 dark:border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-white">
                Start New Conversation
              </h3>
              <button
                onClick={() => setShowNewChatModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSearchNewUsers} className="flex gap-2">
              <input
                type="text"
                value={newChatQuery}
                onChange={(e) => setNewChatQuery(e.target.value)}
                placeholder="Enter AFX ID (AFX-829451) or username"
                className="flex-1 min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#1C1C24] px-3 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
              />
              <button
                type="submit"
                disabled={searchingUsers}
                className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                {searchingUsers ? '...' : 'Find'}
              </button>
            </form>

            <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/5">
              {newChatResults.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  Search any registered AFX CALL user to start messaging.
                </p>
              ) : (
                newChatResults.map((user) => (
                  <button
                    key={user.uid}
                    onClick={() => void handleStartNewChat(user)}
                    className="w-full py-3 flex items-center justify-between gap-3 hover:bg-zinc-50 dark:hover:bg-white/5 px-2 rounded-xl text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={user.photoURL} name={user.displayName} size="sm" status={user.status} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                          {user.displayName}
                        </p>
                        <p className="text-xs font-mono text-zinc-500">
                          {user.afxId} · @{user.username}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-red-500 shrink-0">Message</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* FORWARD MESSAGE MODAL */}
      {forwardingMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141418] border border-zinc-200 dark:border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-white">
                Forward Message
              </h3>
              <button onClick={() => setForwardingMsg(null)} className="text-zinc-500 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/5">
              {conversations.map((conv) => {
                const peer = getPeerInfo(conv);
                return (
                  <button
                    key={conv.conversationId}
                    onClick={async () => {
                      await sendTextMessage(conv.conversationId, forwardingMsg.content, {
                        forwardedFrom: userAccount?.displayName || 'AFX User',
                      });
                      setForwardingMsg(null);
                      setChatNotice(`Forwarded to ${peer.name}.`);
                    }}
                    className="w-full py-2.5 px-2 flex items-center gap-3 hover:bg-zinc-50 dark:hover:bg-white/5 rounded-xl text-left"
                  >
                    <Avatar src={peer.photo} name={peer.name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-900 dark:text-white truncate">{peer.name}</p>
                      <p className="text-xs font-mono text-zinc-500">{peer.afxId}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* IMAGE LIGHTBOX */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={lightboxImage}
            alt="Full preview"
            className="max-h-[88vh] max-w-[92vw] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
};
