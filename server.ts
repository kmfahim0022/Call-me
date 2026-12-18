import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

// Lazy Gemini clients so the server boots cleanly even with zero environment variables
let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function getAudioAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAi;
}

// Simple sliding-window in-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);
    if (!entry || now > entry.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (entry.count >= maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment before retrying.' });
      return;
    }
    entry.count += 1;
    next();
  };
}

// Read public Firebase web apiKey for server-side ID token verification
let firebaseWebApiKey = '';
try {
  const fbConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(fbConfigPath)) {
    const parsed = JSON.parse(fs.readFileSync(fbConfigPath, 'utf8')) as { apiKey?: string };
    firebaseWebApiKey = parsed.apiKey || '';
  }
} catch {
  firebaseWebApiKey = '';
}

interface AuthedRequest extends express.Request {
  uid?: string;
}

const verifiedTokenCache = new Map<string, { uid: string; expiresAt: number }>();

async function verifyFirebaseIdToken(idToken: string): Promise<string | null> {
  if (!firebaseWebApiKey || !idToken || idToken.length > 8192) return null;

  const cacheKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.uid;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; disabled?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || user.disabled) return null;

    if (verifiedTokenCache.size > 500) {
      verifiedTokenCache.clear();
    }
    verifiedTokenCache.set(cacheKey, {
      uid: user.localId,
      expiresAt: Date.now() + 120_000,
    });
    return user.localId;
  } catch {
    return null;
  }
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Please sign in to AFX CALL.' });
    return;
  }
  const uid = await verifyFirebaseIdToken(match[1].trim());
  if (!uid) {
    res.status(401).json({ error: 'Invalid or expired session token. Please refresh and sign in again.' });
    return;
  }
  req.uid = uid;
  next();
}

