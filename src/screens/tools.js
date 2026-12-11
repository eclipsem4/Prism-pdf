import { h, openPage, pageHeader, sheet, toast, progress, seg, slider, fmtSize, pickFiles, readBuf } from '../ui.js';
import { icon } from '../icons.js';
import {
  openPdf, renderToWidth, renderPage, freeCanvas, canvasToBlob, thumbOf, mergePdfs, rebuild, parseRange,
  compressPdf, COMPRESS_LEVELS, addWatermark, drawWatermark, addPageNumbers, placeImages, newCanvas,
} from '../pdfx.js';
import { saveToLibrary, showResult, pickPdfs, baseName, stamp } from './files.js';
import { shareFiles, tap } from '../native.js';
import { startScan } from './scan.js';

export const TOOLS = [
  { id: 'scan', group: 'Create', icon: 'camera', name: 'Scan document', sub: 'Camera to crisp PDF', hue: 'mint', run: () => startScan('camera') },
  { id: 'img2pdf', group: 'Create', icon: 'image', name: 'Photos to PDF', sub: 'Gallery to one PDF', hue: 'blue', run: () => startScan('gallery') },
  { id: 'compress', group: 'Optimize', icon: 'compress', name: 'Compress PDF', sub: 'Shrink size, keep it sharp', hue: 'amber', run: () => compressTool() },
  { id: 'merge', group: 'Organize', icon: 'merge', name: 'Merge PDFs', sub: 'Combine many into one', hue: 'blue', run: () => mergeTool() },
  { id: 'split', group: 'Organize', icon: 'split', name: 'Split & extract', sub: 'Pull out the pages you need', hue: 'rose', run: () => splitTool() },
  { id: 'organize', group: 'Organize', icon: 'organize', name: 'Organize pages', sub: 'Reorder, rotate, delete', hue: 'mint', run: () => organizeTool() },
  { id: 'sign', group: 'Mark up', icon: 'sign', name: 'Sign PDF', sub: 'Draw and place your signature', hue: 'amber', run: () => signTool() },
  { id: 'watermark', group: 'Mark up', icon: 'drop', name: 'Watermark', sub: 'Any language, tiled or single', hue: 'blue', run: () => watermarkTool() },
  { id: 'numbers', group: 'Mark up', icon: 'hash', name: 'Page numbers', sub: 'Add numbering in a tap', hue: 'rose', run: () => numbersTool() },
  { id: 'pdf2img', group: 'Convert', icon: 'pdfimg', name: 'PDF to images', sub: 'Every page as a JPG or PNG', hue: 'mint', run: () => pdf2imgTool() },
];

export function toolsScreen(root) {
  root.textContent = '';
  root.append(h('div', { class: 'screen-head' }, h('h1', null, 'Tools'), h('p', { class: 'muted' }, 'Everything PDF, free and private. Files never leave your phone.')));
  const groups = [...new Set(TOOLS.map(t => t.group))];
  groups.forEach(g => {
    root.append(h('h4', { class: 'group' }, g),
      h('div', { class: 'tgrid' }, TOOLS.filter(t => t.group === g).map(toolTile)));
  });
}

export function toolTile(t) {
  return h('button', { class: 'tile glass', onClick: () => { tap(); t.run(); } },
    h('span', { class: 'tile-ico ' + t.hue }, icon(t.icon, 24)),
    h('b', null, t.name), h('small', null, t.sub));
}

/* ======================= shared helpers ======================= */
async function runJob(label, fn) {
  const p = progress(label);
  try {
    const out = await fn((v, t) => p.set(v, t));
    p.close();
    return out;
  } catch (e) {
    p.close();
    console.error(e);
    const msg = /password|encrypt/i.test(String(e && e.message)) ? 'This PDF is password protected' : 'Something went wrong with this file';
    toast(msg, 'err');
    return null;
  }
}

function fileCard(f, thumb, extra) {
  return h('div', { class: 'fcard glass' },
    thumb ? h('img', { src: thumb, alt: '' }) : h('span', { class: 'thumb-ph' }, icon('doc', 22)),
    h('div', { class: 'fmeta' }, h('b', null, f.name), h('small', null, `${fmtSize(f.size)}${extra ? ' · ' + extra : ''}`)));
}

