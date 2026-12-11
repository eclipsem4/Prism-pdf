import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.js';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.js?url';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const tick = () => new Promise(r => setTimeout(r, 0));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- helpers ---------- */
export const toBlob = bytes => new Blob([bytes], { type: 'application/pdf' });

export function openPdf(buf) {
  return pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
}

export function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function freeCanvas(c) { if (c) { c.width = 1; c.height = 1; } }

export async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const c = newCanvas(vp.width, vp.height);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: 'rgb(255,255,255)' }).promise;
  return c;
}

/** Render page to fit a given CSS width, returns canvas. */
export async function renderToWidth(page, width) {
  const vp1 = page.getViewport({ scale: 1 });
  return renderPage(page, width / vp1.width);
}

export const canvasToBlob = (c, type = 'image/jpeg', q = 0.8) =>
  new Promise(r => c.toBlob(r, type, q));

export async function thumbOf(buf, width = 220) {
  const doc = await openPdf(buf);
  const page = await doc.getPage(1);
  const c = await renderToWidth(page, width);
  const url = c.toDataURL('image/jpeg', 0.7);
  const pages = doc.numPages;
  freeCanvas(c);
  doc.destroy();
  return { thumb: url, pages };
}

/* ---------- pdf-lib operations ---------- */
export async function mergePdfs(bufs, onProgress) {
  const out = await PDFDocument.create();
  for (let i = 0; i < bufs.length; i++) {
    const src = await PDFDocument.load(bufs[i], { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
    if (onProgress) onProgress((i + 1) / bufs.length);
    await tick();
  }
  return out.save({ useObjectStreams: true });
}

/** order: [{index, rotate}] -> new pdf with those pages in that order */
export async function rebuild(buf, order) {
  const src = await PDFDocument.load(buf, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, order.map(o => o.index));
  pages.forEach((p, i) => {
    const add = order[i].rotate || 0;
    if (add) p.setRotation(degrees((p.getRotation().angle + add + 360) % 360));
    out.addPage(p);
  });
  return out.save({ useObjectStreams: true });
}

export async function pageCount(buf) {
  const src = await PDFDocument.load(buf, { ignoreEncryption: true });
  return src.getPageCount();
}

export async function losslessOptimize(buf) {
  const src = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  src.setTitle(''); src.setAuthor(''); src.setSubject(''); src.setKeywords([]);
  src.setProducer('Prism PDF'); src.setCreator('Prism PDF');
  return src.save({ useObjectStreams: true, addDefaultPage: false });
}

/** Parse "1-3, 5, 8-" into zero-based indices. */
export function parseRange(text, total) {
  const out = [];
  const seen = new Set();
  for (const part of String(text).split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)-(\d*)$/);
    let a, b;
    if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; }
    else if (/^\d+$/.test(part)) { a = b = +part; }
    else continue;
    if (a > b) [a, b] = [b, a];
    for (let n = Math.max(1, a); n <= Math.min(total, b); n++) {
      if (!seen.has(n)) { seen.add(n); out.push(n - 1); }
    }
  }
  return out;
}

/* ---------- compression (render pages -> JPEG -> rebuild) ---------- */
export const COMPRESS_LEVELS = {
  lossless: { label: 'Lossless', sub: 'Keeps text selectable. Trims waste only.', lossless: true },
  balanced: { label: 'Balanced', sub: 'Sharp on phone and print.', dpi: 150, quality: 0.72 },
  strong: { label: 'Strong', sub: 'Small enough for email and forms.', dpi: 110, quality: 0.6 },
  extreme: { label: 'Extreme', sub: 'Smallest file. Reads fine on screen.', dpi: 72, quality: 0.5 },
};

export async function compressPdf(buf, opt, onProgress) {
  if (opt.lossless) {
    const b = await losslessOptimize(buf);
    if (onProgress) onProgress(1);
    return b;
  }
  const src = await openPdf(buf);
  const out = await PDFDocument.create();
  const n = src.numPages;
  for (let i = 1; i <= n; i++) {
    const page = await src.getPage(i);
    const vp1 = page.getViewport({ scale: 1 });
    let scale = opt.dpi / 72;
    const maxSide = 3600;
    scale = Math.min(scale, maxSide / Math.max(vp1.width, vp1.height));
    const c = await renderPage(page, scale);
    if (opt.gray) toGray(c);
    const blob = await canvasToBlob(c, 'image/jpeg', opt.quality);
    freeCanvas(c);
    const img = await out.embedJpg(await blob.arrayBuffer());
    const p = out.addPage([vp1.width, vp1.height]);
    p.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    page.cleanup();
    if (onProgress) onProgress(i / n);
    await tick();
  }
  src.destroy();
  return out.save({ useObjectStreams: true });
}

function toGray(c) {
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    const g = (a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114) | 0;
    a[i] = a[i + 1] = a[i + 2] = g;
  }
  ctx.putImageData(d, 0, 0);
}

