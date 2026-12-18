import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PWAInstallButton } from '../components/PWAInstallButton';

type AuthMode = 'login' | 'register' | 'reset';

export const AuthScreen: React.FC = () => {
  const {
    firebaseUser,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resendVerificationEmail,
    sendPasswordReset,
    signOutUser,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [showLegal, setShowLegal] = useState<'privacy' | 'terms' | null>(null);

  const needsVerification = Boolean(
    firebaseUser &&
      !firebaseUser.emailVerified &&
      !firebaseUser.providerData.some((p) => p.providerId === 'google.com')
  );

  const handleGoogle = async () => {
    clearAuthError();
    setInfoMessage(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch {
      // Handled in AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setInfoMessage(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else if (mode === 'register') {
        if (!displayName.trim()) {
          setInfoMessage('Please enter your display name.');
          return;
        }
        await registerWithEmail(email, password, displayName);
        setInfoMessage('Verification link sent to your email. Please verify your inbox, then sign in.');
      } else {
        await sendPasswordReset(email);
        setInfoMessage('Password recovery email sent. Check your inbox.');
      }
    } catch {
      // Error surfaced via authError
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08080A] text-zinc-100 flex flex-col lg:flex-row">
      {/* Left Architectural Brand Column */}
      <div className="relative lg:w-1/2 min-h-[260px] lg:min-h-screen flex flex-col justify-between p-6 sm:p-10 lg:p-14 overflow-hidden border-b lg:border-b-0 lg:border-r border-white/10">
        <img
          src="/src/assets/images/afx_acoustic_studio_1797583265000.jpg"
          alt="AFX CALL Precision Acoustic Hardware"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-[#08080A]/65 to-[#08080A]/45" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/src/assets/images/afx_call_emblem_1797583268230.jpg"
              alt="AFX CALL Emblem"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-white/15"
            />
            <span className="font-display text-lg font-bold tracking-tight text-white">
              AFX CALL
            </span>
          </div>
          <PWAInstallButton compact />
        </div>

        <div className="relative z-10 max-w-lg space-y-5 my-8 lg:my-0">
          <h1
            className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Crystal-clear Internet voice calling and instant messaging.
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-md">
            Connect directly over WebRTC Opus audio with your unique AFX ID—no SIM card required. Includes real-time Bangla &amp; English live transcription, voice notes, and private chat.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-400 pt-1">
            <span>DTLS-SRTP Encrypted</span>
            <span aria-hidden="true">·</span>
            <span>Adaptive Bitrate Opus</span>
            <span aria-hidden="true">·</span>
            <span>Web &amp; Android PWA</span>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-zinc-500">
          <span>AFX CALL · Developed by AFX Tech</span>
          <div className="flex items-center gap-4">
            <button onClick={() => setShowLegal('privacy')} className="hover:text-zinc-300 transition-colors">
              Privacy Policy
            </button>
            <button onClick={() => setShowLegal('terms')} className="hover:text-zinc-300 transition-colors">
              Terms
            </button>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Column */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md space-y-6">
          {needsVerification ? (
            <div className="rounded-2xl bg-[#111115] border border-white/10 p-6 space-y-5">
              <div className="flex items-center gap-3 text-amber-400">
                <Mail className="w-6 h-6 shrink-0" />
                <h2 className="font-display text-xl font-bold text-white">Verify your email</h2>
              </div>
              <p className="text-sm text-zinc-300 leading-relaxed">
                We sent a verification link to <strong className="text-white">{firebaseUser?.email}</strong>. Verify your email to activate your AFX ID and secure access.
              </p>
              <div className="space-y-2.5">
                <button
                  onClick={() => window.location.reload()}
                  className="w-full min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors"
                >
                  I have verified — Continue
                </button>
                <button
                  onClick={async () => {
                    await resendVerificationEmail();
                    setInfoMessage('Verification email resent.');
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 text-sm font-medium transition-colors"
                >
                  Resend verification email
                </button>
                <button
                  onClick={() => void signOutUser()}
                  className="w-full min-h-[40px] text-xs text-zinc-400 hover:text-white"
                >
                  Sign out and use another account
                </button>
              </div>
              {infoMessage && <p className="text-xs text-emerald-400">{infoMessage}</p>}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  {mode === 'login'
                    ? 'Sign in to AFX CALL'
                    : mode === 'register'
                      ? 'Create your AFX ID'
                      : 'Reset your password'}
                </h2>
                <p className="text-sm text-zinc-400">
                  {mode === 'login'
                    ? 'Sign in with Google or your email account. No phone number required.'
                    : mode === 'register'
                      ? 'Receive an instant unique calling identity (AFX-XXXXXX) upon verification.'
                      : 'Enter your registered email to receive a password recovery link.'}
                </p>
              </div>

              {/* Primary One-Click Google Sign-In */}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleGoogle()}
                className="w-full min-h-[48px] rounded-xl bg-white hover:bg-zinc-100 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-3 transition-colors disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                )}
                <span>Continue with Google</span>
              </button>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-white/10" />
                <span className="text-xs text-zinc-500">or with email</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              {/* Segmented Mode Switcher */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#111115] border border-white/10">
                {(
                  [
                    { id: 'login', label: 'Sign In' },
                    { id: 'register', label: 'Register' },
                    { id: 'reset', label: 'Recovery' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMode(item.id);
                      clearAuthError();
                      setInfoMessage(null);
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                      mode === item.id
                        ? 'bg-[#1D1D24] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {authError && (
                <div className="rounded-xl bg-red-600/10 border border-red-500/30 px-4 py-3 text-xs text-red-300 leading-relaxed">
                  {authError}
                </div>
              )}

              {infoMessage && (
                <div className="rounded-xl bg-emerald-600/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-300" htmlFor="auth-name">
                      Display Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Arif Rahman"
                      className="w-full min-h-[44px] rounded-xl bg-[#111115] border border-white/10 focus:border-red-500 focus:outline-none px-3.5 text-sm text-white placeholder:text-zinc-500"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300" htmlFor="auth-email">
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full min-h-[44px] rounded-xl bg-[#111115] border border-white/10 focus:border-red-500 focus:outline-none px-3.5 text-sm text-white placeholder:text-zinc-500"
                  />
                </div>

                {mode !== 'reset' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-300" htmlFor="auth-password">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full min-h-[44px] rounded-xl bg-[#111115] border border-white/10 focus:border-red-500 focus:outline-none px-3.5 text-sm text-white placeholder:text-zinc-500"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : mode === 'register' ? (
                    <UserPlus className="w-4 h-4" />
                  ) : mode === 'reset' ? (
                    <KeyRound className="w-4 h-4" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                  <span>
                    {mode === 'login'
                      ? 'Sign In with Email'
                      : mode === 'register'
                        ? 'Create Account'
                        : 'Send Recovery Link'}
                  </span>
                </button>
              </form>

              <div className="pt-2 flex items-center gap-2 text-xs text-zinc-500">
                <ShieldCheck className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Private profiles, explicit transcription consent, and encrypted WebRTC media.</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Privacy Policy / Terms Modal */}
      {showLegal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg max-h-[80vh] overflow-y-auto rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">
              {showLegal === 'privacy' ? 'AFX CALL Privacy Policy' : 'AFX CALL Terms of Service'}
            </h3>
            {showLegal === 'privacy' ? (
              <div className="space-y-3 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                <p>
                  <strong>AFX Tech</strong> built AFX CALL with privacy-by-design architecture:
                </p>
                <p>
                  1. <strong>No SIM or Phone Number Required:</strong> You authenticate with Google or Email and receive a unique AFX ID (e.g., AFX-829451). Your email is isolated in a private account document and never exposed to other users.
                </p>
                <p>
                  2. <strong>Voice Media &amp; Live Transcription:</strong> Voice calls use DTLS-SRTP encrypted WebRTC media streams. Raw call audio is never stored on servers. Live transcription requires explicit mutual consent from both participants before activation, and saved transcripts are strictly private to your account.
                </p>
                <p>
                  3. <strong>Data Control:</strong> You can delete individual messages, clear call history, delete saved transcripts, or permanently delete your account at any time from Settings.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                <p>
                  By using AFX CALL (developed by AFX Tech), you agree not to use calling or messaging for spam, harassment, impersonation, or unlawful interception.
                </p>
                <p>
                  Users may block or report abusive accounts. Platform administrators review abuse reports and aggregate connection diagnostics only—administrators cannot listen to private calls or access private transcripts or messages.
                </p>
                <p>
                  AFX CALL is an Internet-based voice service and is not a replacement for carrier emergency calling (e.g. 911/999/112).
                </p>
              </div>
            )}
            <button
              onClick={() => setShowLegal(null)}
              className="w-full min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