/** Render every page as a small thumbnail, sequentially. */
function loadThumbs(buf, width, onThumb) {
  let stop = false;
  let docRef;
  (async () => {
    try {
      docRef = await openPdf(buf);
      for (let i = 1; i <= docRef.numPages && !stop; i++) {
        const pg = await docRef.getPage(i);
        const c = await renderToWidth(pg, width);
        const url = c.toDataURL('image/jpeg', 0.7);
        freeCanvas(c); pg.cleanup();
        if (!stop) onThumb(i - 1, url);
        await new Promise(r => setTimeout(r, 0));
      }
    } catch (e) { console.error(e); }
  })();
  return () => { stop = true; if (docRef) try { docRef.destroy(); } catch (e) {} };
}

async function loadOne(title) {
  const files = await pickPdfs({ title });
  if (!files.length) return null;
  const f = files[0];
  let meta = { thumb: '', pages: 0 };
  const ok = await runJob('Opening file', async () => { meta = await thumbOf(f.buf); return true; });
  if (!ok) return null;
  return { ...f, ...meta };
}

const numField = (label, value, min, max, onChange, id) => {
  const inp = h('input', { class: 'text-in', type: 'number', inputmode: 'numeric', min, max, value, id });
  inp.addEventListener('input', () => onChange(+inp.value));
  return h('label', { class: 'field' }, h('span', { class: 'flabel' }, label), inp);
};

const textField = (label, value, onChange, id) => {
  const inp = h('input', { class: 'text-in', value, id });
  inp.addEventListener('input', () => onChange(inp.value));
  return h('label', { class: 'field' }, h('span', { class: 'flabel' }, label), inp);
};