/* ---------- watermark / stamp (drawn as image so any language works) ---------- */
export function drawWatermark(ctx, w, h, o) {
  ctx.save();
  ctx.globalAlpha = o.opacity;
  ctx.fillStyle = o.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fs = o.size * (w / 600);
  ctx.font = `700 ${fs}px "Space Grotesk","Noto Sans Devanagari",system-ui,sans-serif`;
  const rad = (o.angle * Math.PI) / 180;
  if (o.tile) {
    const stepX = fs * (o.text.length * 0.62 + 2.2);
    const stepY = fs * 3.2;
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rad);
    const R = Math.hypot(w, h);
    let row = 0;
    for (let y = -R; y < R; y += stepY, row++) {
      for (let x = -R + (row % 2 ? stepX / 2 : 0); x < R; x += stepX) ctx.fillText(o.text, x, y);
    }
  } else {
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rad);
    ctx.fillText(o.text, 0, 0);
  }
  ctx.restore();
}

export async function addWatermark(buf, o, onProgress) {
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
  const pages = doc.getPages();
  const cache = new Map();
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const { width, height } = p.getSize();
    const key = Math.round(width) + 'x' + Math.round(height);
    if (!cache.has(key)) {
      const pw = 900;
      const c = newCanvas(pw, pw * (height / width));
      drawWatermark(c.getContext('2d'), c.width, c.height, o);
      const blob = await canvasToBlob(c, 'image/png');
      freeCanvas(c);
      cache.set(key, await doc.embedPng(await blob.arrayBuffer()));
    }
    p.drawImage(cache.get(key), { x: 0, y: 0, width, height });
    if (onProgress) onProgress((i + 1) / pages.length);
    if (i % 5 === 4) await tick();
  }
  return doc.save({ useObjectStreams: true });
}

/* ---------- page numbers ---------- */
export async function addPageNumbers(buf, o) {
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;
  const [r, g, b] = hexToRgb(o.color || '#333333');
  pages.forEach((p, i) => {
    if (o.skipFirst && i === 0) return;
    const n = i + o.start;
    const label = o.format === 'of' ? `Page ${n} of ${total + o.start - 1}`
      : o.format === 'slash' ? `${n} / ${total + o.start - 1}` : String(n);
    const { width, height } = p.getSize();
    const tw = font.widthOfTextAtSize(label, o.size);
    const m = 28;
    let x = (width - tw) / 2;
    if (o.pos.endsWith('left')) x = m;
    if (o.pos.endsWith('right')) x = width - m - tw;
    const y = o.pos.startsWith('top') ? height - m - o.size * 0.4 : m - o.size * 0.4 + 6;
    p.drawText(label, { x, y, size: o.size, font, color: rgb(r, g, b) });
  });
  return doc.save({ useObjectStreams: true });
}

export function hexToRgb(hex) {
  const m = hex.replace('#', '');
  const n = parseInt(m.length === 3 ? m.split('').map(c => c + c).join('') : m, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/* ---------- signature ---------- */
export async function placeImages(buf, placements) {
  // placements: [{pageIndex, png(ArrayBuffer), x,y,w,h (fractions of page, y from top)}]
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
  const pages = doc.getPages();
  const imgCache = new Map();
  for (const pl of placements) {
    let img = imgCache.get(pl.png);
    if (!img) { img = await doc.embedPng(pl.png); imgCache.set(pl.png, img); }
    const p = pages[pl.pageIndex];
    const { width, height } = p.getSize();
    const rot = p.getRotation().angle;
    // only unrotated pages are supported for exact placement; rotated pages are handled by pdf.js viewport mapping
    const w = pl.w * width;
    const h = pl.h * height;
    p.drawImage(img, { x: pl.x * width, y: height - pl.y * height - h, width: w, height: h });
    void rot;
  }
  return doc.save({ useObjectStreams: true });
}

/* ---------- image processing for the scanner ---------- */
export function loadImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 2000); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read this image')); };
    img.src = url;
  });
}

