import { h, openPage, pageHeader, sheet, toast, progress, pickFiles, seg, slider, confirmSheet, backStack } from '../ui.js';
import { icon } from '../icons.js';
import { ingestImage, renderScan, freeCanvas, FILTERS, scansToPdf, autoCrop } from '../pdfx.js';
import { saveToLibrary, showResult, stamp } from './files.js';
import { tap } from '../native.js';

let uid = 0;
const FULL = () => ({ l: 0, t: 0, r: 1, b: 1 });

const toDisplay = (rot, x, y) => ({ 0: [x, y], 90: [1 - y, x], 180: [1 - x, 1 - y], 270: [y, 1 - x] }[rot]);
const toSource = (rot, u, v) => ({ 0: [u, v], 90: [v, 1 - u], 180: [1 - u, 1 - v], 270: [1 - v, u] }[rot]);
const norm = r => ((r % 360) + 360) % 360;

export function startScan(source) {
  const pages = [];
  let cur = 0;
  let token = 0;
  let tuneOpen = false;

  const stage = h('div', { class: 'scan-stage' });
  const strip = h('div', { class: 'strip' });
  const filterRow = h('div', { class: 'chips' });
  const tuneBox = h('div', { class: 'tune glass', style: { display: 'none' } });
  const counter = h('div', { class: 'stage-count glass' });
  const emptyHint = h('div', { class: 'stage-empty' }, icon('camera', 40), h('p', null, 'Point your camera at a document'));
  let exportBtn;

  const api = openPage((page, api) => {
    exportBtn = h('button', { class: 'btn primary small', onClick: openExport }, 'Export PDF');
    page.append(
      pageHeader('Scan', { close: askClose }, exportBtn),
      h('div', { class: 'scan-wrap' }, stage, counter),
      h('div', { class: 'tools-row' },
        tbtn('crop', 'Crop', () => cropCurrent()),
        tbtn('wand', 'Auto', () => autoCurrent()),
        tbtn('rotate', 'Rotate', () => rotateCurrent()),
        tbtn('sliders', 'Tune', () => toggleTune()),
        tbtn('left', 'Move', () => move(-1)),
        tbtn('right', 'Move', () => move(1)),
        tbtn('trash', 'Delete', () => delCurrent(), 'danger-text')),
      tuneBox, filterRow, strip);
  });
  { const i = backStack.indexOf(api.close); if (i >= 0) backStack[i] = askClose; }

  function tbtn(ic, label, fn, cls = '') {
    return h('button', { class: 'tbtn ' + cls, onClick: () => { tap(6); fn(); } }, icon(ic === 'sliders' ? 'tools' : ic, 22), h('span', null, label));
  }

  async function askClose() {
    if (!pages.length) { finishClose(); return; }
    // replace entry so a second back press doesn't stack
    const ok = await confirmSheet({ title: 'Discard this scan?', text: `${pages.length} page${pages.length > 1 ? 's' : ''} not exported yet will be lost.`, okLabel: 'Discard' });
    if (ok) finishClose();
  }
  function finishClose() {
    const i = backStack.indexOf(askClose);
    if (i >= 0) backStack.splice(i, 1);
    api.close();
  }

  /* ----- capture / import ----- */
  async function addFrom(kind) {
    const files = await pickFiles(kind === 'camera'
      ? { accept: 'image/*', capture: true }
      : { accept: 'image/*', multiple: true });
    if (!files.length) { if (!pages.length) finishClose(); return; }
    const p = progress('Preparing pages');
    try {
      for (let i = 0; i < files.length; i++) {
        p.set(i / files.length, `Preparing page ${i + 1} of ${files.length}`);
        const im = await ingestImage(files[i]);
        pages.push({ id: ++uid, src: im.blob, crop: FULL(), rot: 0, filter: 'magic', bright: 1, contrast: 1, thumb: '' });
        cur = pages.length - 1;
      }
    } catch (e) { toast(e.message || 'Could not read the photo', 'err'); }
    p.close();
    await refreshAll();
  }

  function addSheet() {
    sheet('Add pages', (body, api) => {
      body.append(
        h('button', { class: 'pick-opt', onClick: () => { api.close(); setTimeout(() => addFrom('camera'), 250); } },
          h('span', { class: 'pick-ico' }, icon('camera', 24)), h('span', null, h('b', null, 'Take a photo'), h('small', null, 'Scan the next page')), icon('right', 18)),
        h('button', { class: 'pick-opt', onClick: () => { api.close(); setTimeout(() => addFrom('gallery'), 250); } },
          h('span', { class: 'pick-ico' }, icon('image', 24)), h('span', null, h('b', null, 'From gallery'), h('small', null, 'Pick one or many photos')), icon('right', 18)));
    });
  }

  /* ----- rendering ----- */
  async function drawStage() {
    const my = ++token;
    stage.textContent = '';
    if (!pages.length) { stage.append(emptyHint); counter.style.display = 'none'; return; }
    counter.style.display = '';
    counter.textContent = `${cur + 1} / ${pages.length}`;
    const pg = pages[cur];
    const c = await renderScan(pg, 1500);
    if (my !== token) { freeCanvas(c); return; }
    c.className = 'scan-canvas';
    stage.textContent = '';
    stage.append(c);
    await makeThumb(pg);
    if (my === token) refreshStrip();
  }

  async function makeThumb(pg) {
    const c = await renderScan(pg, 200);
    pg.thumb = c.toDataURL('image/jpeg', 0.6);
    freeCanvas(c);
  }

  function refreshStrip() {
    strip.textContent = '';
    pages.forEach((pg, i) => {
      strip.append(h('button', { class: 'sthumb' + (i === cur ? ' on' : ''), onClick: () => { cur = i; tap(5); refreshAll(); } },
        pg.thumb ? h('img', { src: pg.thumb, alt: '' }) : '', h('i', null, String(i + 1))));
    });
    strip.append(h('button', { class: 'sadd', onClick: addSheet, 'aria-label': 'Add page' }, icon('plus', 24)));
    const on = strip.querySelector('.on');
    if (on) on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    exportBtn.disabled = !pages.length;
  }

  function refreshFilters() {
    filterRow.textContent = '';
    const pg = pages[cur];
    if (!pg) return;
    FILTERS.forEach(f => filterRow.append(h('button', { class: 'chip' + (pg.filter === f.id ? ' on' : ''), onClick: () => { tap(5); pg.filter = f.id; refreshFilters(); drawStage(); } }, f.label)));
    if (tuneOpen) buildTune();
  }

  function buildTune() {
    const pg = pages[cur];
    tuneBox.textContent = '';
    if (!pg) return;
    let raf = 0;
    const upd = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(drawStage); };
    tuneBox.append(
      slider({ label: 'Brightness', min: 0.6, max: 1.6, step: 0.02, value: pg.bright, fmt: v => Math.round((v - 1) * 100) + '%', onInput: v => { pg.bright = v; upd(); } }),
      slider({ label: 'Contrast', min: 0.6, max: 1.8, step: 0.02, value: pg.contrast, fmt: v => Math.round((v - 1) * 100) + '%', onInput: v => { pg.contrast = v; upd(); } }));
  }

  function toggleTune() {
    tuneOpen = !tuneOpen;
    tuneBox.style.display = tuneOpen ? '' : 'none';
    if (tuneOpen) buildTune();
  }

  async function refreshAll() { refreshFilters(); refreshStrip(); await drawStage(); }

  /* ----- edits ----- */
  function rotateCurrent() {
    const pg = pages[cur]; if (!pg) return;
    // rotate crop rectangle with the page so the content stays framed
    pg.rot = norm(pg.rot + 90); drawStage();
  }
  async function autoCurrent() {
    const pg = pages[cur]; if (!pg) return;
    const c = await autoCrop(pg.src);
    if (c) { pg.crop = c; toast('Edges found'); } else { pg.crop = FULL(); toast('No clear edges, kept full page'); }
    drawStage();
  }
  function delCurrent() {
    if (!pages.length) return;
    pages.splice(cur, 1);
    cur = Math.max(0, Math.min(cur, pages.length - 1));
    if (!pages.length) { refreshAll(); return; }
    refreshAll();
  }
  function move(d) {
    const j = cur + d;
    if (j < 0 || j >= pages.length) return;
    [pages[cur], pages[j]] = [pages[j], pages[cur]];
    cur = j; refreshAll();
  }

  /* ----- crop editor ----- */
  async function cropCurrent() {
    const pg = pages[cur]; if (!pg) return;
    const full = renderScan({ ...pg, crop: FULL(), filter: 'original', bright: 1, contrast: 1 }, 1400);
    const rot = norm(pg.rot);
    // existing crop -> display rect
    const c0 = pg.crop;
    const pts = [toDisplay(rot, c0.l, c0.t), toDisplay(rot, c0.r, c0.b)];
    const box = { u0: Math.min(pts[0][0], pts[1][0]), u1: Math.max(pts[0][0], pts[1][0]), v0: Math.min(pts[0][1], pts[1][1]), v1: Math.max(pts[0][1], pts[1][1]) };

    const imgWrap = h('div', { class: 'crop-img' });
    const frame = h('div', { class: 'crop-frame' },
      ...['tl', 'tr', 'bl', 'br'].map(k => h('i', { class: 'hd ' + k, 'data-h': k })),
      h('b', { class: 'grid' }));
    imgWrap.append(frame);
    const place = () => {
      frame.style.left = box.u0 * 100 + '%'; frame.style.top = box.v0 * 100 + '%';
      frame.style.width = (box.u1 - box.u0) * 100 + '%'; frame.style.height = (box.v1 - box.v0) * 100 + '%';
    };
    place();

    let drag = null;
    const MIN = 0.1;
    imgWrap.addEventListener('pointerdown', e => {
      const t = e.target.closest('[data-h]');
      const inside = e.target.closest('.crop-frame');
      drag = { h: t ? t.dataset.h : inside ? 'move' : null, x: e.clientX, y: e.clientY, b: { ...box } };
      if (drag.h) imgWrap.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    imgWrap.addEventListener('pointermove', e => {
      if (!drag || !drag.h) return;
      const r = imgWrap.getBoundingClientRect();
      const dx = (e.clientX - drag.x) / r.width, dy = (e.clientY - drag.y) / r.height;
      const b = drag.b;
      if (drag.h === 'move') {
        const w = b.u1 - b.u0, hh = b.v1 - b.v0;
        box.u0 = Math.max(0, Math.min(1 - w, b.u0 + dx)); box.u1 = box.u0 + w;
        box.v0 = Math.max(0, Math.min(1 - hh, b.v0 + dy)); box.v1 = box.v0 + hh;
      } else {
        if (drag.h.includes('l')) box.u0 = Math.max(0, Math.min(b.u1 - MIN, b.u0 + dx));
        if (drag.h.includes('r')) box.u1 = Math.min(1, Math.max(b.u0 + MIN, b.u1 + dx));
        if (drag.h.includes('t')) box.v0 = Math.max(0, Math.min(b.v1 - MIN, b.v0 + dy));
        if (drag.h.includes('b')) box.v1 = Math.min(1, Math.max(b.v0 + MIN, b.v1 + dy));
      }
      place();
    });
    const end = () => { drag = null; };
    imgWrap.addEventListener('pointerup', end);
    imgWrap.addEventListener('pointercancel', end);

    const cstage = h('div', { class: 'crop-stage' }, imgWrap);
    openPage((pageEl, capi) => {
      pageEl.classList.add('crop-page');
      pageEl.append(
        pageHeader('Crop', capi, h('button', { class: 'btn primary small', onClick: () => {
          const a = toSource(rot, box.u0, box.v0), b = toSource(rot, box.u1, box.v1);
          pg.crop = { l: Math.min(a[0], b[0]), r: Math.max(a[0], b[0]), t: Math.min(a[1], b[1]), b: Math.max(a[1], b[1]) };
          capi.close(); drawStage();
        } }, 'Apply')),
        cstage,
        h('div', { class: 'row gap pad' },
          h('button', { class: 'btn glass-btn grow', onClick: () => { box.u0 = 0; box.v0 = 0; box.u1 = 1; box.v1 = 1; place(); } }, 'Reset'),
          h('button', { class: 'btn glass-btn grow', onClick: async () => {
            const c = await autoCrop(pg.src);
            if (!c) { toast('No clear edges found'); return; }
            const a = toDisplay(rot, c.l, c.t), b = toDisplay(rot, c.r, c.b);
            box.u0 = Math.min(a[0], b[0]); box.u1 = Math.max(a[0], b[0]); box.v0 = Math.min(a[1], b[1]); box.v1 = Math.max(a[1], b[1]); place();
          } }, icon('wand', 18), 'Auto detect')));
      full.then(cv => {
        cv.className = 'crop-canvas';
        imgWrap.insertBefore(cv, frame);
        // size wrapper to the canvas so frame percentages line up
        const fit = () => {
          const r = cstage.getBoundingClientRect();
          const k = Math.min((r.width - 24) / cv.width, (r.height - 24) / cv.height);
          imgWrap.style.width = Math.floor(cv.width * k) + 'px';
          imgWrap.style.height = Math.floor(cv.height * k) + 'px';
        };
        setTimeout(fit, 340);
      });
    });
  }

  /* ----- export ----- */
  function openExport() {
    if (!pages.length) return;
    let name = 'Scan-' + stamp();
    let size = 'a4';
    let q = 'balanced';
    const Q = { high: { quality: 0.86, maxSide: 2400 }, balanced: { quality: 0.74, maxSide: 1800 }, small: { quality: 0.6, maxSide: 1300 } };
    sheet('Export PDF', (body, sh) => {
      const nameIn = h('input', { class: 'text-in', value: name, id: 'export-name', 'aria-label': 'File name' });
      body.append(
        h('label', { class: 'field' }, h('span', { class: 'flabel' }, 'File name'), nameIn),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Page size'),
          seg([{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }, { value: 'fit', label: 'Fit photo' }], size, v => (size = v))),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'File size'),
          seg([{ value: 'high', label: 'Best quality' }, { value: 'balanced', label: 'Balanced' }, { value: 'small', label: 'Smallest' }], q, v => (q = v))),
        h('button', { class: 'btn primary', onClick: async () => {
          name = nameIn.value.trim().replace(/[\\/:*?"<>|]+/g, '') || 'Scan';
          sh.close();
          const p = progress('Building your PDF');
          try {
            const bytes = await scansToPdf(pages, { size, ...Q[q] }, v => p.set(v, `Page ${Math.max(1, Math.ceil(v * pages.length))} of ${pages.length}`));
            const rec = await saveToLibrary(bytes, name + '.pdf');
            p.close();
            finishClose();
            showResult(rec, { title: 'Your PDF is ready' });
          } catch (e) { p.close(); toast('Could not create the PDF', 'err'); console.error(e); }
        } }, icon('check', 20), 'Create PDF'));
    });
  }

  refreshStrip();
  refreshFilters();
  stage.append(emptyHint);
  setTimeout(() => addFrom(source), 380);
}