const cleanName = n => (n || '').trim().replace(/[\\/:*?"<>|]+/g, '');

/* ======================= COMPRESS ======================= */
async function compressTool() {
  const f = await loadOne('Choose a PDF to compress');
  if (!f) return;
  let level = 'balanced';
  let gray = false;
  openPage((page, api) => {
    const levels = h('div', { class: 'levels' });
    const renderLevels = () => {
      levels.textContent = '';
      Object.entries(COMPRESS_LEVELS).forEach(([id, l]) => {
        levels.append(h('button', { class: 'level glass' + (level === id ? ' on' : ''), onClick: () => { tap(6); level = id; renderLevels(); grayRow.style.display = id === 'lossless' ? 'none' : ''; } },
          h('span', { class: 'radio' }), h('span', { class: 'lv-t' }, h('b', null, l.label), h('small', null, l.sub))));
      });
    };
    const grayRow = h('label', { class: 'switch-row glass' }, h('span', null, h('b', null, 'Black & white'), h('small', null, 'Smaller still for text documents')),
      (() => { const c = h('input', { type: 'checkbox', id: 'gray-sw' }); c.addEventListener('change', () => (gray = c.checked)); return h('span', { class: 'switch' }, c, h('i')); })());
    renderLevels();
    page.append(
      pageHeader('Compress PDF', api),
      h('div', { class: 'pbody' },
        fileCard(f, f.thumb, `${f.pages} pages`),
        h('h4', { class: 'group' }, 'How small?'), levels, grayRow,
        h('p', { class: 'muted small' }, 'Balanced, Strong and Extreme rebuild each page as an image, so text is no longer selectable. Lossless keeps everything.'),
        h('button', { class: 'btn primary big', onClick: go }, icon('compress', 22), 'Compress now')));

    async function go() {
      const opt = COMPRESS_LEVELS[level];
      const out = await runJob('Compressing', async set => {
        const bytes = await compressPdf(f.buf, { ...opt, gray: gray && !opt.lossless }, v => set(v, `Page ${Math.max(1, Math.round(v * f.pages))} of ${f.pages}`));
        return bytes;
      });
      if (!out) return;
      const before = f.size, after = out.length;
      if (after >= before * 0.98) {
        toast(level === 'lossless' ? 'Already well optimized. Try Strong.' : 'Already compact. Try a stronger level.');
        return;
      }
      const rec = await saveToLibrary(out, `${baseName(f.name)}-compressed.pdf`);
      const saved = Math.round((1 - after / before) * 100);
      const cmp = h('div', { class: 'cmp' },
        h('div', { class: 'cmp-row' }, h('span', null, 'Before'), h('div', { class: 'cmp-bar' }, h('i', { style: { width: '100%' } })), h('b', null, fmtSize(before))),
        h('div', { class: 'cmp-row' }, h('span', null, 'After'), h('div', { class: 'cmp-bar good' }, h('i', { style: { width: Math.max(4, 100 - saved) + '%' } })), h('b', null, fmtSize(after))));
      api.close();
      showResult(rec, { title: `${saved}% smaller`, lines: [cmp] });
    }
  });
}

/* ======================= MERGE ======================= */
async function mergeTool() {
  const first = await pickPdfs({ multiple: true, title: 'Choose PDFs to merge' });
  if (!first.length) return;
  const items = [];
  const listEl = h('div', { class: 'mlist' });
  const info = h('p', { class: 'muted center' });
  const addItems = async files => {
    for (const f of files) {
      let meta = { thumb: '', pages: 0 };
      try { meta = await thumbOf(f.buf); } catch (e) { toast(`${f.name} could not be read`, 'err'); continue; }
      items.push({ ...f, ...meta });
    }
    render();
  };
  const render = () => {
    listEl.textContent = '';
    items.forEach((it, i) => listEl.append(h('div', { class: 'mrow glass' },
      h('span', { class: 'mnum' }, String(i + 1)),
      it.thumb ? h('img', { src: it.thumb, alt: '' }) : '',
      h('div', { class: 'fmeta' }, h('b', null, it.name), h('small', null, `${it.pages} pages · ${fmtSize(it.size)}`)),
      h('div', { class: 'mact' },
        h('button', { class: 'ibtn', disabled: i === 0, onClick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; render(); } }, icon('up', 18)),
        h('button', { class: 'ibtn', disabled: i === items.length - 1, onClick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; render(); } }, icon('down', 18)),
        h('button', { class: 'ibtn danger-text', onClick: () => { items.splice(i, 1); render(); } }, icon('close', 18))))));
    const pg = items.reduce((a, b) => a + b.pages, 0);
    info.textContent = items.length ? `${items.length} files · ${pg} pages in total` : 'Add at least two PDFs';
  };
  openPage((page, api) => {
    let name = 'Merged-' + stamp();
    page.append(
      pageHeader('Merge PDFs', api),
      h('div', { class: 'pbody' },
        listEl, info,
        h('button', { class: 'btn glass-btn wide', onClick: async () => { const f = await pickPdfs({ multiple: true, title: 'Add more PDFs' }); if (f.length) addItems(f); } }, icon('plus', 20), 'Add more'),
        textField('File name', name, v => (name = v), 'merge-name'),
        h('button', { class: 'btn primary big', onClick: async () => {
          if (items.length < 2) { toast('Pick at least two PDFs'); return; }
          const out = await runJob('Merging', async set => mergePdfs(items.map(i => i.buf), v => set(v)));
          if (!out) return;
          const rec = await saveToLibrary(out, (cleanName(name) || 'Merged') + '.pdf');
          api.close();
          showResult(rec, { title: 'Merged' });
        } }, icon('merge', 22), 'Merge')));
    render();
  });
  addItems(first);
}

