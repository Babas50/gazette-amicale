/* Éditeur de la Gazette de l'Amicale */
'use strict';

// window.api est fourni par preload.js
const PAGE_H = 1123;
const ZONE_W = 794 - 96;

// ---------------------------------------------------------------------------
// Données par défaut

const DEFAULT_SETTINGS = {
  // Laissés vides : chaque Amicale les saisit dans les Réglages après l'installation
  assocName: '',
  address1: '',
  address2: '',
  email: '',
  website: '',
  model: 'claude-opus-5-5',
  sendPhotos: true,
  logo: null,
};

const DEFAULT_LABELS = {
  constat: 'Signalé à l’Amicale le',
  desc: 'Description du problème',
  dateLabel: 'Signalé à l’Amicale le :',
  dateNote: '* Date à laquelle l’Amicale a été informée. Le désordre est bien souvent plus ancien et a généralement déjà été signalé, souvent à plusieurs reprises, au bailleur ou à son représentant, au gardien et aux responsables qui interviennent sur la résidence.',
  infoTitle: 'Comment cette gazette est préparée',
  infoText: 'Les textes sont rédigés par les membres de l’Amicale, puis reformulés en langage clair avec l’aide d’une intelligence artificielle (IA). L’IA sert aussi à estimer le coût des réparations et les conséquences des dommages. Ces estimations sont indicatives : elles ne remplacent ni un devis ni l’avis d’un professionnel.',
  resolvedLabel: 'Réglé le',
  cost: 'Combien coûterait la réparation ?',
  cons: 'Si rien n’est fait',
  empty: 'Aucun problème dans cette partie pour ce numéro.',
  toc: 'Sommaire',
  partWord: 'Partie',
};

const SECTION_KEYS = ['new', 'ongoing', 'resolved'];
const STATUS_LABEL = { new: 'Nouveau', ongoing: 'En cours', resolved: 'Réglé' };

function defaultSections() {
  return {
    new: { title: 'Les nouveaux problèmes signalés' },
    ongoing: { title: 'Les problèmes toujours en attente de réparation' },
    resolved: { title: 'Les problèmes réglés depuis la dernière gazette' },
  };
}

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function newGazette(number) {
  return {
    id: uid(),
    number,
    date: today(),
    title: 'La Gazette de l’Amicale',
    subtitle: 'Le journal des locataires',
    coverText: 'Chaque trimestre, l’Amicale fait le point avec le bailleur sur les problèmes de la résidence : ce qui est nouveau, ce qui attend encore une réparation et ce qui a été réglé.',
    coverPhotos: [],
    coverZone: 0.4,
    sections: defaultSections(),
    labels: { ...DEFAULT_LABELS },
    endTitle: 'Un problème dans la résidence ?',
    endText: 'Tout problème peut être signalé à l’Amicale, à tout moment, en nous écrivant par e-mail. Pensez à joindre une ou deux photos et la date à laquelle vous l’avez constaté.',
    endSign: 'L’Amicale des locataires',
    problems: [],
  };
}

function newGazetteArranged(number) {
  const g = newGazette(number);
  g.draft = true;
  arrangePhotos(g.coverPhotos, g.coverZone * PAGE_H);
  return g;
}

function newProblem(status = 'new') {
  return {
    id: uid(),
    status,
    title: '',
    date: today(),
    resolvedDate: '',
    notes: '',
    description: '',
    cost: '',
    consequences: '',
    photos: [],
    zone: 0.36,
  };
}

// ---------------------------------------------------------------------------
// État

const state = {
  data: null,
  gid: null,
  sel: { type: 'cover' },
  selPhoto: null,
  zoom: 0.8,
  pageOf: {},
  aiUndo: null,
  busy: new Set(),
};

const G = () => state.data.gazettes.find((g) => g.id === state.gid);
const S = () => state.data.settings;
const L = () => G().labels;
const findProblem = (id) => G().problems.find((p) => p.id === id);

// ---------------------------------------------------------------------------
// Outils

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function photoUrl(file) {
  return api.photoUrl(file);
}
function logoUrl() {
  return S().logo ? photoUrl(S().logo) : 'assets/logo.png';
}

function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}

// Texte brut d'un HTML (pour l'IA et le sommaire)
function htmlToText(html) {
  const d = document.createElement('div');
  d.innerHTML = html || '';
  d.querySelectorAll('li').forEach((li) => li.prepend('• '));
  d.querySelectorAll('p, li, br, div').forEach((n) => n.append('\n'));
  return d.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

// Texte de l'IA (lignes « • », **gras**) -> HTML
function textToHtml(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = [];
  let list = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    const m = line.match(/^[•\-*]\s+(.*)$/);
    if (m) { (list = list || []).push(m[1]); continue; }
    if (list) { out.push('<ul>' + list.map((l) => `<li>${inline(l)}</li>`).join('') + '</ul>'); list = null; }
    if (line) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('<ul>' + list.map((l) => `<li>${inline(l)}</li>`).join('') + '</ul>');
  return out.join('');
}

function sevClass(g) {
  return 'sev-' + g.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// ---------------------------------------------------------------------------
// Sauvegarde automatique

let saveTimer = null;
function markDirty() {
  const el = document.getElementById('saveState');
  el.textContent = 'Modifications…';
  el.classList.add('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
async function saveNow() {
  clearTimeout(saveTimer);
  try {
    await api.save(JSON.stringify(state.data, null, 1));
    const el = document.getElementById('saveState');
    el.textContent = 'Enregistré ✓';
    el.classList.remove('dirty');
  } catch (e) {
    toast('Impossible d’enregistrer : ' + e.message, true);
  }
}

// ---------------------------------------------------------------------------
// Zones modifiables

function editable(tag, obj, key, opts = {}) {
  const el = h(tag, { class: (opts.class || '') + (opts.rich ? ' rich' : ''), contenteditable: 'true', spellcheck: 'true', 'data-ph': opts.ph || '' });
  if (opts.rich) el.innerHTML = obj[key] || '';
  else el.textContent = obj[key] || '';
  el.addEventListener('input', () => {
    obj[key] = opts.rich ? cleanHtml(el.innerHTML) : el.textContent.replace(/\s*\n\s*/g, ' ');
    markDirty();
    const page = el.closest('.page');
    if (page) fitPage(page);
    if (opts.onInput) opts.onInput();
  });
  el.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, opts.rich ? text : text.replace(/\s*\n\s*/g, ' '));
  });
  if (!opts.rich) {
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
  }
  if (opts.rerender) el.addEventListener('blur', () => { if (el.dataset.changed) render(); });
  el.addEventListener('input', () => { el.dataset.changed = '1'; });
  if (opts.rich) {
    el.addEventListener('focus', () => showRichbar(el, opts));
    el.addEventListener('blur', () => setTimeout(hideRichbarIfIdle, 150));
  }
  return el;
}

function cleanHtml(html) {
  return html.replace(/^(<br\s*\/?>)+$/, '');
}

// Barre de mise en forme
let richTarget = null;
function showRichbar(el, opts) {
  richTarget = { el, opts };
  const bar = document.getElementById('richbar');
  bar.classList.remove('hidden');
  bar.querySelector('[data-cmd=ai]').classList.toggle('hidden', !opts.aiZone);
  const r = el.getBoundingClientRect();
  const top = Math.max(62, r.top - 44);
  bar.style.top = top + 'px';
  bar.style.left = Math.max(260, r.left) + 'px';
}
function hideRichbarIfIdle() {
  if (richTarget && document.activeElement === richTarget.el) return;
  document.getElementById('richbar').classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Photos : zone, déplacement, redimensionnement, superposition

// Proportions affichées, en tenant compte de la rotation
function effRatio(p) {
  const r = p.ratio || 4 / 3;
  return (p.rot || 0) % 180 ? 1 / r : r;
}

function arrangePhotos(photos, zoneH) {
  const n = photos.length;
  if (!n) return;
  const W = ZONE_W, H = zoneH, gap = 10;
  let best = null;
  for (let rows = 1; rows <= n; rows++) {
    const cols = Math.ceil(n / rows);
    const cw = (W - gap * (cols + 1)) / cols, ch = (H - gap * (rows + 1)) / rows;
    let area = 0;
    for (const p of photos) {
      const r = effRatio(p);
      const w = Math.min(cw, ch * r);
      area += w * (w / r);
    }
    if (!best || area > best.area) best = { rows, cols, cw, ch, area };
  }
  const { rows, cols, cw, ch } = best;
  photos.forEach((p, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - cols * (rows - 1) : cols;
    const col = i % cols;
    const r = effRatio(p);
    const w = Math.min(cw, ch * r), hh = w / r;
    const rowW = inRow * cw + (inRow - 1) * gap;
    const x0 = (W - rowW) / 2;
    const x = x0 + col * (cw + gap) + (cw - w) / 2;
    const y = gap + row * (ch + gap) + (ch - hh) / 2;
    Object.assign(p, { x: (x / W) * 100, y: (y / H) * 100, w: (w / W) * 100, h: (hh / H) * 100, z: i + 1 });
  });
}

function photoZone(owner, photos, zoneFrac, emptyText) {
  const zoneH = Math.round(zoneFrac * PAGE_H);
  const zone = h('div', { class: 'photo-zone' + (photos.length ? ' has-photos' : ''), 'data-owner': owner, style: { height: zoneH + 'px' } });
  if (!photos.length) zone.append(h('div', { class: 'empty' }, emptyText));
  for (const p of photos) zone.append(photoEl(owner, photos, p));
  zone.addEventListener('pointerdown', (e) => {
    if (e.target === zone || e.target.classList.contains('empty')) { state.selPhoto = null; refreshPhotoSel(); }
  });
  // Glisser-déposer des fichiers depuis l'explorateur Windows
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drop'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drop'));
  zone.addEventListener('drop', async (e) => {
    e.preventDefault();
    zone.classList.remove('drop');
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    const added = await api.importPhotos(files);
    addPhotos(owner, added);
  });
  return zone;
}

