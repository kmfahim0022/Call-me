import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  BookUser,
  Flag,
  MessageSquare,
  Phone,
  Search,
  Star,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, limit, onSnapshot, query } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useChat } from '../contexts/ChatContext';
import { db } from '../services/firebase/config';
import {
  addContact,
  blockUserAccount,
  fetchPublicProfileByUid,
  removeContact,
  searchUsersDirectory,
  submitAbuseReport,
  toggleFavoriteContact,
} from '../services/firebase/DirectoryService';
import { Avatar } from '../components/Avatar';
import { Contact, PublicProfile, TabId } from '../types';
import { formatRelativeTime } from '../utils/format';

interface ContactsScreenProps {
  onNavigate: (tab: TabId) => void;
}

export const ContactsScreen: React.FC<ContactsScreenProps> = ({ onNavigate }) => {
  const { firebaseUser } = useAuth();
  const { startCall } = useCall();
  const { openOrCreateConversation } = useChat();

  const uid = firebaseUser?.uid || '';

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [liveProfiles, setLiveProfiles] = useState<Record<string, PublicProfile>>({});
  const [filter, setFilter] = useState<'all' | 'favorites' | 'online'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [directoryResults, setDirectoryResults] = useState<PublicProfile[]>([]);
  const [searchingDir, setSearchingDir] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<PublicProfile | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'users', uid, 'contacts'), limit(100));
    return onSnapshot(
      q,
      async (snap) => {
        const list = snap.docs.map((d) => d.data() as Contact);
        list.sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite) || a.displayName.localeCompare(b.displayName));
        setContacts(list);

        // Fetch live status for saved contacts
        const updates: Record<string, PublicProfile> = {};
        await Promise.all(
          list.slice(0, 30).map(async (c) => {
            try {
              const pSnap = await getDoc(doc(db, 'publicProfiles', c.contactUid));
              if (pSnap.exists()) updates[c.contactUid] = pSnap.data() as PublicProfile;
            } catch {
              // Ignore
            }
          })
        );
        setLiveProfiles((prev) => ({ ...prev, ...updates }));
      },
      () => {}
    );
  }, [uid]);

  const savedUidSet = useMemo(() => new Set(contacts.map((c) => c.contactUid)), [contacts]);

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      const live = liveProfiles[c.contactUid];
      if (filter === 'favorites' && !c.isFavorite) return false;
      if (filter === 'online' && live?.status !== 'online') return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          c.displayName.toLowerCase().includes(q) ||
          c.afxId.toLowerCase().includes(q) ||
          c.username.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [contacts, liveProfiles, filter, searchTerm]);

  const handleDirectorySearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchTerm.trim() || !uid) return;
    setSearchingDir(true);
    try {
      const found = await searchUsersDirectory(searchTerm, uid);
      setDirectoryResults(found);
      if (found.length === 0) {
        setNotice(`No AFX CALL user found for "${searchTerm}".`);
      } else {
        setNotice(null);
      }
    } finally {
      setSearchingDir(false);
    }
  };

  const handleOptionalDeviceContacts = async () => {
    const nav = navigator as unknown as {
      contacts?: {
        select: (props: string[], opts?: { multiple?: boolean }) => Promise<Array<{ name?: string[] }>>;
      };
    };
    if (!nav.contacts || typeof nav.contacts.select !== 'function') {
      setNotice(
        'Device address book picker is available on supported Android Chrome/Capacitor builds. AFX CALL never uploads your full address book.'
      );
      return;
    }
    try {
      const picked = await nav.contacts.select(['name'], { multiple: false });
      const firstName = picked?.[0]?.name?.[0];
      if (firstName) {
        setSearchTerm(firstName);
        const found = await searchUsersDirectory(firstName, uid);
        setDirectoryResults(found);
        setNotice(`Searched AFX CALL directory for "${firstName}".`);
      }
    } catch {
      setNotice('Contact selection cancelled.');
    }
  };

  const handleStartChat = async (targetUid: string) => {
    const p = liveProfiles[targetUid] || (await fetchPublicProfileByUid(targetUid));
    if (p) {
      await openOrCreateConversation(p);
      onNavigate('chats');
    }
  };

  const handleStartCall = async (targetUid: string) => {
    const p = liveProfiles[targetUid] || (await fetchPublicProfileByUid(targetUid));
    if (p) {
      void startCall(p);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">Contacts</h1>
          <p className="text-xs text-zinc-500">
            Search users by AFX ID or username, manage favorites, and view live availability.
          </p>
        </div>
        <button
          onClick={() => void handleOptionalDeviceContacts()}
          className="min-h-[42px] px-4 rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111115] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:border-red-500/50 inline-flex items-center gap-2 self-start sm:self-auto"
        >
          <BookUser className="w-4 h-4 text-zinc-400" />
          <span>Pick Device Contact (Opt-in)</span>
        </button>
      </div>

      {/* Search & Filter Controls */}
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-4">
        <form onSubmit={handleDirectorySearch} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search saved contacts or lookup AFX-XXXXXX in global directory..."
              className="w-full min-h-[44px] rounded-xl bg-zinc-100 dark:bg-[#18181F] pl-10 pr-4 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-red-500/60"
            />
          </div>
          <button
            type="submit"
            disabled={searchingDir || !searchTerm.trim()}
            className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {searchingDir ? 'Searching...' : 'Lookup Directory'}
          </button>
        </form>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#18181F] w-fit">
          {(
            [
              { id: 'all', label: `All (${contacts.length})` },
              { id: 'favorites', label: 'Favorites' },
              { id: 'online', label: 'Online Now' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setFilter(item.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                filter === item.id
                  ? 'bg-white dark:bg-[#25252E] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {notice && (
          <div className="text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-white/5 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
            <span>{notice}</span>
            <button onClick={() => setNotice(null)}><X className="w-3.5 h-3.5" /></button>
          </div>
        )}
      </div>

      {/* Directory Lookup Results */}
      {directoryResults.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-red-500/25 overflow-hidden">
          <div className="px-5 py-3 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-white">
              AFX Directory Results ({directoryResults.length})
            </h2>
            <button
              onClick={() => setDirectoryResults([])}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              Clear
            </button>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-white/5">
            {directoryResults.map((user) => {
              const alreadySaved = savedUidSet.has(user.uid);
              return (
                <div key={user.uid} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <button
                    onClick={() => setSelectedProfile(user)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <Avatar src={user.photoURL} name={user.displayName} size="sm" status={user.status} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {user.displayName}
                      </p>
                      <p className="text-xs font-mono text-zinc-500">
                        {user.afxId} · @{user.username}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!alreadySaved && (
                      <button
                        onClick={async () => {
                          await addContact(uid, user);
                          setNotice(`Added ${user.displayName} to contacts.`);
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white inline-flex items-center gap-1.5"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Add</span>
                      </button>
                    )}
                    <button
                      onClick={() => void handleStartChat(user.uid)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-zinc-100 dark:bg-white/5 flex items-center justify-center text-zinc-700 dark:text-zinc-300"
                      aria-label="Message"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => void startCall(user)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center"
                      aria-label="Call"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Saved Contacts List */}
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden">
        <div className="divide-y divide-zinc-100 dark:divide-white/5">
          {filteredContacts.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">No contacts found</p>
              <p className="text-xs text-zinc-500">
                Use the Lookup Directory button above with an AFX ID or username to add contacts.
              </p>
            </div>
          ) : (
            filteredContacts.map((contact) => {
              const live = liveProfiles[contact.contactUid];
              return (
                <div
                  key={contact.contactUid}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-zinc-50 dark:hover:bg-white/[0.02]"
                >
                  <button
                    onClick={async () => {
                      const p = live || (await fetchPublicProfileByUid(contact.contactUid));
                      if (p) setSelectedProfile(p);
                    }}
                    className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                  >
                    <Avatar
                      src={live?.photoURL || contact.photoURL}
                      name={live?.displayName || contact.displayName}
                      size="md"
                      status={live?.status}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {live?.displayName || contact.displayName}
                      </p>
                      <p className="text-xs text-zinc-500 truncate">
                        <span className="font-mono">{contact.afxId}</span>
                        {' · '}
                        {live?.status === 'online'
                          ? 'Online'
                          : live?.showLastSeen && live?.lastSeen
                            ? `Last seen ${formatRelativeTime(live.lastSeen)}`
                            : `@${contact.username}`}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => void toggleFavoriteContact(uid, contact.contactUid, !contact.isFavorite)}
                      className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-colors ${
                        contact.isFavorite
                          ? 'text-red-500 bg-red-500/10'
                          : 'text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5'
                      }`}
                      title={contact.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    >
                      <Star className={`w-4 h-4 ${contact.isFavorite ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      onClick={() => void handleStartChat(contact.contactUid)}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 flex items-center justify-center"
                      aria-label={`Chat with ${contact.displayName}`}
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => void handleStartCall(contact.contactUid)}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center"
                      aria-label={`Call ${contact.displayName}`}
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Contact Profile Drawer / Modal */}
      {selectedProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141418] border border-zinc-200 dark:border-white/10 p-6 space-y-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-4">
                <Avatar
                  src={selectedProfile.photoURL}
                  name={selectedProfile.displayName}
                  size="lg"
                  status={selectedProfile.status}
                />
                <div>
                  <h3 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                    {selectedProfile.displayName}
                  </h3>
                  <p className="font-mono text-xs text-zinc-500">{selectedProfile.afxId}</p>
                  <p className="text-xs text-zinc-500">@{selectedProfile.username}</p>
                </div>
              </div>
              <button
                onClick={() => setSelectedProfile(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedProfile.bio && (
              <p className="text-sm text-zinc-600 dark:text-zinc-300">{selectedProfile.bio}</p>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => {
                  const p = selectedProfile;
                  setSelectedProfile(null);
                  void startCall(p);
                }}
                className="min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <Phone className="w-4 h-4" />
                <span>Voice Call</span>
              </button>
              <button
                onClick={async () => {
                  const p = selectedProfile;
                  setSelectedProfile(null);
                  await openOrCreateConversation(p);
                  onNavigate('chats');
                }}
                className="min-h-[44px] rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Message</span>
              </button>
            </div>

            <div className="border-t border-zinc-200 dark:border-white/10 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              {savedUidSet.has(selectedProfile.uid) ? (
                <button
                  onClick={async () => {
                    await removeContact(uid, selectedProfile.uid);
                    setNotice(`Removed ${selectedProfile.displayName} from contacts.`);
                    setSelectedProfile(null);
                  }}
                  className="px-3 py-2 rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Contact
                </button>
              ) : (
                <button
                  onClick={async () => {
                    await addContact(uid, selectedProfile);
                    setNotice(`Saved ${selectedProfile.displayName} to contacts.`);
                  }}
                  className="px-3 py-2 rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Save Contact
                </button>
              )}

              <div className="flex items-center gap-1">
                <button
                  onClick={async () => {
                    await blockUserAccount(uid, {
                      uid: selectedProfile.uid,
                      afxId: selectedProfile.afxId,
                      displayName: selectedProfile.displayName,
                    });
                    setNotice(`Blocked ${selectedProfile.displayName}.`);
                    setSelectedProfile(null);
                  }}
                  className="px-3 py-2 rounded-lg text-red-500 hover:bg-red-500/10 inline-flex items-center gap-1.5"
                >
                  <Ban className="w-3.5 h-3.5" /> Block
                </button>
                <button
                  onClick={async () => {
                    await submitAbuseReport(
                      uid,
                      selectedProfile.uid,
                      selectedProfile.afxId,
                      'spam',
                      'Reported from contact profile'
                    );
                    setNotice('Abuse report submitted.');
                    setSelectedProfile(null);
                  }}
                  className="px-3 py-2 rounded-lg text-amber-500 hover:bg-amber-500/10 inline-flex items-center gap-1.5"
                >
                  <Flag className="w-3.5 h-3.5" /> Report
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