/* ======================= SPLIT / EXTRACT ======================= */
async function splitTool() {
  const f = await loadOne('Choose a PDF');
  if (!f) return;
  openPage((page, api) => {
    let mode = 'pick';
    let rangeText = '';
    let everyN = 1;
    const selected = new Set();
    const thumbs = [];
    const grid = h('div', { class: 'pgrid' });
    const area = h('div', { class: 'col gap' });
    const goBtn = h('button', { class: 'btn primary big' });
    let stopThumbs;

    const cards = [];
    for (let i = 0; i < f.pages; i++) {
      const img = h('img', { alt: '' });
      const card = h('button', { class: 'pcard', onClick: () => {
        if (mode !== 'pick') return;
        tap(5);
        selected.has(i) ? selected.delete(i) : selected.add(i);
        card.classList.toggle('sel', selected.has(i));
        label();
      } }, img, h('i', null, String(i + 1)), h('span', { class: 'pc-tick' }, icon('check', 14)));
      cards.push({ card, img });
      grid.append(card);
    }
    stopThumbs = loadThumbs(f.buf, 200, (i, url) => { thumbs[i] = url; cards[i].img.src = url; });

    const label = () => {
      if (mode === 'pick') goBtn.textContent = selected.size ? `Extract ${selected.size} page${selected.size > 1 ? 's' : ''}` : 'Tap pages to select';
      else if (mode === 'range') goBtn.textContent = 'Extract range';
      else goBtn.textContent = 'Split into files';
      goBtn.prepend(icon('split', 22));
      goBtn.disabled = mode === 'pick' && !selected.size;
    };
    const setMode = m => {
      mode = m;
      area.textContent = '';
      grid.classList.toggle('static', m !== 'pick');
      if (m === 'range') {
        area.append(textField('Pages', rangeText, v => (rangeText = v), 'range-in'), h('p', { class: 'muted small' }, `Example: 1-3, 5, 8-   (this PDF has ${f.pages} pages)`));
      } else if (m === 'every') {
        area.append(numField('Pages per file', everyN, 1, Math.max(1, f.pages), v => (everyN = Math.max(1, Math.floor(v) || 1)), 'every-in'));
      }
      label();
    };

    page.append(
      pageHeader('Split & extract', api),
      h('div', { class: 'pbody' },
        fileCard(f, f.thumb, `${f.pages} pages`),
        seg([{ value: 'pick', label: 'Pick pages' }, { value: 'range', label: 'Range' }, { value: 'every', label: 'Every N' }], mode, setMode),
        area, grid, goBtn));
    setMode('pick');

    goBtn.addEventListener('click', async () => {
      let groups = [];
      if (mode === 'pick') groups = [[...selected].sort((a, b) => a - b)];
      else if (mode === 'range') {
        const idx = parseRange(rangeText, f.pages);
        if (!idx.length) { toast('Type page numbers like 1-3, 5'); return; }
        groups = [idx];
      } else {
        for (let s = 0; s < f.pages; s += everyN) groups.push(Array.from({ length: Math.min(everyN, f.pages - s) }, (_, k) => s + k));
        if (groups.length > 60) { toast('That would make too many files. Use a bigger number.'); return; }
      }
      const recs = await runJob('Creating PDF', async set => {
        const out = [];
        for (let g = 0; g < groups.length; g++) {
          const bytes = await rebuild(f.buf, groups[g].map(index => ({ index })));
          const nm = groups.length === 1 ? `${baseName(f.name)}-extract.pdf` : `${baseName(f.name)}-part${g + 1}.pdf`;
          out.push(await saveToLibrary(bytes, nm));
          set((g + 1) / groups.length);
        }
        return out;
      });
      if (!recs) return;
      stopThumbs();
      api.close();
      showResult(recs, { title: recs.length > 1 ? `${recs.length} files created` : 'Pages extracted' });
    });
  }, { onClose: () => {} });
}

