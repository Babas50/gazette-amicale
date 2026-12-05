// Version web (PWA) : remplace le pont Electron (preload.js + main.js) par des fonctions du navigateur.
// Deux modes de stockage :
//  - « dossier » : un dossier du disque choisi une fois (ex. le dossier kDrive synchronisé),
//    même format que l'appli PC : gazettes.json, gazettes.json.bak, photos/
//  - « navigateur » : les données restent dans ce navigateur (IndexedDB), si le choix d'un dossier
//    n'est pas possible ou pas souhaité.
(() => {
  const DB_NAME = 'gazette-amicale';
  const KEY_STORAGE = 'gazette-cle-api';
  // Photos du PDF léger : 1000 px au plus, JPEG qualité 0,6 (net à l'écran, poids divisé par 3 à 5 environ)
  const LIGHT_MAX = 1000;
  const LIGHT_QUALITY = 0.6;
  const IMAGE_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,image/bmp';

  // ---------- IndexedDB (réglages du navigateur, données du mode navigateur) ----------
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('kv');
          r.result.createObjectStore('photos');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return dbPromise;
  }
  async function idb(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const kvGet = (k) => idb('kv', 'readonly', (s) => s.get(k));
  const kvSet = (k, v) => idb('kv', 'readwrite', (s) => s.put(v, k));
  const kvDel = (k) => idb('kv', 'readwrite', (s) => s.delete(k));

  // ---------- Backends ----------
  const folderSupported = typeof window.showDirectoryPicker === 'function';

  function folderBackend(dir) {
    const photosDir = () => dir.getDirectoryHandle('photos', { create: true });
    async function readText(name) {
      try {
        return await (await (await dir.getFileHandle(name)).getFile()).text();
      } catch (e) {
        if (e.name === 'NotFoundError') return null;
        throw e;
      }
    }
    async function writeFile(parent, name, content) {
      const w = await (await parent.getFileHandle(name, { create: true })).createWritable();
      await w.write(content);
      await w.close();
    }
    return {
      kind: 'folder',
      label: dir.name,
      readText,
      writeText: (name, text) => writeFile(dir, name, text),
      async readPhoto(name) {
        try {
          return await (await (await photosDir()).getFileHandle(name)).getFile();
        } catch {
          return null;
        }
      },
      async writePhoto(name, blob) { await writeFile(await photosDir(), name, blob); },
      async listPhotos() {
        const out = [];
        for await (const [name, h] of (await photosDir()).entries()) if (h.kind === 'file') out.push(name);
        return out;
      },
    };
  }

  function browserBackend() {
    return {
      kind: 'browser',
      label: 'Ce navigateur (sur cet appareil)',
      readText: async (name) => (await kvGet('file:' + name)) ?? null,
      writeText: (name, text) => kvSet('file:' + name, text),
      readPhoto: async (name) => (await idb('photos', 'readonly', (s) => s.get(name))) || null,
      writePhoto: (name, blob) => idb('photos', 'readwrite', (s) => s.put(blob, name)),
      listPhotos: () => idb('photos', 'readonly', (s) => s.getAllKeys()),
    };
  }

  let store = null;

  // ---------- Photos : chargées en mémoire pour être affichées immédiatement ----------
  const photoCache = new Map(); // nom de fichier -> { blob, url }

  function cachePhoto(name, blob) {
    const old = photoCache.get(name);
    if (old) URL.revokeObjectURL(old.url);
    photoCache.set(name, { blob, url: URL.createObjectURL(blob) });
  }

  function referencedPhotos(data) {
    const names = new Set();
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if ((k === 'file' || k === 'logo') && typeof x === 'string' && x && !x.startsWith('@')) names.add(x);
          else walk(x);
        }
      }
    };
    walk(data);
    return [...names];
  }

  async function preloadPhotos(data) {
    const names = referencedPhotos(data).filter((n) => !photoCache.has(n));
    let i = 0;
    const worker = async () => {
      while (i < names.length) {
        const n = names[i++];
        const blob = await store.readPhoto(n);
        if (blob) cachePhoto(n, blob);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }

  function photoUrl(file) {
    if (file.startsWith('@')) return 'assets/' + encodeURIComponent(file.slice(1));
    const c = photoCache.get(file);
    return c ? c.url : 'assets/photo-manquante.svg';
  }

  async function loadImage(blob) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* format non pris en charge */ }
    }
    return null;
  }

  function toJpeg(img, maxW, maxSide, quality) {
    let { width, height } = img;
    let w = width, hh = height;
    if (maxSide && Math.max(w, hh) > maxSide) {
      if (w >= hh) { hh = Math.round(hh * maxSide / w); w = maxSide; } else { w = Math.round(w * maxSide / hh); hh = maxSide; }
    }
    if (maxW && w > maxW) { hh = Math.round(hh * maxW / w); w = maxW; }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, hh);
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
  }

  // Les photos sont réduites (1600 px max, JPEG) pour garder des PDF légers, comme dans l'appli PC
  async function storePhoto(blob, ext) {
    const img = await loadImage(blob);
    let name, out, ratio = 4 / 3;
    if (!img) {
      name = crypto.randomUUID() + (ext || '.jpg');
      out = blob;
    } else {
      ratio = img.width / img.height;
      name = crypto.randomUUID() + '.jpg';
      out = await toJpeg(img, 0, 1600, 0.85);
    }
    await store.writePhoto(name, out);
    cachePhoto(name, out);
    return { file: name, ratio };
  }

  const extOf = (f) => (/\.[a-z0-9]+$/i.exec(f.name || '') || ['.jpg'])[0].toLowerCase();
  const isImage = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|bmp)$/i.test(f.name || '');

  function pickFiles({ accept, multiple }) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.multiple = !!multiple;
      inp.style.display = 'none';
      document.body.append(inp);
      const done = (files) => { inp.remove(); resolve(files); };
      inp.addEventListener('change', () => done([...inp.files]));
      inp.addEventListener('cancel', () => done([]));
      inp.click();
    });
  }

  async function photoForAi(file) {
    const c = photoCache.get(file);
    if (!c) return null;
    const img = await loadImage(c.blob);
    if (!img) return null;
    const jpg = await toJpeg(img, 1024, 0, 0.8);
    const buf = new Uint8Array(await jpg.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }

  // ---------- Enregistrement ----------
  let lastBackup = 0;
  async function save(json) {
    if (store.kind === 'folder' && Date.now() - lastBackup > 5 * 60 * 1000) {
      // Copie de secours au plus toutes les 5 minutes
      const cur = await store.readText('gazettes.json');
      if (cur) await store.writeText('gazettes.json.bak', cur);
      lastBackup = Date.now();
    }
    await store.writeText('gazettes.json', json);
    return true;
  }

  async function load() {
    const txt = await store.readText('gazettes.json');
    if (!txt) return null;
    let data;
    try {
      data = JSON.parse(txt);
    } catch (e) {
      const bak = await store.readText('gazettes.json.bak');
      if (!bak) throw e;
      data = JSON.parse(bak);
    }
    await preloadPhotos(data);
    return data;
  }

  // ---------- Sauvegarde .zip (même format que l'appli PC) ----------
  // Le sélecteur d'enregistrement est ouvert d'abord (il exige un clic récent), puis le fichier est fabriqué
  async function saveBlob(makeBlob, suggestedName, description) {
    if (window.showSaveFilePicker) {
      let handle;
      try {
        handle = await window.showSaveFilePicker({ suggestedName, types: [{ description, accept: { 'application/zip': ['.zip'] } }] });
      } catch (e) {
        if (e.name === 'AbortError') return null;
        throw e;
      }
      const blob = await makeBlob();
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return handle.name;
    }
    const blob = await makeBlob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = suggestedName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return suggestedName + ' (dans Téléchargements)';
  }

  async function buildBackupZip() {
    const zip = new JSZip();
    zip.file('gazettes.json', (await store.readText('gazettes.json')) || '');
    const folder = zip.folder('photos');
    for (const name of await store.listPhotos()) {
      const blob = photoCache.get(name)?.blob || (await store.readPhoto(name));
      if (blob) folder.file(name, blob);
    }
    return zip.generateAsync({ type: 'blob', compression: 'STORE' });
  }
  const backupName = () => `Sauvegarde gazette ${new Date().toISOString().slice(0, 10)}.zip`;

  // Dossier des sauvegardes complètes : choisi une fois dans les Réglages, propre à cet appareil
  async function backupDir() {
    const h = await kvGet('backupDirHandle');
    return h || null;
  }
  async function chooseBackupDir() {
    if (!folderSupported) throw new Error('Ce navigateur ne permet pas de choisir un dossier.');
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'gazette-sauvegardes', mode: 'readwrite' });
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
    await kvSet('backupDirHandle', handle);
    return handle.name;
  }
  async function clearBackupDir() { await kvDel('backupDirHandle'); }

  async function uniqueName(dir, name) {
    const exists = async (n) => { try { await dir.getFileHandle(n); return true; } catch { return false; } };
    if (!(await exists(name))) return name;
    const d = new Date();
    const hm = `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
    let n = name.replace(/\.zip$/, ` ${hm}.zip`);
    for (let i = 2; await exists(n); i++) n = name.replace(/\.zip$/, ` ${hm} (${i}).zip`);
    return n;
  }

  // beforeBuild : appelé une fois la destination choisie (le choix exige un clic récent), avant de fabriquer le .zip
  async function backupExport(beforeBuild) {
    const dir = await backupDir();
    if (dir) {
      let perm = await dir.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await dir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
      if (perm === 'granted') {
        if (beforeBuild) await beforeBuild();
        const name = await uniqueName(dir, backupName());
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(await buildBackupZip());
        await w.close();
        return `${dir.name}\\${name}`;
      }
    }
    return saveBlob(async () => { if (beforeBuild) await beforeBuild(); return buildBackupZip(); }, backupName(), 'Sauvegarde de la gazette');
  }

  // Partage (Android : « Enregistrer dans kDrive », e-mail…)
  const canShareFiles = () => {
    try {
      return !!navigator.canShare && navigator.canShare({ files: [new File([''], 'x.zip', { type: 'application/zip' })] });
    } catch {
      return false;
    }
  };
  // En deux temps : le partage exige un clic récent, et la fabrication du fichier peut être longue
  async function prepareShare() {
    return new File([await buildBackupZip()], backupName(), { type: 'application/zip' });
  }
  async function shareFile(file) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return file.name;
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
  }

  async function backupRestore() {
    const [f] = await pickFiles({ accept: '.zip,application/zip' });
    if (!f) return null;
    const zip = await JSZip.loadAsync(f);
    const entry = zip.file('gazettes.json');
    if (!entry) throw new Error("Ce fichier n'est pas une sauvegarde de la gazette.");
    const data = JSON.parse(await entry.async('string'));
    for (const e of Object.values(zip.files)) {
      if (e.name.startsWith('photos/') && !e.dir) {
        const name = e.name.split('/').pop();
        const blob = await e.async('blob');
        await store.writePhoto(name, blob);
        cachePhoto(name, blob);
      }
    }
    return data;
  }

  // ---------- Dossier des données ----------
  async function hasGazettes(dir) {
    try { await dir.getFileHandle('gazettes.json'); return true; } catch { return false; }
  }

  async function copyAll(from, to) {
    for (const f of ['gazettes.json', 'gazettes.json.bak']) {
      const t = await from.readText(f);
      if (t) await to.writeText(f, t);
    }
    const existing = new Set(await to.listPhotos());
    for (const name of await from.listPhotos()) {
      if (existing.has(name)) continue;
      const blob = photoCache.get(name)?.blob || (await from.readPhoto(name));
      if (blob) await to.writePhoto(name, blob);
    }
  }

  // Étape 1 : choisir le dossier. Renvoie null (annulé) ou { handle, name, hasData }
  async function chooseDataDir() {
    if (!folderSupported) throw new Error('Ce navigateur ne permet pas de choisir un dossier. Utilisez Chrome ou Edge.');
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'gazette-donnees', mode: 'readwrite' });
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
    return { handle, name: handle.name, hasData: await hasGazettes(handle) };
  }

  // Étape 2 : l'utiliser. mode 'use' (ouvrir ses gazettes) ou 'copy' (y copier les gazettes actuelles)
  async function useDataDir(handle, mode) {
    const target = folderBackend(handle);
    // Vérifie que l'on peut écrire dans ce dossier
    await target.writeText('.test-ecriture', 'ok');
    await handle.removeEntry('.test-ecriture').catch(() => {});
    const previous = store ? store.label : null;
    if (mode === 'copy' && store) await copyAll(store, target);
    await kvSet('dirHandle', handle);
    await kvSet('mode', 'folder');
    store = target;
    return { path: handle.name, changed: true, previous };
  }

  async function useBrowserStorage() {
    await kvDel('dirHandle');
    await kvSet('mode', 'browser');
    store = browserBackend();
  }

  // ---------- Écran d'ouverture (avant le chargement de la gazette) ----------
  function gate(build) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'modal-box';
      const wrap = document.createElement('div');
      wrap.className = 'modal no-print';
      wrap.append(box);
      document.body.append(wrap);
      build(box, (v) => { wrap.remove(); resolve(v); });
    });
  }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'onclick') e.addEventListener('click', v);
      else e.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }

  async function ready() {
    const mode = await kvGet('mode');
    const handle = await kvGet('dirHandle');
    if (mode === 'folder' && handle) {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') { store = folderBackend(handle); return; }
      // Le navigateur demande de confirmer l'accès au dossier : il faut un clic
      await gate((box, done) => {
        const err = el('p', { class: 'gate-err' });
        box.append(
          el('img', { class: 'welcome-logo', src: 'assets/logo.png', alt: '' }),
          el('h2', null, 'Ouvrir les gazettes'),
          el('p', null, 'Les gazettes sont enregistrées dans le dossier :'),
          el('p', null, el('code', null, handle.name)),
          el('p', { class: 'gate-hint' }, 'Le navigateur va demander l’autorisation d’y accéder. Choisissez « Autoriser à chaque visite » pour ne plus avoir cette question.'),
          err,
          el('div', { class: 'big' },
            el('button', { class: 'primary', onclick: async () => {
              try {
                perm = await handle.requestPermission({ mode: 'readwrite' });
              } catch (e) { err.textContent = e.message; return; }
              if (perm === 'granted') { store = folderBackend(handle); done(); } else err.textContent = 'Accès refusé. Réessayez, ou choisissez un autre dossier.';
            } }, 'Ouvrir le dossier'),
            el('button', { onclick: async () => {
              try {
                const r = await chooseDataDir();
                if (r) { await useDataDir(r.handle, 'use'); done(); }
              } catch (e) { err.textContent = e.message; }
            } }, 'Choisir un autre dossier…')));
      });
      return;
    }
    if (mode === 'browser' || !folderSupported) { store = browserBackend(); return; }
    // Premier lancement : où enregistrer ?
    await gate((box, done) => {
      const err = el('p', { class: 'gate-err' });
      box.append(
        el('img', { class: 'welcome-logo', src: 'assets/logo.png', alt: '' }),
        el('h2', null, 'Où enregistrer les gazettes ?'),
        el('p', null, 'Choisissez de préférence votre dossier kDrive « Gazette Amicale Données » : les gazettes y seront ouvertes et enregistrées automatiquement, et kDrive les sauvegarde. L’appli PC actuelle peut utiliser le même dossier.'),
        err,
        el('div', { class: 'big' },
          el('button', { class: 'primary', onclick: async () => {
            try {
              const r = await chooseDataDir();
              if (r) { await useDataDir(r.handle, 'use'); done(); }
            } catch (e) { err.textContent = e.message; }
          } }, 'Choisir un dossier…', el('small', null, 'Le dossier kDrive, une clé USB, un disque…')),
          el('button', { onclick: async () => { await useBrowserStorage(); done(); } },
            'Garder les gazettes dans ce navigateur', el('small', null, 'Pensez alors à faire des sauvegardes régulières (menu ☰ Plus).'))));
    });
  }

  window.api = {
    ready,
    isWeb: true,
    folderSupported,
    canShareFiles,
    load,
    save,
    photoUrl,
    storageKind: () => store.kind,
    dataDir: async () => store.label,
    chooseDataDir,
    useDataDir,
    useBrowserStorage,
    getKey: async () => localStorage.getItem(KEY_STORAGE) || '',
    setKey: async (k) => { if (k) localStorage.setItem(KEY_STORAGE, k); else localStorage.removeItem(KEY_STORAGE); return true; },
    choosePhotos: async () => {
      const files = await pickFiles({ accept: IMAGE_ACCEPT, multiple: true });
      const out = [];
      for (const f of files) out.push(await storePhoto(f, extOf(f)));
      return out;
    },
    importPhotos: async (files) => {
      const out = [];
      for (const f of files.filter(isImage)) out.push(await storePhoto(f, extOf(f)));
      return out;
    },
    chooseLogo: async () => {
      const [f] = await pickFiles({ accept: IMAGE_ACCEPT });
      return f ? storePhoto(f, extOf(f)) : null;
    },
    // PDF léger : les photos des pages sont remplacées par des copies réduites le temps de l'impression.
    // Renvoie la fonction qui remet les photos d'origine.
    lightenImages: async (root) => {
      const imgs = [...root.querySelectorAll('img')].filter((i) => i.src.startsWith('blob:'));
      const byUrl = new Map([...photoCache.values()].map((c) => [c.url, c.blob]));
      const made = new Map();
      const originals = [];
      for (const img of imgs) {
        const blob = byUrl.get(img.src);
        if (!blob) continue;
        if (!made.has(img.src)) {
          const bm = await loadImage(blob);
          made.set(img.src, bm ? URL.createObjectURL(await toJpeg(bm, 0, LIGHT_MAX, LIGHT_QUALITY)) : img.src);
        }
        originals.push([img, img.src]);
        img.src = made.get(img.src);
      }
      await Promise.all(originals.map(([img]) => img.decode().catch(() => {})));
      return () => {
        for (const [img, src] of originals) img.src = src;
        for (const [orig, url] of made) if (url !== orig) URL.revokeObjectURL(url);
      };
    },
    // PDF : boîte d'impression du navigateur, « Enregistrer au format PDF »
    exportPdf: async (name) => {
      const title = document.title;
      document.title = name.replace(/\.pdf$/i, '');
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.print();
      document.title = title;
      return null;
    },
    ai: async (task, payload, options) => {
      const apiKey = localStorage.getItem(KEY_STORAGE) || '';
      if (!apiKey) throw new Error("Aucune clé API Claude n'est enregistrée. Ouvrez les Réglages pour l'ajouter.");
      const images = [];
      if (options.sendPhotos) {
        for (const f of (payload.photos || []).slice(0, 4)) {
          const b = await photoForAi(f);
          if (b) images.push(b);
        }
      }
      return window.GazetteAI.run(task, { ...payload, images }, { apiKey, model: options.model });
    },
    backupExport,
    backupDirName: async () => (await backupDir())?.name || '',
    chooseBackupDir,
    clearBackupDir,
    prepareShare,
    shareFile,
    backupRestore,
  };
})();