function photoEl(owner, photos, p) {
  const el = h('div', {
    class: 'photo' + (p.fit === 'contain' ? ' contain' : ''),
    'data-pid': p.id,
    style: { left: p.x + '%', top: p.y + '%', width: p.w + '%', height: p.h + '%', zIndex: p.z || 1 },
  }, h('div', { class: 'crop' }, h('img', { src: photoUrl(p.file), draggable: 'false' })),
  ...['nw', 'ne', 'sw', 'se'].map((c) => h('span', { class: 'h ' + c, 'data-corner': c })));

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.photo-tools')) return;
    e.preventDefault();
    e.stopPropagation();
    state.selPhoto = { owner, id: p.id };
    refreshPhotoSel();
    const zone = el.parentElement.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, px: p.x, py: p.y, pw: p.w, ph: p.h };
    const corner = e.target.dataset.corner;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = ((ev.clientX - start.x) / zone.width) * 100;
      const dy = ((ev.clientY - start.y) / zone.height) * 100;
      if (!corner) {
        p.x = clamp(start.px + dx, -p.w + 5, 95);
        p.y = clamp(start.py + dy, -p.h + 5, 95);
      } else {
        resizeFromCorner(p, start, corner, dx, dy, zone, !ev.shiftKey);
      }
      Object.assign(el.style, { left: p.x + '%', top: p.y + '%', width: p.w + '%', height: p.h + '%' });
      fitImg(el, p);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      markDirty();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  });
  requestAnimationFrame(() => fitImg(el, p));
  return el;
}

// Recadrage calculé à la main (et non avec object-fit) : le PDF garde alors les JPEG d'origine, bien plus légers
function fitImg(el, p) {
  const zone = el.parentElement;
  const img = el.querySelector('img');
  if (!zone || !img) return;
  const zh = parseFloat(zone.style.height);
  const fw = (p.w / 100) * ZONE_W - 8, fh = (p.h / 100) * zh - 8;
  if (fw <= 0 || fh <= 0) return;
  const r = effRatio(p);
  const wider = fw / fh > r;
  const cover = p.fit !== 'contain';
  let w, hh;
  if (wider === cover) { w = fw; hh = fw / r; } else { hh = fh; w = fh * r; }
  // Une photo tournée d'un quart de tour est dessinée avec largeur et hauteur inversées
  const rot = p.rot || 0;
  const iw = rot % 180 ? hh : w, ih = rot % 180 ? w : hh;
  Object.assign(img.style, {
    width: (iw / fw) * 100 + '%', height: (ih / fh) * 100 + '%',
    left: ((fw - iw) / 2 / fw) * 100 + '%', top: ((fh - ih) / 2 / fh) * 100 + '%',
    transform: rot ? `rotate(${rot}deg)` : '',
  });
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function resizeFromCorner(p, s, corner, dx, dy, zone, keepRatio) {
  let w = s.pw + (corner.includes('e') ? dx : -dx);
  let hh = s.ph + (corner.includes('s') ? dy : -dy);
  w = Math.max(4, w);
  hh = Math.max(4, hh);
  if (keepRatio) {
    // Garde les proportions du cadre de départ
    const ratioPx = (s.pw * zone.width) / (s.ph * zone.height);
    const wpx = (w / 100) * zone.width;
    hh = ((wpx / ratioPx) / zone.height) * 100;
  }
  p.w = w;
  p.h = hh;
  p.x = corner.includes('w') ? s.px + (s.pw - w) : s.px;
  p.y = corner.includes('n') ? s.py + (s.ph - hh) : s.py;
}

function ownerPhotos(owner) {
  if (owner === 'cover') return G().coverPhotos;
  const pb = findProblem(owner);
  return pb ? pb.photos : [];
}
function ownerZone(owner) {
  return owner === 'cover' ? G().coverZone : findProblem(owner).zone;
}

function refreshPhotoSel() {
  document.querySelectorAll('.photo.sel').forEach((el) => el.classList.remove('sel'));
  document.querySelectorAll('.photo-tools').forEach((el) => el.remove());
  if (!state.selPhoto) return;
  const el = document.querySelector(`.photo[data-pid="${state.selPhoto.id}"]`);
  if (!el) return;
  el.classList.add('sel');
  const { owner, id } = state.selPhoto;
  const photos = ownerPhotos(owner);
  const p = photos.find((x) => x.id === id);
  const act = (fn) => (e) => { e.stopPropagation(); fn(); markDirty(); };
  const tools = h('div', { class: 'photo-tools', onpointerdown: (e) => e.stopPropagation() },
    h('button', { title: 'Mettre au premier plan', onclick: act(() => { p.z = Math.max(0, ...photos.map((x) => x.z || 0)) + 1; el.style.zIndex = p.z; }) }, '⬆ Devant'),
    h('button', { title: 'Mettre en arrière-plan', onclick: act(() => { photos.forEach((x) => { x.z = (x.z || 1) + 1; }); p.z = 1; renderKeepScroll(); }) }, '⬇ Derrière'),
    h('button', { title: 'Photo entière ou recadrée', onclick: act(() => { p.fit = p.fit === 'contain' ? 'cover' : 'contain'; el.classList.toggle('contain', p.fit === 'contain'); fitImg(el, p); }) }, p.fit === 'contain' ? '▣ Remplir' : '▢ Entière'),
    h('button', { title: 'Retrouver les proportions de la photo', onclick: act(() => {
      const zoneEl = el.parentElement.getBoundingClientRect();
      p.h = ((p.w / 100) * zoneEl.width / effRatio(p) / zoneEl.height) * 100;
      el.style.height = p.h + '%';
      fitImg(el, p);
    }) }, '↺ Proportions'),
    h('button', { title: 'Faire pivoter la photo d’un quart de tour', onclick: act(() => {
      const zoneEl = el.parentElement.getBoundingClientRect();
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      // Le cadre pivote aussi : sa largeur devient sa hauteur
      const wpx = (p.h / 100) * zoneEl.height, hpx = (p.w / 100) * zoneEl.width;
      p.rot = ((p.rot || 0) + 90) % 360;
      p.w = (wpx / zoneEl.width) * 100;
      p.h = (hpx / zoneEl.height) * 100;
      p.x = p.w <= 100 ? clamp(cx - p.w / 2, 0, 100 - p.w) : cx - p.w / 2;
      p.y = p.h <= 100 ? clamp(cy - p.h / 2, 0, 100 - p.h) : cy - p.h / 2;
      Object.assign(el.style, { left: p.x + '%', top: p.y + '%', width: p.w + '%', height: p.h + '%' });
      fitImg(el, p);
    }) }, '⟳ Pivoter'),
    h('button', { class: 'danger', title: 'Retirer la photo', onclick: act(() => { photos.splice(photos.indexOf(p), 1); state.selPhoto = null; renderKeepScroll(); }) }, '✕'),
  );
  el.append(tools);
}

async function addPhotos(owner, added) {
  if (!added || !added.length) return;
  const photos = ownerPhotos(owner);
  const fresh = added.map((a) => ({ id: uid(), file: a.file, ratio: a.ratio, x: 0, y: 0, w: 30, h: 30, z: 1, fit: 'cover' }));
  photos.push(...fresh);
  arrangePhotos(photos, ownerZone(owner) * PAGE_H);
  markDirty();
  renderKeepScroll();
  toast(added.length > 1 ? `${added.length} photos ajoutées` : 'Photo ajoutée');
}

document.addEventListener('keydown', (e) => {
  if (!state.selPhoto || e.target.closest('[contenteditable], input, textarea, select')) return;
  const photos = ownerPhotos(state.selPhoto.owner);
  const p = photos.find((x) => x.id === state.selPhoto.id);
  if (!p) return;
  const step = e.shiftKey ? 2 : 0.5;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (e.key === 'Delete' || e.key === 'Backspace') {
    photos.splice(photos.indexOf(p), 1);
    state.selPhoto = null;
  } else if (moves[e.key]) {
    p.x += moves[e.key][0];
    p.y += moves[e.key][1];
  } else return;
  e.preventDefault();
  markDirty();
  renderKeepScroll();
});

// Séparateur glissable entre le texte et les photos
function zoneDivider(getFrac, setFrac) {
  const d = h('div', { class: 'zone-divider', title: 'Glisser pour changer la hauteur de la zone photos' });
  d.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const page = d.closest('.page');
    const scale = page.getBoundingClientRect().height / PAGE_H;
    const startY = e.clientY, start = getFrac();
    const zone = d.nextElementSibling;
    d.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const f = clamp(start - (ev.clientY - startY) / scale / PAGE_H, 0.12, 0.7);
      setFrac(f);
      zone.style.height = Math.round(f * PAGE_H) + 'px';
      zone.querySelectorAll('.photo').forEach((ph) => {
        const pp = ownerPhotos(zone.dataset.owner).find((x) => x.id === ph.dataset.pid);
        if (pp) fitImg(ph, pp);
      });
      fitPage(page);
    };
    const up = () => { d.removeEventListener('pointermove', move); d.removeEventListener('pointerup', up); markDirty(); };
    d.addEventListener('pointermove', move);
    d.addEventListener('pointerup', up);
  });
  return d;
}

