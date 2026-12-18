import { TranscriptLanguage } from '../../types';
import { auth } from '../firebase/config';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export interface LiveSpeechResult {
  id: string;
  text: string;
  isFinal: boolean;
  lang: string;
}

export function isBrowserSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function mapTranscriptLangToBcp47(lang: TranscriptLanguage): string {
  if (lang === 'bn') return 'bn-BD';
  if (lang === 'en') return 'en-US';
  // In auto mode, pick browser locale if Bangla, otherwise en-US
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('bn')) {
    return 'bn-BD';
  }
  return 'en-US';
}

export async function translateTranscriptText(
  text: string,
  sourceLang: TranscriptLanguage,
  targetLang: 'en' | 'bn'
): Promise<string | null> {
  try {
    const token = await auth.currentUser?.getIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch('/api/transcript/translate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text, sourceLang, targetLang }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { translatedText?: string };
    return data.translatedText || null;
  } catch {
    return null;
  }
}

export async function transcribeAudioBlob(
  blob: Blob,
  language: TranscriptLanguage = 'auto'
): Promise<string> {
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });

  const token = await auth.currentUser?.getIdToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch('/api/transcript/transcribe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      audioBase64: base64,
      mimeType: blob.type || 'audio/webm',
      language,
    }),
  });

  const data = (await res.json()) as { transcript?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Audio transcription service failed.');
  }
  return data.transcript || '';
}

export class LiveTranscriber {
  private recognition: SpeechRecognitionInstance | null = null;
  private running = false;
  private currentSegmentId = '';
  private language: TranscriptLanguage = 'en';
  private onResult: (res: LiveSpeechResult) => void;
  private onError: (message: string) => void;

  constructor(onResult: (res: LiveSpeechResult) => void, onError: (message: string) => void) {
    this.onResult = onResult;
    this.onError = onError;
  }

  start(language: TranscriptLanguage) {
    this.language = language;
    if (!isBrowserSpeechRecognitionSupported()) {
      this.onError(
        'Live browser speech recognition is unavailable in this browser. You can still transcribe voice recordings using AFX Cloud Transcription.'
      );
      return false;
    }

    this.stop();
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return false;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = mapTranscriptLangToBcp47(language);

    this.running = true;
    this.currentSegmentId = `seg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    rec.onresult = (event) => {
      let interimText = '';
      let finalText = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalText += chunk;
        } else {
          interimText += chunk;
        }
      }

      if (interimText.trim()) {
        this.onResult({
          id: this.currentSegmentId,
          text: interimText.trim(),
          isFinal: false,
          lang: rec.lang,
        });
      }

      if (finalText.trim()) {
        const finalizedId = this.currentSegmentId;
        this.currentSegmentId = `seg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.onResult({
          id: finalizedId,
          text: finalText.trim(),
          isFinal: true,
          lang: rec.lang,
        });
      }
    };

    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.running = false;
        this.onError('Speech recognition permission denied.');
      } else if (e.error === 'network') {
        this.onError('Speech recognition network error. Retrying automatically.');
      }
    };

    rec.onend = () => {
      // Auto-restart recognition loop while call/session is active
      if (this.running && this.recognition === rec) {
        window.setTimeout(() => {
          if (this.running && this.recognition === rec) {
            try {
              rec.start();
            } catch {
              // Ignore invalid state race
            }
          }
        }, 250);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.running = false;
      this.onError('Could not start speech recognition.');
      return false;
    }
  }

  setLanguage(language: TranscriptLanguage) {
    if (this.language === language) return;
    const wasRunning = this.running;
    if (wasRunning) {
      this.start(language);
    } else {
      this.language = language;
    }
  }

  stop() {
    this.running = false;
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
  }
}
