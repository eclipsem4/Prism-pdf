// Run after `npx cap add android`. Adds camera permission and a dark launch/status theme.
import fs from 'node:fs';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let m = fs.readFileSync(manifestPath, 'utf8');
if (!m.includes('android.permission.CAMERA')) {
  m = m.replace('<application',
    '<uses-permission android:name="android.permission.CAMERA" />\n' +
    '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n' +
    '    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />\n\n' +
    '    <application');
  fs.writeFileSync(manifestPath, m);
  console.log('manifest patched');
}

const stylesPath = 'android/app/src/main/res/values/styles.xml';
if (fs.existsSync(stylesPath)) {
  let s = fs.readFileSync(stylesPath, 'utf8');
  s = s.replace('<item name="android:background">@drawable/splash</item>', '<item name="android:background">#07090d</item>');
  if (!s.includes('windowLightStatusBar')) {
    s = s.replace('<item name="windowNoTitle">true</item>',
      '<item name="windowNoTitle">true</item>\n' +
      '        <item name="android:statusBarColor">#07090d</item>\n' +
      '        <item name="android:navigationBarColor">#07090d</item>\n' +
      '        <item name="android:windowLightStatusBar">false</item>\n' +
      '        <item name="android:windowBackground">#07090d</item>');
  }
  fs.writeFileSync(stylesPath, s);
  console.log('styles patched');
}