// ---------------------------------------------------------------------------
// Ajustement du texte à la page : la taille de police diminue si le texte déborde

function fitPage(page) {
  const body = page.querySelector('.pbody');
  if (!body) return;
  let fs = 1;
  page.style.setProperty('--fs', fs);
  while (body.scrollHeight > body.clientHeight + 1 && fs > 0.72) {
    fs = Math.round((fs - 0.04) * 100) / 100;
    page.style.setProperty('--fs', fs);
  }
  const over = body.scrollHeight > body.clientHeight + 1;
  page.querySelector('.overflow-flag')?.remove();
  if (over) page.append(h('div', { class: 'overflow-flag' }, 'Texte trop long : raccourcissez-le ou réduisez la zone photos'));
  page.dataset.fs = fs;
  page.dataset.over = over ? '1' : '';
  if (state.sel.type === 'problem' && page.dataset.pid === state.sel.id) updateFitInfo(page);
}

function updateFitInfo(page) {
  const info = document.getElementById('fitInfo');
  if (!info) return;
  const fs = Number(page.dataset.fs || 1);
  info.innerHTML = page.dataset.over
    ? '<div class="warn">Le texte ne tient pas sur la page, même en petit. Raccourcissez-le ou réduisez la zone photos.</div>'
    : fs < 1 ? `<p class="hint">Texte réduit automatiquement à ${Math.round(fs * 100)} % pour tenir sur la page.</p>` : '';
}

// ---------------------------------------------------------------------------
// Construction des pages

function sectionProblems(key) {
  return G().problems.filter((p) => p.status === key);
}

function problemHeading(p) {
  return `${L().constat} ${fmtDate(p.date)} – ${p.title || 'Problème sans titre'}`;
}

function footer(pageNo, total) {
  const g = G();
  return h('div', { class: 'page-footer' },
    h('span', null, `${g.title} n°${g.number} · ${fmtDate(g.date)}`),
    h('span', { class: 'num' }, `Page ${pageNo} / ${total}`));
}

function band(key, idx) {
  const g = G();
  return h('div', { class: 'band' },
    h('span', { class: 'num' }, `${L().partWord} ${idx + 1}`),
    editable('span', g.sections[key], 'title', { class: 'stitle', rerender: true, ph: 'Titre de la partie' }),
    h('img', { src: logoUrl(), alt: '' }));
}

function pageShell(cls, sel, extra = {}) {
  const page = h('div', { class: 'page ' + cls, ...extra });
  if (G().draft) page.append(h('div', { class: 'draft-mark' }, 'BROUILLON'));
  page.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.photo')) return;
    if (!sameSel(state.sel, sel)) { state.sel = sel; refreshSelection(); }
  });
  return page;
}
function sameSel(a, b) { return a.type === b.type && a.id === b.id && a.key === b.key; }

function buildCover(no, total) {
  const g = G(), s = S();
  const page = pageShell('cover', { type: 'cover' }, { 'data-sel': 'cover' });
  const counts = SECTION_KEYS.map((k) => sectionProblems(k).length);
  const plural = (n, a, b) => (n > 1 ? b : a);
  page.append(
    h('div', { class: 'cover-top' }, h('img', { src: logoUrl(), alt: 'Logo' })),
    editable('div', g, 'title', { class: 'cover-title', rerender: true }),
    editable('div', g, 'subtitle', { class: 'cover-sub', ph: 'Sous-titre' }),
    h('div', { class: 'cover-meta' }, h('span', { class: 'n' }, `N° ${g.number}`), h('span', { class: 'd' }, fmtDate(g.date))),
    photoZone('cover', g.coverPhotos, g.coverZone, 'Glissez ici une photo de la résidence\n(ou bouton « Ajouter des photos » à droite)'),
    editable('div', g, 'coverText', { class: 'cover-intro', rich: true, ph: 'Texte de présentation' }),
    h('div', { class: 'cover-stats' },
      h('div', { class: 's-new' }, h('b', null, counts[0]), plural(counts[0], 'nouveau problème', 'nouveaux problèmes')),
      h('div', { class: 's-ongoing' }, h('b', null, counts[1]), plural(counts[1], 'problème en cours', 'problèmes en cours')),
      h('div', { class: 's-resolved' }, h('b', null, counts[2]), plural(counts[2], 'problème réglé', 'problèmes réglés'))),
    h('div', { class: 'cover-bottom' },
      h('div', null,
        editable('div', s, 'assocName', { rerender: true }),
        editable('div', s, 'address1', {}),
        editable('div', s, 'address2', {})),
      h('div', { style: { textAlign: 'right' } }, 'Contact', h('br'), editable('div', s, 'email', { class: 'mail', rerender: true }),
        editable('div', s, 'website', { class: 'web', ph: 'Site internet (à compléter)' }))),
    footer(no, total),
  );
  return page;
}

// Sommaire : lignes réparties automatiquement sur une ou plusieurs pages
function tocRows() {
  const rows = [];
  SECTION_KEYS.forEach((key, i) => {
    const list = sectionProblems(key);
    rows.push({ kind: 'sec', key, i, page: state.pageOf['sec:' + key] });
    if (!list.length) rows.push({ kind: 'none' });
    for (const p of list) rows.push({ kind: 'row', p, page: state.pageOf[p.id] });
  });
  return rows;
}

function tocRowEl(r) {
  const g = G();
  if (r.kind === 'sec') {
    return h('div', { class: 'toc-sec ' + r.key },
      h('span', { class: 'badge' }, `${L().partWord} ${r.i + 1}`),
      h('span', null, g.sections[r.key].title), h('span', { class: 'dots' }), h('span', { class: 'p' }, `p. ${r.page}`));
  }
  if (r.kind === 'none') return h('div', { class: 'toc-none' }, 'Aucun.');
  return h('div', { class: 'toc-row' },
    h('span', { class: 't' }, h('span', { class: 'date' }, `${fmtDate(r.p.date)} – `), r.p.title || 'Problème sans titre'),
    h('span', { class: 'dots' }), h('span', { class: 'p' }, `p. ${r.page}`));
}

function buildTocPages(startNo, total, container) {
  const pages = [];
  const rows = tocRows();
  let page, body;
  const newPage = () => {
    page = pageShell('toc', { type: 'toc' }, { 'data-sel': 'toc' });
    page.append(pages.length === 0
      ? editable('div', L(), 'toc', { class: 'toc-h', rerender: true })
      : h('div', { class: 'toc-h' }, `${L().toc} (suite)`));
    if (pages.length === 0 && (L().infoTitle || L().infoText)) {
      page.append(h('div', { class: 'toc-info' },
        editable('div', L(), 'infoTitle', { class: 'toc-info-t', rerender: true, ph: 'Titre de l’encadré' }),
        editable('div', L(), 'infoText', { class: 'toc-info-x', rich: true, rerender: true, ph: 'Texte de l’encadré' })));
    }
    body = h('div', { class: 'toc-body' });
    page.append(body);
    page.append(footer(startNo + pages.length, total));
    container.append(page);
    pages.push(page);
  };
  newPage();
  for (const r of rows) {
    const el = tocRowEl(r);
    body.append(el);
    if (body.scrollHeight > body.clientHeight + 1 && body.children.length > 1) {
      el.remove();
      newPage();
      body.append(el);
    }
  }
  return pages;
}

