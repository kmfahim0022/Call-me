import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Copy,
  Download,
  FileAudio,
  Languages,
  Loader2,
  Mic,
  Save,
  Search,
  ShieldCheck,
  Square,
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
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../services/firebase/config';
import {
  LiveTranscriber,
  isBrowserSpeechRecognitionSupported,
  transcribeAudioBlob,
  translateTranscriptText,
} from '../services/transcript/LiveTranscriber';
import { SavedTranscript, TranscriptEntry, TranscriptLanguage } from '../types';
import { formatDuration, formatFullDateTime } from '../utils/format';

export const TranscriptScreen: React.FC = () => {
  const { firebaseUser, userAccount } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [savedTranscripts, setSavedTranscripts] = useState<SavedTranscript[]>([]);
  const [selectedTranscript, setSelectedTranscript] = useState<SavedTranscript | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  // Standalone Live Speech-to-Text Studio state
  const [liveActive, setLiveActive] = useState(false);
  const [lang, setLang] = useState<TranscriptLanguage>(
    userAccount?.settings.transcriptLanguage || 'auto'
  );
  const [translationMode, setTranslationMode] = useState(
    userAccount?.settings.translationMode || false
  );
  const [translationTarget, setTranslationTarget] = useState<'en' | 'bn'>(
    userAccount?.settings.translationTarget || 'en'
  );
  const [liveEntries, setLiveEntries] = useState<TranscriptEntry[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);

  const transcriberRef = useRef<LiveTranscriber | null>(null);
  const startedAtRef = useRef<number>(0);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, 'users', uid, 'transcripts'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as SavedTranscript), id: d.id }));
        setSavedTranscripts(list);
      },
      () => {}
    );
  }, [uid]);

  useEffect(() => {
    return () => {
      transcriberRef.current?.stop();
    };
  }, []);

  const startLiveSession = () => {
    setLiveError(null);
    setStudioNotice(null);
    startedAtRef.current = Date.now();

    const speakerName = userAccount?.displayName || 'Speaker 1';
    const transcriber = new LiveTranscriber(
      (res) => {
        const offsetSec = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
        const nextEntry: TranscriptEntry = {
          id: res.id,
          speakerId: uid,
          speakerName,
          isLocal: true,
          text: res.text,
          isFinal: res.isFinal,
          lang: res.lang,
          offsetSec,
          timestamp: Date.now(),
        };

        setLiveEntries((prev) => {
          const idx = prev.findIndex((item) => item.id === res.id);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...nextEntry };
            return copy;
          }
          return [...prev, nextEntry];
        });

        if (res.isFinal && translationMode) {
          void translateTranscriptText(res.text, lang, translationTarget).then((translated) => {
            if (translated) {
              setLiveEntries((prev) =>
                prev.map((item) =>
                  item.id === res.id ? { ...item, translatedText: translated } : item
                )
              );
            }
          });
        }
      },
      (msg) => {
        setLiveError(msg);
        setLiveActive(false);
      }
    );

    transcriberRef.current = transcriber;
    if (transcriber.start(lang)) {
      setLiveActive(true);
    }
  };

  const stopLiveSession = () => {
    transcriberRef.current?.stop();
    transcriberRef.current = null;
    setLiveActive(false);
  };

  const handleSaveStudioTranscript = async () => {
    if (!uid || liveEntries.length === 0) return;
    const transcriptId = `studio_${Date.now()}`;
    const durationSec = startedAtRef.current
      ? Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000))
      : 1;

    const contentText = liveEntries
      .map((e) => {
        const base = `${e.speakerName} — ${formatDuration(e.offsetSec)}\n${e.text}`;
        return e.translatedText ? `${base}\n[${e.translatedText}]` : base;
      })
      .join('\n\n')
      .slice(0, 79000);

    await setDoc(doc(db, 'users', uid, 'transcripts', transcriptId), {
      transcriptId,
      callId: transcriptId,
      peerName: 'Live Dictation Studio',
      peerAfxId: userAccount?.afxId || 'AFX-000000',
      language: lang,
      contentText,
      entryCount: liveEntries.length,
      durationSec,
      consentVerified: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setStudioNotice('Transcript saved privately to your AFX CALL account.');
  };

  const handleTranscribeAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingAudio(true);
    setLiveError(null);
    try {
      const text = await transcribeAudioBlob(file, lang);
      if (text) {
        const entry: TranscriptEntry = {
          id: `audio_${Date.now()}`,
          speakerId: uid,
          speakerName: file.name,
          isLocal: true,
          text,
          isFinal: true,
          lang,
          offsetSec: 0,
          timestamp: Date.now(),
        };
        if (translationMode) {
          const translated = await translateTranscriptText(text, lang, translationTarget);
          if (translated) entry.translatedText = translated;
        }
        setLiveEntries((prev) => [...prev, entry]);
      } else {
        setLiveError('No recognizable speech found in this audio clip.');
      }
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Cloud transcription failed.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const exportTxt = (title: string, body: string) => {
    const header = `AFX CALL — LIVE TRANSCRIPT\nSession: ${title}\nExported: ${new Date().toLocaleString()}\nDeveloped by AFX Tech\n${'='.repeat(48)}\n\n`;
    const blob = new Blob([header + body], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `afx-call-transcript-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteSaved = async (id: string) => {
    if (!uid) return;
    await deleteDoc(doc(db, 'users', uid, 'transcripts', id));
    if (selectedTranscript?.id === id) setSelectedTranscript(null);
  };

  const filteredSaved = useMemo(() => {
    if (!searchTerm.trim()) return savedTranscripts;
    const q = searchTerm.toLowerCase();
    return savedTranscripts.filter(
      (t) =>
        t.peerName.toLowerCase().includes(q) ||
        t.contentText.toLowerCase().includes(q) ||
        (t.peerAfxId || '').toLowerCase().includes(q)
    );
  }, [savedTranscripts, searchTerm]);

  const speechSupported = isBrowserSpeechRecognitionSupported();

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">
            Live Transcription
          </h1>
          <p className="text-xs text-zinc-500">
            Real-time Bangla &amp; English speech recognition, live translation, and private saved call transcripts.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <span>Strictly private · Consent required on calls</span>
        </div>
      </div>

      {/* Live Speech-to-Text & Translation Studio */}
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              AFX CALL — Speech Recognition Studio
            </h2>
            <p className="text-xs text-zinc-500">
              Test Bangla &amp; English speech-to-text, translate utterances in real time, or transcribe an audio clip.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              onChange={handleTranscribeAudioFile}
              className="hidden"
            />
            <button
              onClick={() => audioInputRef.current?.click()}
              disabled={uploadingAudio}
              className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
            >
              {uploadingAudio ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileAudio className="w-3.5 h-3.5" />}
              <span>{uploadingAudio ? 'Transcribing...' : 'Transcribe Audio File'}</span>
            </button>

            {liveActive ? (
              <button
                onClick={stopLiveSession}
                className="min-h-[40px] px-4 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Listening</span>
              </button>
            ) : (
              <button
                onClick={startLiveSession}
                disabled={!speechSupported}
                className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Start Live Captions</span>
              </button>
            )}
          </div>
        </div>

        {/* Language & Translation Settings Bar */}
        <div className="px-5 py-3 border-b border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-[#0D0D11] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-500">Language:</span>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-200/80 dark:bg-white/5">
              {(['auto', 'en', 'bn'] as const).map((item) => (
                <button
                  key={item}
                  onClick={() => {
                    setLang(item);
                    transcriberRef.current?.setLanguage(item);
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                    lang === item
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {item === 'auto' ? 'Auto' : item === 'en' ? 'English' : 'বাংলা (Bangla)'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setTranslationMode((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                translationMode
                  ? 'bg-red-600/15 text-red-500 border-red-500/40'
                  : 'border-zinc-300 dark:border-white/10 text-zinc-600 dark:text-zinc-400'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>Translation Mode: {translationMode ? 'On' : 'Off'}</span>
            </button>
            {translationMode && (
              <button
                onClick={() => setTranslationTarget((t) => (t === 'en' ? 'bn' : 'en'))}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-200 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Target: {translationTarget === 'en' ? 'English' : 'বাংলা'}
              </button>
            )}
          </div>
        </div>

        {liveError && (
          <div className="px-5 py-2.5 bg-amber-500/10 border-b border-amber-500/20 text-xs text-amber-500">
            {liveError}
          </div>
        )}
        {studioNotice && (
          <div className="px-5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20 text-xs text-emerald-500">
            {studioNotice}
          </div>
        )}

        <div className="p-5 min-h-[160px] max-h-[300px] overflow-y-auto space-y-3">
          {liveEntries.length === 0 ? (
            <div className="py-6 text-center space-y-1.5 text-xs text-zinc-500">
              <p>
                {liveActive
                  ? 'Listening to your microphone... Speak in English or বাংলা.'
                  : speechSupported
                    ? 'Press "Start Live Captions" to stream speech-to-text, or upload an audio clip.'
                    : 'Browser Web Speech API is unavailable in this browser. Use "Transcribe Audio File" for server-side Bangla & English transcription.'}
              </p>
            </div>
          ) : (
            liveEntries.map((entry) => (
              <div key={entry.id} className="space-y-0.5">
                <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                  <span className="font-semibold text-red-500">{entry.speakerName}</span>
                  <span>—</span>
                  <span className="font-mono tabular-nums">{formatDuration(entry.offsetSec)}</span>
                  {!entry.isFinal && <span className="italic">updating...</span>}
                </div>
                <p className={`text-sm ${entry.isFinal ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-500 italic'}`}>
                  {entry.text}
                </p>
                {entry.translatedText && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400">
                    {entry.translatedText}
                  </p>
                )}
              </div>
            ))
          )}
        </div>

        {liveEntries.length > 0 && (
          <div className="px-5 py-3 border-t border-zinc-200 dark:border-white/10 flex flex-wrap items-center justify-end gap-2">
            <button
              onClick={() => setLiveEntries([])}
              className="min-h-[36px] px-3 rounded-lg text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            >
              Clear
            </button>
            <button
              onClick={() => {
                const body = liveEntries
                  .map((e) => `${e.speakerName} — ${formatDuration(e.offsetSec)}\n${e.text}`)
                  .join('\n\n');
                exportTxt('Live Studio', body);
              }}
              className="min-h-[36px] px-3 rounded-lg bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export TXT
            </button>
            <button
              onClick={() => void handleSaveStudioTranscript()}
              className="min-h-[36px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Privately
            </button>
          </div>
        )}
      </div>

      {/* Saved Private Transcripts Library */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden flex flex-col">
          <div className="p-4 border-b border-zinc-200 dark:border-white/10 space-y-3">
            <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
              Saved Private Transcripts ({savedTranscripts.length})
            </h2>
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search saved transcripts..."
                className="w-full min-h-[38px] rounded-xl bg-zinc-100 dark:bg-[#18181F] pl-9 pr-3 text-xs text-zinc-900 dark:text-white focus:outline-none"
              />
            </div>
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-white/5 max-h-[420px] overflow-y-auto">
            {filteredSaved.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                No saved call transcripts yet. Enable Live Transcript during a call or save a studio session above.
              </div>
            ) : (
              filteredSaved.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setSelectedTranscript(item)}
                  className={`w-full px-4 py-3.5 text-left transition-colors ${
                    selectedTranscript?.id === item.id
                      ? 'bg-red-600/10'
                      : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                      {item.peerName}
                    </p>
                    <span className="text-[11px] font-mono text-zinc-500 shrink-0 tabular-nums">
                      {formatDuration(item.durationSec)}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 truncate mt-0.5">{item.contentText}</p>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    {formatFullDateTime(item.createdAt)} · {item.entryCount} lines · {item.language.toUpperCase()}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 flex flex-col justify-between min-h-[320px]">
          {!selectedTranscript ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center space-y-2 text-zinc-500">
              <Captions className="w-8 h-8 opacity-40" />
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Select a transcript</p>
              <p className="text-xs max-w-xs">
                Review speaker-separated text, copy lines, export as a plain TXT file, or delete permanently.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-white/10">
                <div>
                  <h3 className="font-display text-base font-bold text-zinc-900 dark:text-white">
                    {selectedTranscript.peerName}
                  </h3>
                  <p className="text-xs text-zinc-500 font-mono">
                    {selectedTranscript.peerAfxId} · {formatFullDateTime(selectedTranscript.createdAt)} ·{' '}
                    {formatDuration(selectedTranscript.durationSec)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(selectedTranscript.contentText);
                      setStudioNotice('Transcript copied to clipboard.');
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button
                    onClick={() =>
                      exportTxt(selectedTranscript.peerName, selectedTranscript.contentText)
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-zinc-100 dark:bg-white/10 text-xs font-medium text-zinc-800 dark:text-white inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Export TXT
                  </button>
                  <button
                    onClick={() => void handleDeleteSaved(selectedTranscript.id)}
                    className="min-h-[36px] px-3 rounded-lg bg-red-600/10 text-red-500 hover:bg-red-600/20 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-y-auto py-4 text-sm font-sans whitespace-pre-wrap leading-relaxed text-zinc-800 dark:text-zinc-200">
                {selectedTranscript.contentText}
              </pre>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