// Periodically prune stale rate-limit and token cache buckets
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
  for (const [k, v] of verifiedTokenCache.entries()) {
    if (now > v.expiresAt) verifiedTokenCache.delete(k);
  }
}, 120_000).unref();

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // Health endpoint (non-sensitive operational status only)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'AFX CALL API',
      timestamp: new Date().toISOString(),
      webrtcMode: 'public_stun',
      aiTranslationConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    });
  });

  // Real-time transcript translation & punctuation endpoint (Bangla <-> English)
  app.post('/api/transcript/translate', rateLimit(90), requireFirebaseAuth, async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Translation service is unavailable on this server.',
        });
        return;
      }

      const { text, sourceLang, targetLang } = req.body as {
        text?: string;
        sourceLang?: string;
        targetLang?: string;
      };

      if (!text || typeof text !== 'string' || text.trim().length === 0) {
        res.status(400).json({ error: 'Text is required for translation.' });
        return;
      }

      const trimmed = text.trim().slice(0, 2000);
      const target = targetLang === 'bn' ? 'Bangla (Bengali script)' : 'English';
      const sourceNote =
        sourceLang === 'bn'
          ? 'Bangla'
          : sourceLang === 'en'
            ? 'English'
            : 'auto-detected language (likely Bangla or English)';

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction:
          'You are a real-time voice-call interpreter for AFX CALL. Translate the spoken utterance naturally and accurately with clean punctuation. Return ONLY the translated text with no quotes, labels, or explanations.',
        input: `Translate from ${sourceNote} into ${target}:\n${trimmed}`,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const translatedText = (interaction.output_text || '').trim();
      if (!translatedText) {
        res.status(502).json({ error: 'Translation model returned an empty response.' });
        return;
      }

      res.json({ translatedText, targetLang: targetLang === 'bn' ? 'bn' : 'en' });
    } catch (error) {
      console.error('Translation error:', error);
      const message = error instanceof Error ? error.message : 'Translation request failed.';
      res.status(500).json({ error: message });
    }
  });

  // Server-side audio transcription endpoint for voice notes / cross-platform speech fallback
  app.post('/api/transcript/transcribe', rateLimit(30), requireFirebaseAuth, async (req, res) => {
    try {
      const audioAi = getAudioAiClient();
      if (!audioAi) {
        res.status(503).json({
          error: 'Cloud audio transcription is unavailable on this server.',
        });
        return;
      }

      const { audioBase64, mimeType, language } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        language?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'audioBase64 is required.' });
        return;
      }

      if (audioBase64.length > 10 * 1024 * 1024) {
        res.status(413).json({ error: 'Audio payload exceeds 7.5MB limit.' });
        return;
      }

      const allowedMime = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav'];
      const cleanMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
      const safeMime = allowedMime.includes(cleanMime) ? cleanMime : 'audio/webm';

      const langPrompt =
        language === 'bn'
          ? 'Transcribe this Bangla speech accurately in Bengali script with punctuation. Output only the transcript.'
          : language === 'en'
            ? 'Transcribe this English speech accurately with punctuation. Output only the transcript.'
            : 'Transcribe this speech accurately in its spoken language (Bangla or English) with punctuation. Output only the transcript.';

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: safeMime,
          },
          {
            type: 'text',
            text: langPrompt,
          },
        ],
        store: false,
      });

      const transcript = (interaction.output_text || '').trim();
      res.json({ transcript });
    } catch (error) {
      console.error('Transcription error:', error);
      const message = error instanceof Error ? error.message : 'Audio transcription failed.';
      res.status(500).json({ error: message });
    }
  });

  // Short voice-memo storage fallback when Firebase Storage is not enabled yet
  const voiceMemoDir = path.resolve(os.tmpdir(), 'afx-voice-memos');
  fs.mkdirSync(voiceMemoDir, { recursive: true });

  const voiceMimeToExt: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
  };
  const voiceExtToMime: Record<string, string> = {
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
  };

  app.post('/api/chat/voice-memo', rateLimit(40), requireFirebaseAuth, async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Voice memo audio payload is required.' });
        return;
      }

      if (audioBase64.length > 4_500_000) {
        res.status(413).json({ error: 'Voice memo exceeds the 3MB short-clip limit.' });
        return;
      }

      const cleanMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';
      const ext = voiceMimeToExt[cleanMime];
      if (!ext) {
        res.status(400).json({ error: 'Unsupported voice memo audio format.' });
        return;
      }

      const audioBuffer = Buffer.from(audioBase64, 'base64');
      if (audioBuffer.length === 0 || audioBuffer.length > 3 * 1024 * 1024) {
        res.status(413).json({ error: 'Voice memo clip must be under 3MB.' });
        return;
      }

      const clipFileName = `${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(voiceMemoDir, clipFileName);
      if (!targetPath.startsWith(voiceMemoDir + path.sep)) {
        res.status(400).json({ error: 'Invalid voice memo destination.' });
        return;
      }

      await fs.promises.writeFile(targetPath, audioBuffer);

      // Keep temporary voice memo cache bounded to 200 recent clips
      try {
        const entries = await fs.promises.readdir(voiceMemoDir);
        if (entries.length > 200) {
          const stats = await Promise.all(
            entries.map(async (name) => {
              const full = path.resolve(voiceMemoDir, name);
              const st = await fs.promises.stat(full);
              return { full, mtimeMs: st.mtimeMs };
            })
          );
          stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
          const toDelete = stats.slice(0, entries.length - 200);
          await Promise.all(toDelete.map((item) => fs.promises.unlink(item.full).catch(() => {})));
        }
      } catch {
        // Non-fatal cache pruning error
      }

      res.json({
        url: `/api/chat/voice-memo/${clipFileName}`,
        size: audioBuffer.length,
      });
    } catch (error) {
      console.error('Voice memo upload error:', error);
      res.status(500).json({ error: 'Unable to save voice memo clip.' });
    }
  });

  app.get('/api/chat/voice-memo/:clipId', (req, res) => {
    const clipId = req.params.clipId || '';
    const match = clipId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webm|ogg|m4a|mp3|wav)$/i);
    if (!match) {
      res.status(400).json({ error: 'Invalid voice memo ID.' });
      return;
    }

    const filePath = path.resolve(voiceMemoDir, clipId);
    if (!filePath.startsWith(voiceMemoDir + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Voice memo clip not found.' });
      return;
    }

    const ext = match[1].toLowerCase();
    const contentType = voiceExtToMime[ext] || 'audio/webm';
    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Math.max(0, parseInt(parts[0], 10) || 0);
      const end = parts[1] ? Math.min(total - 1, parseInt(parts[1], 10)) : total - 1;
      if (start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': total,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath).pipe(res);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AFX CALL server running at http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start AFX CALL server:', err);
  process.exit(1);
});
