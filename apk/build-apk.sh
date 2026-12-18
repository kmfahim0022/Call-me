#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

echo "=== AFX CALL Android APK Builder (AFX Tech) ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required."
  exit 1
fi

if ! command -v java >/dev/null 2>&1; then
  echo "Error: JDK 21 is required to compile the Android APK."
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ]; then
  if [ -d "$HOME/Library/Android/sdk" ]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
    export ANDROID_SDK_ROOT="$ANDROID_HOME"
  elif [ -d "$HOME/Android/Sdk" ]; then
    export ANDROID_HOME="$HOME/Android/Sdk"
    export ANDROID_SDK_ROOT="$ANDROID_HOME"
  else
    echo "Warning: ANDROID_HOME / ANDROID_SDK_ROOT is not set. Ensure Android SDK is configured."
  fi
fi

echo "[1/5] Installing web dependencies..."
npm install

echo "[2/5] Building AFX CALL web bundle..."
npm run build

echo "[3/5] Installing Capacitor Android tooling..."
npm install --no-save @capacitor/core @capacitor/android @capacitor/cli

echo "[4/5] Generating and syncing native Android project..."
if [ ! -d "android" ]; then
  npx cap add android
fi
node apk/patch-manifest.mjs
npx cap sync android

echo "[5/5] Compiling AFX-CALL.apk via Gradle..."
cd android
chmod +x gradlew
./gradlew assembleDebug

cp app/build/outputs/apk/debug/app-debug.apk "$ROOT_DIR/apk/AFX-CALL.apk"
echo "Done! Installable APK created at: apk/AFX-CALL.apk"