/** Normalise a picked photo: bake EXIF rotation, cap size, return jpeg blob + dims. */
export async function ingestImage(file, maxSide = 2600) {
  const img = await loadImage(file);
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const c = newCanvas(w0 * k, h0 * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
  const out = { blob, w: c.width, h: c.height };
  freeCanvas(c);
  return out;
}

const imgCache = new WeakMap();
export async function getImage(blob) {
  let p = imgCache.get(blob);
  if (!p) { p = loadImage(blob); imgCache.set(blob, p); }
  return p;
}

export const FILTERS = [
  { id: 'original', label: 'Original' },
  { id: 'magic', label: 'Magic' },
  { id: 'bw', label: 'B&W' },
  { id: 'gray', label: 'Gray' },
];

/** Render a scan page (crop, rotate, tone, filter) at a max dimension. */
export async function renderScan(pg, maxSide) {
  const img = await getImage(pg.src);
  const cr = pg.crop;
  const sx = cr.l * img.naturalWidth, sy = cr.t * img.naturalHeight;
  const sw = (cr.r - cr.l) * img.naturalWidth, sh = (cr.b - cr.t) * img.naturalHeight;
  const rot = ((pg.rot % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const outW0 = swap ? sh : sw, outH0 = swap ? sw : sh;
  const k = Math.min(1, maxSide / Math.max(outW0, outH0));
  const W = Math.max(1, Math.round(outW0 * k)), H = Math.max(1, Math.round(outH0 * k));
  const c = newCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  if (pg.bright !== 1 || pg.contrast !== 1) ctx.filter = `brightness(${pg.bright}) contrast(${pg.contrast})`;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((rot * Math.PI) / 180);
  const dw = swap ? H : W, dh = swap ? W : H;
  ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
  ctx.filter = 'none';
  if (pg.filter !== 'original') applyDocFilter(c, pg.filter);
  return c;
}

function applyDocFilter(c, mode) {
  const W = c.width, H = c.height;
  const ctx = c.getContext('2d');
  // estimate paper colour with a blurred, downscaled copy
  const sw = Math.max(8, Math.round(W / 14)), sh = Math.max(8, Math.round(H / 14));
  const small = newCanvas(sw, sh);
  const sctx = small.getContext('2d');
  sctx.filter = 'blur(2px)';
  sctx.drawImage(c, 0, 0, sw, sh);
  sctx.filter = 'none';
  const big = newCanvas(W, H);
  const bctx = big.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, W, H);
  const src = ctx.getImageData(0, 0, W, H);
  const bg = bctx.getImageData(0, 0, W, H).data;
  const d = src.data;
  for (let i = 0; i < d.length; i += 4) {
    const br = Math.max(bg[i], 70), bgc = Math.max(bg[i + 1], 70), bb = Math.max(bg[i + 2], 70);
    let r = (d[i] * 240) / br, g = (d[i + 1] * 240) / bgc, b = (d[i + 2] * 240) / bb;
    if (mode === 'bw') {
      const l = r * 0.299 + g * 0.587 + b * 0.114;
      const v = l > 178 ? 255 : l < 120 ? 0 : ((l - 120) / 58) * 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    } else {
      if (mode === 'gray') { r = g = b = r * 0.299 + g * 0.587 + b * 0.114; }
      d[i] = clamp((r / 255 - 0.5) * 1.22 * 255 + 127.5 - 6, 0, 255);
      d[i + 1] = clamp((g / 255 - 0.5) * 1.22 * 255 + 127.5 - 6, 0, 255);
      d[i + 2] = clamp((b / 255 - 0.5) * 1.22 * 255 + 127.5 - 6, 0, 255);
    }
  }
  ctx.putImageData(src, 0, 0);
  freeCanvas(small); freeCanvas(big);
}

/** Rough document-edge detector: bounding box of the bright paper area. */
export async function autoCrop(blob) {
  const img = await getImage(blob);
  const w = 160, h = Math.max(8, Math.round(160 * img.naturalHeight / img.naturalWidth));
  const c = newCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const hist = new Array(256).fill(0);
  const lum = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
    lum[j] = l; hist[l]++;
  }
  // Otsu
  const total = w * h; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = t; }
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0, cnt = 0;
  const rowCnt = new Array(h).fill(0), colCnt = new Array(w).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (lum[y * w + x] > th) { rowCnt[y]++; colCnt[x]++; cnt++; }
  }
  freeCanvas(c);
  if (cnt < total * 0.15 || cnt > total * 0.97) return null;
  const rMin = w * 0.25, cMin = h * 0.25;
  for (let y = 0; y < h; y++) if (rowCnt[y] > rMin) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let x = 0; x < w; x++) if (colCnt[x] > cMin) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  if (x1 <= x0 || y1 <= y0) return null;
  const m = 0.012;
  return {
    l: clamp(x0 / w - m, 0, 0.45), t: clamp(y0 / h - m, 0, 0.45),
    r: clamp((x1 + 1) / w + m, 0.55, 1), b: clamp((y1 + 1) / h + m, 0.55, 1),
  };
}

export const PAGE_SIZES = {
  fit: { label: 'Fit to image' },
  a4: { label: 'A4', w: 595.28, h: 841.89 },
  letter: { label: 'Letter', w: 612, h: 792 },
};

export async function scansToPdf(pages, opt, onProgress) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages.length; i++) {
    const c = await renderScan(pages[i], opt.maxSide);
    const blob = await canvasToBlob(c, 'image/jpeg', opt.quality);
    const iw = c.width, ih = c.height;
    freeCanvas(c);
    const img = await doc.embedJpg(await blob.arrayBuffer());
    let pw, ph;
    const size = PAGE_SIZES[opt.size];
    if (size && size.w) {
      const landscape = iw > ih;
      pw = landscape ? size.h : size.w; ph = landscape ? size.w : size.h;
    } else { pw = iw * 0.75; ph = ih * 0.75; }
    const page = doc.addPage([pw, ph]);
    const m = size && size.w ? 0 : 0;
    const k = Math.min((pw - m * 2) / iw, (ph - m * 2) / ih);
    const dw = iw * k, dh = ih * k;
    page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    if (onProgress) onProgress((i + 1) / pages.length);
    await tick();
  }
  return doc.save({ useObjectStreams: true });
}