/* ======================= ORGANIZE ======================= */
async function organizeTool() {
  const f = await loadOne('Choose a PDF to organize');
  if (!f) return;
  openPage((page, api) => {
    const order = Array.from({ length: f.pages }, (_, i) => ({ index: i, rotate: 0 }));
    const thumbs = [];
    const grid = h('div', { class: 'pgrid big' });
    const info = h('p', { class: 'muted center' });
    const stop = loadThumbs(f.buf, 240, (i, url) => { thumbs[i] = url; draw(); });
    let raf = 0;
    const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
    const render = () => {
      grid.textContent = '';
      order.forEach((o, pos) => {
        const img = h('img', { alt: '', src: thumbs[o.index] || '', style: { transform: `rotate(${o.rotate}deg)` + (o.rotate % 180 ? ' scale(0.72)' : '') } });
        grid.append(h('div', { class: 'ocard' },
          h('div', { class: 'oimg' }, img, h('i', null, String(pos + 1))),
          h('div', { class: 'oact' },
            h('button', { class: 'ibtn', 'aria-label': 'Move earlier', disabled: pos === 0, onClick: () => { [order[pos - 1], order[pos]] = [order[pos], order[pos - 1]]; tap(5); draw(); } }, icon('left', 18)),
            h('button', { class: 'ibtn', 'aria-label': 'Rotate', onClick: () => { o.rotate = (o.rotate + 90) % 360; tap(5); draw(); } }, icon('rotate', 18)),
            h('button', { class: 'ibtn danger-text', 'aria-label': 'Delete page', onClick: () => { order.splice(pos, 1); tap(8); draw(); } }, icon('trash', 18)),
            h('button', { class: 'ibtn', 'aria-label': 'Move later', disabled: pos === order.length - 1, onClick: () => { [order[pos + 1], order[pos]] = [order[pos], order[pos + 1]]; tap(5); draw(); } }, icon('right', 18)))));
      });
      info.textContent = `${order.length} of ${f.pages} pages kept`;
    };
    page.append(
      pageHeader('Organize pages', { close: () => { stop(); api.close(); } }),
      h('div', { class: 'pbody' }, info, grid,
        h('button', { class: 'btn primary big', onClick: async () => {
          if (!order.length) { toast('Keep at least one page'); return; }
          const out = await runJob('Saving', async () => rebuild(f.buf, order));
          if (!out) return;
          const rec = await saveToLibrary(out, `${baseName(f.name)}-edited.pdf`);
          stop(); api.close(); showResult(rec, { title: 'Pages saved' });
        } }, icon('check', 22), 'Save changes')));
    render();
  });
}

/* ======================= WATERMARK ======================= */
async function watermarkTool() {
  const f = await loadOne('Choose a PDF to watermark');
  if (!f) return;
  const doc = await openPdf(f.buf);
  const pg = await doc.getPage(1);
  const pc = await renderToWidth(pg, 520);
  doc.destroy();
  openPage((page, api) => {
    const o = { text: 'CONFIDENTIAL', size: 64, opacity: 0.22, angle: -35, color: '#d11f3a', tile: false };
    const over = newCanvas(pc.width, pc.height);
    const paint = () => { const ctx = over.getContext('2d'); ctx.clearRect(0, 0, over.width, over.height); if (o.text) drawWatermark(ctx, over.width, over.height, o); };
    pc.className = 'wm-base'; over.className = 'wm-over';
    const colors = ['#d11f3a', '#1b6ef3', '#0f9d6b', '#111111', '#8a8f98'];
    const sw = h('div', { class: 'swatches' }, colors.map(c => h('button', { class: 'sw' + (c === o.color ? ' on' : ''), style: { background: c }, 'aria-label': c, onClick: e => {
      o.color = c; sw.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); e.currentTarget.classList.add('on'); paint();
    } })));
    page.append(
      pageHeader('Watermark', api),
      h('div', { class: 'pbody' },
        h('div', { class: 'wm-prev glass' }, h('div', { class: 'wm-stack', style: { aspectRatio: `${pc.width} / ${pc.height}` } }, pc, over)),
        textField('Text (any language)', o.text, v => { o.text = v; paint(); }, 'wm-text'),
        slider({ label: 'Size', min: 24, max: 140, value: o.size, onInput: v => { o.size = v; paint(); } }),
        slider({ label: 'Opacity', min: 5, max: 70, value: o.opacity * 100, fmt: v => v + '%', onInput: v => { o.opacity = v / 100; paint(); } }),
        slider({ label: 'Angle', min: -90, max: 90, value: o.angle, fmt: v => v + '°', onInput: v => { o.angle = v; paint(); } }),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Colour'), sw),
        h('label', { class: 'switch-row glass' }, h('span', null, h('b', null, 'Repeat across the page')),
          (() => { const c = h('input', { type: 'checkbox', id: 'tile-sw' }); c.addEventListener('change', () => { o.tile = c.checked; if (o.tile) o.size = Math.min(o.size, 48); paint(); }); return h('span', { class: 'switch' }, c, h('i')); })()),
        h('button', { class: 'btn primary big', onClick: async () => {
          if (!o.text.trim()) { toast('Type the watermark text'); return; }
          const out = await runJob('Adding watermark', async set => addWatermark(f.buf, { ...o }, v => set(v)));
          if (!out) return;
          const rec = await saveToLibrary(out, `${baseName(f.name)}-watermarked.pdf`);
          api.close(); showResult(rec, { title: 'Watermark added' });
        } }, icon('drop', 22), 'Apply to all pages')));
    paint();
  });
}

