import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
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
  writeBatch,
} from 'firebase/firestore';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  OperationType,
  auth,
  db,
  formatUserFriendlyFirestoreError,
  googleProvider,
  handleFirestoreError,
} from '../services/firebase/config';
import {
  DEFAULT_USER_SETTINGS,
  PresenceStatus,
  PublicProfile,
  UserAccount,
  UserSettings,
} from '../types';
import { generateAfxId, sanitizeText, sanitizeUsername } from '../utils/format';

interface AuthContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  loadingProfile: boolean;
  userAccount: UserAccount | null;
  publicProfile: PublicProfile | null;
  isAdmin: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updateProfileData: (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    photoURL?: string;
  }) => Promise<void>;
  updateSettings: (partial: Partial<UserSettings>) => Promise<void>;
  updatePresence: (status: PresenceStatus) => Promise<void>;
  signOutUser: () => Promise<void>;
  deleteUserAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for AFX CALL.';
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Domain "${host}" is not authorized for Firebase sign-in yet. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains, then refresh and try again.`;
    }
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). Use Google Sign-In or enable Email/Password in Firebase Console.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/requires-recent-login':
      return 'For security, please sign out and sign in again before deleting your account.';
    default:
      return formatUserFriendlyFirestoreError(error);
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [publicProfile, setPublicProfile] = useState<PublicProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const presenceInitialized = useRef(false);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  // Apply light/dark theme to <html>
  const applyTheme = useCallback((theme: 'dark' | 'light') => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('afx_call_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem('afx_call_theme');
      if (savedTheme === 'light' || savedTheme === 'dark') {
        applyTheme(savedTheme);
      } else {
        applyTheme('dark');
      }
    } catch {
      applyTheme('dark');
    }
  }, [applyTheme]);

  const allocateUniqueAfxId = useCallback(async (): Promise<string> => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = generateAfxId();
      try {
        const q = query(
          collection(db, 'publicProfiles'),
          where('searchable', '==', true),
          where('afxId', '==', candidate),
          limit(1)
        );
        const snap = await getDocs(q);
        if (snap.empty) return candidate;
      } catch {
        return candidate;
      }
    }
    return generateAfxId();
  }, []);

  const bootstrapUserProfile = useCallback(
    async (user: User) => {
      setLoadingProfile(true);
      try {
        const userRef = doc(db, 'users', user.uid);
        const pubRef = doc(db, 'publicProfiles', user.uid);
        let userSnap;
        try {
          userSnap = await getDoc(userRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        }

        if (userSnap && userSnap.exists()) {
          const data = userSnap.data() as UserAccount;
          const mergedSettings: UserSettings = { ...DEFAULT_USER_SETTINGS, ...(data.settings || {}) };
          const hydratedAccount: UserAccount = { ...data, settings: mergedSettings };
          setUserAccount(hydratedAccount);
          applyTheme(mergedSettings.theme);

          const pubSnap = await getDoc(pubRef);
          if (pubSnap.exists()) {
            const pubData = pubSnap.data() as PublicProfile;
            setPublicProfile(pubData);
            const targetStatus: PresenceStatus = mergedSettings.dndMode ? 'dnd' : 'online';
            if (pubData.status !== targetStatus) {
              await updateDoc(pubRef, {
                status: targetStatus,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }).catch(() => {});
              setPublicProfile({ ...pubData, status: targetStatus });
            }
          } else {
            const recreatedPub: PublicProfile = {
              uid: user.uid,
              afxId: hydratedAccount.afxId,
              username: hydratedAccount.username,
              displayName: hydratedAccount.displayName,
              photoURL: hydratedAccount.photoURL || '',
              bio: 'Available on AFX CALL',
              status: mergedSettings.dndMode ? 'dnd' : 'online',
              searchable: mergedSettings.searchable,
              showLastSeen: mergedSettings.showLastSeen,
              lastSeen: serverTimestamp(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            await setDoc(pubRef, recreatedPub);
            setPublicProfile(recreatedPub);
          }
        } else {
          // First-time onboarding: create private account + discoverable public profile
          const afxId = await allocateUniqueAfxId();
          const rawName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'AFX User', 80);
          const baseHandle = sanitizeUsername(
            (user.email?.split('@')[0] || rawName).replace(/\s+/g, '_') + '_' + afxId.slice(-3)
          );
          const photo = (user.photoURL || '').slice(0, 1000);
          const email = (user.email || `${user.uid}@afxcall.local`).slice(0, 254);

          const newAccount: UserAccount = {
            uid: user.uid,
            email,
            afxId,
            username: baseHandle,
            displayName: rawName,
            photoURL: photo,
            settings: DEFAULT_USER_SETTINGS,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          const newPublic: PublicProfile = {
            uid: user.uid,
            afxId,
            username: baseHandle,
            displayName: rawName,
            photoURL: photo,
            bio: 'Available on AFX CALL',
            status: 'online',
            searchable: true,
            showLastSeen: true,
            lastSeen: serverTimestamp(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          const batch = writeBatch(db);
          batch.set(userRef, newAccount);
          batch.set(pubRef, newPublic);
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
          }
          setUserAccount(newAccount);
          setPublicProfile(newPublic);
          applyTheme(DEFAULT_USER_SETTINGS.theme);
        }

        // Check admin role
        const isBootstrappedAdmin =
          user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase() && user.emailVerified;
        if (isBootstrappedAdmin) {
          setIsAdmin(true);
        } else {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', user.uid));
            setIsAdmin(adminSnap.exists());
          } catch {
            setIsAdmin(false);
          }
        }
        presenceInitialized.current = true;
      } catch (err) {
        setAuthError(formatUserFriendlyFirestoreError(err));
      } finally {
        setLoadingProfile(false);
      }
    },
    [allocateUniqueAfxId, applyTheme]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        if (user.emailVerified || user.providerData.some((p) => p.providerId === 'google.com')) {
          void bootstrapUserProfile(user);
        } else {
          setUserAccount(null);
          setPublicProfile(null);
          setIsAdmin(false);
        }
      } else {
        setUserAccount(null);
        setPublicProfile(null);
        setIsAdmin(false);
        presenceInitialized.current = false;
      }
    });
    return unsubscribe;
  }, [bootstrapUserProfile]);

  const updatePresence = useCallback(
    async (status: PresenceStatus) => {
      if (!firebaseUser || !presenceInitialized.current) return;
      const pubRef = doc(db, 'publicProfiles', firebaseUser.uid);
      try {
        await updateDoc(pubRef, {
          status,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setPublicProfile((prev) => (prev ? { ...prev, status } : prev));
      } catch {
        // Non-critical presence update failure
      }
    },
    [firebaseUser]
  );

  // Sync presence when app goes hidden / foreground
  useEffect(() => {
    if (!firebaseUser || !userAccount) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void updatePresence('offline');
      } else {
        void updatePresence(userAccount.settings.dndMode ? 'dnd' : 'online');
      }
    };
    const handleBeforeUnload = () => {
      void updatePresence('offline');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [firebaseUser, userAccount, updatePresence]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setAuthError(mapAuthError(error));
      throw error;
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (!cred.user.emailVerified) {
        setAuthError('Please verify your email address before accessing AFX CALL. Check your inbox or resend verification.');
      }
    } catch (error) {
      setAuthError(mapAuthError(error));
      throw error;
    }
  }, []);

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      setAuthError(null);
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: sanitizeText(displayName, 80) });
        await sendEmailVerification(cred.user);
      } catch (error) {
        setAuthError(mapAuthError(error));
        throw error;
      }
    },
    []
  );

  const resendVerificationEmail = useCallback(async () => {
    setAuthError(null);
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (error) {
      setAuthError(mapAuthError(error));
      throw error;
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (error) {
      setAuthError(mapAuthError(error));
      throw error;
    }
  }, []);

  const updateProfileData = useCallback(
    async (updates: { displayName?: string; username?: string; bio?: string; photoURL?: string }) => {
      if (!firebaseUser || !userAccount || !publicProfile) return;
      const cleanName =
        updates.displayName !== undefined
          ? sanitizeText(updates.displayName, 80) || userAccount.displayName
          : userAccount.displayName;
      const cleanUser =
        updates.username !== undefined ? sanitizeUsername(updates.username) : userAccount.username;
      const cleanBio =
        updates.bio !== undefined ? sanitizeText(updates.bio, 160) : publicProfile.bio;
      const cleanPhoto =
        updates.photoURL !== undefined ? updates.photoURL.trim().slice(0, 1000) : userAccount.photoURL;

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', firebaseUser.uid), {
        displayName: cleanName,
        username: cleanUser,
        photoURL: cleanPhoto,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'publicProfiles', firebaseUser.uid), {
        displayName: cleanName,
        username: cleanUser,
        bio: cleanBio,
        photoURL: cleanPhoto,
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
      setUserAccount((prev) =>
        prev ? { ...prev, displayName: cleanName, username: cleanUser, photoURL: cleanPhoto } : prev
      );
      setPublicProfile((prev) =>
        prev ? { ...prev, displayName: cleanName, username: cleanUser, bio: cleanBio, photoURL: cleanPhoto } : prev
      );
    },
    [firebaseUser, userAccount, publicProfile]
  );

  const updateSettings = useCallback(
    async (partial: Partial<UserSettings>) => {
      if (!firebaseUser || !userAccount) return;
      const merged: UserSettings = { ...userAccount.settings, ...partial };
      if (partial.theme) applyTheme(partial.theme);

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', firebaseUser.uid), {
        settings: merged,
        updatedAt: serverTimestamp(),
      });

      const pubUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      let syncPub = false;
      if (partial.searchable !== undefined) {
        pubUpdates.searchable = partial.searchable;
        syncPub = true;
      }
      if (partial.showLastSeen !== undefined) {
        pubUpdates.showLastSeen = partial.showLastSeen;
        syncPub = true;
      }
      if (partial.dndMode !== undefined) {
        pubUpdates.status = partial.dndMode ? 'dnd' : 'online';
        syncPub = true;
      }
      if (syncPub) {
        batch.update(doc(db, 'publicProfiles', firebaseUser.uid), pubUpdates);
      }

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
      setUserAccount((prev) => (prev ? { ...prev, settings: merged } : prev));
      if (syncPub) {
        setPublicProfile((prev) =>
          prev
            ? {
                ...prev,
                searchable: merged.searchable,
                showLastSeen: merged.showLastSeen,
                status: merged.dndMode ? 'dnd' : prev.status === 'dnd' ? 'online' : prev.status,
              }
            : prev
        );
      }
    },
    [firebaseUser, userAccount, applyTheme]
  );

  const signOutUser = useCallback(async () => {
    if (firebaseUser) {
      await updatePresence('offline');
    }
    await signOut(auth);
  }, [firebaseUser, updatePresence]);

  const deleteUserAccount = useCallback(async () => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    try {
      // Delete user-owned subcollections first
      const subNames = ['contacts', 'blocked', 'callHistory', 'transcripts'];
      for (const sub of subNames) {
        const snap = await getDocs(query(collection(db, 'users', uid, sub), limit(100)));
        for (const d of snap.docs) {
          await deleteDoc(d.ref);
        }
      }
      await deleteDoc(doc(db, 'publicProfiles', uid));
      await deleteDoc(doc(db, 'users', uid));
      await deleteUser(auth.currentUser);
    } catch (error) {
      setAuthError(mapAuthError(error));
      throw error;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        authReady,
        loadingProfile,
        userAccount,
        publicProfile,
        isAdmin,
        authError,
        clearAuthError,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resendVerificationEmail,
        sendPasswordReset,
        updateProfileData,
        updateSettings,
        updatePresence,
        signOutUser,
        deleteUserAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
