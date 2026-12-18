import React, { useState } from 'react';
import {
  Bluetooth,
  Captions,
  Check,
  ChevronDown,
  Languages,
  Maximize2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Save,
  ShieldCheck,
  Signal,
  SignalLow,
  Volume2,
  Volume1,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { Avatar } from './Avatar';
import { formatDuration } from '../utils/format';

export const CallOverlay: React.FC = () => {
  const { firebaseUser } = useAuth();
  const {
    callState,
    activeCall,
    incomingCall,
    callDurationSec,
    isMuted,
    audioOutput,
    isMinimized,
    isIncomingMinimized,
    stats,
    transcriptEntries,
    transcriptError,
    transcriptLang,
    translationEnabled,
    translationTarget,
    localTranscriptConsent,
    remoteTranscriptConsent,
    isTranscriptActive,
    acceptIncomingCall,
    rejectIncomingCall,
    endCall,
    toggleMute,
    setAudioOutputMode,
    setMinimized,
    setIncomingMinimized,
    toggleLiveTranscript,
    respondToTranscriptRequest,
    setTranscriptLang,
    setTranslationEnabled,
    setTranslationTarget,
    saveCurrentTranscript,
  } = useCall();

  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(true);
  const [savedNotice, setSavedNotice] = useState(false);

  const uid = firebaseUser?.uid || '';

  // 1a. COMPACT HEADS-UP INCOMING CALL NOTIFICATION POPUP
  if (incomingCall && callState === 'idle' && isIncomingMinimized) {
    return (
      <div
        role="alertdialog"
        aria-live="assertive"
        aria-label="Incoming call notification"
        className="fixed top-3 left-3 right-3 md:left-auto md:right-5 md:w-[380px] z-[9999] rounded-2xl bg-[#111116]/98 backdrop-blur-xl border border-emerald-500/40 shadow-2xl shadow-black/60 p-4 text-white"
      >
        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            <span className="absolute inset-0 rounded-full border border-emerald-400/50 animate-ping" />
            <Avatar src={incomingCall.callerPhoto} name={incomingCall.callerName} size="md" />
          </div>
          <button
            onClick={() => setIncomingMinimized(false)}
            className="flex-1 min-w-0 text-left"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Incoming Voice Call
            </p>
            <p className="text-sm font-bold text-white truncate">{incomingCall.callerName}</p>
            <p className="text-[11px] font-mono text-zinc-400 tabular-nums truncate">
              {incomingCall.callerAfxId} · Ringing...
            </p>
          </button>
          <button
            onClick={() => setIncomingMinimized(false)}
            className="min-h-[36px] min-w-[36px] rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center text-white shrink-0"
            aria-label="Expand incoming call"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            onClick={() => void rejectIncomingCall()}
            className="min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 active:scale-[0.98] transition-all text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Decline</span>
          </button>
          <button
            onClick={() => void acceptIncomingCall()}
            className="min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] transition-all text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Phone className="w-4 h-4" />
            <span>Accept</span>
          </button>
        </div>
      </div>
    );
  }

  // 1b. FULL-SCREEN INCOMING CALL SCREEN
  if (incomingCall && callState === 'idle') {
    return (
      <div
        role="alertdialog"
        aria-live="assertive"
        aria-label="Incoming voice call"
        className="fixed inset-0 z-[9999] flex flex-col items-center justify-between bg-[#070709]/98 backdrop-blur-xl text-white px-6 py-10"
      >
        <div className="w-full max-w-md flex items-center justify-between gap-2">
          <button
            onClick={() => setIncomingMinimized(true)}
            className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
            aria-label="Minimize incoming call to popup"
          >
            <ChevronDown className="w-4 h-4" />
            <span>Popup</span>
          </button>
          <div className="text-right space-y-0.5">
            <p className="text-[11px] font-medium tracking-widest text-zinc-400">AFX CALL · INCOMING</p>
            <p className="text-[11px] text-zinc-500">Encrypted DTLS-SRTP</p>
          </div>
        </div>

        <div className="flex flex-col items-center text-center space-y-6">
          <div className="relative flex items-center justify-center">
            <span className="afx-ring-pulse absolute w-36 h-36 rounded-full border border-red-500/40" />
            <span className="afx-ring-pulse-delayed absolute w-44 h-44 rounded-full border border-red-500/20" />
            <Avatar src={incomingCall.callerPhoto} name={incomingCall.callerName} size="xl" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-3xl font-bold tracking-tight text-white">
              {incomingCall.callerName}
            </h2>
            <p className="font-mono text-sm text-zinc-400 tabular-nums">{incomingCall.callerAfxId}</p>
            <p className="text-sm text-red-400 font-medium pt-1">Ringing...</p>
          </div>
        </div>

        <div className="w-full max-w-xs flex items-center justify-around pb-4">
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={() => void rejectIncomingCall()}
              className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 active:scale-95 transition-transform flex items-center justify-center shadow-lg shadow-red-900/40"
              aria-label="Decline call"
            >
              <PhoneOff className="w-7 h-7 text-white" />
            </button>
            <span className="text-xs text-zinc-400 font-medium">Decline</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              onClick={() => void acceptIncomingCall()}
              className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-500 active:scale-95 transition-transform flex items-center justify-center shadow-lg shadow-emerald-900/40"
              aria-label="Accept call"
            >
              <Phone className="w-7 h-7 text-white" />
            </button>
            <span className="text-xs text-zinc-400 font-medium">Accept</span>
          </div>
        </div>
      </div>
    );
  }

  if (callState === 'idle' || !activeCall) return null;

  const isCaller = activeCall.callerId === uid;
  const peerName = isCaller ? activeCall.calleeName : activeCall.callerName;
  const peerAfxId = isCaller ? activeCall.calleeAfxId : activeCall.callerAfxId;
  const peerPhoto = isCaller ? activeCall.calleePhoto : activeCall.callerPhoto;

  const stateLabel: Record<string, string> = {
    calling: 'Calling...',
    ringing: 'Ringing...',
    connecting: 'Connecting audio...',
    connected: formatDuration(callDurationSec),
    reconnecting: 'Reconnecting...',
    busy: 'User is busy',
    rejected: 'Call declined',
    missed: 'No answer',
    ended: 'Call ended',
    failed: 'Connection failed',
  };

  const qualityLabel: Record<string, { text: string; color: string }> = {
    excellent: { text: 'Excellent connection', color: 'text-emerald-400' },
    good: { text: 'Good connection', color: 'text-zinc-300' },
    weak: { text: 'Weak connection', color: 'text-amber-400' },
    reconnecting: { text: 'Reconnecting', color: 'text-amber-400' },
    unavailable: { text: 'Network unavailable', color: 'text-red-400' },
  };

  // 2. MINIMIZED CALL POPUP BAR (allows chatting or browsing contacts while calling)
  if (isMinimized) {
    const isDialing = callState === 'calling' || callState === 'ringing' || callState === 'connecting';
    return (
      <div
        role="status"
        aria-live="polite"
        className={`fixed top-3 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-1.5rem)] max-w-lg rounded-2xl bg-[#141418]/98 backdrop-blur-lg border shadow-2xl shadow-black/60 px-4 py-2.5 flex items-center justify-between gap-3 text-white ${
          isDialing ? 'border-red-500/45' : 'border-emerald-500/35'
        }`}
      >
        <button
          onClick={() => setMinimized(false)}
          className="flex items-center gap-3 min-w-0 text-left flex-1"
        >
          <div className="relative shrink-0">
            {isDialing && (
              <span className="absolute -inset-0.5 rounded-full border border-red-500/60 animate-ping" />
            )}
            <Avatar src={peerPhoto} name={peerName} size="sm" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate text-white">{peerName}</p>
            <p
              className={`text-xs font-mono tabular-nums truncate ${
                isDialing ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {stateLabel[callState] || callState}
              {peerAfxId ? ` · ${peerAfxId}` : ''}
              {isTranscriptActive ? ' · Live Transcript' : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={toggleMute}
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-colors ${
              isMuted ? 'bg-white text-zinc-900' : 'bg-white/10 text-white hover:bg-white/15'
            }`}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setMinimized(false)}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center text-white"
            aria-label="Expand call"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => void endCall()}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-red-600 hover:bg-red-700 flex items-center justify-center text-white"
            aria-label="End call"
          >
            <PhoneOff className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const pendingRemoteConsentRequest =
    callState === 'connected' && remoteTranscriptConsent && !localTranscriptConsent;

  const qInfo = qualityLabel[stats.quality] || qualityLabel.good;

  // 3. FULL-SCREEN OUTGOING & ACTIVE CALL INTERFACE
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col bg-[#08080A] text-white overflow-y-auto">
      {/* Top Bar */}
      <div className="flex items-center justify-between px-5 pt-safe py-4 border-b border-white/5 shrink-0">
        <button
          onClick={() => setMinimized(true)}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl hover:bg-white/5 text-sm text-zinc-300"
        >
          <ChevronDown className="w-4 h-4" />
          <span>Minimize</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          <span>AFX CALL · DTLS-SRTP</span>
        </div>

        <div className="min-w-[80px] text-right text-xs font-mono text-zinc-500">
          {stats.codec}
        </div>
      </div>

      {/* Main Content Split (Responsive Desktop & Mobile) */}
      <div className="flex-1 flex flex-col lg:flex-row items-stretch max-w-6xl w-full mx-auto px-5 py-6 gap-6">
        {/* Left / Center Caller Presence & Controls */}
        <div className="flex-1 flex flex-col items-center justify-between py-2">
          <div className="flex flex-col items-center text-center space-y-5 mt-2">
            <div className="relative flex items-center justify-center">
              {(callState === 'calling' || callState === 'ringing') && (
                <>
                  <span className="afx-ring-pulse absolute w-36 h-36 rounded-full border border-red-500/35" />
                  <span className="afx-ring-pulse-delayed absolute w-44 h-44 rounded-full border border-red-500/15" />
                </>
              )}
              <Avatar src={peerPhoto} name={peerName} size="xl" />
            </div>

            <div className="space-y-1.5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                {peerName}
              </h2>
              <p className="font-mono text-sm text-zinc-400 tabular-nums">{peerAfxId}</p>
              <p
                className={`text-base font-mono font-medium tabular-nums pt-1 ${
                  callState === 'connected'
                    ? 'text-emerald-400'
                    : callState === 'failed' || callState === 'rejected'
                      ? 'text-red-400'
                      : 'text-zinc-300'
                }`}
              >
                {stateLabel[callState] || callState}
              </p>
            </div>

            {/* Live Connection Quality Metrics */}
            {callState === 'connected' && (
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-zinc-400 font-mono tabular-nums">
                <span className={`inline-flex items-center gap-1.5 font-sans font-medium ${qInfo.color}`}>
                  {stats.quality === 'weak' || stats.quality === 'unavailable' ? (
                    <SignalLow className="w-3.5 h-3.5" />
                  ) : (
                    <Signal className="w-3.5 h-3.5" />
                  )}
                  {qInfo.text}
                </span>
                <span aria-hidden="true">·</span>
                <span>{stats.rttMs > 0 ? `${stats.rttMs} ms` : 'Measuring RTT'}</span>
                <span aria-hidden="true">·</span>
                <span>{stats.bitrateKbps > 0 ? `${stats.bitrateKbps} kbps` : 'Opus Adaptive'}</span>
                <span aria-hidden="true">·</span>
                <span>STUN Direct P2P</span>
              </div>
            )}

            {/* Mutual Consent Notification Banner for Live Transcription */}
            {pendingRemoteConsentRequest && (
              <div className="w-full max-w-md rounded-2xl bg-[#16161C] border border-red-500/30 p-4 text-left space-y-3">
                <div className="flex items-start gap-3">
                  <Captions className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">
                      {peerName} requested Live Transcription
                    </p>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      AFX CALL requires consent from both participants before converting call speech to text. Raw call audio is not stored.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void respondToTranscriptRequest(true)}
                    className="flex-1 min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    Allow Transcript
                  </button>
                  <button
                    onClick={() => void respondToTranscriptRequest(false)}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                  >
                    <X className="w-4 h-4" />
                    Decline
                  </button>
                </div>
              </div>
            )}

            {callState === 'connected' && localTranscriptConsent && !remoteTranscriptConsent && (
              <p className="text-xs text-amber-400">
                Waiting for {peerName} to accept Live Transcription consent...
              </p>
            )}
          </div>

          {/* Smartphone Call Controls Grid */}
          <div className="w-full max-w-sm space-y-6 pt-8 pb-4">
            <div className="grid grid-cols-4 gap-3">
              <button
                onClick={toggleMute}
                className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-2xl border transition-colors min-h-[72px] ${
                  isMuted
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#141418] text-zinc-200 border-white/10 hover:bg-[#1C1C22]'
                }`}
              >
                {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                <span className="text-[11px] font-medium">{isMuted ? 'Unmute' : 'Mute'}</span>
              </button>

              <button
                onClick={() => void setAudioOutputMode(audioOutput === 'speaker' ? 'earpiece' : 'speaker')}
                className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-2xl border transition-colors min-h-[72px] ${
                  audioOutput === 'speaker'
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#141418] text-zinc-200 border-white/10 hover:bg-[#1C1C22]'
                }`}
              >
                {audioOutput === 'speaker' ? <Volume2 className="w-5 h-5" /> : <Volume1 className="w-5 h-5" />}
                <span className="text-[11px] font-medium">
                  {audioOutput === 'speaker' ? 'Speaker' : 'Earpiece'}
                </span>
              </button>

              <button
                onClick={() => void setAudioOutputMode(audioOutput === 'bluetooth' ? 'earpiece' : 'bluetooth')}
                className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-2xl border transition-colors min-h-[72px] ${
                  audioOutput === 'bluetooth'
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#141418] text-zinc-200 border-white/10 hover:bg-[#1C1C22]'
                }`}
              >
                <Bluetooth className="w-5 h-5" />
                <span className="text-[11px] font-medium">Bluetooth</span>
              </button>

              <button
                onClick={() => {
                  setShowTranscriptDrawer(true);
                  void toggleLiveTranscript();
                }}
                disabled={callState !== 'connected'}
                className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-2xl border transition-colors min-h-[72px] disabled:opacity-40 ${
                  localTranscriptConsent
                    ? 'bg-red-600/20 text-red-400 border-red-500/50'
                    : 'bg-[#141418] text-zinc-200 border-white/10 hover:bg-[#1C1C22]'
                }`}
              >
                <Captions className="w-5 h-5" />
                <span className="text-[11px] font-medium">Transcript</span>
              </button>
            </div>

            <div className="flex justify-center">
              <button
                onClick={() => void endCall()}
                className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 active:scale-95 transition-transform flex items-center justify-center shadow-lg shadow-red-900/40"
                aria-label="End call"
              >
                <PhoneOff className="w-7 h-7 text-white" />
              </button>
            </div>
          </div>
        </div>

        {/* Right / Bottom Live Transcript Panel (visible when enabled or requested) */}
        {showTranscriptDrawer && (isTranscriptActive || transcriptEntries.length > 0 || localTranscriptConsent) && (
          <div className="lg:w-[400px] flex flex-col rounded-2xl bg-[#111115] border border-white/10 overflow-hidden max-h-[45vh] lg:max-h-none">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-white">AFX CALL — Live Transcript</p>
                <p className="text-[11px] text-zinc-400">
                  {isTranscriptActive ? 'Mutual consent active · Real-time captions' : 'Waiting for mutual consent'}
                </p>
              </div>
              {transcriptEntries.length > 0 && (
                <button
                  onClick={async () => {
                    const ok = await saveCurrentTranscript();
                    if (ok) {
                      setSavedNotice(true);
                      window.setTimeout(() => setSavedNotice(false), 2500);
                    }
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savedNotice ? 'Saved' : 'Save'}</span>
                </button>
              )}
            </div>

            {/* Language & Translation Controls */}
            <div className="px-4 py-2.5 border-b border-white/5 flex flex-wrap items-center justify-between gap-2 bg-[#0D0D10]">
              <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-lg">
                {(['auto', 'en', 'bn'] as const).map((lang) => (
                  <button
                    key={lang}
                    onClick={() => setTranscriptLang(lang)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                      transcriptLang === lang ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {lang === 'auto' ? 'Auto' : lang === 'en' ? 'English' : 'বাংলা'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setTranslationEnabled(!translationEnabled)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 border transition-colors ${
                    translationEnabled
                      ? 'bg-white/10 text-white border-white/20'
                      : 'text-zinc-400 border-white/10 hover:text-white'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>Translate</span>
                </button>
                {translationEnabled && (
                  <button
                    onClick={() => setTranslationTarget(translationTarget === 'en' ? 'bn' : 'en')}
                    className="px-2 py-1 rounded-lg bg-white/5 text-xs text-zinc-300 hover:text-white"
                  >
                    → {translationTarget === 'en' ? 'EN' : 'বাংলা'}
                  </button>
                )}
              </div>
            </div>

            {transcriptError && (
              <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 text-xs text-amber-300">
                {transcriptError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {transcriptEntries.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">
                  {isTranscriptActive
                    ? 'Listening... Start speaking in English or Bangla.'
                    : 'Transcript lines will appear here once both participants accept.'}
                </p>
              ) : (
                transcriptEntries.map((entry) => (
                  <div key={entry.id} className="space-y-0.5">
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                      <span className={entry.isLocal ? 'text-red-400 font-semibold' : 'text-zinc-200 font-semibold'}>
                        {entry.speakerName}
                      </span>
                      <span aria-hidden="true">—</span>
                      <span className="font-mono tabular-nums">{formatDuration(entry.offsetSec)}</span>
                      {!entry.isFinal && <span className="italic text-zinc-500">live</span>}
                    </div>
                    <p className={`text-sm leading-relaxed ${entry.isFinal ? 'text-zinc-100' : 'text-zinc-400 italic'}`}>
                      {entry.text}
                    </p>
                    {entry.translatedText && (
                      <p className="text-xs text-emerald-400/90 leading-relaxed">
                        {entry.translatedText}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <div className="py-3 text-center text-[11px] text-zinc-600 shrink-0">
        AFX CALL · Developed by AFX Tech
      </div>
    </div>
  );
};
