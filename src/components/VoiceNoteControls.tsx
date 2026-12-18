import React, { useEffect, useRef, useState } from 'react';
import {
  Captions,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { transcribeAudioBlob } from '../services/transcript/LiveTranscriber';
import { formatDuration } from '../utils/format';

const MAX_MEMO_SECONDS = 120; // 2-minute short audio clip cap
const WAVEFORM_BAR_COUNT = 36;
const PLAYBACK_SPEEDS: ReadonlyArray<1 | 1.5 | 2> = [1, 1.5, 2];
const VOICE_MEMO_PLAY_EVENT = 'afx-voice-memo-play';

// Bounded in-memory cache of decoded waveform peak arrays per audio URL
const waveformCache = new Map<string, number[]>();

function buildFallbackWaveform(seedText: string, barCount = WAVEFORM_BAR_COUNT): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i++) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const raw = (Math.abs(hash) % 100) / 100;
    // Shape envelope slightly higher in the middle like natural speech
    const pos = i / Math.max(1, barCount - 1);
    const envelope = 0.55 + 0.45 * Math.sin(pos * Math.PI);
    bars.push(Math.max(18, Math.min(100, Math.round((22 + raw * 78) * envelope))));
  }
  return bars;
}

async function decodeAudioWaveform(url: string, barCount = WAVEFORM_BAR_COUNT): Promise<number[]> {
  const cached = waveformCache.get(url);
  if (cached) return cached;

  const fallback = buildFallbackWaveform(url, barCount);
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return fallback;

    const response = await fetch(url);
    if (!response.ok) return fallback;
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) return fallback;

    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
      const channelData = audioBuffer.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
      const rawPeaks: number[] = [];

      for (let i = 0; i < barCount; i++) {
        const start = i * blockSize;
        const end = Math.min(channelData.length, start + blockSize);
        let peak = 0;
        let sumSq = 0;
        const count = Math.max(1, end - start);
        for (let j = start; j < end; j++) {
          const v = Math.abs(channelData[j]);
          if (v > peak) peak = v;
          sumSq += v * v;
        }
        // Blend RMS and peak for expressive speech waveform bars
        const rms = Math.sqrt(sumSq / count);
        rawPeaks.push(rms * 0.6 + peak * 0.4);
      }

      const maxPeak = Math.max(...rawPeaks, 0.001);
      const normalized = rawPeaks.map((val) =>
        Math.max(16, Math.min(100, Math.round((val / maxPeak) * 100)))
      );

      if (waveformCache.size >= 120) {
        const firstKey = waveformCache.keys().next().value;
        if (firstKey) waveformCache.delete(firstKey);
      }
      waveformCache.set(url, normalized);
      return normalized;
    } finally {
      ctx.close().catch(() => {});
    }
  } catch {
    return fallback;
  }
}

