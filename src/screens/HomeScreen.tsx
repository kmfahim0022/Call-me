import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  Star,
  UserPlus,
  Users,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useChat } from '../contexts/ChatContext';
import { db } from '../services/firebase/config';
import {
  addContact,
  fetchDiscoverableOnlineUsers,
  fetchPublicProfileByUid,
  searchUsersDirectory,
} from '../services/firebase/DirectoryService';
import { Avatar } from '../components/Avatar';
import { CallRecord, Contact, PresenceStatus, PublicProfile, TabId } from '../types';
import { formatDuration, formatRelativeTime } from '../utils/format';

interface HomeScreenProps {
  onNavigate: (tab: TabId) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({ onNavigate }) => {
  const { firebaseUser, userAccount, publicProfile, updatePresence } = useAuth();
  const { startCall } = useCall();
  const { openOrCreateConversation } = useChat();

  const uid = firebaseUser?.uid || '';

  const [quickQuery, setQuickQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PublicProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchTouched, setSearchTouched] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const [favorites, setFavorites] = useState<Contact[]>([]);
  const [recentCalls, setRecentCalls] = useState<CallRecord[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<PublicProfile[]>([]);
  const [loadingOnline, setLoadingOnline] = useState(true);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Favorite contacts listener
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'users', uid, 'contacts'), limit(40));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Contact)
          .filter((c) => c.isFavorite);
        setFavorites(list);
      },
      () => {}
    );
  }, [uid]);

  // Recent calls listener
  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, 'users', uid, 'callHistory'),
      orderBy('createdAt', 'desc'),
      limit(6)
    );
    return onSnapshot(
      q,
      (snap) => {
        setRecentCalls(snap.docs.map((d) => ({ ...(d.data() as CallRecord), id: d.id })));
      },
      () => {}
    );
  }, [uid]);

  // Load discoverable online contacts
  useEffect(() => {
    if (!uid) return;
    let active = true;
    setLoadingOnline(true);
    void fetchDiscoverableOnlineUsers(uid)
      .then((users) => {
        if (active) setOnlineUsers(users.slice(0, 8));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingOnline(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const handleQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickQuery.trim() || !uid) return;
    setSearching(true);
    setSearchTouched(true);
    try {
      const results = await searchUsersDirectory(quickQuery, uid);
      setSearchResults(results);
    } finally {
      setSearching(false);
    }
  };

  const handleCopyAfxId = () => {
    if (!userAccount?.afxId) return;
    void navigator.clipboard.writeText(userAccount.afxId);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 2000);
  };

  const handleOpenChat = async (target: PublicProfile) => {
    await openOrCreateConversation(target);
    onNavigate('chats');
  };

  const handleCallContact = async (targetUid: string) => {
    const profile = await fetchPublicProfileByUid(targetUid);
    if (profile) {
      void startCall(profile);
    } else {
      setActionMsg('User profile could not be found.');
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Top Identity & Quick Dial Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Quick Calling & AFX ID Search Hero */}
        <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              Quick Voice Call &amp; Lookup
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Find any AFX CALL user by AFX ID (e.g. AFX-829451) or username to place an HD Internet voice call or start a private chat.
            </p>
          </div>

          <form onSubmit={handleQuickSearch} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickQuery}
                onChange={(e) => {
                  setQuickQuery(e.target.value);
                  if (!e.target.value.trim()) {
                    setSearchResults([]);
                    setSearchTouched(false);
                  }
                }}
                placeholder="Enter AFX-XXXXXX, @username, or name..."
                className="w-full min-h-[46px] rounded-xl bg-zinc-100 dark:bg-[#18181F] border border-transparent focus:border-red-500/60 focus:outline-none pl-10 pr-4 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !quickQuery.trim()}
              className="min-h-[46px] px-6 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {searching ? 'Searching...' : 'Find User'}
            </button>
          </form>

          {actionMsg && (
            <p className="text-xs text-amber-500">{actionMsg}</p>
          )}

          {searchTouched && (
            <div className="rounded-xl bg-zinc-50 dark:bg-[#0B0B0E] border border-zinc-200 dark:border-white/10 divide-y divide-zinc-200 dark:divide-white/5 overflow-hidden">
              {searchResults.length === 0 ? (
                <p className="p-4 text-xs text-zinc-500 text-center">
                  No discoverable user found matching &ldquo;{quickQuery}&rdquo;. Check the AFX ID or ask them to enable discoverability.
                </p>
              ) : (
                searchResults.map((user) => (
                  <div
                    key={user.uid}
                    className="p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={user.photoURL} name={user.displayName} size="sm" status={user.status} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                          {user.displayName}
                        </p>
                        <p className="text-xs font-mono text-zinc-500 truncate">
                          {user.afxId} · @{user.username}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={async () => {
                          await addContact(uid, user);
                          setActionMsg(`Saved ${user.displayName} to contacts.`);
                        }}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-zinc-200 dark:bg-white/10 hover:bg-zinc-300 dark:hover:bg-white/15 flex items-center justify-center text-zinc-700 dark:text-zinc-200"
                        title="Add Contact"
                        aria-label="Add Contact"
                      >
                        <UserPlus className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => void handleOpenChat(user)}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-zinc-200 dark:bg-white/10 hover:bg-zinc-300 dark:hover:bg-white/15 flex items-center justify-center text-zinc-700 dark:text-zinc-200"
                        title="Send Message"
                        aria-label="Send Message"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => void startCall(user)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Call</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Your Calling Identity Card */}
        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="flex items-center gap-3.5">
            <Avatar
              src={userAccount?.photoURL}
              name={userAccount?.displayName || 'AFX User'}
              size="lg"
              status={publicProfile?.status || 'online'}
            />
            <div className="min-w-0">
              <p className="font-display text-base font-bold text-zinc-900 dark:text-white truncate">
                {userAccount?.displayName}
              </p>
              <p className="text-xs text-zinc-500 truncate">@{userAccount?.username}</p>
            </div>
          </div>

          <div className="rounded-xl bg-zinc-100 dark:bg-[#18181F] p-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] text-zinc-500 font-medium">Your AFX Calling ID</p>
              <p className="font-mono text-lg font-bold tracking-tight text-zinc-900 dark:text-white tabular-nums">
                {userAccount?.afxId || 'AFX-000000'}
              </p>
            </div>
            <button
              onClick={handleCopyAfxId}
              className="min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#23232C] border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 hover:border-red-500/50 transition-colors"
            >
              {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] text-zinc-500 font-medium">Availability Status</p>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'online', label: 'Online' },
                  { id: 'busy', label: 'Busy' },
                  { id: 'dnd', label: 'DND' },
                ] as Array<{ id: PresenceStatus; label: string }>
              ).map((item) => {
                const active = publicProfile?.status === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => void updatePresence(item.id)}
                    className={`min-h-[38px] rounded-xl text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-zinc-50 dark:bg-[#18181F] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-white/10 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Favorite Contacts Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white flex items-center gap-2">
            <Star className="w-4 h-4 text-red-500" />
            <span>Favorite Contacts</span>
          </h2>
          <button
            onClick={() => onNavigate('contacts')}
            className="text-xs font-medium text-red-500 hover:text-red-400"
          >
            Manage contacts
          </button>
        </div>

        {favorites.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 text-xs text-zinc-500">
            Star contacts in the Contacts tab to pin them here for one-tap calling.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {favorites.map((fav) => (
              <div
                key={fav.contactUid}
                className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={fav.photoURL} name={fav.displayName} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                      {fav.displayName}
                    </p>
                    <p className="text-xs font-mono text-zinc-500">{fav.afxId}</p>
                  </div>
                </div>
                <button
                  onClick={() => void handleCallContact(fav.contactUid)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shrink-0"
                  aria-label={`Call ${fav.displayName}`}
                >
                  <Phone className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bottom 2-Column Split: Recent Calls & Online Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Calls */}
        <section className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              Recent Calls
            </h2>
            <button
              onClick={() => onNavigate('calls')}
              className="text-xs font-medium text-red-500 hover:text-red-400"
            >
              View all
            </button>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-white/5">
            {recentCalls.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                No call history yet. Search an AFX ID above to place your first real-time voice call.
              </div>
            ) : (
              recentCalls.map((rec) => (
                <div key={rec.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={rec.peerPhoto} name={rec.peerName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {rec.peerName}
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                        {rec.status === 'missed' || rec.status === 'rejected' ? (
                          <PhoneMissed className="w-3.5 h-3.5 text-red-500" />
                        ) : rec.direction === 'outgoing' ? (
                          <PhoneOutgoing className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <PhoneIncoming className="w-3.5 h-3.5 text-emerald-500" />
                        )}
                        <span className="capitalize">{rec.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {rec.durationSec > 0 ? formatDuration(rec.durationSec) : formatRelativeTime(rec.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => void handleCallContact(rec.peerUid)}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-zinc-100 dark:bg-white/5 hover:bg-red-600 text-zinc-700 dark:text-zinc-300 hover:text-white flex items-center justify-center transition-colors shrink-0"
                    aria-label={`Call ${rec.peerName} again`}
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Online & Discoverable Users */}
        <section className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-zinc-400" />
              <span>Discoverable AFX Users</span>
            </h2>
            <button
              onClick={() => onNavigate('contacts')}
              className="text-xs font-medium text-red-500 hover:text-red-400"
            >
              Browse directory
            </button>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-white/5">
            {loadingOnline ? (
              <div className="p-8 text-center text-xs text-zinc-500">Loading directory...</div>
            ) : onlineUsers.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-xs text-zinc-500">
                <p>No other users online yet.</p>
                <p>Share your AFX ID ({userAccount?.afxId}) with another device to test live calling and chat.</p>
              </div>
            ) : (
              onlineUsers.map((user) => (
                <div key={user.uid} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={user.photoURL} name={user.displayName} size="sm" status={user.status} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {user.displayName}
                      </p>
                      <p className="text-xs text-zinc-500 truncate">
                        <span className="font-mono">{user.afxId}</span>
                        {' · '}
                        <span className={user.status === 'online' ? 'text-emerald-500' : ''}>
                          {user.status === 'online'
                            ? 'Online'
                            : user.showLastSeen && user.lastSeen
                              ? `Seen ${formatRelativeTime(user.lastSeen)}`
                              : 'Offline'}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => void handleOpenChat(user)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 flex items-center justify-center text-zinc-700 dark:text-zinc-300"
                      aria-label={`Chat with ${user.displayName}`}
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => void startCall(user)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center"
                      aria-label={`Call ${user.displayName}`}
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
