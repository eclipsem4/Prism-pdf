import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';

export const isNative = Capacitor.isNativePlatform();

function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

function safeName(n) {
  return String(n).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
}

function browserDownload(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function writeCache(blob, name) {
  const data = await blobToBase64(blob);
  const r = await Filesystem.writeFile({
    path: 'share/' + Date.now() + '_' + safeName(name),
    data,
    directory: Directory.Cache,
    recursive: true,
  });
  return r.uri;
}

/** Opens the Android share sheet (Save to Drive/Files, WhatsApp, Gmail...). */
export async function shareFile(blob, name) {
  if (!isNative) return browserDownload(blob, name);
  const uri = await writeCache(blob, name);
  await Share.share({ title: name, url: uri, dialogTitle: 'Save or share' });
}

export async function shareFiles(items) {
  if (!isNative) {
    items.forEach((it, i) => setTimeout(() => browserDownload(it.blob, it.name), i * 250));
    return;
  }
  const files = [];
  for (const it of items) files.push(await writeCache(it.blob, it.name));
  await Share.share({ title: 'Prism PDF', files, dialogTitle: 'Save or share' });
}

export function onBackButton(fn) {
  if (isNative) App.addListener('backButton', fn);
}
export function exitApp() {
  if (isNative) App.exitApp();
}

export function tap(ms = 8) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
}
