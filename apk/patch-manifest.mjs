import fs from 'fs';
import path from 'path';

const manifestPath = path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml');
const mainActivityPath = path.resolve(
  process.cwd(),
  'android/app/src/main/java/com/afxtech/afxcall/MainActivity.java'
);

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found. Run "npx cap add android" first.');
  process.exit(1);
}

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.USE_FULL_SCREEN_INTENT',
];

let xml = fs.readFileSync(manifestPath, 'utf8');
let added = 0;

for (const perm of requiredPermissions) {
  if (!xml.includes(perm)) {
    xml = xml.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n\n    <application`
    );
    added += 1;
  }
}

if (!xml.includes('android.hardware.microphone')) {
  xml = xml.replace(
    '<application',
    `    <uses-feature android:name="android.hardware.microphone" android:required="false" />\n\n    <application`
  );
}

if (added > 0 || !fs.readFileSync(manifestPath, 'utf8').includes('android.hardware.microphone')) {
  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log(`Patched AndroidManifest.xml with ${added} calling permission(s).`);
} else {
  console.log('AndroidManifest.xml already contains all required AFX CALL permissions.');
}

// Configure MainActivity.java so real Android devices allow immediate WebRTC audio & ringtone playback
if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.afxtech.afxcall;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebSettings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
  private static final int PERMISSION_REQUEST_CODE = 1042;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);

    if (this.bridge != null && this.bridge.getWebView() != null) {
      WebSettings settings = this.bridge.getWebView().getSettings();
      settings.setMediaPlaybackRequiresUserGesture(false);
      settings.setDomStorageEnabled(true);
    }

    requestRuntimeCallingPermissions();
  }

  private void requestRuntimeCallingPermissions() {
    List<String> missing = new ArrayList<>();
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      missing.add(Manifest.permission.RECORD_AUDIO);
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      missing.add(Manifest.permission.POST_NOTIFICATIONS);
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
      missing.add(Manifest.permission.BLUETOOTH_CONNECT);
    }
    if (!missing.isEmpty()) {
      ActivityCompat.requestPermissions(this, missing.toArray(new String[0]), PERMISSION_REQUEST_CODE);
    }
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('Patched MainActivity.java for real-device WebRTC audio and runtime permissions.');
}
