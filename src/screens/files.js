import { h, openPage, pageHeader, sheet, toast, fmtSize, fmtDate, pickFiles, readBuf, confirmSheet, empty, progress } from '../ui.js';
import { icon } from '../icons.js';
import { listFiles, putFile, getFile, delFile, newId } from '../store.js';
import { thumbOf, openPdf, renderToWidth, freeCanvas, toBlob } from '../pdfx.js';
import { shareFile, tap } from '../native.js';

let onLibraryChange = () => {};
export const setLibraryListener = fn => (onLibraryChange = fn);

export function baseName(n) { return String(n).replace(/\.pdf$/i, ''); }
export function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Store a finished PDF in My Files. bytes: Uint8Array|ArrayBuffer|Blob */
export async function saveToLibrary(bytes, name) {
  const blob = bytes instanceof Blob ? bytes : toBlob(bytes);
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  const buf = await blob.arrayBuffer();
  let meta = { thumb: '', pages: 0 };
  try { meta = await thumbOf(buf); } catch (e) { /* unreadable thumb is fine */ }
  const rec = { id: newId(), name, size: blob.size, pages: meta.pages, thumb: meta.thumb, created: Date.now(), blob };
  await putFile(rec);
  onLibraryChange();
  return rec;
}

/** Result sheet shown after any tool finishes. */
export function showResult(recs, { title = 'Done', lines = [] } = {}) {
  recs = [].concat(recs);
  sheet('', (body, api) => {
    const one = recs.length === 1 ? recs[0] : null;
    body.append(
      h('div', { class: 'okmark' }, icon('check', 30)),
      h('h3', { class: 'center' }, title),
      one ? h('p', { class: 'center muted' }, `${one.name} · ${fmtSize(one.size)}${one.pages ? ' · ' + one.pages + ' pages' : ''}`)
        : h('p', { class: 'center muted' }, `${recs.length} files saved in My Files`),
      ...lines.map(l => (l.nodeType ? l : h('p', { class: 'center muted' }, l))),
      h('div', { class: 'col gap' },
        one ? h('button', { class: 'btn primary', onClick: () => { api.close(); openViewer(one); } }, icon('eye', 20), 'Open') : null,
        h('button', { class: 'btn glass-btn', onClick: async () => {
          try {
            for (const r of recs) await shareFile(r.blob, r.name);
          } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('Could not share', 'err'); }
        } }, icon('share', 20), 'Save / Share'),
        h('button', { class: 'btn ghost', onClick: api.close }, 'Done')));
  });
}

/* ---------- picker: phone storage or My Files ---------- */
export function pickPdfs({ multiple = false, title = 'Choose PDF' } = {}) {
  return new Promise(resolve => {
    let finished = false;
    const finish = v => { if (!finished) { finished = true; resolve(v); } };
    sheet(title, (body, api) => {
      body.append(
        h('button', { class: 'pick-opt', onClick: async () => {
          const files = await pickFiles({ accept: 'application/pdf,.pdf', multiple });
          if (!files.length) return;
          const out = [];
          for (const f of files) out.push({ name: f.name, size: f.size, buf: await readBuf(f) });
          api.close(); finish(out);
        } }, h('span', { class: 'pick-ico' }, icon('download', 24)), h('span', null, h('b', null, 'From this phone'), h('small', null, 'Downloads, WhatsApp, Drive')), icon('right', 18)),
        h('div', { class: 'pick-or' }, 'or from My Files'),
        h('div', { class: 'pick-list', id: 'pick-list' }, 'Loading…'));
      listFiles().then(list => {
        const box = body.querySelector('#pick-list');
        box.textContent = '';
        if (!list.length) { box.append(h('p', { class: 'muted center' }, 'No files yet. Scan or import one first.')); return; }
        const chosen = new Set();
        const go = h('button', { class: 'btn primary', style: { display: multiple ? '' : 'none' }, onClick: async () => {
          const out = [];
          for (const id of chosen) { const r = await getFile(id); out.push({ name: r.name, size: r.size, buf: await r.blob.arrayBuffer(), id }); }
          api.close(); finish(out);
        } }, 'Use selected');
        list.forEach(r => {
          const row = h('button', { class: 'pick-row', onClick: async () => {
            if (!multiple) { const out = [{ name: r.name, size: r.size, buf: await r.blob.arrayBuffer(), id: r.id }]; api.close(); finish(out); return; }
            if (chosen.has(r.id)) { chosen.delete(r.id); row.classList.remove('sel'); } else { chosen.add(r.id); row.classList.add('sel'); }
            go.textContent = chosen.size ? `Use ${chosen.size} selected` : 'Use selected';
            go.disabled = !chosen.size;
          } },
            r.thumb ? h('img', { src: r.thumb, alt: '' }) : h('span', { class: 'thumb-ph' }, icon('doc', 20)),
            h('span', { class: 'pr-t' }, h('b', null, r.name), h('small', null, `${fmtSize(r.size)} · ${r.pages || '?'} pages`)),
            h('span', { class: 'tick' }, icon('check', 16)));
          box.append(row);
        });
        go.disabled = multiple;
        body.append(go);
      });
    }, { tall: true, onClose: () => setTimeout(() => finish([]), 0) });
  });
}