/* ======================= PAGE NUMBERS ======================= */
async function numbersTool() {
  const f = await loadOne('Choose a PDF to number');
  if (!f) return;
  openPage((page, api) => {
    const o = { pos: 'bottom-center', format: 'plain', start: 1, size: 11, skipFirst: false, color: '#333333' };
    const positions = [['top-left', 'Top left'], ['top-center', 'Top'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom'], ['bottom-right', 'Bottom right']];
    const pgrid = h('div', { class: 'posgrid' });
    const drawPos = () => {
      pgrid.textContent = '';
      positions.forEach(([id, lab]) => pgrid.append(h('button', { class: 'pos' + (o.pos === id ? ' on' : ''), onClick: () => { o.pos = id; tap(5); drawPos(); } }, lab)));
    };
    drawPos();
    page.append(
      pageHeader('Page numbers', api),
      h('div', { class: 'pbody' },
        fileCard(f, f.thumb, `${f.pages} pages`),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Position'), pgrid),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Style'),
          seg([{ value: 'plain', label: '1' }, { value: 'slash', label: '1 / 10' }, { value: 'of', label: 'Page 1 of 10' }], o.format, v => (o.format = v))),
        numField('Start from', o.start, 0, 9999, v => (o.start = Math.floor(v) || 1), 'start-in'),
        slider({ label: 'Text size', min: 8, max: 20, value: o.size, onInput: v => (o.size = v) }),
        h('label', { class: 'switch-row glass' }, h('span', null, h('b', null, 'Skip first page'), h('small', null, 'Good for cover pages')),
          (() => { const c = h('input', { type: 'checkbox', id: 'skip-sw' }); c.addEventListener('change', () => (o.skipFirst = c.checked)); return h('span', { class: 'switch' }, c, h('i')); })()),
        h('button', { class: 'btn primary big', onClick: async () => {
          const out = await runJob('Numbering pages', async () => addPageNumbers(f.buf, { ...o }));
          if (!out) return;
          const rec = await saveToLibrary(out, `${baseName(f.name)}-numbered.pdf`);
          api.close(); showResult(rec, { title: 'Pages numbered' });
        } }, icon('hash', 22), 'Add numbers')));
  });
}

/* ======================= SIGN ======================= */
function signaturePad() {
  return new Promise(resolve => {
    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };
    sheet('Draw your signature', (body, api) => {
      const cv = h('canvas', { class: 'sigpad', width: 640, height: 280 });
      const ctx = cv.getContext('2d');
      let color = '#101418', drawing = false, last = null, ink = false;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 5;
      const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
      cv.addEventListener('pointerdown', e => { drawing = true; last = pos(e); cv.setPointerCapture(e.pointerId); ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(last[0], last[1], 2.4, 0, 7); ctx.fillStyle = color; ctx.fill(); ink = true; e.preventDefault(); });
      cv.addEventListener('pointermove', e => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; });
      const up = () => { drawing = false; };
      cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      body.append(
        h('div', { class: 'sigwrap' }, cv, h('span', { class: 'sigline' })),
        h('div', { class: 'row gap' },
          seg([{ value: '#101418', label: 'Black' }, { value: '#1740c9', label: 'Blue' }], color, v => (color = v)),
          h('button', { class: 'btn ghost', onClick: () => { ctx.clearRect(0, 0, cv.width, cv.height); ink = false; } }, 'Clear')),
        h('button', { class: 'btn primary', onClick: async () => {
          if (!ink) { toast('Draw your signature first'); return; }
          // trim transparent margins
          const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
          let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
          for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) if (d[(y * cv.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          const pad = 8; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(cv.width - 1, x1 + pad); y1 = Math.min(cv.height - 1, y1 + pad);
          const out = newCanvas(x1 - x0 + 1, y1 - y0 + 1);
          out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
          const blob = await canvasToBlob(out, 'image/png');
          const res = { blob, url: URL.createObjectURL(blob), w: out.width, h: out.height };
          try { localStorage.setItem('prism-sig', out.toDataURL('image/png')); } catch (e) {}
          done = true; api.close(); resolve(res);
        } }, 'Use signature'));
    }, { onClose: () => setTimeout(() => fin(null), 0) });
  });
}

