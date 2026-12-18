# Building a Real-Device Android APK (`apk/AFX-CALL.apk`)

Compiling a real, installable Android `.apk` requires the Android SDK, Gradle, and JDK 21, which are not installed inside this web sandbox. Choose either of the two zero-hassle methods below to generate a real APK that installs and runs on Android phones.

---

## Option 1: Instant Real-Device APK via PWABuilder (Recommended for Google Sign-In)

1. Publish AFX CALL using the AI Studio **Publish / Deploy** button so you have your live HTTPS URL.
2. Open [https://www.pwabuilder.com](https://www.pwabuilder.com) and enter your live AFX CALL URL.
3. Click **Package for Stores → Android → Generate Package** and download the `.apk`.
4. Install the `.apk` on any Android phone. Because it uses Android's Trusted Web Activity (Chrome engine), **Google Sign-In, WebRTC calling, microphone access, and push/local notifications work natively on real devices**.

---

## Option 2: Native Capacitor APK via GitHub Actions (No Local Android Studio Needed)

1. Push this project to GitHub.
2. Open **Actions → Build AFX CALL Android APK → Run workflow**.
3. Download the **`AFX-CALL-apk`** artifact containing **`AFX-CALL.apk`**.
4. Install `AFX-CALL.apk` on your Android device (enable *Install unknown apps* if prompted).
   - *Note for native WebView APKs*: Enable **Email/Password** sign-in in **Firebase Console → Authentication → Sign-in method** so Android WebView users can also register/sign in directly if Google blocks OAuth inside embedded WebViews.

---

## Option 3: Local 1-Command Build (Windows / macOS / Linux)

**Prerequisites:** Node.js 20+, JDK 21, and Android SDK (installed via Android Studio).

- **macOS / Linux:**
  ```bash
  chmod +x apk/build-apk.sh
  ./apk/build-apk.sh
  ```
- **Windows:**
  ```cmd
  apk\build-apk.bat
  ```

The compiled Android package will be saved to **`apk/AFX-CALL.apk`**.
