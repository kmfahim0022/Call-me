# AFX CALL

**Professional Real-Time Internet Voice Calling, Live Transcription & Instant Messaging Platform**
**Developed by AFX Tech**

---

## Core Capabilities

- **SIM-Free Internet Voice Calling**: Real 1-to-1 WebRTC Opus 48kHz voice calls with echo cancellation, noise suppression, AGC, adaptive bitrate (2G/3G/4G/5G/Wi-Fi), live `getStats()` connection quality monitoring, ICE restart reconnection, and audio output/Bluetooth routing.
- **11-State Synchronized Signaling**: `idle`, `calling`, `ringing`, `connecting`, `connected`, `reconnecting`, `busy`, `rejected`, `missed`, `ended`, `failed` over Firebase Firestore with 45-second unanswered timeout and full-screen/minimized smartphone call UI.
- **Live Speech Transcription & Translation**: Real-time Bangla (`bn-BD`) and English (`en-US`) live captions synced over encrypted WebRTC DataChannel with **mandatory mutual participant consent**, server-side Gemini translation mode, voice-note cloud transcription, private storage, and `.TXT` export.
- **Real-Time Private Chat System**: Instant 1-to-1 messaging, voice notes with live waveform & speed/transcription controls, images (client-compressed), videos, audio, documents (Firebase Storage), shared contact/AFX profile cards, call events in timeline, replies, edits, soft-delete, forwarding, emoji reactions, typing indicators, read receipts, offline message queue, and pin/archive/mute controls.
- **Contacts, Call History & Privacy**: Unique `AFX-XXXXXX` ID discovery, favorites, opt-in device contact picker, blocked users, abuse reporting, account deletion, and strict PII isolation.
- **Admin Console**: Isolated admin monitoring for registered user count, service availability, aggregate call connection telemetry, abuse report moderation, and global service configuration (with zero access to private calls, messages, or transcripts).

---

## 1. Web Setup & Deployment

### Prerequisites
- Node.js 20+
- Firebase project with **Authentication**, **Cloud Firestore**, and **Firebase Storage** enabled.

### Install & Run Locally
```bash
npm install
npm run dev
```
No environment variables are required to build or run AFX CALL. WebRTC calling uses public STUN-only peer-to-peer configuration out of the box.

### Build & Deploy Production Web App
```bash
npm run build
npm run start
```
To deploy to **Vercel** or **Cloud Run**:
1. Set build command to `npm run build` and start command to `npm run start` (or output directory to `dist` for static frontend hosting).
2. No TURN server or third-party calling credentials are required. (`GEMINI_API_KEY` is optional and only needed if you want server-side transcript translation / cloud voice-note transcription.)

---

## 2. Firebase Configuration Checklist

1. **Authentication**:
   - **Google Sign-In**: Pre-configured via Firebase setup.
   - **Email/Password**: Enable *Email/Password* in **Firebase Console → Authentication → Sign-in method** to activate email registration, verification links, and password recovery.
2. **Firestore Security Rules**:
   - Deploy `firestore.rules` (`firebase deploy --only firestore:rules` or via AI Studio Deploy Rules).
   - Always review and test rules with the Firebase Emulator Suite (`firestore.rules.test.ts`).
3. **Firebase Storage (for Chat Images, Videos, Documents & Voice Notes)**:
   - Enable Storage in **Firebase Console → Storage** and restrict uploads to authenticated conversation participants (`max 15MB`).
4. **WebRTC Networking**:
   - AFX CALL uses public Google STUN servers (`stun.l.google.com:19302` – `stun4.l.google.com:19302`) for direct peer-to-peer calling with zero external TURN dependencies.

---

## 3. Android APK Build (Capacitor)

`capacitor.config.ts` is pre-configured with `appId: "com.afxtech.afxcall"` and `appName: "AFX CALL"`.

```bash
# 1. Install Capacitor Android packages
npm install @capacitor/core @capacitor/android @capacitor/push-notifications @capacitor/local-notifications
npm install -D @capacitor/cli

# 2. Build production web bundle
npm run build

# 3. Generate and sync native Android project
npx cap add android
npx cap sync android
```

### Android Native Permissions (`android/app/src/main/AndroidManifest.xml`)
Add only the required calling/notification permissions:
- `android.permission.INTERNET`
- `android.permission.RECORD_AUDIO`
- `android.permission.MODIFY_AUDIO_SETTINGS`
- `android.permission.BLUETOOTH_CONNECT` (Android 12+ Bluetooth headset routing)
- `android.permission.POST_NOTIFICATIONS` (Android 13+ incoming call notifications)
- `android.permission.FOREGROUND_SERVICE` and `android.permission.FOREGROUND_SERVICE_MICROPHONE` (active background calls)
- `android.permission.USE_FULL_SCREEN_INTENT` (lock-screen incoming calls)

### Firebase Cloud Messaging (FCM) for Background Calls
1. Register Android app `com.afxtech.afxcall` in Firebase Console and place `google-services.json` into `android/app/`.
2. Send high-priority FCM data messages via Firebase Cloud Functions on `/calls/{callId}` document creation to wake the Android device and display a native `CallStyle` incoming call notification.

### Build Debug & Signed Release APK
```bash
npx cap open android
# Or via Gradle CLI:
cd android
./gradlew assembleDebug
./gradlew assembleRelease
```

---

## 4. Two-Device Verification Matrix

Verify end-to-end across **Web-to-Web**, **Android-to-Web**, and **Android-to-Android**:
1. Sign in with two distinct accounts on two devices and note each user's `AFX-XXXXXX` ID.
2. Search the other user's AFX ID from Home or Contacts and place a voice call.
3. Confirm incoming ringtone, accept/reject synchronization, bidirectional Opus audio, mute, speaker/Bluetooth routing, and clean termination on both devices.
4. Enable Live Transcript during an active call, verify the mutual consent prompt on the second device, speak in English and Bangla, and confirm synchronized speaker lines and optional translation.
5. Test private 1-to-1 chat: instant messages, typing indicator, read receipts, replies, edits, reactions, voice note recording/playback/transcription, and call events in chat timeline.