async function signTool() {
  const f = await loadOne('Choose a PDF to sign');
  if (!f) return;
  const doc = await openPdf(f.buf);
  openPage((page, api) => {
    let cur = 0, sig = null, scope = 'page';
    const place = { x: 0.55, y: 0.8, w: 0.3 };
    const stage = h('div', { class: 'sign-stage glass' });
    const counter = h('b', null, `1 / ${doc.numPages}`);
    const sigImg = h('img', { class: 'sig-over', alt: 'Signature', style: { display: 'none' } });
    const holder = h('div', { class: 'sign-holder' }, sigImg);
    stage.append(holder);
    let pageCanvas = null, pageAspect = 0.7;
    const layout = () => {
      if (!sig) { sigImg.style.display = 'none'; return; }
      sigImg.style.display = '';
      sigImg.style.left = place.x * 100 + '%'; sigImg.style.top = place.y * 100 + '%'; sigImg.style.width = place.w * 100 + '%';
    };
    const showPage = async () => {
      counter.textContent = `${cur + 1} / ${doc.numPages}`;
      const pgx = await doc.getPage(cur + 1);
      const w = Math.min(window.innerWidth - 40, 640);
      const c = await renderToWidth(pgx, w * Math.min(window.devicePixelRatio || 1, 2));
      pageAspect = c.width / c.height;
      if (pageCanvas) { pageCanvas.remove(); freeCanvas(pageCanvas); }
      pageCanvas = c; c.className = 'sign-canvas';
      holder.style.aspectRatio = `${c.width} / ${c.height}`;
      holder.insertBefore(c, sigImg);
      pgx.cleanup();
    };
    // drag
    let drag = null;
    sigImg.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, px: place.x, py: place.y }; sigImg.setPointerCapture(e.pointerId); e.preventDefault(); });
    sigImg.addEventListener('pointermove', e => {
      if (!drag) return;
      const r = holder.getBoundingClientRect();
      const sh = place.w * (sig.h / sig.w) / pageAspect;
      place.x = Math.max(0, Math.min(1 - place.w, drag.px + (e.clientX - drag.x) / r.width));
      place.y = Math.max(0, Math.min(1 - sh, drag.py + (e.clientY - drag.y) / r.height));
      layout();
    });
    sigImg.addEventListener('pointerup', () => (drag = null));
    sigImg.addEventListener('pointercancel', () => (drag = null));

    const makeSig = async () => {
      const s = await signaturePad();
      if (!s) return;
      sig = s; sigImg.src = s.url; layout();
    };
    let saved = null;
    try { saved = localStorage.getItem('prism-sig'); } catch (e) {}
    const savedBtn = saved ? h('button', { class: 'btn glass-btn', onClick: async () => {
      const blob = await (await fetch(saved)).blob();
      const im = new Image(); im.src = saved; await im.decode();
      sig = { blob, url: URL.createObjectURL(blob), w: im.naturalWidth, h: im.naturalHeight }; sigImg.src = sig.url; layout();
    } }, 'Use last signature') : null;

    page.append(
      pageHeader('Sign PDF', { close: () => { doc.destroy(); api.close(); } }),
      h('div', { class: 'pbody' },
        h('div', { class: 'row between' },
          h('button', { class: 'ibtn', onClick: () => { if (cur > 0) { cur--; showPage(); } } }, icon('left', 22)),
          counter,
          h('button', { class: 'ibtn', onClick: () => { if (cur < doc.numPages - 1) { cur++; showPage(); } } }, icon('right', 22))),
        stage,
        h('div', { class: 'row gap' }, h('button', { class: 'btn glass-btn grow', onClick: makeSig }, icon('sign', 20), sig ? 'Redraw' : 'Draw signature'), savedBtn),
        slider({ label: 'Signature size', min: 10, max: 60, value: place.w * 100, fmt: v => v + '%', onInput: v => { place.w = v / 100; layout(); } }),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Apply to'),
          seg([{ value: 'page', label: 'This page' }, { value: 'last', label: 'Last page' }, { value: 'all', label: 'All pages' }], scope, v => (scope = v))),
        h('p', { class: 'muted small' }, 'Drag the signature to where it should sit.'),
        h('button', { class: 'btn primary big', onClick: async () => {
          if (!sig) { toast('Draw a signature first'); return; }
          const idxs = scope === 'all' ? Array.from({ length: doc.numPages }, (_, i) => i) : scope === 'last' ? [doc.numPages - 1] : [cur];
          const png = await sig.blob.arrayBuffer();
          const hFrac = place.w * (sig.h / sig.w) / pageAspect;
          const out = await runJob('Signing', async () => placeImages(f.buf, idxs.map(i => ({ pageIndex: i, png, x: place.x, y: place.y, w: place.w, h: hFrac }))));
          if (!out) return;
          const rec = await saveToLibrary(out, `${baseName(f.name)}-signed.pdf`);
          doc.destroy(); api.close(); showResult(rec, { title: 'Signed' });
        } }, icon('check', 22), 'Apply signature')));
    showPage();
  });
}

