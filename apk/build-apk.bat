@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0\.."

echo === AFX CALL Android APK Builder (AFX Tech) ===

where node >nul 2>nul
if errorlevel 1 (
  echo Error: Node.js 20+ is required.
  exit /b 1
)

where java >nul 2>nul
if errorlevel 1 (
  echo Error: JDK 21 is required to compile the Android APK.
  exit /b 1
)

if not defined ANDROID_HOME if not defined ANDROID_SDK_ROOT (
  if exist "%LOCALAPPDATA%\Android\Sdk" (
    set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
    set "ANDROID_SDK_ROOT=%LOCALAPPDATA%\Android\Sdk"
  ) else (
    echo Warning: ANDROID_HOME / ANDROID_SDK_ROOT is not set. Ensure Android SDK is configured.
  )
)

echo [1/5] Installing web dependencies...
call npm install
if errorlevel 1 exit /b 1

echo [2/5] Building AFX CALL web bundle...
call npm run build
if errorlevel 1 exit /b 1

echo [3/5] Installing Capacitor Android tooling...
call npm install --no-save @capacitor/core @capacitor/android @capacitor/cli
if errorlevel 1 exit /b 1

echo [4/5] Generating and syncing native Android project...
if not exist "android" (
  call npx cap add android
  if errorlevel 1 exit /b 1
)
node apk\patch-manifest.mjs
if errorlevel 1 exit /b 1
call npx cap sync android
if errorlevel 1 exit /b 1

echo [5/5] Compiling AFX-CALL.apk via Gradle...
cd android
call gradlew.bat assembleDebug
if errorlevel 1 exit /b 1

copy /Y "app\build\outputs\apk\debug\app-debug.apk" "..\apk\AFX-CALL.apk" >nul
echo Done! Installable APK created at: apk\AFX-CALL.apk
endlocal