function buildProblemPage(p, key, idx, no, total) {
  const g = G(), l = L();
  const page = pageShell('problem sec-' + key, { type: 'problem', id: p.id }, { 'data-pid': p.id, 'data-sel': 'p:' + p.id });
  const titleEl = editable('span', p, 'title', { rerender: true, ph: 'Titre du problème' });
  // La date de signalement figure déjà dans le titre (suivie de « * ») : la ligne de date n'est gardée
  // que pour les numéros publiés sans note, qui restent identiques
  const resolvedNote = p.status === 'resolved' ? h('span', { class: 'resolved-note' }, `${l.resolvedLabel} ${p.resolvedDate ? fmtDate(p.resolvedDate) : ''}`.trim()) : null;
  const metaDate = l.dateNote
    ? (resolvedNote ? h('div', { class: 'meta' }, resolvedNote) : null)
    : h('div', { class: 'meta' }, editable('span', l, 'dateLabel', { rerender: false }), ' ', h('b', null, fmtDate(p.date) || '—'), resolvedNote);
  const block = (cls, ico, labelKey, field, ph, aiZone) => h('section', { class: 'block ' + cls },
    h('h3', null, h('span', { class: 'ico' }, ico), editable('span', l, labelKey, { rerender: true })),
    cls === 'desc' ? metaDate : null,
    editable('div', p, field, { rich: true, ph, aiZone: { pid: p.id, field, label: l[labelKey] } }),
    cls === 'desc' && l.dateNote ? editable('div', l, 'dateNote', { class: 'date-note', rerender: true }) : null);

  page.append(
    band(key, idx),
    h('div', { class: 'ptitle' }, h('span', { class: 'prefix' }, `${l.constat} ${fmtDate(p.date)}${l.dateNote ? '*' : ''} – `), titleEl),
    h('div', { class: 'pbody' },
      block('desc', '!', 'desc', 'description', 'Décrivez le problème (ou écrivez vos notes à droite et cliquez sur « Tout préparer avec l’IA »).'),
      block('cost', '€', 'cost', 'cost', 'Estimation du coût de la réparation (bouton « Estimer les coûts » à droite).'),
      block('cons', '⚠', 'cons', 'consequences', 'Conséquences si rien n’est réparé (bouton « Évaluer les conséquences » à droite).')),
    zoneDivider(() => p.zone, (f) => { p.zone = f; }),
    photoZone(p.id, p.photos, p.zone, 'Glissez ici les photos du problème\n(ou bouton « Ajouter des photos » à droite)'),
    footer(no, total),
  );
  return page;
}

function buildEmptySection(key, idx, no, total) {
  const page = pageShell('problem sec-' + key, { type: 'section', key }, { 'data-sel': 'sec:' + key });
  page.append(band(key, idx), editable('div', L(), 'empty', { class: 'empty-sec', rerender: true }), footer(no, total));
  return page;
}

function buildEnd(no, total) {
  const g = G(), s = S();
  const page = pageShell('endpage', { type: 'end' }, { 'data-sel': 'end' });
  page.append(
    h('img', { class: 'end-logo', src: logoUrl(), alt: 'Logo' }),
    editable('div', g, 'endTitle', { class: 'end-title' }),
    editable('div', g, 'endText', { class: 'end-text', rich: true }),
    editable('div', s, 'email', { class: 'end-mail', rerender: true }),
    editable('div', s, 'website', { class: 'end-web', ph: 'Adresse du site internet (à compléter)' }),
    h('div', { class: 'sunline' }),
    editable('div', g, 'endSign', { class: 'end-sign' }),
    footer(no, total),
  );
  return page;
}

// Calcule la place de chaque page, puis construit le document
function layout(tocCount) {
  const pageOf = {};
  let n = 1 + tocCount;
  SECTION_KEYS.forEach((key) => {
    const list = sectionProblems(key);
    pageOf['sec:' + key] = n + 1;
    if (!list.length) n += 1;
    for (const p of list) { n += 1; pageOf[p.id] = n; }
  });
  pageOf.end = n + 1;
  return { pageOf, total: n + 1 };
}

let lastTocCount = 1;
function render() {
  const container = document.getElementById('pages');
  const g = G();
  if (!g) { container.innerHTML = ''; return; }
  let tocCount = lastTocCount;
  for (let pass = 0; pass < 3; pass++) {
    const { pageOf, total } = layout(tocCount);
    state.pageOf = pageOf;
    container.innerHTML = '';
    container.append(buildCover(1, total));
    const toc = buildTocPages(2, total, container);
    if (toc.length !== tocCount) { tocCount = toc.length; continue; }
    let no = 1 + tocCount;
    SECTION_KEYS.forEach((key, idx) => {
      const list = sectionProblems(key);
      if (!list.length) container.append(buildEmptySection(key, idx, ++no, total));
      for (const p of list) container.append(buildProblemPage(p, key, idx, ++no, total));
    });
    container.append(buildEnd(++no, total));
    state.total = total;
    break;
  }
  lastTocCount = tocCount;
  container.querySelectorAll('.page').forEach(fitPage);
  refreshPhotoSel();
  renderOutline();
  renderDraftBar();
  refreshSelection(false);
}

function renderKeepScroll() {
  const v = document.getElementById('viewer');
  const top = v.scrollTop;
  render();
  v.scrollTop = top;
}

// ---------------------------------------------------------------------------
// Plan (colonne de gauche)

function renderOutline() {
  const g = G();
  const ol = document.getElementById('outline');
  ol.innerHTML = '';
  const item = (cls, sel, txt, page, dot) => {
    const el = h('div', { class: 'ol-item ' + cls + (sameSel(state.sel, sel) ? ' active' : '') },
      dot ? h('span', { class: 'dot ' + dot }) : null, h('span', { class: 'txt' }, txt), h('span', { class: 'pg' }, page ? 'p. ' + page : ''));
    el.addEventListener('click', () => { state.sel = sel; refreshSelection(true); });
    return el;
  };
  ol.append(h('h3', null, `Gazette n°${g.number}`));
  ol.append(item('', { type: 'cover' }, 'Page d’accueil', 1));
  ol.append(item('', { type: 'toc' }, 'Sommaire', 2));
  SECTION_KEYS.forEach((key, i) => {
    ol.append(item('ol-sec', { type: 'section', key }, `${i + 1}. ${g.sections[key].title}`, state.pageOf['sec:' + key]));
    for (const p of sectionProblems(key)) {
      ol.append(item('ol-prob', { type: 'problem', id: p.id }, p.title || 'Problème sans titre', state.pageOf[p.id], key));
    }
  });
  ol.append(item('', { type: 'end' }, 'Page de fin', state.pageOf.end));
  ol.append(h('div', { class: 'ol-actions' },
    h('button', { class: 'primary', onclick: () => addProblem('new') }, '＋ Nouveau problème')));
}

function selKey(sel) {
  if (sel.type === 'problem') return 'p:' + sel.id;
  if (sel.type === 'section') return 'sec:' + sel.key;
  return sel.type;
}

