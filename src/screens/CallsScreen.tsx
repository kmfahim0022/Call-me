import React, { useEffect, useMemo, useState } from 'react';
import {
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  Trash2,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useChat } from '../contexts/ChatContext';
import { db } from '../services/firebase/config';
import { fetchPublicProfileByUid, searchUsersDirectory } from '../services/firebase/DirectoryService';
import { Avatar } from '../components/Avatar';
import { CallRecord, TabId } from '../types';
import { formatDuration, formatFullDateTime, toMillis } from '../utils/format';

interface CallsScreenProps {
  onNavigate: (tab: TabId) => void;
}

export const CallsScreen: React.FC<CallsScreenProps> = ({ onNavigate }) => {
  const { firebaseUser } = useAuth();
  const { startCall, lastSeenMissedAt, unseenMissedCount, markMissedCallsSeen } = useCall();
  const { openOrCreateConversation } = useChat();
  const uid = firebaseUser?.uid || '';

  const [records, setRecords] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<'all' | 'incoming' | 'outgoing' | 'missed'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [dialAfxId, setDialAfxId] = useState('');
  const [dialError, setDialError] = useState<string | null>(null);
  const [dialing, setDialing] = useState(false);
  const [seenSnapshotMs, setSeenSnapshotMs] = useState<number>(lastSeenMissedAt);

  // Clear the Calls tab badge when viewing Call History while preserving row highlights for this visit
  useEffect(() => {
    if (unseenMissedCount > 0) {
      setSeenSnapshotMs((prev) => Math.min(prev, lastSeenMissedAt));
      markMissedCallsSeen();
    }
  }, [unseenMissedCount, lastSeenMissedAt, markMissedCallsSeen]);

  useEffect(() => {
    if (!uid) return;
    setLoading(true);
    const q = query(
      collection(db, 'users', uid, 'callHistory'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    return onSnapshot(
      q,
      (snap) => {
        setRecords(snap.docs.map((d) => ({ ...(d.data() as CallRecord), id: d.id })));
        setLoading(false);
      },
      () => setLoading(false)
    );
  }, [uid]);

  const missedTotalCount = useMemo(
    () => records.filter((rec) => rec.status === 'missed' || rec.status === 'rejected').length,
    [records]
  );

  const newlyMissedCount = useMemo(
    () =>
      records.filter(
        (rec) =>
          rec.direction === 'incoming' &&
          rec.status === 'missed' &&
          toMillis(rec.createdAt) > seenSnapshotMs
      ).length,
    [records, seenSnapshotMs]
  );

  const filtered = useMemo(() => {
    return records.filter((rec) => {
      if (category === 'incoming' && rec.direction !== 'incoming') return false;
      if (category === 'outgoing' && rec.direction !== 'outgoing') return false;
      if (category === 'missed' && rec.status !== 'missed' && rec.status !== 'rejected') return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          rec.peerName.toLowerCase().includes(q) ||
          rec.peerAfxId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [records, category, searchTerm]);

  const handleDirectDial = async (e: React.FormEvent) => {
    e.preventDefault();
    setDialError(null);
    if (!dialAfxId.trim() || !uid) return;
    setDialing(true);
    try {
      const results = await searchUsersDirectory(dialAfxId.trim(), uid);
      const exact =
        results.find((u) => u.afxId.toUpperCase() === dialAfxId.trim().toUpperCase()) || results[0];
      if (!exact) {
        setDialError(`User "${dialAfxId.trim()}" not found.`);
      } else {
        setDialAfxId('');
        void startCall(exact);
      }
    } catch {
      setDialError('Lookup failed. Check your connection.');
    } finally {
      setDialing(false);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    if (!uid) return;
    await deleteDoc(doc(db, 'users', uid, 'callHistory', recordId));
  };

  const handleClearAll = async () => {
    if (!uid || records.length === 0) return;
    const batch = writeBatch(db);
    records.forEach((r) => batch.delete(doc(db, 'users', uid, 'callHistory', r.id)));
    await batch.commit();
  };

  const handleCallAgain = async (peerUid: string) => {
    const profile = await fetchPublicProfileByUid(peerUid);
    if (profile) {
      void startCall(profile);
    } else {
      setDialError('User account no longer available.');
    }
  };

  const handleOpenChat = async (peerUid: string) => {
    const profile = await fetchPublicProfileByUid(peerUid);
    if (profile) {
      await openOrCreateConversation(profile);
      onNavigate('chats');
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">
            Call History
          </h1>
          <p className="text-xs text-zinc-500">
            Synchronized privately across your authenticated AFX CALL devices.
          </p>
        </div>
        {records.length > 0 && (
          <button
            onClick={() => void handleClearAll()}
            className="min-h-[40px] px-3.5 rounded-xl border border-red-500/30 text-red-500 hover:bg-red-500/10 text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      {/* Direct AFX ID Dialer Bar */}
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-2.5">
        <form onSubmit={handleDirectDial} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={dialAfxId}
            onChange={(e) => setDialAfxId(e.target.value)}
            placeholder="Direct Dial: Enter AFX-829451 or @username"
            className="flex-1 min-h-[44px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3.5 text-sm font-mono text-zinc-900 dark:text-white placeholder:font-sans placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-red-500/60"
          />
          <button
            type="submit"
            disabled={dialing || !dialAfxId.trim()}
            className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Phone className="w-4 h-4" />
            <span>{dialing ? 'Dialing...' : 'Voice Call'}</span>
          </button>
        </form>
        {dialError && <p className="text-xs text-red-500">{dialError}</p>}
      </div>

      {/* Missed Calls Summary Strip */}
      {newlyMissedCount > 0 && (
        <div className="rounded-2xl bg-red-500/10 border border-red-500/25 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <PhoneMissed className="w-4 h-4 text-red-500 shrink-0" />
            <p className="text-xs font-medium text-red-600 dark:text-red-400">
              You have {newlyMissedCount} new missed {newlyMissedCount === 1 ? 'call' : 'calls'}.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {category !== 'missed' && (
              <button
                onClick={() => setCategory('missed')}
                className="min-h-[32px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                View Missed
              </button>
            )}
            <button
              onClick={() => setSeenSnapshotMs(Date.now())}
              className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-300 hover:bg-red-500/10"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-[#141419] w-fit">
          {(['all', 'incoming', 'outgoing', 'missed'] as const).map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors inline-flex items-center gap-1.5 ${
                category === cat
                  ? 'bg-white dark:bg-[#24242E] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <span>{cat}</span>
              {cat === 'missed' && missedTotalCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600/15 text-red-600 dark:text-red-400 font-mono text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {missedTotalCount > 99 ? '99+' : missedTotalCount}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter call logs..."
            className="w-full min-h-[40px] rounded-xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 pl-9 pr-3 text-xs text-zinc-900 dark:text-white focus:outline-none focus:border-red-500/60"
          />
        </div>
      </div>

      {/* Call Records List */}
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden divide-y divide-zinc-100 dark:divide-white/5">
        {loading ? (
          <div className="p-10 text-center text-xs text-zinc-500">Loading call history...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">No call records</p>
            <p className="text-xs text-zinc-500">
              Completed, incoming, outgoing, and missed calls will appear here automatically.
            </p>
          </div>
        ) : (
          filtered.map((rec) => {
            const isMissed = rec.status === 'missed' || rec.status === 'rejected' || rec.status === 'failed';
            const isNewMissed =
              rec.direction === 'incoming' &&
              rec.status === 'missed' &&
              toMillis(rec.createdAt) > seenSnapshotMs;
            return (
              <div
                key={rec.id}
                className={`px-5 py-4 flex items-center justify-between gap-3 transition-colors ${
                  isNewMissed
                    ? 'bg-red-500/[0.06] dark:bg-red-500/[0.08] hover:bg-red-500/[0.09]'
                    : 'hover:bg-zinc-50 dark:hover:bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <Avatar src={rec.peerPhoto} name={rec.peerName} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className={`text-sm font-semibold truncate ${isMissed ? 'text-red-500' : 'text-zinc-900 dark:text-white'}`}>
                        {rec.peerName}
                      </p>
                      {isNewMissed && (
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                          New
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                      <span className="inline-flex items-center gap-1 capitalize">
                        {isMissed ? (
                          <PhoneMissed className="w-3.5 h-3.5 text-red-500" />
                        ) : rec.direction === 'outgoing' ? (
                          <PhoneOutgoing className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <PhoneIncoming className="w-3.5 h-3.5 text-emerald-500" />
                        )}
                        {rec.direction} · {rec.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{rec.peerAfxId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatFullDateTime(rec.createdAt)}</span>
                      {rec.durationSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                            {formatDuration(rec.durationSec)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => void handleOpenChat(rec.peerUid)}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-300 flex items-center justify-center"
                    aria-label="Message"
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => void handleCallAgain(rec.peerUid)}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center"
                    aria-label="Call again"
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => void handleDeleteRecord(rec.id)}
                    className="min-h-[40px] min-w-[40px] rounded-xl text-zinc-400 hover:text-red-500 hover:bg-red-500/10 flex items-center justify-center"
                    aria-label="Delete call record"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
