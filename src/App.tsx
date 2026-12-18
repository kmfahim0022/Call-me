import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Captions,
  Home,
  Loader2,
  MessageSquare,
  Phone,
  PhoneMissed,
  Settings,
  Shield,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CallProvider, useCall } from './contexts/CallContext';
import { ChatProvider, useChat } from './contexts/ChatContext';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { fetchPublicProfileByUid } from './services/firebase/DirectoryService';
import {
  getNotificationCapability,
  requestNotificationPermission,
} from './services/notifications/NotificationService';
import { formatRelativeTime } from './utils/format';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CallOverlay } from './components/CallOverlay';
import { PWAInstallButton } from './components/PWAInstallButton';
import { Avatar } from './components/Avatar';
import { AuthScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ChatsScreen } from './screens/ChatsScreen';
import { ContactsScreen } from './screens/ContactsScreen';
import { CallsScreen } from './screens/CallsScreen';
import { TranscriptScreen } from './screens/TranscriptScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { AdminScreen } from './screens/AdminScreen';
import { TabId } from './types';

const AppShell: React.FC = () => {
  const { firebaseUser, authReady, loadingProfile, userAccount, publicProfile, isAdmin } = useAuth();
  const {
    callError,
    clearCallError,
    startCall,
    unseenMissedCount,
    latestMissedAlert,
    dismissMissedAlert,
    setMissedNotificationClickHandler,
  } = useCall();
  const { totalUnreadCount, openOrCreateConversation } = useChat();
  const isOnline = useOnlineStatus();

  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [notifPerm, setNotifPerm] = useState(() => getNotificationCapability().permission);
  const [dismissedNotifBanner, setDismissedNotifBanner] = useState(() => {
    try {
      return window.localStorage.getItem('afx_dismiss_notif_banner') === '1';
    } catch {
      return false;
    }
  });

  const handleEnableCallPopups = async () => {
    const result = await requestNotificationPermission();
    setNotifPerm(result);
  };

  const handleDismissNotifBanner = () => {
    setDismissedNotifBanner(true);
    try {
      window.localStorage.setItem('afx_dismiss_notif_banner', '1');
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    setMissedNotificationClickHandler(() => {
      setActiveTab('calls');
    });
    return () => {
      setMissedNotificationClickHandler(null);
    };
  }, [setMissedNotificationClickHandler]);

  const handleMissedCallBack = async () => {
    if (!latestMissedAlert) return;
    const peerUid = latestMissedAlert.peerUid;
    dismissMissedAlert();
    const profile = await fetchPublicProfileByUid(peerUid);
    if (profile) {
      void startCall(profile);
    }
  };

  const handleMissedCallMessage = async () => {
    if (!latestMissedAlert) return;
    const peerUid = latestMissedAlert.peerUid;
    dismissMissedAlert();
    const profile = await fetchPublicProfileByUid(peerUid);
    if (profile) {
      await openOrCreateConversation(profile);
      setActiveTab('chats');
    }
  };

  const handleMissedCallView = () => {
    dismissMissedAlert();
    setActiveTab('calls');
  };

  if (!authReady || loadingProfile) {
    return (
      <div className="min-h-screen bg-[#08080A] text-white flex flex-col items-center justify-center gap-4 p-6">
        <img
          src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
          alt="AFX CALL"
          referrerPolicy="no-referrer"
          className="w-14 h-14 rounded-2xl object-cover border border-white/10"
        />
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-red-500" />
          <span>Initializing AFX CALL...</span>
        </div>
      </div>
    );
  }

  const isVerifiedAccount = Boolean(
    firebaseUser &&
      userAccount &&
      (firebaseUser.emailVerified ||
        firebaseUser.providerData.some((p) => p.providerId === 'google.com'))
  );

  if (!isVerifiedAccount) {
    return <AuthScreen />;
  }

  const primaryTabs: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-5 h-5" /> },
    { id: 'chats', label: 'Chats', icon: <MessageSquare className="w-5 h-5" />, badge: totalUnreadCount },
    { id: 'contacts', label: 'Contacts', icon: <Users className="w-5 h-5" /> },
    { id: 'calls', label: 'Calls', icon: <Phone className="w-5 h-5" />, badge: unseenMissedCount },
    { id: 'transcript', label: 'Transcript', icon: <Captions className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const desktopTabs: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number }> = isAdmin
    ? [...primaryTabs, { id: 'admin', label: 'Admin', icon: <Shield className="w-5 h-5" /> }]
    : primaryTabs;

  return (
    <div className="min-h-screen bg-[#F6F6F8] dark:bg-[#08080A] text-[#0E0E12] dark:text-[#F4F4F6] flex flex-col md:flex-row">
      {/* DESKTOP SIDEBAR RAIL */}
      <aside className="hidden md:flex md:w-64 lg:w-68 shrink-0 flex-col justify-between border-r border-zinc-200 dark:border-white/10 bg-white dark:bg-[#0D0D11] p-4 sticky top-0 h-screen">
        <div className="space-y-6">
          {/* Brand Header */}
          <div className="flex items-center gap-3 px-2 pt-1">
            <img
              src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
              alt="AFX CALL"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-xl object-cover border border-black/10 dark:border-white/15 shrink-0"
            />
            <div className="min-w-0">
              <span className="font-display text-base font-extrabold tracking-tight text-zinc-900 dark:text-white block leading-tight">
                AFX CALL
              </span>
              <span className="text-[11px] text-zinc-500 block truncate">
                Developed by AFX Tech
              </span>
            </div>
          </div>

          {/* Primary Navigation */}
          <nav className="space-y-1" aria-label="Primary navigation">
            {desktopTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {tab.icon}
                    <span>{tab.label}</span>
                  </span>
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center tabular-nums ${
                        active ? 'bg-white text-red-600' : 'bg-red-600 text-white'
                      }`}
                    >
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Identity & PWA Install */}
        <div className="space-y-3 border-t border-zinc-200 dark:border-white/10 pt-4">
          <PWAInstallButton />
          <button
            onClick={() => setActiveTab('settings')}
            className="w-full p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/5 flex items-center gap-2.5 text-left transition-colors"
          >
            <Avatar
              src={userAccount?.photoURL}
              name={userAccount?.displayName || 'AFX User'}
              size="sm"
              status={publicProfile?.status}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                {userAccount?.displayName}
              </p>
              <p className="text-[11px] font-mono text-zinc-500 truncate">{userAccount?.afxId}</p>
            </div>
          </button>
        </div>
      </aside>

      {/* MOBILE COMPACT TOP BAR (52px) */}
      <header className="md:hidden sticky top-0 z-30 h-[52px] px-4 bg-white/95 dark:bg-[#0D0D11]/95 backdrop-blur-md border-b border-zinc-200 dark:border-white/10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
            alt="AFX CALL"
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-lg object-cover border border-white/10 shrink-0"
          />
          <span className="font-display text-sm font-extrabold tracking-tight text-zinc-900 dark:text-white whitespace-nowrap">
            AFX CALL
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              onClick={() => setActiveTab('admin')}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium ${
                activeTab === 'admin'
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Admin
            </button>
          )}
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {userAccount?.afxId}
          </span>
        </div>
      </header>

      {/* MAIN CONTENT VIEWPORT */}
      <main className="flex-1 min-w-0 pb-20 md:pb-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 md:pt-5">
          {/* Offline Connectivity Banner */}
          {!isOnline && (
            <div className="mb-4 rounded-xl bg-amber-500/15 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-500 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                Offline Mode — Cached UI active. Outgoing text messages will queue and sync automatically when internet returns.
              </span>
            </div>
          )}

          {/* One-Tap Call Notification Popup Permission Banner */}
          {notifPerm === 'default' && !dismissedNotifBanner && (
            <div className="mb-4 rounded-xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-red-500 shrink-0" />
                <p className="text-xs text-zinc-700 dark:text-zinc-300">
                  Enable system notification popups to see calling alerts even when using another tab or app.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => void handleEnableCallPopups()}
                  className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                >
                  Enable Popups
                </button>
                <button
                  onClick={handleDismissNotifBanner}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                  aria-label="Dismiss notification prompt"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Call Error Alert */}
          {callError && (
            <div className="mb-4 rounded-xl bg-red-600/15 border border-red-500/30 px-4 py-3 text-xs text-red-400 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{callError}</span>
              </div>
              <button
                onClick={clearCallError}
                className="p-1 text-red-300 hover:text-white shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeTab === 'home' && <HomeScreen onNavigate={setActiveTab} />}
          {activeTab === 'chats' && <ChatsScreen />}
          {activeTab === 'contacts' && <ContactsScreen onNavigate={setActiveTab} />}
          {activeTab === 'calls' && <CallsScreen onNavigate={setActiveTab} />}
          {activeTab === 'transcript' && <TranscriptScreen />}
          {activeTab === 'settings' && <SettingsScreen />}
          {activeTab === 'admin' && <AdminScreen />}
        </div>
      </main>

      {/* MOBILE FIXED 6-TAB BOTTOM BAR (60px + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0D0D11]/95 backdrop-blur-md border-t border-zinc-200 dark:border-white/10 pb-safe"
      >
        <div className="grid grid-cols-6 h-[58px]">
          {primaryTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'text-red-600 dark:text-red-500'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <span className="relative">
                  {tab.icon}
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                      {tab.badge > 9 ? '9+' : tab.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-medium tracking-tight truncate max-w-full px-0.5">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* FLOATING MISSED CALL NOTIFICATION BANNER */}
      {latestMissedAlert && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-[60px] md:top-5 left-3 right-3 md:left-auto md:right-5 md:w-[360px] z-50 rounded-2xl bg-white dark:bg-[#141419] border border-red-500/35 shadow-2xl shadow-black/25 dark:shadow-black/60 p-4"
        >
          <div className="flex items-start gap-3">
            <div className="relative shrink-0">
              <Avatar
                src={latestMissedAlert.peerPhoto}
                name={latestMissedAlert.peerName}
                size="md"
              />
              <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center ring-2 ring-white dark:ring-[#141419]">
                <PhoneMissed className="w-3 h-3" />
              </span>
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-red-500">
                    Missed Voice Call
                  </p>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                    {latestMissedAlert.peerName}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 tabular-nums truncate">
                    {latestMissedAlert.peerAfxId}
                    {formatRelativeTime(latestMissedAlert.createdAt)
                      ? ` · ${formatRelativeTime(latestMissedAlert.createdAt)}`
                      : ''}
                  </p>
                </div>
                <button
                  onClick={dismissMissedAlert}
                  className="p-1 -mr-1 -mt-1 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/10 shrink-0"
                  aria-label="Dismiss missed call alert"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={() => void handleMissedCallBack()}
                  className="flex-1 min-h-[36px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Call Back</span>
                </button>
                <button
                  onClick={() => void handleMissedCallMessage()}
                  className="flex-1 min-h-[36px] px-3 rounded-xl bg-zinc-100 dark:bg-white/10 hover:bg-zinc-200 dark:hover:bg-white/15 text-zinc-900 dark:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Message</span>
                </button>
                <button
                  onClick={handleMissedCallView}
                  className="min-h-[36px] px-3 rounded-xl border border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-600 dark:text-zinc-300 text-xs font-medium transition-colors"
                >
                  View
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GLOBAL FULL-SCREEN & MINIMIZED CALL OVERLAY */}
      <CallOverlay />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <CallProvider>
          <ChatProvider>
            <AppShell />
          </ChatProvider>
        </CallProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