function refreshSelection(scroll) {
  document.querySelectorAll('.page.selected').forEach((p) => p.classList.remove('selected'));
  let target = document.querySelector(`.page[data-sel="${selKey(state.sel)}"]`);
  if (!target && state.sel.type === 'section') {
    const first = sectionProblems(state.sel.key)[0];
    if (first) target = document.querySelector(`.page[data-pid="${first.id}"]`);
  }
  if (target) {
    target.classList.add('selected');
    if (scroll) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  document.querySelectorAll('#outline .ol-item').forEach((el) => el.classList.remove('active'));
  renderOutlineActive();
  renderPanel();
}

function renderOutlineActive() {
  // Re-surligne l'élément du plan sans tout reconstruire
  const items = [...document.querySelectorAll('#outline .ol-item')];
  const g = G();
  const order = [{ type: 'cover' }, { type: 'toc' }];
  SECTION_KEYS.forEach((key) => {
    order.push({ type: 'section', key });
    sectionProblems(key).forEach((p) => order.push({ type: 'problem', id: p.id }));
  });
  order.push({ type: 'end' });
  order.forEach((sel, i) => { if (items[i] && sameSel(sel, state.sel)) items[i].classList.add('active'); });
  void g;
}

// ---------------------------------------------------------------------------
// Panneau de droite

function field(label, input) {
  return [h('label', { class: 'f' }, label), input];
}

function inputBind(type, obj, key, after) {
  const el = h('input', { type, value: obj[key] || '' });
  el.addEventListener('change', () => { obj[key] = el.value; markDirty(); if (after) after(); });
  return el;
}

function renderPanel() {
  const panel = document.getElementById('panel');
  panel.innerHTML = '';
  const g = G();
  const sel = state.sel;
  if (sel.type === 'problem') {
    const p = findProblem(sel.id);
    if (p) return panelProblem(panel, p);
    state.sel = { type: 'cover' };
  }
  if (sel.type === 'cover') {
    panel.append(
      h('h2', null, 'Page d’accueil'),
      h('p', { class: 'hint' }, 'Tous les textes de la page sont modifiables directement : cliquez dessus et écrivez.'),
      ...field('Numéro de la gazette', inputBind('text', g, 'number', () => { g.number = parseInt(g.number, 10) || 1; render(); fillGazetteSelect(); })),
      ...field('Date de parution', inputBind('date', g, 'date', () => { render(); fillGazetteSelect(); })),
      h('h4', null, 'Photo de couverture'),
      h('div', { class: 'col' },
        h('button', { onclick: async () => addPhotos('cover', await api.choosePhotos()) }, '📷 Ajouter des photos'),
        h('button', { onclick: () => { arrangePhotos(g.coverPhotos, g.coverZone * PAGE_H); markDirty(); renderKeepScroll(); } }, '▦ Réorganiser automatiquement')),
      photoHint(),
      h('h4', null, 'Logo'),
      h('p', { class: 'hint' }, 'Le logo de l’Amicale est utilisé sur la couverture, en haut de chaque page et sur la page de fin. Vous pouvez le changer dans les Réglages.'),
    );
    return;
  }
  if (sel.type === 'toc') {
    panel.append(h('h2', null, 'Sommaire'),
      h('p', { class: 'hint' }, 'Le sommaire et les numéros de page se mettent à jour tout seuls. Pour changer l’ordre des problèmes, sélectionnez un problème et utilisez « Monter » / « Descendre ». Si le sommaire est long, il continue sur une deuxième page.'));
    return;
  }
  if (sel.type === 'section') {
    const key = sel.key;
    panel.append(
      h('h2', null, `Partie ${SECTION_KEYS.indexOf(key) + 1}`),
      ...field('Titre de la partie', inputBind('text', g.sections[key], 'title', render)),
      h('p', { class: 'hint' }, `${sectionProblems(key).length} problème(s) dans cette partie.`),
      h('button', { class: 'primary', onclick: () => addProblem(key) }, '＋ Ajouter un problème dans cette partie'),
      h('h4', null, 'Titres en langage clair'),
      h('div', { class: 'col' },
        h('button', { onclick: () => { g.sections = defaultSections(); markDirty(); render(); } }, 'Remettre les titres proposés')),
    );
    return;
  }
  if (sel.type === 'end') {
    panel.append(h('h2', null, 'Page de fin'),
      h('p', { class: 'hint' }, 'Elle rappelle que tout problème peut être signalé à l’Amicale par e-mail. Le titre, la phrase, l’adresse e-mail et la signature se modifient directement sur la page.'));
  }
}

function photoHint() {
  return h('p', { class: 'hint' }, 'Vous pouvez aussi glisser des photos depuis l’Explorateur Windows. Cliquez sur une photo pour la déplacer ; tirez un coin pour la redimensionner (Maj : déformer le cadre). Les photos peuvent se superposer : « Devant » / « Derrière ». Flèches du clavier : déplacement fin ; Suppr : retirer.');
}

function panelProblem(panel, p) {
  const g = G();
  const pills = h('div', { class: 'status-pills' }, ...SECTION_KEYS.map((k) =>
    h('button', { class: k + (p.status === k ? ' on' : ''), onclick: () => {
      if (p.status === k) return;
      p.status = k;
      if (k === 'resolved' && !p.resolvedDate) p.resolvedDate = g.date;
      markDirty();
      render();
      refreshSelection(true);
    } }, STATUS_LABEL[k])));

  const notes = h('textarea', { rows: 6, placeholder: 'Écrivez ici, avec vos mots, ce que vous avez constaté : où, quoi, depuis quand, démarches déjà faites… Ce texte n’est pas imprimé.' });
  notes.value = p.notes || '';
  notes.addEventListener('input', () => { p.notes = notes.value; markDirty(); });

  const aiBtn = (label, task, cls) => {
    const b = h('button', { class: 'ai ' + (cls || ''), onclick: () => runAi(task, p, b) }, label);
    if (state.busy.has(p.id)) b.disabled = true;
    return b;
  };
  const sendPhotos = h('input', { type: 'checkbox' });
  sendPhotos.checked = S().sendPhotos;
  sendPhotos.addEventListener('change', () => { S().sendPhotos = sendPhotos.checked; markDirty(); });

  const list = sectionProblems(p.status);
  const i = list.indexOf(p);

  panel.append(
    h('h2', null, p.title || 'Problème sans titre'),
    h('h4', null, 'Partie de la gazette'),
    pills,
    ...field('Date du constat', inputBind('date', p, 'date', render)),
    ...(p.status === 'resolved' ? field('Date de résolution', inputBind('date', p, 'resolvedDate', render)) : []),
    h('h4', null, 'Vos notes'),
    notes,
    h('h4', null, 'Assistant IA'),
    h('div', { class: 'col' },
      aiBtn('✨ Tout préparer avec l’IA', 'all', 'primary-ai'),
      h('p', { class: 'hint' }, '1) met le titre et la description en langage clair, 2) estime le coût, 3) évalue les conséquences. Vous pouvez ensuite tout corriger sur la page.'),
      aiBtn('① Langage clair (titre + description)', 'clarify'),
      aiBtn('② Estimer le coût de la réparation', 'costs'),
      aiBtn('③ Évaluer les conséquences', 'consequences'),
      state.aiUndo && state.aiUndo.pid === p.id
        ? h('button', { onclick: undoAi }, '↶ Annuler la dernière modification de l’IA') : null),
    h('label', { class: 'check' }, sendPhotos, 'Envoyer les photos à l’IA pour une meilleure analyse'),
    h('div', { id: 'fitInfo' }),
    h('h4', null, 'Photos'),
    h('div', { class: 'col' },
      h('button', { onclick: async () => addPhotos(p.id, await api.choosePhotos()) }, '📷 Ajouter des photos'),
      h('button', { onclick: () => { arrangePhotos(p.photos, p.zone * PAGE_H); markDirty(); renderKeepScroll(); } }, '▦ Réorganiser automatiquement')),
    photoHint(),
    h('h4', null, 'Organisation'),
    h('div', { class: 'row' },
      h('button', { disabled: i <= 0, onclick: () => moveProblem(p, -1) }, '↑ Monter'),
      h('button', { disabled: i >= list.length - 1, onclick: () => moveProblem(p, 1) }, '↓ Descendre'),
      h('button', { onclick: () => duplicateProblem(p) }, 'Dupliquer'),
      h('button', { class: 'danger', onclick: () => deleteProblem(p) }, 'Supprimer')),
  );
  const page = document.querySelector(`.page[data-pid="${p.id}"]`);
  if (page) updateFitInfo(page);
}

function addProblem(status) {
  const p = newProblem(status);
  G().problems.push(p);
  state.sel = { type: 'problem', id: p.id };
  markDirty();
  render();
  refreshSelection(true);
}

function moveProblem(p, dir) {
  const all = G().problems;
  const list = sectionProblems(p.status);
  const other = list[list.indexOf(p) + dir];
  if (!other) return;
  const a = all.indexOf(p), b = all.indexOf(other);
  [all[a], all[b]] = [all[b], all[a]];
  markDirty();
  render();
  refreshSelection(true);
}

function duplicateProblem(p) {
  const c = JSON.parse(JSON.stringify(p));
  c.id = uid();
  c.title = (c.title || '') + ' (copie)';
  c.photos.forEach((x) => { x.id = uid(); });
  const all = G().problems;
  all.splice(all.indexOf(p) + 1, 0, c);
  state.sel = { type: 'problem', id: c.id };
  markDirty();
  render();
  refreshSelection(true);
}

async function deleteProblem(p) {
  if (!(await confirmBox('Supprimer ce problème ?', `« ${p.title || 'Problème sans titre'} » sera retiré de cette gazette.`, 'Supprimer'))) return;
  const all = G().problems;
  all.splice(all.indexOf(p), 1);
  state.sel = { type: 'section', key: p.status };
  markDirty();
  render();
  refreshSelection(true);
}

// ---------------------------------------------------------------------------
// IA

function aiPayload(p) {
  const s = S();
  return {
    titre: p.title,
    date: fmtDate(p.date),
    adresse: `${s.assocName}, ${s.address1}, ${s.address2}`,
    notes: p.notes,
    description: htmlToText(p.description),
    photos: p.photos.map((x) => x.file).filter((f) => !f.startsWith('@')),
  };
}

function costsHtml(r) {
  return '<ul>' + r.lignes.map((l) =>
    `<li><b>${esc(l.libelle)}</b> : <span class="amount">${esc(l.montant)}</span>. ${esc(l.detail)}</li>`).join('') + '</ul>';
}
// Trois lignes au plus, une phrase chacune, la responsabilité du bailleur en dernier
function consHtml(r) {
  const bailleur = (c) => /bailleur/i.test(c.cible) ? 1 : 0;
  const items = [...r.consequences].sort((x, y) => bailleur(x) - bailleur(y)).slice(-3);
  return '<ul>' + items.map((c) =>
    `<li><b>${esc(c.cible)}</b> : ${esc(c.phrase ?? c.explication ?? '')}</li>`).join('') + '</ul>';
}

async function callAi(task, payload) {
  return api.ai(task, payload, { model: S().model, sendPhotos: S().sendPhotos });
}

async function runAi(task, p, btn) {
  if (!(await api.getKey())) {
    toast('Ajoutez d’abord votre clé API Claude dans les Réglages.', true);
    openSettings();
    return;
  }
  if (!p.notes && !htmlToText(p.description) && !p.title) {
    toast('Écrivez d’abord quelques notes ou une description du problème.', true);
    return;
  }
  state.aiUndo = { pid: p.id, snap: { title: p.title, description: p.description, cost: p.cost, consequences: p.consequences } };
  state.busy.add(p.id);
  const label = btn.textContent;
  btn.textContent = 'L’IA travaille…';
  document.querySelectorAll('#panel button.ai').forEach((b) => { b.disabled = true; });
  try {
    if (task === 'clarify' || task === 'all') {
      const r = await callAi('clarify', aiPayload(p));
      p.title = r.titre.trim();
      p.description = textToHtml(r.description.replace(/\n\s*\n/g, '\n'));
    }
    if (task === 'all') {
      const payload = aiPayload(p);
      const [c, q] = await Promise.all([callAi('costs', payload), callAi('consequences', payload)]);
      p.cost = costsHtml(c);
      p.consequences = consHtml(q);
    }
    if (task === 'costs') p.cost = costsHtml(await callAi('costs', aiPayload(p)));
    if (task === 'consequences') p.consequences = consHtml(await callAi('consequences', aiPayload(p)));
    markDirty();
    toast('L’IA a terminé. Relisez et corrigez si besoin.');
  } catch (e) {
    toast(cleanErr(e), true);
  } finally {
    state.busy.delete(p.id);
    btn.textContent = label;
    renderKeepScroll();
  }
}

// Refait le bloc « Si rien n'est fait » de tous les problèmes du brouillon (nouveau format court)
async function redoAllConsequences() {
  const g = G();
  const latest = Math.max(...state.data.gazettes.map((x) => x.number));
  if (!g.draft && g.number !== latest) { toast('Réservé aux brouillons et au dernier numéro : les anciens numéros ne sont pas modifiés.', true); return; }
  if (!(await api.getKey())) { toast('Ajoutez d’abord votre clé API Claude dans les Réglages.', true); openSettings(); return; }
  const list = g.problems.filter((p) => p.status !== 'resolved' && (p.notes || htmlToText(p.description) || p.title));
  if (!list.length) { toast('Aucun problème à traiter.', true); return; }
  if (!(await confirmBox('Refaire les conséquences ?', `L’IA va réécrire le bloc « ${L().cons} » des ${list.length} problèmes non réglés de la gazette n°${g.number}, au format court (3 lignes au plus). Coût : quelques centimes par problème.`, 'Lancer'))) return;
  let done = 0, failed = 0;
  const queue = [...list];
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      try {
        p.consequences = consHtml(await callAi('consequences', aiPayload(p)));
        done++;
      } catch (e) {
        failed++;
        if (failed === 1) toast(cleanErr(e), true);
      }
      document.getElementById('saveState').textContent = `IA : ${done + failed} / ${list.length}`;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  markDirty();
  renderKeepScroll();
  toast(failed ? `${done} problèmes mis à jour, ${failed} en échec (relancez).` : `${done} problèmes mis à jour. Relisez et corrigez si besoin.`, !!failed);
}

function cleanErr(e) {
  return String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function undoAi() {
  const u = state.aiUndo;
  const p = u && findProblem(u.pid);
  if (!p) return;
  Object.assign(p, u.snap);
  state.aiUndo = null;
  markDirty();
  renderKeepScroll();
  toast('Modification de l’IA annulée.');
}

// Bouton « Langage clair » de la barre de texte : réécrit une seule zone
async function rewriteZone() {
  if (!richTarget || !richTarget.opts.aiZone) return;
  const { pid, field: f, label } = richTarget.opts.aiZone;
  const p = findProblem(pid);
  const text = htmlToText(p[f]);
  if (!text) { toast('Cette zone est vide.', true); return; }
  if (!(await api.getKey())) { toast('Ajoutez d’abord votre clé API Claude dans les Réglages.', true); openSettings(); return; }
  state.aiUndo = { pid, snap: { title: p.title, description: p.description, cost: p.cost, consequences: p.consequences } };
  toast('L’IA réécrit ce passage…');
  try {
    const r = await callAi('rewrite', { ...aiPayload(p), zone: label, texte: text, photos: [] });
    p[f] = textToHtml(r.texte);
    markDirty();
    renderKeepScroll();
    toast('Passage réécrit. Relisez-le.');
  } catch (e) {
    toast(cleanErr(e), true);
  }
}

document.getElementById('richbar').addEventListener('mousedown', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  e.preventDefault();
  const cmd = b.dataset.cmd;
  if (cmd === 'ai') { rewriteZone(); return; }
  document.execCommand(cmd, false, null);
  richTarget?.el.dispatchEvent(new Event('input'));
});

// ---------------------------------------------------------------------------
// Fenêtres (modales)

function modal(build) {
  const m = document.getElementById('modal');
  const box = m.querySelector('.modal-box');
  box.innerHTML = '';
  m.classList.remove('hidden');
  const close = () => m.classList.add('hidden');
  build(box, close);
  return close;
}

function confirmBox(title, text, ok) {
  return new Promise((resolve) => {
    modal((box, close) => {
      box.append(h('h2', null, title), h('p', null, text), h('div', { class: 'actions' },
        h('button', { onclick: () => { close(); resolve(false); } }, 'Annuler'),
        h('button', { class: 'primary', onclick: () => { close(); resolve(true); } }, ok)));
    });
  });
}

async function openSettings() {
  const s = S();
  const key = await api.getKey();
  const dir = await api.dataDir();
  let backupDir = await api.backupDirName();
  modal((box, close) => {
    const inp = (k, type = 'text') => { const e = h('input', { type, value: s[k] || '' }); e.dataset.k = k; return e; };
    const keyIn = h('input', { type: 'password', value: key, placeholder: 'sk-ant-…' });
    const model = h('select', null,
      h('option', { value: 'claude-opus-5-5' }, 'Claude Opus 5.5 (meilleure qualité, recommandé)'),
      h('option', { value: 'claude-sonnet-5-5' }, 'Claude Sonnet 5.5 (plus rapide, moins cher)'),
      h('option', { value: 'claude-haiku-5-5' }, 'Claude Haiku 5.5 (très économique)'));
    model.value = s.model;
    const fields = [inp('assocName'), inp('address1'), inp('address2'), inp('email', 'email'), inp('website')];
    let logo = s.logo;
    const logoImg = h('img', { src: logoUrl(), style: { maxWidth: '100%', maxHeight: '90px', display: 'block', margin: '6px 0' } });
    box.append(
      h('h2', null, 'Réglages'),
      h('label', null, 'Nom de l’association'), fields[0],
      h('label', null, 'Adresse (ligne 1)'), fields[1],
      h('label', null, 'Adresse (ligne 2)'), fields[2],
      h('label', null, 'Adresse e-mail de l’Amicale (rappelée sur la page de fin)'), fields[3],
      h('label', null, 'Site internet de l’Amicale (laisser vide pour ne pas l’afficher)'), fields[4],
      h('label', null, 'Logo'), logoImg,
      h('div', { class: 'row', style: { display: 'flex', gap: '6px' } },
        h('button', { onclick: async () => { const r = await api.chooseLogo(); if (r) { logo = r.file; logoImg.src = photoUrl(r.file); } } }, 'Changer le logo…'),
        h('button', { onclick: () => { logo = null; logoImg.src = 'assets/logo.png'; } }, 'Logo d’origine')),
      h('label', null, 'Dossier où sont enregistrées les gazettes et les photos'),
      h('div', { class: 'dir-box' }, h('code', null, dir),
        h('div', { class: 'row', style: { display: 'flex', gap: '6px', marginTop: '6px' } },
          api.folderSupported ? h('button', { onclick: () => { close(); changeDataDir(); } }, 'Changer de dossier…') : null,
          api.folderSupported ? null : h('small', null, 'Ce navigateur ne permet pas de choisir un dossier : les gazettes restent dans ce navigateur. Faites des sauvegardes régulières.'))),
      api.folderSupported ? h('label', null, 'Dossier des sauvegardes complètes (sur cet appareil)') : null,
      api.folderSupported ? (() => {
        const code = h('code', null, backupDir || 'Aucun : le dossier est demandé à chaque sauvegarde');
        const clear = h('button', { onclick: async () => { await api.clearBackupDir(); backupDir = ''; code.textContent = 'Aucun : le dossier est demandé à chaque sauvegarde'; clear.style.display = 'none'; } }, 'Ne plus utiliser');
        if (!backupDir) clear.style.display = 'none';
        return h('div', { class: 'dir-box' }, code,
          h('div', { class: 'row', style: { display: 'flex', gap: '6px', marginTop: '6px' } },
            h('button', { onclick: async () => {
              try { const n = await api.chooseBackupDir(); if (n) { backupDir = n; code.textContent = n; clear.style.display = ''; } } catch (e) { toast(cleanErr(e), true); }
            } }, 'Choisir le dossier…'), clear),
          h('small', null, 'Les sauvegardes (menu ☰ Plus) y sont enregistrées directement : kDrive, clé USB, disque externe… Les PDF, eux, s’enregistrent depuis la fenêtre d’impression, dans le dossier de votre choix.'));
      })() : null,
      h('label', null, 'Clé API Claude (pour l’assistant IA)'), keyIn,
      h('p', { style: { fontSize: '12px', color: '#5d6b7a', margin: '4px 0' } },
        'À créer sur console.anthropic.com (rubrique API Keys). Elle reste dans ce navigateur, sur cet appareil : elle n’est jamais envoyée ailleurs qu’à l’IA. Chaque problème préparé par l’IA coûte quelques centimes.'),
      h('label', null, 'Modèle d’IA'), model,
      h('div', { class: 'actions' },
        h('button', { onclick: close }, 'Annuler'),
        h('button', { class: 'primary', onclick: async () => {
          fields.forEach((f) => { s[f.dataset.k] = f.value.trim(); });
          s.model = model.value;
          s.logo = logo;
          await api.setKey(keyIn.value.trim());
          markDirty();
          close();
          renderKeepScroll();
          toast('Réglages enregistrés');
        } }, 'Enregistrer')),
    );
  });
}

// Nouvelle gazette à partir de la précédente
function createNextGazette() {
  const src = G();
  const number = Math.max(...state.data.gazettes.map((g) => g.number)) + 1;
  modal((box, close) => {
    const carried = src.problems.filter((p) => p.status !== 'resolved');
    box.append(
      h('h2', null, `Préparer la gazette n°${number}`),
      h('p', null, `Elle reprend les problèmes de la gazette n°${src.number} :`),
      h('ul', { style: { fontSize: '14px', lineHeight: '1.6' } },
        h('li', null, `les ${sectionProblems('new').length} nouveaux problèmes et les ${sectionProblems('ongoing').length} problèmes en cours passent dans « en cours » ;`),
        h('li', null, `les ${sectionProblems('resolved').length} problèmes réglés ne sont pas repris.`)),
      h('p', null, 'Vous pourrez ensuite marquer comme réglés ceux qui l’ont été, et ajouter les nouveaux problèmes. La nouvelle gazette est créée en brouillon : vous pourrez l’effacer ou la passer en version définitive.'),
      h('div', { class: 'actions' },
        h('button', { onclick: close }, 'Annuler'),
        h('button', { onclick: () => {
          const g = newGazetteArranged(number);
          g.sections = JSON.parse(JSON.stringify(src.sections));
          g.labels = { ...src.labels };
          // Un numéro publié avant la v1.3.1 a ses mentions vides : le nouveau numéro reprend les mentions par défaut
          if (!g.labels.infoText) for (const k of ['infoTitle', 'infoText', 'dateNote', 'constat', 'dateLabel']) g.labels[k] = DEFAULT_LABELS[k];
          state.data.gazettes.push(g);
          state.gid = g.id;
          state.sel = { type: 'cover' };
          close();
          afterGazetteChange();
        } }, 'Gazette vide'),
        h('button', { class: 'primary', onclick: () => {
          const g = JSON.parse(JSON.stringify(src));
          Object.assign(g, { id: uid(), number, date: today(), draft: true, draftOf: null });
          g.problems = carried.map((p) => ({ ...JSON.parse(JSON.stringify(p)), id: uid(), status: 'ongoing' }));
          state.data.gazettes.push(g);
          state.gid = g.id;
          state.sel = { type: 'cover' };
          close();
          afterGazetteChange();
          toast(`Gazette n°${number} créée avec ${carried.length} problèmes repris.`);
        } }, 'Reprendre les problèmes')),
    );
  });
}

// Bandeau brouillon : effacer, passer en version définitive, ou créer un brouillon d'une gazette définitive
function renderDraftBar() {
  const bar = document.getElementById('draftBar');
  const g = G();
  bar.innerHTML = '';
  if (g.draft) {
    const orig = g.draftOf && state.data.gazettes.find((x) => x.id === g.draftOf);
    bar.className = 'draft-bar no-print';
    bar.append(
      h('span', null, h('b', null, 'Brouillon'), orig ? ` (copie de travail de la gazette n°${orig.number})` : '', ' : le mot « BROUILLON » apparaît sur les pages et dans le PDF.'),
      h('button', { class: 'danger', onclick: deleteDraft }, 'Effacer le brouillon'),
      h('button', { class: 'primary', onclick: finalizeDraft }, 'Passer en version définitive'));
  } else {
    bar.className = 'draft-bar final no-print';
    bar.append(
      h('span', null, h('b', null, 'Version définitive'), '. Pour essayer des changements sans risque, travaillez sur un brouillon.'),
      h('button', { onclick: draftFromCurrent }, 'Faire un brouillon de cette gazette'));
  }
}

function draftFromCurrent() {
  const src = G();
  const g = JSON.parse(JSON.stringify(src));
  Object.assign(g, { id: uid(), draft: true, draftOf: src.id });
  g.problems.forEach((p) => { p.id = uid(); });
  state.data.gazettes.push(g);
  state.gid = g.id;
  state.sel = { type: 'cover' };
  afterGazetteChange();
  toast(`Brouillon de la gazette n°${src.number} créé. L’original n’est pas modifié.`);
}

async function deleteDraft() {
  const g = G();
  if (!(await confirmBox('Effacer ce brouillon ?', `Le brouillon de la gazette n°${g.number} sera supprimé définitivement.`, 'Effacer'))) return;
  state.data.gazettes = state.data.gazettes.filter((x) => x.id !== g.id);
  if (!state.data.gazettes.length) state.data.gazettes.push(newGazetteArranged(1));
  const back = state.data.gazettes.find((x) => x.id === g.draftOf);
  state.gid = (back || state.data.gazettes[state.data.gazettes.length - 1]).id;
  state.sel = { type: 'cover' };
  afterGazetteChange();
  toast('Brouillon effacé.');
}

async function finalizeDraft() {
  const g = G();
  const orig = g.draftOf && state.data.gazettes.find((x) => x.id === g.draftOf);
  const text = orig
    ? `Ce brouillon remplacera la version définitive actuelle de la gazette n°${orig.number}.`
    : `La gazette n°${g.number} deviendra la version définitive.`;
  if (!(await confirmBox('Passer en version définitive ?', text, 'Valider'))) return;
  if (orig) state.data.gazettes = state.data.gazettes.filter((x) => x.id !== orig.id);
  g.draft = false;
  g.draftOf = null;
  afterGazetteChange();
  toast(`La gazette n°${g.number} est maintenant en version définitive.`);
}

function afterGazetteChange() {
  state.data.currentId = state.gid;
  state.selPhoto = null;
  state.aiUndo = null;
  markDirty();
  fillGazetteSelect();
  render();
  document.getElementById('viewer').scrollTop = 0;
}

function fillGazetteSelect() {
  const sel = document.getElementById('gazetteSelect');
  sel.innerHTML = '';
  [...state.data.gazettes].sort((a, b) => b.number - a.number).forEach((g) => {
    sel.append(h('option', { value: g.id }, `Gazette n°${g.number} – ${fmtDate(g.date)}${g.draft ? ' (brouillon)' : ''}`));
  });
  sel.value = state.gid;
}

async function exportPdf(light) {
  state.selPhoto = null;
  refreshPhotoSel();
  document.activeElement?.blur();
  document.querySelectorAll('.page.selected').forEach((p) => p.classList.remove('selected'));
  await saveNow();
  const g = G();
  const name = `${g.date.replace(/-/g, '')}-Gazette n°${g.number}${g.draft ? ' (brouillon)' : ''}${light ? ' (léger)' : ''}.pdf`;
  const over = [...document.querySelectorAll('.page[data-over="1"]')].length;
  if (over && !(await confirmBox('Certains textes dépassent', `${over} page(s) ont un texte trop long qui sera coupé. Exporter quand même ?`, 'Exporter'))) return;
  try {
    let restore = null;
    if (light) {
      toast('Préparation du PDF léger…');
      restore = await api.lightenImages(document.getElementById('pages'));
    }
    toast('Dans la fenêtre d’impression, choisissez « Enregistrer au format PDF ».');
    try {
      await api.exportPdf(name);
    } finally {
      if (restore) restore();
    }
  } catch (e) {
    toast(cleanErr(e), true);
  }
  refreshSelection(false);
}

// Choix du dossier des données (ex. dossier kDrive) : les données actuelles y sont copiées,
// sauf si le dossier contient déjà des gazettes et que l'on choisit de les ouvrir.
async function changeDataDir() {
  await saveNow();
  let r;
  try {
    r = await api.chooseDataDir();
  } catch (e) {
    toast('Impossible d’utiliser ce dossier : ' + cleanErr(e), true);
    return;
  }
  if (!r) return;
  let mode = 'copy';
  if (r.hasData) {
    mode = await new Promise((resolve) => modal((box, close) => {
      box.append(
        h('h2', null, 'Ce dossier contient déjà des gazettes'),
        h('p', null, 'Que voulez-vous faire ?'),
        h('div', { class: 'big' },
          h('button', { class: 'primary', onclick: () => { close(); resolve('use'); } }, 'Ouvrir les gazettes de ce dossier'),
          h('button', { onclick: () => { close(); resolve('copy'); } }, 'Les remplacer par mes gazettes actuelles',
            h('small', null, 'Les gazettes de ce dossier seront écrasées.'))),
        h('div', { class: 'actions' }, h('button', { onclick: () => { close(); resolve(null); } }, 'Annuler')));
    }));
    if (!mode) return;
  }
  try {
    r = await api.useDataDir(r.handle, mode);
  } catch (e) {
    toast('Impossible d’utiliser ce dossier : ' + cleanErr(e), true);
    return;
  }
  modal((box, close) => {
    box.append(
      h('h2', null, 'Dossier des données changé'),
      h('p', null, 'Les gazettes et les photos sont maintenant enregistrées dans :'),
      h('p', null, h('code', null, r.path)),
      r.previous ? h('p', null, 'L’ancien emplacement (' + r.previous + ') n’a pas été effacé.') : null,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => { close(); location.reload(); } }, 'OK')));
  });
}

