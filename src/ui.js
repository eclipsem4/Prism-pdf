import { icon } from './icons.js';
import { tap } from './native.js';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}

export const $ = (sel, el = document) => el.querySelector(sel);

export function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
  return (b / 1048576).toFixed(b < 10485760 ? 2 : 1) + ' MB';
}

export function fmtDate(t) {
  const d = new Date(t), now = new Date();
  const same = d.toDateString() === now.toDateString();
  if (same) return 'Today, ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now - 864e5);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/* ---------- back stack (hardware back button) ---------- */
export const backStack = [];

/* ---------- toast ---------- */
let toastTimer;
export function toast(msg, kind = '') {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast' }); document.body.append(t); }
  t.textContent = msg;
  t.className = 'show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 2600);
}

/* ---------- full-screen pages ---------- */
export function openPage(build, { onClose } = {}) {
  const page = h('section', { class: 'page' });
  const api = {
    el: page,
    close() {
      const i = backStack.indexOf(api.close);
      if (i >= 0) backStack.splice(i, 1);
      page.classList.remove('in');
      setTimeout(() => { page.remove(); }, 320);
      if (onClose) onClose();
    },
  };
  build(page, api);
  document.getElementById('pages').append(page);
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add('in')));
  backStack.push(api.close);
  return api;
}

export function pageHeader(title, api, right) {
  return h('header', { class: 'phead' },
    h('button', { class: 'ibtn', 'aria-label': 'Back', onClick: () => { tap(); api.close(); } }, icon('back', 22)),
    h('h2', null, title),
    h('div', { class: 'phead-right' }, right || ''));
}

/* ---------- bottom sheet ---------- */
export function sheet(title, build, { tall = false, onClose } = {}) {
  const layer = document.getElementById('layer');
  const scrim = h('div', { class: 'scrim' });
  const body = h('div', { class: 'sheet-body' });
  const box = h('div', { class: 'sheet' + (tall ? ' tall' : '') },
    h('div', { class: 'grab' }),
    title ? h('h3', null, title) : null,
    body);
  const wrap = h('div', { class: 'sheet-wrap' }, scrim, box);
  const api = {
    body,
    close() {
      const i = backStack.indexOf(api.close);
      if (i >= 0) backStack.splice(i, 1);
      wrap.classList.remove('in');
      setTimeout(() => wrap.remove(), 300);
      if (onClose) onClose();
    },
  };
  scrim.addEventListener('click', api.close);
  build(body, api);
  layer.append(wrap);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('in')));
  backStack.push(api.close);
  return api;
}

export function confirmSheet({ title, text, okLabel = 'Delete', danger = true }) {
  return new Promise(res => {
    let answer = false;
    sheet(title, (body, api) => {
      body.append(
        h('p', { class: 'muted' }, text),
        h('div', { class: 'row gap' },
          h('button', { class: 'btn ghost grow', onClick: api.close }, 'Cancel'),
          h('button', { class: 'btn grow ' + (danger ? 'danger' : 'primary'), onClick: () => { answer = true; api.close(); } }, okLabel)));
    }, { onClose: () => res(answer) });
  });
}

/* ---------- progress overlay ---------- */
export function progress(label) {
  const bar = h('i');
  const txt = h('div', { class: 'p-label' }, label);
  const pct = h('div', { class: 'p-pct' }, '0%');
  const box = h('div', { class: 'progress glass' },
    h('div', { class: 'spinner' }),
    txt, h('div', { class: 'bar' }, bar), pct);
  const wrap = h('div', { class: 'modal-wrap' }, box);
  document.getElementById('layer').append(wrap);
  requestAnimationFrame(() => wrap.classList.add('in'));
  return {
    set(p, text) {
      bar.style.width = Math.round(p * 100) + '%';
      pct.textContent = Math.round(p * 100) + '%';
      if (text) txt.textContent = text;
    },
    close() { wrap.classList.remove('in'); setTimeout(() => wrap.remove(), 250); },
  };
}

/* ---------- file picking ---------- */
export function pickFiles({ accept, multiple = false, capture = false }) {
  return new Promise(res => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    if (multiple) inp.multiple = true;
    if (capture) inp.setAttribute('capture', 'environment');
    let settled = false;
    inp.addEventListener('change', () => { settled = true; res([...inp.files]); inp.remove(); });
    inp.addEventListener('cancel', () => { if (!settled) { settled = true; res([]); inp.remove(); } });
    document.body.append(inp);
    inp.click();
  });
}

export const readBuf = f => f.arrayBuffer();

/** Micro helpers for common controls */
export function seg(options, value, onChange) {
  const wrap = h('div', { class: 'seg' });
  const btns = options.map(o => {
    const b = h('button', { class: o.value === value ? 'on' : '', onClick: () => {
      tap(6);
      btns.forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      onChange(o.value);
    } }, o.label);
    return b;
  });
  wrap.append(...btns);
  return wrap;
}

export function slider({ label, min, max, step = 1, value, fmt = v => v, onInput }) {
  const out = h('b', null, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { out.textContent = fmt(+inp.value); onInput(+inp.value); });
  return h('label', { class: 'field' }, h('span', { class: 'flabel' }, label, out), inp);
}

export function empty(iconName, title, sub) {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon(iconName, 34)), h('h4', null, title), h('p', null, sub));
}