/* ======================= PDF -> IMAGES ======================= */
async function pdf2imgTool() {
  const f = await loadOne('Choose a PDF to convert');
  if (!f) return;
  openPage((page, api) => {
    let dpi = 150, fmt = 'jpg';
    const results = [];
    const grid = h('div', { class: 'pgrid' });
    const shareAll = h('button', { class: 'btn primary big', style: { display: 'none' }, onClick: () => shareFiles(results.map(r => ({ blob: r.blob, name: r.name }))).catch(() => {}) }, icon('share', 22), 'Save / Share all');
    page.append(
      pageHeader('PDF to images', api),
      h('div', { class: 'pbody' },
        fileCard(f, f.thumb, `${f.pages} pages`),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Quality'),
          seg([{ value: 100, label: 'Standard' }, { value: 150, label: 'Sharp' }, { value: 220, label: 'Print' }], 150, v => (dpi = v))),
        h('div', { class: 'field' }, h('span', { class: 'flabel' }, 'Format'),
          seg([{ value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }], fmt, v => (fmt = v))),
        h('button', { class: 'btn primary big', onClick: async () => {
          results.length = 0; grid.textContent = ''; shareAll.style.display = 'none';
          const ok = await runJob('Converting', async set => {
            const d = await openPdf(f.buf);
            for (let i = 1; i <= d.numPages; i++) {
              const pg = await d.getPage(i);
              const vp = pg.getViewport({ scale: 1 });
              const sc = Math.min(dpi / 72, 3600 / Math.max(vp.width, vp.height));
              const c = await renderPage(pg, sc);
              const blob = await canvasToBlob(c, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.9);
              const t = newCanvas(180, 180 * c.height / c.width); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
              const url = t.toDataURL('image/jpeg', 0.7);
              freeCanvas(c); freeCanvas(t); pg.cleanup();
              const name = `${baseName(f.name)}-${String(i).padStart(2, '0')}.${fmt}`;
              results.push({ blob, name });
              grid.append(h('button', { class: 'pcard', onClick: () => shareFiles([{ blob, name }]).catch(() => {}) }, h('img', { src: url, alt: '' }), h('i', null, String(i))));
              set(i / d.numPages, `Page ${i} of ${d.numPages}`);
              await new Promise(r => setTimeout(r, 0));
            }
            d.destroy();
            return true;
          });
          if (ok) { shareAll.style.display = ''; toast(`${results.length} images ready`); }
        } }, icon('pdfimg', 22), 'Convert'),
        grid, shareAll));
  });
}