async function restoreBackup() {
  try {
    const d = await api.backupRestore();
    if (!d) return;
    state.data = migrate(d);
    state.gid = d.gazettes[d.gazettes.length - 1].id;
    state.sel = { type: 'cover' };
    afterGazetteChange();
    await saveNow();
    toast('Sauvegarde restaurée');
  } catch (err) { toast(cleanErr(err), true); }
}

// Après l'installation, les informations de l'Amicale ne sont pas dans le logiciel : on les demande
function askAssocInfo() {
  modal((box, close) => {
    box.append(
      h('h2', null, 'Informations de l’Amicale'),
      h('p', null, 'Le nom, l’adresse, l’e-mail et le logo de l’Amicale ne sont pas fournis avec le logiciel. Saisissez-les dans les Réglages : ils seront enregistrés avec vos gazettes, et jamais en ligne.'),
      h('div', { class: 'actions' },
        h('button', { onclick: close }, 'Plus tard'),
        h('button', { class: 'primary', onclick: () => { close(); openSettings(); } }, 'Ouvrir les Réglages')));
  });
}

function welcome() {
  modal((box, close) => {
    box.append(
      h('img', { class: 'welcome-logo', src: 'assets/logo.png' }),
      h('h2', null, 'Bienvenue dans la Gazette de l’Amicale'),
      h('p', null, 'Ce logiciel prépare la gazette envoyée au bailleur : page d’accueil, sommaire, trois parties (nouveaux problèmes, problèmes en cours, problèmes réglés), une page par problème et une page de fin. L’export PDF numérote toutes les pages.'),
      h('div', { class: 'big' },
        h('button', { class: 'primary', onclick: () => { close(); restoreBackup(); } },
          'Reprendre mes gazettes existantes', h('small', null, 'Ouvrir un fichier « Sauvegarde gazette ….zip » (problèmes et photos). Vous pouvez aussi choisir le dossier des données dans les Réglages.')),
        h('button', { onclick: () => { close(); askAssocInfo(); } },
          'Commencer une nouvelle gazette', h('small', null, 'Gazette n°1 vide, prête à remplir.'))),
    );
  });
}

