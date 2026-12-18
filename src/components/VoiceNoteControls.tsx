import React, { useEffect, useRef, useState } from 'react';
import {
  Captions,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  Send,
  Trash2,
} from 'lucide-react';
import { transcribeAudioBlob } from '../services/transcript/LiveTranscriber';
import { formatDuration } from '../utils/format';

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
  fileName = 'voice_note.webm',
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeErr, setTranscribeErr] = useState<string | null>(null);

  useEffect(() => {
    const audio = new Audio(url);
    audioRef.current = audio;

    const onLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setTotalDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audioRef.current = null;
    };
  }, [url]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      audio.playbackRate = speed;
      audio.play().then(() => setPlaying(true)).catch(() => {});
    }
  };

  const cycleSpeed = () => {
    const next: 1 | 1.5 | 2 = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (audioRef.current && totalDuration > 0) {
      audioRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const handleTranscribe = async () => {
    setTranscribing(true);
    setTranscribeErr(null);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Could not load voice note audio.');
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
  // Deterministic visual waveform bars
  const bars = [35, 65, 50, 88, 70, 42, 95, 60, 48, 82, 74, 52, 90, 62, 40, 76, 58, 44, 68, 36];

  return (
    <div className="space-y-2 min-w-[230px] max-w-[300px]">
      <div className="flex items-center gap-2.5">
        <button
          onClick={togglePlay}
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
            isMine
              ? 'bg-white text-red-700 hover:bg-zinc-100'
              : 'bg-red-600 text-white hover:bg-red-700'
          }`}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 space-y-1">
          <div className="relative h-7 flex items-center gap-[3px]">
            {bars.map((h, idx) => {
              const barPct = ((idx + 1) / bars.length) * 100;
              const active = barPct <= progressPct;
              return (
                <div
                  key={idx}
                  style={{ height: `${Math.max(20, h)}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    active
                      ? isMine
                        ? 'bg-white'
                        : 'bg-red-500'
                      : isMine
                        ? 'bg-white/35'
                        : 'bg-zinc-400/40 dark:bg-zinc-600'
                  }`}
                />
              );
            })}
            <input
              type="range"
              min={0}
              max={totalDuration || 1}
              step={0.1}
              value={currentTime}
              onChange={handleSeek}
              aria-label="Seek voice note"
              className="absolute inset-0 opacity-0 cursor-pointer w-full"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums opacity-80">
            <span>{formatDuration(playing ? currentTime : totalDuration)}</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={cycleSpeed}
                className="px-1.5 py-0.5 rounded bg-black/15 dark:bg-white/10 hover:bg-black/25 text-[10px] font-semibold"
              >
                {speed}x
              </button>
              <button
                onClick={() => void handleTranscribe()}
                disabled={transcribing}
                title="Transcribe voice note"
                className="p-1 rounded hover:bg-black/15 dark:hover:bg-white/10"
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
                title="Download voice note"
                className="p-1 rounded hover:bg-black/15 dark:hover:bg-white/10"
              >
                <Download className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {transcript && (
        <div className="text-xs px-2.5 py-2 rounded-lg bg-black/15 dark:bg-black/30 leading-relaxed">
          {transcript}
        </div>
      )}
      {transcribeErr && <p className="text-[11px] text-amber-300">{transcribeErr}</p>}
    </div>
  );
};

interface VoiceNoteRecorderProps {
  onSend: (blob: Blob, durationSec: number) => Promise<void>;
  onError: (msg: string) => void;
  disabled?: boolean;
}

export const VoiceNoteRecorder: React.FC<VoiceNoteRecorderProps> = ({
  onSend,
  onError,
  disabled,
}) => {
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startMsRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const cancelledRef = useRef(false);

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

  useEffect(() => cleanupStream, []);

  const startRecording = async () => {
    if (disabled || recording || sending) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const dur = Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000));
        const finalBlob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        cleanupStream();
        setRecording(false);
        setElapsedSec(0);

        if (!cancelledRef.current && finalBlob.size > 0) {
          setSending(true);
          try {
            await onSend(finalBlob, dur);
          } catch (err) {
            onError(err instanceof Error ? err.message : 'Failed to send voice note.');
          } finally {
            setSending(false);
          }
        }
      };

      recorder.start(200);
      startMsRef.current = Date.now();
      setRecording(true);
      setElapsedSec(0);

      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startMsRef.current) / 1000));
      }, 500);

      // Live waveform visualization via Web Audio AnalyserNode
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
        analyser.getByteFrequencyData(dataArray);
        c2d.clearRect(0, 0, canvas.width, canvas.height);
        const barCount = 24;
        const barW = Math.floor(canvas.width / barCount) - 2;
        for (let i = 0; i < barCount; i++) {
          const val = dataArray[i % dataArray.length] / 255;
          const h = Math.max(4, val * canvas.height);
          c2d.fillStyle = '#EF4444';
          c2d.fillRect(i * (barW + 2), (canvas.height - h) / 2, barW, h);
        }
        rafRef.current = requestAnimationFrame(draw);
      };
      draw();
    } catch {
      onError('Microphone permission denied. Enable microphone access to record voice notes.');
      cleanupStream();
    }
  };

  const stopAndSend = () => {
    cancelledRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupStream();
      setRecording(false);
    }
  };

  if (recording) {
    return (
      <div className="flex items-center gap-2 flex-1 bg-red-600/10 border border-red-500/30 rounded-xl px-3 py-1.5">
        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
        <span className="font-mono text-xs text-red-400 tabular-nums shrink-0">
          {formatDuration(elapsedSec)}
        </span>
        <canvas ref={canvasRef} width={140} height={26} className="flex-1 h-[26px] max-w-[180px]" />
        <button
          onClick={cancelRecording}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          aria-label="Cancel voice recording"
        >
          <Trash2 className="w-4 h-4" />
        </button>
        <button
          onClick={stopAndSend}
          className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Send</span>
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => void startRecording()}
      disabled={disabled || sending}
      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-red-500 hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors disabled:opacity-40"
      title="Record voice note"
      aria-label="Record voice note"
    >
      {sending ? <Loader2 className="w-5 h-5 animate-spin text-red-500" /> : <Mic className="w-5 h-5" />}
    </button>
  );
};