interface VoiceNotePlayerProps {
  url: string;
  durationSec?: number;
  isMine: boolean;
  fileName?: string;
}

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  url,
  durationSec = 0,
  isMine,
  fileName = 'voice_memo.webm',
}) => {
  const playerIdRef = useRef(`vm_${Math.random().toString(36).slice(2, 10)}`);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const scrubbingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);
  const [bars, setBars] = useState<number[]>(() => waveformCache.get(url) || buildFallbackWaveform(url));
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeErr, setTranscribeErr] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);

  useEffect(() => {
    if (durationSec > 0) {
      setTotalDuration((prev) => (prev > 0 ? prev : durationSec));
    }
  }, [durationSec]);

  // Decode real waveform peaks for the audio clip asynchronously
  useEffect(() => {
    let active = true;
    const cached = waveformCache.get(url);
    if (cached) {
      setBars(cached);
      return;
    }
    setBars(buildFallbackWaveform(url));
    void decodeAudioWaveform(url).then((decoded) => {
      if (active) setBars(decoded);
    });
    return () => {
      active = false;
    };
  }, [url]);

  // Keep only one voice memo playing at a time across the chat timeline
  useEffect(() => {
    const onOtherPlay = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (custom.detail !== playerIdRef.current && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener(VOICE_MEMO_PLAY_EVENT, onOtherPlay);
    return () => window.removeEventListener(VOICE_MEMO_PLAY_EVENT, onOtherPlay);
  }, []);

  // Initialize HTMLAudioElement lifecycle
  useEffect(() => {
    setAudioErr(null);
    setPlaying(false);
    setCurrentTime(0);

    const audio = new Audio(url);
    audio.preload = 'metadata';
    const pitchAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    pitchAudio.preservesPitch = true;
    pitchAudio.webkitPreservesPitch = true;
    audioRef.current = audio;

    const onLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setTotalDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => {
      if (!scrubbingRef.current) {
        setCurrentTime(audio.currentTime);
      }
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const onError = () => {
      setPlaying(false);
      setAudioErr('Audio clip unavailable.');
    };

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audioRef.current = null;
    };
  }, [url]);

  // Keep playbackRate synced with selected speed
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Smooth 60fps progress animation while playing
  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !scrubbingRef.current) {
        setCurrentTime(audio.currentTime);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setTotalDuration(audio.duration);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing]);

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    setAudioErr(null);
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      window.dispatchEvent(new CustomEvent(VOICE_MEMO_PLAY_EVENT, { detail: playerIdRef.current }));
      audio.playbackRate = speed;
      audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => setAudioErr('Unable to play voice memo on this device.'));
    }
  };

  const selectSpeed = (next: 1 | 1.5 | 2, e: React.MouseEvent) => {
    e.stopPropagation();
    setSpeed(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  };

  const getRatioFromClientX = (clientX: number): number => {
    const el = waveformRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const seekToRatio = (ratio: number) => {
    const duration = totalDuration > 0 ? totalDuration : audioRef.current?.duration || 0;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const nextTime = Math.max(0, Math.min(duration, ratio * duration));
    setCurrentTime(nextTime);
    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
    }
  };

  const handleWaveformPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbingRef.current = true;
    setIsScrubbing(true);
    seekToRatio(getRatioFromClientX(e.clientX));
  };

  const handleWaveformPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ratio = getRatioFromClientX(e.clientX);
    if (scrubbingRef.current) {
      e.stopPropagation();
      seekToRatio(ratio);
    } else if (e.pointerType === 'mouse') {
      setHoverPct(ratio * 100);
    }
  };

  const handleWaveformPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    e.stopPropagation();
    scrubbingRef.current = false;
    setIsScrubbing(false);
    seekToRatio(getRatioFromClientX(e.clientX));
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
  };

  const handleWaveformKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (totalDuration <= 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      seekToRatio(Math.min(1, (currentTime + 2) / totalDuration));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      seekToRatio(Math.max(0, (currentTime - 2) / totalDuration));
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (audioRef.current) {
        if (playing) {
          audioRef.current.pause();
          setPlaying(false);
        } else {
          window.dispatchEvent(
            new CustomEvent(VOICE_MEMO_PLAY_EVENT, { detail: playerIdRef.current })
          );
          audioRef.current.playbackRate = speed;
          audioRef.current.play().then(() => setPlaying(true)).catch(() => {});
        }
      }
    }
  };

  const handleTranscribe = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setTranscribing(true);
    setTranscribeErr(null);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Could not load voice memo audio.');
      const blob = await response.blob();
      const text = await transcribeAudioBlob(blob, 'auto');
      setTranscript(text || 'No speech detected.');
    } catch (err) {
      setTranscribeErr(err instanceof Error ? err.message : 'Transcription unavailable.');
    } finally {
      setTranscribing(false);
    }
  };

  const progressPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="space-y-2 min-w-[244px] max-w-[320px] select-none"
    >
      {/* Main Waveform & Play Controls Row */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
            isMine
              ? 'bg-white text-red-700 hover:bg-zinc-100'
              : 'bg-red-600 text-white hover:bg-red-700'
          }`}
          aria-label={playing ? 'Pause voice memo' : 'Play voice memo'}
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0 space-y-1.5">
          {/* Interactive Visual Waveform Scrubber */}
          <div
            ref={waveformRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek voice memo waveform"
            aria-valuemin={0}
            aria-valuemax={Math.round(totalDuration)}
            aria-valuenow={Math.round(currentTime)}
            onPointerDown={handleWaveformPointerDown}
            onPointerMove={handleWaveformPointerMove}
            onPointerUp={handleWaveformPointerUp}
            onPointerCancel={handleWaveformPointerUp}
            onPointerLeave={() => setHoverPct(null)}
            onKeyDown={handleWaveformKeyDown}
            className="relative h-9 flex items-center gap-[2px] cursor-pointer touch-none focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60 rounded"
          >
            {bars.map((heightPct, idx) => {
              const barPct = ((idx + 0.5) / bars.length) * 100;
              const isPlayed = barPct <= progressPct;
              const isHovered =
                hoverPct !== null && !isPlayed && barPct <= hoverPct && !isScrubbing;

              return (
                <div
                  key={idx}
                  style={{ height: `${heightPct}%` }}
                  className={`flex-1 rounded-full transition-colors duration-75 ${
                    isPlayed
                      ? isMine
                        ? 'bg-white'
                        : 'bg-red-500'
                      : isHovered
                        ? isMine
                          ? 'bg-white/65'
                          : 'bg-red-400/55'
                        : isMine
                          ? 'bg-white/30'
                          : 'bg-zinc-400/40 dark:bg-zinc-600/80'
                  }`}
                />
              );
            })}

            {/* Playhead Indicator */}
            <div
              style={{ left: `${progressPct}%` }}
              className={`absolute top-1 bottom-1 w-[2px] rounded-full -translate-x-1/2 pointer-events-none transition-transform ${
                isScrubbing ? 'scale-y-110' : ''
              } ${isMine ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.65)]' : 'bg-red-500'}`}
            />
          </div>

          {/* Timestamp & Utility Row */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono tabular-nums opacity-90">
              {formatDuration(playing || currentTime > 0 ? currentTime : totalDuration)}
              {(playing || currentTime > 0) && totalDuration > 0 && (
                <span className="opacity-60"> / {formatDuration(totalDuration)}</span>
              )}
            </span>

            {/* Segmented Playback Speed Controls (1x, 1.5x, 2x) */}
            <div className="flex items-center gap-1">
              <div
                role="group"
                aria-label="Playback speed"
                className={`inline-flex items-center p-0.5 rounded-lg ${
                  isMine ? 'bg-black/20' : 'bg-zinc-200/80 dark:bg-white/10'
                }`}
              >
                {PLAYBACK_SPEEDS.map((option) => {
                  const active = speed === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={(e) => selectSpeed(option, e)}
                      aria-pressed={active}
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold leading-tight transition-colors ${
                        active
                          ? isMine
                            ? 'bg-white text-red-700'
                            : 'bg-red-600 text-white'
                          : isMine
                            ? 'text-white/80 hover:text-white'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {option}x
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={(e) => void handleTranscribe(e)}
                disabled={transcribing}
                title="Transcribe voice memo"
                aria-label="Transcribe voice memo"
                className="p-1 rounded hover:bg-black/15 dark:hover:bg-white/10 opacity-85 hover:opacity-100"
              >
                {transcribing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Captions className="w-3 h-3" />
                )}
              </button>
              <a
                href={url}
                download={fileName}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                title="Download voice memo"
                aria-label="Download voice memo"
                className="p-1 rounded hover:bg-black/15 dark:hover:bg-white/10 opacity-85 hover:opacity-100"
              >
                <Download className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {audioErr && <p className="text-[11px] text-amber-300">{audioErr}</p>}
      {transcript && (
        <div className="text-xs px-2.5 py-2 rounded-lg bg-black/15 dark:bg-black/30 leading-relaxed">
          {transcript}
        </div>
      )}
      {transcribeErr && <p className="text-[11px] text-amber-300">{transcribeErr}</p>}
    </div>
  );
};

type RecorderPhase = 'idle' | 'recording' | 'paused' | 'preview' | 'sending';

interface VoiceNoteRecorderProps {
  onSend: (blob: Blob, durationSec: number) => Promise<void>;
  onError: (msg: string) => void;
  onActiveChange?: (active: boolean) => void;
  disabled?: boolean;
}

export const VoiceNoteRecorder: React.FC<VoiceNoteRecorderProps> = ({
  onSend,
  onError,
  onActiveChange,
  disabled,
}) => {
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const accumulatedMsRef = useRef<number>(0);
  const segmentStartMsRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const stopIntentRef = useRef<'discard' | 'preview' | 'send'>('preview');
  const pausedRef = useRef(false);

  // Notify parent whenever inline voice memo studio is active so composer expands cleanly
  useEffect(() => {
    onActiveChange?.(phase !== 'idle');
  }, [phase, onActiveChange]);

  const stopVisualizer = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  const cleanupStream = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopVisualizer();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const cleanupPreviewAudio = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    setPreviewPlaying(false);
    setPreviewTime(0);
  };

  const resetAll = () => {
    cleanupStream();
    cleanupPreviewAudio();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(null);
    setPreviewBlob(null);
    setPreviewDuration(0);
    setElapsedSec(0);
    accumulatedMsRef.current = 0;
    pausedRef.current = false;
    setPhase('idle');
  };

  useEffect(() => {
    return () => {
      cleanupStream();
      cleanupPreviewAudio();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Attach preview audio element when previewUrl is ready
  useEffect(() => {
    if (!previewUrl) return;
    const audio = new Audio(previewUrl);
    previewAudioRef.current = audio;

    const onLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setPreviewDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => setPreviewTime(audio.currentTime);
    const onEnded = () => {
      setPreviewPlaying(false);
      setPreviewTime(0);
    };

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      if (previewAudioRef.current === audio) {
        previewAudioRef.current = null;
      }
    };
  }, [previewUrl]);

  const computeElapsedMs = () => {
    if (pausedRef.current) return accumulatedMsRef.current;
    return accumulatedMsRef.current + Math.max(0, Date.now() - segmentStartMsRef.current);
  };

  const transmitClip = async (blob: Blob, durSec: number) => {
    cleanupPreviewAudio();
    setPhase('sending');
    try {
      await onSend(blob, Math.max(1, Math.round(durSec)));
      resetAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to send voice memo.');
      // Return to preview so user does not lose their recorded audio clip
      setPhase('preview');
    }
  };

  const startRecording = async () => {
    if (disabled || phase === 'recording' || phase === 'sending') return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError('Voice memo recording is not supported in this browser.');
      return;
    }

    // Clear any previous preview before starting fresh
    cleanupPreviewAudio();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewBlob(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      stopIntentRef.current = 'preview';
      accumulatedMsRef.current = 0;
      segmentStartMsRef.current = Date.now();
      pausedRef.current = false;

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
              ? 'audio/ogg;codecs=opus'
              : '';

      const options: MediaRecorderOptions = { audioBitsPerSecond: 24000 };
      if (preferredMime) options.mimeType = preferredMime;

      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const totalSec = Math.max(1, Math.round(computeElapsedMs() / 1000));
        const finalType = recorder.mimeType || preferredMime || 'audio/webm';
        const finalBlob = new Blob(chunksRef.current, { type: finalType });
        const intent = stopIntentRef.current;

        cleanupStream();

        if (intent === 'discard' || finalBlob.size === 0) {
          resetAll();
          return;
        }

        if (intent === 'send') {
          setPreviewBlob(finalBlob);
          setPreviewDuration(totalSec);
          const url = URL.createObjectURL(finalBlob);
          setPreviewUrl(url);
          await transmitClip(finalBlob, totalSec);
          return;
        }

        // Transition to inline preview so user can play back before sending
        const url = URL.createObjectURL(finalBlob);
        setPreviewBlob(finalBlob);
        setPreviewUrl(url);
        setPreviewDuration(totalSec);
        setPreviewTime(0);
        setPhase('preview');
      };

      recorder.start(200);
      setElapsedSec(0);
      setPhase('recording');

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor(computeElapsedMs() / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_MEMO_SECONDS) {
          stopIntentRef.current = 'preview';
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
          }
        }
      }, 250);

      // Live audio waveform via Web Audio AnalyserNode
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const draw = () => {
        const canvas = canvasRef.current;
        if (!canvas) {
          rafRef.current = requestAnimationFrame(draw);
          return;
        }
        const c2d = canvas.getContext('2d');
        if (!c2d) return;
        c2d.clearRect(0, 0, canvas.width, canvas.height);
        const barCount = 28;
        const gap = 2;
        const barW = Math.max(2, Math.floor((canvas.width - gap * (barCount - 1)) / barCount));

        if (!pausedRef.current) {
          analyser.getByteFrequencyData(dataArray);
        }

        for (let i = 0; i < barCount; i++) {
          const val = pausedRef.current ? 0.12 : dataArray[i % dataArray.length] / 255;
          const h = Math.max(4, val * canvas.height);
          c2d.fillStyle = pausedRef.current ? '#A1A1AA' : '#EF4444';
          c2d.fillRect(i * (barW + gap), (canvas.height - h) / 2, barW, h);
        }
        rafRef.current = requestAnimationFrame(draw);
      };
      draw();
    } catch {
      onError('Microphone permission denied. Enable microphone access to record voice memos.');
      resetAll();
    }
  };

  const togglePauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (phase === 'recording' && typeof rec.pause === 'function' && rec.state === 'recording') {
      accumulatedMsRef.current = computeElapsedMs();
      pausedRef.current = true;
      rec.pause();
      setPhase('paused');
    } else if (phase === 'paused' && typeof rec.resume === 'function' && rec.state === 'paused') {
      segmentStartMsRef.current = Date.now();
      pausedRef.current = false;
      rec.resume();
      setPhase('recording');
    }
  };

  const stopToPreview = () => {
    stopIntentRef.current = 'preview';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const stopAndSendImmediately = () => {
    stopIntentRef.current = 'send';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const discardRecording = () => {
    stopIntentRef.current = 'discard';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      resetAll();
    }
  };

  const togglePreviewPlay = () => {
    const audio = previewAudioRef.current;
    if (!audio) return;
    if (previewPlaying) {
      audio.pause();
      setPreviewPlaying(false);
    } else {
      audio
        .play()
        .then(() => setPreviewPlaying(true))
        .catch(() => onError('Unable to play preview clip.'));
    }
  };

  const handlePreviewSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (previewAudioRef.current && previewDuration > 0) {
      previewAudioRef.current.currentTime = val;
      setPreviewTime(val);
    }
  };

  // RECORDING OR PAUSED INLINE STUDIO BAR
  if (phase === 'recording' || phase === 'paused') {
    const isPaused = phase === 'paused';
    return (
      <div className="flex items-center gap-2 flex-1 min-w-0 bg-red-600/10 border border-red-500/30 rounded-xl px-2.5 py-1.5">
        <button
          type="button"
          onClick={discardRecording}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          title="Discard voice memo"
          aria-label="Discard voice memo"
        >
          <Trash2 className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isPaused ? 'bg-amber-400' : 'bg-red-500 animate-pulse'
            }`}
          />
          <span className="font-mono text-xs text-red-500 dark:text-red-400 tabular-nums shrink-0">
            {formatDuration(elapsedSec)}
            <span className="hidden sm:inline text-zinc-500"> / {formatDuration(MAX_MEMO_SECONDS)}</span>
          </span>
          <canvas
            ref={canvasRef}
            width={168}
            height={28}
            className="flex-1 h-[28px] min-w-[60px] max-w-[220px]"
          />
        </div>

        <button
          type="button"
          onClick={togglePauseRecording}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-700 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          title={isPaused ? 'Resume recording' : 'Pause recording'}
          aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
        >
          {isPaused ? <Mic className="w-4 h-4 text-red-500" /> : <Pause className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={stopToPreview}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-zinc-200 dark:bg-white/10 hover:bg-zinc-300 dark:hover:bg-white/15 text-zinc-800 dark:text-zinc-100 shrink-0"
          title="Stop and preview before sending"
          aria-label="Stop and preview voice memo"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
        </button>

        <button
          type="button"
          onClick={stopAndSendImmediately}
          className="min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          aria-label="Send voice memo now"
        >
          <Send className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </div>
    );
  }

  // PREVIEW / SENDING INLINE REVIEW BAR
  if (phase === 'preview' || phase === 'sending') {
    const isSending = phase === 'sending';
    const pct = previewDuration > 0 ? Math.min(100, (previewTime / previewDuration) * 100) : 0;
    const previewBars = [40, 72, 55, 90, 64, 46, 85, 62, 50, 78, 68, 44, 88, 58, 38, 74, 52, 66];

    return (
      <div className="flex items-center gap-2 flex-1 min-w-0 bg-zinc-100 dark:bg-[#1A1A22] border border-zinc-200 dark:border-white/10 rounded-xl px-2.5 py-1.5">
        <button
          type="button"
          disabled={isSending}
          onClick={resetAll}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-500 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 disabled:opacity-40"
          title="Discard voice memo"
          aria-label="Discard voice memo"
        >
          <Trash2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={isSending}
          onClick={togglePreviewPlay}
          className="w-9 h-9 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shrink-0 disabled:opacity-50"
          aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
        >
          {previewPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0 flex items-center gap-2">
          <div className="relative flex-1 h-7 flex items-center gap-[3px]">
            {previewBars.map((h, idx) => {
              const barPct = ((idx + 1) / previewBars.length) * 100;
              return (
                <div
                  key={idx}
                  style={{ height: `${Math.max(22, h)}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    barPct <= pct ? 'bg-red-500' : 'bg-zinc-300 dark:bg-zinc-600'
                  }`}
                />
              );
            })}
            <input
              type="range"
              min={0}
              max={previewDuration || 1}
              step={0.1}
              value={previewTime}
              onChange={handlePreviewSeek}
              disabled={isSending}
              aria-label="Scrub voice memo preview"
              className="absolute inset-0 opacity-0 cursor-pointer w-full"
            />
          </div>
          <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300 tabular-nums shrink-0">
            {formatDuration(previewPlaying ? previewTime : previewDuration)}
          </span>
        </div>

        <button
          type="button"
          disabled={isSending}
          onClick={() => void startRecording()}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shrink-0 disabled:opacity-40"
          title="Re-record voice memo"
          aria-label="Re-record voice memo"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={isSending || !previewBlob}
          onClick={() => {
            if (previewBlob) void transmitClip(previewBlob, previewDuration);
          }}
          className="min-h-[38px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          aria-label="Send recorded voice memo"
        >
          {isSending ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Sending</span>
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </>
          )}
        </button>
      </div>
    );
  }

  // IDLE TRIGGER BUTTON
  return (
    <button
      type="button"
      onClick={() => void startRecording()}
      disabled={disabled}
      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-red-500 hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors disabled:opacity-40 shrink-0"
      title="Record voice memo"
      aria-label="Record voice memo"
    >
      <Mic className="w-5 h-5" />
    </button>
  );
};