// ---------------------------------------------------------------------------
// Démarrage

function setZoom(z) {
  state.zoom = clamp(Math.round(z * 10) / 10, 0.4, 1.6);
  document.getElementById('pages').style.setProperty('--zoom', state.zoom);
  document.getElementById('zoomVal').textContent = Math.round(state.zoom * 100) + ' %';
}

// Remplace les anciens libellés par défaut par les nouveaux (un libellé modifié à la main est gardé)
function upgradeLabels(l) {
  const OLD = { constat: 'Constat du', dateLabel: 'Date du constat :', cons: 'Que se passe-t-il si rien n’est fait ?', desc: 'Ce que nous avons constaté' };
  for (const [k, v] of Object.entries(OLD)) if (l[k] === v) l[k] = DEFAULT_LABELS[k];
}

function migrate(data) {
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  for (const g of data.gazettes) {
    const old = g.labels || {};
    if (old.infoText === undefined) {
      // Mentions IA / date de signalement (v1.3.1) : les numéros déjà publiés restent tels quels
      if (g.draft) {
        if (old.constat === 'Constat du') old.constat = DEFAULT_LABELS.constat;
        if (old.dateLabel === 'Date du constat :') old.dateLabel = DEFAULT_LABELS.dateLabel;
      } else {
        old.infoTitle = ''; old.infoText = ''; old.dateNote = '';
      }
    }
    // Bloc « conséquences » simplifié : le libellé change dans les brouillons seulement
    if (g.draft) upgradeLabels(old);
    g.labels = { ...DEFAULT_LABELS, ...old };
    g.sections = { ...defaultSections(), ...(g.sections || {}) };
    g.coverPhotos = g.coverPhotos || [];
    g.coverZone = g.coverZone || 0.33;
    if (g.draft === undefined) g.draft = false;
  }
  // Le dernier numéro reçoit les nouvelles mentions et le nouveau format, même s'il est déjà définitif
  // (une seule fois, pour ne pas revenir sur un choix fait ensuite à la main)
  if (!data.mentionsDernierNumero && data.gazettes.length) {
    const last = data.gazettes.reduce((a, b) => (b.number > a.number ? b : a));
    const l = last.labels;
    if (!l.infoText) for (const k of ['infoTitle', 'infoText', 'dateNote']) l[k] = DEFAULT_LABELS[k];
    upgradeLabels(l);
    data.mentionsDernierNumero = true;
  }
  return data;
}