/* ---------- in-app viewer ---------- */
export async function openViewer(rec) {
  const buf = await rec.blob.arrayBuffer();
  let doc;
  try { doc = await openPdf(buf); } catch (e) { toast('This PDF could not be opened', 'err'); return; }
  let zoom = 1;
  const holder = h('div', { class: 'vpages' });
  const scroller = h('div', { class: 'viewer' }, holder);
  const counter = h('span', { class: 'v-count' }, `1 / ${doc.numPages}`);
  const cards = [];
  let io;
  const width = () => Math.min(scroller.clientWidth - 24, 900) * zoom;

  const build = async () => {
    holder.textContent = '';
    cards.length = 0;
    if (io) io.disconnect();
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        const el = en.target, i = +el.dataset.i;
        if (en.isIntersecting) {
          if (el._busy || el._canvas) return;
          el._busy = true;
          (async () => {
            const pg = await doc.getPage(i + 1);
            const vw = width();
            const c = await renderToWidth(pg, vw * Math.min(window.devicePixelRatio || 1, 2));
            c.style.width = '100%'; c.style.height = '100%';
            if (el.isConnected) { el.textContent = ''; el.append(c); el._canvas = c; }
            else freeCanvas(c);
            el._busy = false;
            pg.cleanup();
          })();
        } else if (el._canvas) {
          freeCanvas(el._canvas); el._canvas = null; el.textContent = '';
        }
      });
    }, { root: scroller, rootMargin: '120% 0px' });
    for (let i = 0; i < doc.numPages; i++) {
      const ph = h('div', { class: 'vpage', 'data-i': i, style: { width: width() + 'px', aspectRatio: `${vp.width} / ${vp.height}` } });
      holder.append(ph); cards.push(ph); io.observe(ph);
    }
  };

  const api = openPage((page, api) => {
    page.append(
      pageHeader(rec.name, api, h('button', { class: 'ibtn', 'aria-label': 'Share', onClick: () => shareFile(rec.blob, rec.name).catch(() => {}) }, icon('share', 20))),
      scroller,
      h('div', { class: 'vbar glass' },
        h('button', { class: 'ibtn', onClick: () => { zoom = Math.max(0.6, zoom - 0.25); build(); } }, icon('zoomout', 20)),
        counter,
        h('button', { class: 'ibtn', onClick: () => { zoom = Math.min(3, zoom + 0.25); build(); } }, icon('zoomin', 20))));
    scroller.addEventListener('scroll', () => {
      const mid = scroller.scrollTop + scroller.clientHeight / 3;
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].offsetTop + cards[i].offsetHeight > mid) { counter.textContent = `${i + 1} / ${doc.numPages}`; break; }
      }
    }, { passive: true });
  }, { onClose: () => { if (io) io.disconnect(); doc.destroy(); } });
  setTimeout(build, 60);
  return api;
}

