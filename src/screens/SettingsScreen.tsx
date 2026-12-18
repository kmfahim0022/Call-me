import React, { useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Bell,
  Captions,
  CheckCircle2,
  Info,
  LogOut,
  MessageSquare,
  Moon,
  Play,
  Shield,
  Sun,
  Trash2,
  User,
  Volume2,
} from 'lucide-react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../services/firebase/config';
import { unblockUserAccount } from '../services/firebase/DirectoryService';
import { toneGenerator } from '../services/audio/ToneGenerator';
import {
  getNotificationCapability,
  requestNotificationPermission,
  showIncomingCallNotification,
} from '../services/notifications/NotificationService';
import { PUBLIC_STUN_SERVERS, getEffectiveNetworkType } from '../services/webrtc/WebRTCManager';
import { Avatar } from '../components/Avatar';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { BlockedUser } from '../types';

type SettingsSection =
  | 'profile'
  | 'audio'
  | 'transcript'
  | 'notifications'
  | 'chat'
  | 'privacy'
  | 'about';

interface DiagnosticsResult {
  micStatus: string;
  stunStatus: string;
  opusSupported: boolean;
  networkType: string;
  gatherMs: number;
}

export const SettingsScreen: React.FC = () => {
  const {
    firebaseUser,
    userAccount,
    publicProfile,
    updateProfileData,
    updateSettings,
    signOutUser,
    deleteUserAccount,
  } = useAuth();

  const uid = firebaseUser?.uid || '';
  const settings = userAccount?.settings;

  const [section, setSection] = useState<SettingsSection>('profile');
  const [displayName, setDisplayName] = useState(userAccount?.displayName || '');
  const [username, setUsername] = useState(userAccount?.username || '');
  const [bio, setBio] = useState(publicProfile?.bio || '');
  const [photoURL, setPhotoURL] = useState(userAccount?.photoURL || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [notifPerm, setNotifPerm] = useState(getNotificationCapability().permission);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState<DiagnosticsResult | null>(null);

  useEffect(() => {
    setDisplayName(userAccount?.displayName || '');
    setUsername(userAccount?.username || '');
    setPhotoURL(userAccount?.photoURL || '');
    setBio(publicProfile?.bio || '');
  }, [userAccount, publicProfile]);

  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'users', uid, 'blocked'), limit(100));
    return onSnapshot(
      q,
      (snap) => setBlockedUsers(snap.docs.map((d) => d.data() as BlockedUser)),
      () => {}
    );
  }, [uid]);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices.enumerateDevices().then((devices) => {
      setInputDevices(devices.filter((d) => d.kind === 'audioinput'));
      setOutputDevices(devices.filter((d) => d.kind === 'audiooutput'));
    });
  }, []);

  if (!userAccount || !settings) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await updateProfileData({ displayName, username, bio, photoURL });
      setStatusMsg('Profile updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const runNetworkDiagnostics = async () => {
    setDiagRunning(true);
    setDiagResult(null);
    const started = performance.now();
    let micStatus = 'Not tested';
    let stunStatus = 'Failed';
    let opusSupported = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStatus = `Accessible (${stream.getAudioTracks()[0]?.label || 'Default Microphone'})`;
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      micStatus = 'Permission denied or no microphone';
    }

    try {
      const pc = new RTCPeerConnection({ iceServers: PUBLIC_STUN_SERVERS });
      pc.createDataChannel('diag');
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      opusSupported = Boolean(offer.sdp && offer.sdp.toLowerCase().includes('opus/48000'));
      await pc.setLocalDescription(offer);

      const gatheredTypes = await new Promise<Set<string>>((resolve) => {
        const types = new Set<string>();
        const timeout = window.setTimeout(() => resolve(types), 3500);
        pc.onicecandidate = (e) => {
          if (e.candidate?.candidate) {
            const match = e.candidate.candidate.match(/ typ ([a-z]+)/);
            if (match) types.add(match[1]);
          } else {
            window.clearTimeout(timeout);
            resolve(types);
          }
        };
      });
      pc.close();

      if (gatheredTypes.has('srflx')) {
        stunStatus = `Public STUN Reachable (candidates: ${Array.from(gatheredTypes).join(', ')})`;
      } else if (gatheredTypes.has('host')) {
        stunStatus = 'Local host only (STUN blocked or offline)';
      }
    } catch {
      stunStatus = 'WebRTC RTCPeerConnection unavailable';
    }

    setDiagResult({
      micStatus,
      stunStatus,
      opusSupported,
      networkType: getEffectiveNetworkType(),
      gatherMs: Math.round(performance.now() - started),
    });
    setDiagRunning(false);
  };

  const ToggleRow: React.FC<{
    label: string;
    description: string;
    checked: boolean;
    onChange: (next: boolean) => void;
  }> = ({ label, description, checked, onChange }) => (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-900 dark:text-white">{label}</p>
        <p className="text-xs text-zinc-500">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-red-600' : 'bg-zinc-300 dark:bg-zinc-700'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${
            checked ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'profile', label: 'Account & Profile', icon: <User className="w-4 h-4" /> },
    { id: 'audio', label: 'Audio & Diagnostics', icon: <Volume2 className="w-4 h-4" /> },
    { id: 'transcript', label: 'Live Transcription', icon: <Captions className="w-4 h-4" /> },
    { id: 'notifications', label: 'Notifications & DND', icon: <Bell className="w-4 h-4" /> },
    { id: 'chat', label: 'Chat & Appearance', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'privacy', label: 'Privacy & Blocked', icon: <Shield className="w-4 h-4" /> },
    { id: 'about', label: 'About AFX CALL', icon: <Info className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">Settings</h1>
          <p className="text-xs text-zinc-500">
            Configure your AFX ID profile, HD voice engine, transcription, chat privacy, and app theme.
          </p>
        </div>
        <button
          onClick={() => void signOutUser()}
          className="min-h-[40px] px-4 rounded-xl border border-zinc-300 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/5 inline-flex items-center gap-2"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Settings Navigation */}
        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-2 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setSection(item.id);
                setStatusMsg(null);
                setErrorMsg(null);
              }}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors ${
                section === item.id
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Settings Detail Panel */}
        <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 sm:p-6 space-y-6">
          {statusMsg && (
            <div className="rounded-xl bg-emerald-600/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-500 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl bg-red-600/10 border border-red-500/30 px-4 py-2.5 text-xs text-red-400">
              {errorMsg}
            </div>
          )}

          {/* ACCOUNT & PROFILE */}
          {section === 'profile' && (
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <Avatar src={photoURL} name={displayName || userAccount.displayName} size="lg" />
                <div>
                  <p className="font-mono text-base font-bold text-zinc-900 dark:text-white">
                    {userAccount.afxId}
                  </p>
                  <p className="text-xs text-zinc-500">{userAccount.email} (Private · never shown publicly)</p>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-500">Display Name</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-500">Username</label>
                    <input
                      type="text"
                      required
                      maxLength={32}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3.5 text-sm font-mono text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Profile Picture URL</label>
                  <input
                    type="url"
                    maxLength={1000}
                    value={photoURL}
                    onChange={(e) => setPhotoURL(e.target.value)}
                    placeholder="https://..."
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Bio / Status Note</label>
                  <input
                    type="text"
                    maxLength={160}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[44px] px-6 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </button>
              </form>

              <div className="border-t border-zinc-200 dark:border-white/10 pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-red-500">Danger Zone · Account Deletion</h3>
                <p className="text-xs text-zinc-500">
                  Permanently delete your AFX CALL account, public AFX ID, saved contacts, call history, and private transcripts.
                </p>
                {!confirmDelete ? (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="min-h-[40px] px-4 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-xs font-semibold inline-flex items-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete My Account</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      disabled={deleting}
                      onClick={async () => {
                        setDeleting(true);
                        try {
                          await deleteUserAccount();
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Account deletion failed.');
                          setDeleting(false);
                          setConfirmDelete(false);
                        }
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      {deleting ? 'Deleting...' : 'Confirm Permanent Deletion'}
                    </button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-[40px] px-4 rounded-xl bg-zinc-200 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* AUDIO & DIAGNOSTICS */}
          {section === 'audio' && (
            <div className="space-y-5 divide-y divide-zinc-200 dark:divide-white/10">
              <div className="space-y-1">
                <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
                  HD Opus Voice Engine
                </h2>
                <ToggleRow
                  label="Acoustic Echo Cancellation"
                  description="Suppress speaker-to-microphone acoustic echo during calls."
                  checked={settings.echoCancellation}
                  onChange={(v) => void updateSettings({ echoCancellation: v })}
                />
                <ToggleRow
                  label="Background Noise Suppression"
                  description="Filter ambient traffic, fan, and room noise."
                  checked={settings.noiseSuppression}
                  onChange={(v) => void updateSettings({ noiseSuppression: v })}
                />
                <ToggleRow
                  label="Automatic Gain Control (AGC)"
                  description="Balance microphone loudness across whispers and loud speech."
                  checked={settings.autoGainControl}
                  onChange={(v) => void updateSettings({ autoGainControl: v })}
                />
                <ToggleRow
                  label="Adaptive Bitrate (2G/3G/4G/5G/Wi-Fi)"
                  description="Automatically reduce Opus bitrate on weak connections to prevent dropouts."
                  checked={settings.adaptiveBitrate}
                  onChange={(v) => void updateSettings({ adaptiveBitrate: v })}
                />
              </div>

              <div className="pt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Microphone Input</label>
                  <select
                    value={settings.preferredInputId}
                    onChange={(e) => void updateSettings({ preferredInputId: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-xs text-zinc-900 dark:text-white"
                  >
                    <option value="default">System Default Microphone</option>
                    {inputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Microphone (${d.deviceId.slice(0, 6)})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Audio Output / Bluetooth</label>
                  <select
                    value={settings.preferredOutputId}
                    onChange={(e) => void updateSettings({ preferredOutputId: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-xs text-zinc-900 dark:text-white"
                  >
                    <option value="default">System Default Output</option>
                    {outputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Speaker (${d.deviceId.slice(0, 6)})`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pt-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-zinc-900 dark:text-white">Custom Ringtone</p>
                    <p className="text-xs text-zinc-500">Choose your incoming AFX CALL ringtone pattern.</p>
                  </div>
                  <button
                    onClick={() => {
                      toneGenerator.startIncomingRingtone(settings.ringtone, false);
                      window.setTimeout(() => toneGenerator.stop(), 1400);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" /> Preview
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['classic', 'minimal', 'pulse'] as const).map((r) => (
                    <button
                      key={r}
                      onClick={() => void updateSettings({ ringtone: r })}
                      className={`min-h-[40px] rounded-xl text-xs font-medium capitalize border transition-colors ${
                        settings.ringtone === r
                          ? 'bg-red-600 text-white border-red-600'
                          : 'border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {/* Real WebRTC Network & Audio Diagnostics */}
              <div className="pt-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Activity className="w-4 h-4 text-red-500" />
                      <span>WebRTC &amp; Network Diagnostics</span>
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Test real microphone access, Opus codec negotiation, and public STUN reachability.
                    </p>
                  </div>
                  <button
                    onClick={() => void runNetworkDiagnostics()}
                    disabled={diagRunning}
                    className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                  >
                    {diagRunning ? 'Testing...' : 'Run Diagnostics'}
                  </button>
                </div>

                {diagResult && (
                  <div className="rounded-xl bg-zinc-100 dark:bg-[#0C0C10] border border-zinc-200 dark:border-white/10 p-4 space-y-2 text-xs font-mono">
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Microphone:</span>
                      <span className="text-zinc-900 dark:text-zinc-100 text-right">{diagResult.micStatus}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Public STUN / ICE:</span>
                      <span className="text-zinc-900 dark:text-zinc-100 text-right">{diagResult.stunStatus}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Opus 48kHz Codec:</span>
                      <span className={diagResult.opusSupported ? 'text-emerald-500' : 'text-red-500'}>
                        {diagResult.opusSupported ? 'Supported' : 'Not detected'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Network / Gather Time:</span>
                      <span className="text-zinc-900 dark:text-zinc-100 tabular-nums">
                        {diagResult.networkType} · {diagResult.gatherMs} ms
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TRANSCRIPTION SETTINGS */}
          {section === 'transcript' && (
            <div className="space-y-4 divide-y divide-zinc-200 dark:divide-white/10">
              <div>
                <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white mb-2">
                  Live Transcription Preferences
                </h2>
                <ToggleRow
                  label="Request Live Transcript by Default"
                  description="Automatically send a consent request to the remote participant when calls connect."
                  checked={settings.transcriptEnabledByDefault}
                  onChange={(v) => void updateSettings({ transcriptEnabledByDefault: v })}
                />
                <ToggleRow
                  label="Enable Real-Time Translation Mode"
                  description="Translate finalized utterances via AFX CALL secure server-side interpreter."
                  checked={settings.translationMode}
                  onChange={(v) => void updateSettings({ translationMode: v })}
                />
                <ToggleRow
                  label="Auto-Save Private Call Transcripts"
                  description="Save completed call transcripts to your private account library."
                  checked={settings.autoSaveTranscript}
                  onChange={(v) => void updateSettings({ autoSaveTranscript: v })}
                />
              </div>

              <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Recognition Language</label>
                  <select
                    value={settings.transcriptLanguage}
                    onChange={(e) =>
                      void updateSettings({
                        transcriptLanguage: e.target.value as 'auto' | 'en' | 'bn',
                      })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="auto">Automatic Detection</option>
                    <option value="en">English (en-US)</option>
                    <option value="bn">Bangla / বাংলা (bn-BD)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Translation Target</label>
                  <select
                    value={settings.translationTarget}
                    onChange={(e) =>
                      void updateSettings({ translationTarget: e.target.value as 'en' | 'bn' })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="en">English</option>
                    <option value="bn">Bangla (বাংলা)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* NOTIFICATIONS & BACKGROUND CALLING */}
          {section === 'notifications' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-zinc-100 dark:bg-[#18181F] p-4">
                <div>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                    Browser / Device Notification Permission
                  </p>
                  <p className="text-xs text-zinc-500">
                    Current status: <strong className="capitalize">{notifPerm}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {notifPerm !== 'granted' ? (
                    <button
                      onClick={async () => {
                        const res = await requestNotificationPermission();
                        setNotifPerm(res);
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                    >
                      Enable Notifications
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        toneGenerator.startIncomingRingtone(settings.ringtone, true);
                        window.setTimeout(() => toneGenerator.stop(), 1600);
                        showIncomingCallNotification(
                          'test_popup',
                          'AFX Test Caller',
                          userAccount.afxId
                        );
                        setStatusMsg('Test calling notification popup sent.');
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-zinc-200 dark:bg-white/10 hover:bg-zinc-300 dark:hover:bg-white/15 text-zinc-900 dark:text-white text-xs font-semibold"
                    >
                      Test Call Popup
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-zinc-200 dark:divide-white/10">
                <ToggleRow
                  label="Do Not Disturb (DND) Mode"
                  description="Automatically reply Busy to incoming calls and suppress chimes."
                  checked={settings.dndMode}
                  onChange={(v) => void updateSettings({ dndMode: v })}
                />
                <ToggleRow
                  label="Incoming Call Alerts"
                  description="Ring and display incoming call notifications."
                  checked={settings.callNotifications}
                  onChange={(v) => void updateSettings({ callNotifications: v })}
                />
                <ToggleRow
                  label="New Chat Message Alerts"
                  description="Show preview notifications for unread private messages."
                  checked={settings.messageNotifications}
                  onChange={(v) => void updateSettings({ messageNotifications: v })}
                />
                <ToggleRow
                  label="Notification Sound"
                  description="Play tactile chime when new messages arrive."
                  checked={settings.notificationSound}
                  onChange={(v) => void updateSettings({ notificationSound: v })}
                />
                <ToggleRow
                  label="Mute All Notifications"
                  description="Silence all calling and messaging alerts temporarily."
                  checked={settings.muteAllNotifications}
                  onChange={(v) => void updateSettings({ muteAllNotifications: v })}
                />
              </div>

              <div className="rounded-xl border border-zinc-200 dark:border-white/10 p-4 text-xs text-zinc-500 leading-relaxed space-y-1.5">
                <p className="font-semibold text-zinc-800 dark:text-zinc-200">
                  Background Calling Architecture Note
                </p>
                <p>
                  Web browsers and PWAs deliver incoming calls reliably while the tab or PWA is open or active in memory, but cannot guarantee wake-up after a browser is force-stopped by the OS. For full lock-screen and killed-app incoming calls on Android 8+, build the included Capacitor Android project with Firebase Cloud Messaging (FCM) high-priority data payloads and Android Foreground Service.
                </p>
              </div>
            </div>
          )}

          {/* CHAT & APPEARANCE */}
          {section === 'chat' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <label className="text-xs font-medium text-zinc-500">Application Theme</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => void updateSettings({ theme: 'dark' })}
                    className={`min-h-[44px] rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2 ${
                      settings.theme === 'dark'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    <Moon className="w-4 h-4" /> Obsidian Dark (Default)
                  </button>
                  <button
                    onClick={() => void updateSettings({ theme: 'light' })}
                    className={`min-h-[44px] rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2 ${
                      settings.theme === 'light'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    <Sun className="w-4 h-4" /> Crisp Light
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Interface Language</label>
                  <select
                    value={settings.language}
                    onChange={(e) => void updateSettings({ language: e.target.value as 'en' | 'bn' })}
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="en">English</option>
                    <option value="bn">বাংলা (Bangla)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Chat Text Size</label>
                  <select
                    value={settings.chatTextSize}
                    onChange={(e) =>
                      void updateSettings({ chatTextSize: e.target.value as 'sm' | 'md' | 'lg' })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="sm">Compact</option>
                    <option value="md">Standard</option>
                    <option value="lg">Large</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Chat Wallpaper Surface</label>
                  <select
                    value={settings.chatWallpaper}
                    onChange={(e) =>
                      void updateSettings({
                        chatWallpaper: e.target.value as
                          | 'obsidian'
                          | 'carbon'
                          | 'slate'
                          | 'crimson-subtle',
                      })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="obsidian">Deep Obsidian</option>
                    <option value="carbon">Matte Carbon</option>
                    <option value="slate">Midnight Slate</option>
                    <option value="crimson-subtle">Subtle Crimson Tint</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500">Media Auto-Download</label>
                  <select
                    value={settings.mediaAutoDownload}
                    onChange={(e) =>
                      void updateSettings({
                        mediaAutoDownload: e.target.value as 'always' | 'wifi' | 'never',
                      })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm text-zinc-900 dark:text-white"
                  >
                    <option value="always">Always</option>
                    <option value="wifi">Wi-Fi Only</option>
                    <option value="never">Manual Tap Only</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* PRIVACY & BLOCKED USERS */}
          {section === 'privacy' && (
            <div className="space-y-5">
              <div className="divide-y divide-zinc-200 dark:divide-white/10">
                <ToggleRow
                  label="Discoverable by AFX ID & Username"
                  description="Allow other authenticated users to look up your profile in AFX Directory."
                  checked={settings.searchable}
                  onChange={(v) => void updateSettings({ searchable: v })}
                />
                <ToggleRow
                  label="Show Last Seen"
                  description="Display your last active time to contacts and chat participants."
                  checked={settings.showLastSeen}
                  onChange={(v) => void updateSettings({ showLastSeen: v })}
                />
                <ToggleRow
                  label="Send Read Receipts"
                  description="Let chat contacts see double blue ticks when you read their messages."
                  checked={settings.readReceipts}
                  onChange={(v) => void updateSettings({ readReceipts: v })}
                />
              </div>

              <div className="border-t border-zinc-200 dark:border-white/10 pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                  <Ban className="w-4 h-4 text-red-500" />
                  <span>Blocked Users ({blockedUsers.length})</span>
                </h3>
                {blockedUsers.length === 0 ? (
                  <p className="text-xs text-zinc-500">You have not blocked any accounts.</p>
                ) : (
                  <div className="divide-y divide-zinc-200 dark:divide-white/10 rounded-xl border border-zinc-200 dark:border-white/10 overflow-hidden">
                    {blockedUsers.map((b) => (
                      <div key={b.blockedUid} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-zinc-900 dark:text-white">
                            {b.displayName}
                          </p>
                          <p className="text-xs font-mono text-zinc-500">{b.afxId}</p>
                        </div>
                        <button
                          onClick={() => void unblockUserAccount(uid, b.blockedUid)}
                          className="min-h-[36px] px-3 rounded-lg bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white hover:bg-red-600 hover:text-white transition-colors"
                        >
                          Unblock
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ABOUT AFX CALL */}
          {section === 'about' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                <img
                  src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
                  alt="AFX CALL"
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-2xl object-cover border border-white/10"
                />
                <div>
                  <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                    AFX CALL
                  </h2>
                  <p className="text-xs text-zinc-500">Developed by AFX Tech · Web, PWA &amp; Android Capacitor</p>
                </div>
              </div>

              <PWAInstallButton />

              <div className="space-y-2.5 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                <p>
                  <strong>Required Permissions:</strong> AFX CALL requests Microphone access only when placing/answering a voice call, recording a voice note, or running Live Transcription. Notification permissions are requested only when enabled. Optional device contact picking is strictly opt-in.
                </p>
                <p>
                  <strong>Security &amp; Encryption:</strong> Voice calls use WebRTC DTLS-SRTP media encryption. Chat messages and signaling are protected by HTTPS/TLS and strict Firebase Firestore Security Rules. Administrators cannot read private messages, read private transcripts, or listen to private calls.
                </p>
                <p>
                  <strong>Planned Architecture Roadmap (Not Yet Operational):</strong> Group voice calling, multi-device call forwarding, and verified end-to-end encrypted chat key exchange are architected for upcoming releases and intentionally hidden until fully tested.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