async function init() {
  await api.ready();
  let data = await api.load();
  let first = false;
  if (!data || !data.gazettes || !data.gazettes.length) {
    data = { version: 1, settings: { ...DEFAULT_SETTINGS }, gazettes: [newGazetteArranged(1)] };
    first = true;
  }
  state.data = migrate(data);
  state.gid = data.gazettes.some((g) => g.id === data.currentId) ? data.currentId : data.gazettes[data.gazettes.length - 1].id;
  fillGazetteSelect();
  setZoom(0.8);
  render();
  if (first) { await saveNow(); welcome(); }
  else if (!S().assocName) askAssocInfo();

  document.getElementById('gazetteSelect').addEventListener('change', (e) => {
    state.gid = e.target.value;
    state.sel = { type: 'cover' };
    afterGazetteChange();
  });
  document.getElementById('btnNewGazette').addEventListener('click', createNextGazette);
  document.getElementById('zoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1));
  document.getElementById('zoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1));
  document.getElementById('btnPdf').addEventListener('click', () => exportPdf(false));
  document.getElementById('btnPdfLight').addEventListener('click', () => exportPdf(true));
  const menu = document.getElementById('menu');
  if (!api.canShareFiles()) menu.querySelector('[data-act="share"]')?.remove();
  if (!api.folderSupported) menu.querySelector('[data-act="changeDir"]')?.remove();
  document.getElementById('btnMenu').addEventListener('click', (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); });
  document.addEventListener('click', () => menu.classList.add('hidden'));
  menu.addEventListener('click', async (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (!act) return;
    menu.classList.add('hidden');
    if (act === 'settings') openSettings();
    if (act === 'changeDir') changeDataDir();
    if (act === 'redoCons') redoAllConsequences();
    if (act === 'backup') {
      try {
        const f = await api.backupExport(saveNow);
        if (f) toast('Sauvegarde enregistrée : ' + f);
      } catch (err) { toast(cleanErr(err), true); }
    }
    if (act === 'share') {
      try {
        await saveNow();
        toast('Préparation de la sauvegarde…');
        const file = await api.prepareShare();
        modal((box, close) => {
          box.append(
            h('h2', null, 'Sauvegarde prête'),
            h('p', null, `${file.name} (${Math.round(file.size / 1e5) / 10} Mo). Choisissez ensuite kDrive, la messagerie ou un autre support.`),
            h('div', { class: 'actions' },
              h('button', { onclick: close }, 'Annuler'),
              h('button', { class: 'primary', onclick: async () => {
                close();
                try { if (await api.shareFile(file)) toast('Sauvegarde envoyée'); } catch (err) { toast(cleanErr(err), true); }
              } }, 'Envoyer…')));
        });
      } catch (err) { toast(cleanErr(err), true); }
    }
    if (act === 'restore') {
      if (!(await confirmBox('Restaurer une sauvegarde ?', 'Les gazettes actuelles seront remplacées par celles de la sauvegarde.', 'Choisir le fichier…'))) return;
      restoreBackup();
    }
    if (act === 'deleteGazette') {
      if (state.data.gazettes.length < 2) { toast('Il faut garder au moins une gazette.', true); return; }
      const g = G();
      if (!(await confirmBox(`Supprimer la gazette n°${g.number} ?`, 'Cette action est définitive (sauf si vous avez fait une sauvegarde).', 'Supprimer'))) return;
      state.data.gazettes = state.data.gazettes.filter((x) => x.id !== g.id);
      state.gid = state.data.gazettes[state.data.gazettes.length - 1].id;
      state.sel = { type: 'cover' };
      afterGazetteChange();
    }
  });
  window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

  // Accès pour les tests automatiques
  window.__gazette = { state, render, addPhotos, arrangePhotos, saveNow, refreshSelection, textToHtml, costsHtml, consHtml };
}

init().catch((e) => toast('Erreur au démarrage : ' + e.message, true));