/* ---------- My Files screen ---------- */
export function filesScreen(root) {
  root.textContent = '';
  const listEl = h('div', { class: 'flist' });
  const search = h('input', { class: 'search-in', placeholder: 'Search your PDFs', type: 'search', id: 'file-search' });
  const stat = h('p', { class: 'muted small' });
  let all = [];

  const render = () => {
    const q = search.value.trim().toLowerCase();
    const rows = all.filter(r => r.name.toLowerCase().includes(q));
    listEl.textContent = '';
    if (!all.length) { listEl.append(empty('files', 'Nothing here yet', 'Everything you scan, compress or edit is kept here, safe on your phone.')); return; }
    if (!rows.length) { listEl.append(empty('search', 'No match', 'Try a different word.')); return; }
    rows.forEach(r => listEl.append(fileRow(r)));
  };

  const fileRow = r => {
    const el = h('div', { class: 'frow glass', onClick: () => { tap(); openViewer(r); } },
      r.thumb ? h('img', { src: r.thumb, alt: '' }) : h('span', { class: 'thumb-ph' }, icon('doc', 22)),
      h('div', { class: 'fmeta' }, h('b', null, r.name), h('small', null, `${fmtSize(r.size)} · ${r.pages || '?'} pg · ${fmtDate(r.created)}`)),
      h('button', { class: 'ibtn', 'aria-label': 'More', onClick: e => { e.stopPropagation(); fileMenu(r); } }, h('span', { class: 'dots' }, '⋯')));
    return el;
  };

  const fileMenu = r => sheet(r.name, (body, api) => {
    body.append(
      h('div', { class: 'col gap' },
        h('button', { class: 'btn glass-btn', onClick: () => { api.close(); openViewer(r); } }, icon('eye', 20), 'Open'),
        h('button', { class: 'btn glass-btn', onClick: () => shareFile(r.blob, r.name).catch(() => {}) }, icon('share', 20), 'Save / Share'),
        h('button', { class: 'btn glass-btn', onClick: () => { api.close(); rename(r); } }, icon('edit', 20), 'Rename'),
        h('button', { class: 'btn glass-btn danger-text', onClick: async () => {
          api.close();
          if (await confirmSheet({ title: 'Delete this file?', text: `"${r.name}" will be removed from this phone. This can't be undone.` })) {
            await delFile(r.id); await refresh(); toast('Deleted');
          }
        } }, icon('trash', 20), 'Delete')));
  });

  const rename = r => sheet('Rename', (body, api) => {
    const inp = h('input', { class: 'text-in', value: baseName(r.name), id: 'rename-in' });
    body.append(inp, h('button', { class: 'btn primary', onClick: async () => {
      const n = inp.value.trim().replace(/[\\/:*?"<>|]+/g, '');
      if (!n) return;
      r.name = n + '.pdf';
      await putFile(r); api.close(); refresh();
    } }, 'Save name'));
    setTimeout(() => { inp.focus(); inp.select(); }, 350);
  });

  const refresh = async () => {
    all = await listFiles();
    const total = all.reduce((a, r) => a + r.size, 0);
    stat.textContent = all.length ? `${all.length} file${all.length > 1 ? 's' : ''} · ${fmtSize(total)} on this phone` : '';
    render();
    onLibraryChange();
  };

  search.addEventListener('input', render);
  root.append(
    h('div', { class: 'screen-head' }, h('h1', null, 'My Files'), stat),
    h('div', { class: 'search glass' }, icon('search', 18), search),
    h('button', { class: 'btn glass-btn wide', onClick: async () => {
      const files = await pickFiles({ accept: 'application/pdf,.pdf', multiple: true });
      if (!files.length) return;
      const p = progress('Importing');
      for (let i = 0; i < files.length; i++) { p.set(i / files.length, files[i].name); await saveToLibrary(files[i], files[i].name); }
      p.close(); refresh(); toast('Imported');
    } }, icon('plus', 20), 'Import PDFs'),
    listEl);
  refresh();
  return { refresh };
}
