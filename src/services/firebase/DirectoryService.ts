import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from './config';
import { BlockedUser, Contact, PublicProfile } from '../../types';
import { isValidAfxId, sanitizeText } from '../../utils/format';

export async function searchUsersDirectory(searchTerm: string, currentUid: string): Promise<PublicProfile[]> {
  const term = searchTerm.trim();
  if (!term) return [];

  const results = new Map<string, PublicProfile>();

  try {
    // 1. Direct AFX-XXXXXX lookup
    if (isValidAfxId(term.toUpperCase())) {
      const q = query(
        collection(db, 'publicProfiles'),
        where('searchable', '==', true),
        where('afxId', '==', term.toUpperCase()),
        limit(5)
      );
      const snap = await getDocs(q);
      snap.forEach((d) => {
        const data = d.data() as PublicProfile;
        if (data.uid !== currentUid) results.set(data.uid, data);
      });
    }

    // 2. Discoverable profiles prefix/substring search (bounded to 50)
    const lower = term.toLowerCase();
    const listQ = query(
      collection(db, 'publicProfiles'),
      where('searchable', '==', true),
      limit(50)
    );
    const allSnap = await getDocs(listQ);
    allSnap.forEach((d) => {
      const data = d.data() as PublicProfile;
      if (data.uid === currentUid) return;
      if (
        data.afxId.toLowerCase().includes(lower) ||
        data.username.toLowerCase().includes(lower) ||
        data.displayName.toLowerCase().includes(lower)
      ) {
        results.set(data.uid, data);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'publicProfiles');
  }

  return Array.from(results.values());
}

export async function fetchDiscoverableOnlineUsers(currentUid: string): Promise<PublicProfile[]> {
  try {
    const q = query(
      collection(db, 'publicProfiles'),
      where('searchable', '==', true),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as PublicProfile)
      .filter((p) => p.uid !== currentUid)
      .sort((a, b) => {
        const rank = (s: string) => (s === 'online' ? 0 : s === 'busy' ? 1 : s === 'dnd' ? 2 : 3);
        return rank(a.status) - rank(b.status);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'publicProfiles');
  }
}

export async function fetchPublicProfileByUid(uid: string): Promise<PublicProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'publicProfiles', uid));
    return snap.exists() ? (snap.data() as PublicProfile) : null;
  } catch {
    return null;
  }
}

export async function addContact(ownerUid: string, target: PublicProfile): Promise<void> {
  const ref = doc(db, 'users', ownerUid, 'contacts', target.uid);
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        displayName: sanitizeText(target.displayName, 80),
        photoURL: (target.photoURL || '').slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    const payload: Contact = {
      contactUid: target.uid,
      afxId: target.afxId,
      displayName: sanitizeText(target.displayName, 80),
      username: target.username.slice(0, 32),
      photoURL: (target.photoURL || '').slice(0, 1000),
      isFavorite: false,
      notes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${ownerUid}/contacts/${target.uid}`);
  }
}

export async function removeContact(ownerUid: string, contactUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', ownerUid, 'contacts', contactUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${ownerUid}/contacts/${contactUid}`);
  }
}

export async function toggleFavoriteContact(
  ownerUid: string,
  contactUid: string,
  isFavorite: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', ownerUid, 'contacts', contactUid), {
      isFavorite,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${ownerUid}/contacts/${contactUid}`);
  }
}

export async function blockUserAccount(
  ownerUid: string,
  target: { uid: string; afxId: string; displayName: string },
  reason = ''
): Promise<void> {
  const payload: BlockedUser = {
    blockedUid: target.uid,
    afxId: target.afxId,
    displayName: sanitizeText(target.displayName, 80),
    reason: sanitizeText(reason, 240),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', ownerUid, 'blocked', target.uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${ownerUid}/blocked/${target.uid}`);
  }
}

export async function unblockUserAccount(ownerUid: string, blockedUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', ownerUid, 'blocked', blockedUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${ownerUid}/blocked/${blockedUid}`);
  }
}

export async function submitAbuseReport(
  reporterUid: string,
  reportedUid: string,
  reportedAfxId: string,
  category: 'spam' | 'harassment' | 'impersonation' | 'other',
  reason: string
): Promise<void> {
  const reportId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  try {
    await setDoc(doc(db, 'reports', reportId), {
      reportId,
      reporterId: reporterUid,
      reportedUid,
      reportedAfxId: reportedAfxId.slice(0, 16),
      category,
      reason: sanitizeText(reason, 500) || 'Reported by user',
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
  }
}
