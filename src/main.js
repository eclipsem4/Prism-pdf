import '@fontsource-variable/inter';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import './style.css';
import { h, backStack, fmtSize, fmtDate } from './ui.js';
import { icon } from './icons.js';
import { listFiles } from './store.js';
import { filesScreen, openViewer, setLibraryListener } from './screens/files.js';
import { toolsScreen, TOOLS, toolTile } from './screens/tools.js';
import { startScan } from './screens/scan.js';
import { onBackButton, exitApp, tap } from './native.js';

const root = document.getElementById('root');
const tabbar = document.getElementById('tabbar');
let tab = 'home';
let filesApi = null;

const TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'tools', label: 'Tools', icon: 'tools' },
  { id: 'scan', label: 'Scan', icon: 'camera', center: true },
  { id: 'files', label: 'My Files', icon: 'files' },
];

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? 'Late night' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

async function homeScreen() {
  root.textContent = '';
  const files = await listFiles();
  const total = files.reduce((a, r) => a + r.size, 0);
  const featured = ['compress', 'merge', 'sign', 'split'].map(id => TOOLS.find(t => t.id === id));

  const recent = files.length
    ? h('div', { class: 'hscroll' }, files.slice(0, 8).map(r => h('button', { class: 'rcard glass', onClick: () => { tap(); openViewer(r); } },
      r.thumb ? h('img', { src: r.thumb, alt: '' }) : h('span', { class: 'thumb-ph' }, icon('doc', 22)),
      h('b', null, r.name), h('small', null, `${fmtSize(r.size)} · ${fmtDate(r.created)}`))))
    : h('div', { class: 'glass hint' }, icon('sparkle', 22), h('p', null, 'Your scans and edited PDFs will appear here. Start with your first scan.'));

  root.append(
    h('div', { class: 'home-head' }, h('p', { class: 'muted' }, greeting()), h('h1', null, 'Prism PDF')),
    h('button', { class: 'hero glass', onClick: () => { tap(12); startScan('camera'); } },
      h('div', { class: 'hero-orb' }, h('span', { class: 'ring r1' }), h('span', { class: 'ring r2' }), icon('scan', 40)),
      h('div', { class: 'hero-t' }, h('b', null, 'Scan a document'), h('small', null, 'Auto-clean, crop and save as PDF in seconds'))),
    h('div', { class: 'quick' },
      h('button', { class: 'qbtn glass', onClick: () => { tap(); startScan('gallery'); } }, icon('image', 22), h('span', null, 'Photos to PDF')),
      h('button', { class: 'qbtn glass', onClick: () => { tap(); TOOLS.find(t => t.id === 'compress').run(); } }, icon('compress', 22), h('span', null, 'Compress'))),
    h('div', { class: 'sec-head' }, h('h3', null, 'Popular tools'), h('button', { class: 'link', onClick: () => go('tools') }, 'See all')),
    h('div', { class: 'tgrid' }, featured.map(toolTile)),
    h('div', { class: 'sec-head' }, h('h3', null, 'Recent'), files.length ? h('button', { class: 'link', onClick: () => go('files') }, 'My Files') : null),
    recent,
    files.length ? h('p', { class: 'muted small center foot' }, `${files.length} file${files.length > 1 ? 's' : ''} · ${fmtSize(total)} · stored only on this phone`) : h('p', { class: 'muted small center foot' }, 'Private by design. Nothing is uploaded, ever.'));
}

function buildTabs() {
  tabbar.textContent = '';
  const bar = h('div', { class: 'tabs glass' });
  TABS.forEach(t => {
    const b = h('button', { class: 'tab' + (t.center ? ' center' : '') + (t.id === tab ? ' on' : ''), 'aria-label': t.label, onClick: () => {
      tap(6);
      if (t.id === 'scan') { startScan('camera'); return; }
      go(t.id);
    } }, h('span', { class: 'tab-ico' }, icon(t.icon, t.center ? 28 : 22)), t.center ? null : h('small', null, t.label));
    bar.append(b);
  });
  tabbar.append(bar);
}

function go(id) {
  tab = id;
  buildTabs();
  root.classList.remove('enter');
  void root.offsetWidth;
  root.classList.add('enter');
  root.scrollTop = 0;
  if (id === 'home') homeScreen();
  else if (id === 'tools') toolsScreen(root);
  else if (id === 'files') filesApi = filesScreen(root);
}

setLibraryListener(() => { if (tab === 'home') homeScreen(); });

onBackButton(() => {
  if (backStack.length) { const fn = backStack[backStack.length - 1]; fn(); return; }
  if (tab !== 'home') { go('home'); return; }
  exitApp();
});

window.addEventListener('unhandledrejection', e => console.error(e.reason));
go('home');
