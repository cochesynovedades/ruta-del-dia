/* Ruta del día — app de reparto (todo se guarda en el móvil) */
{
const VER = '13-12 11:26';   // la cambia publicar.sh
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'rutaDia.v1', GKEY = 'rutaDia.geo.v1';

/* ---------- estado ---------- */
const blank = () => ({ base:{text:'',lat:null,lon:null}, back:false, city:'', maps:'g', auto:true, tramo:10, stops:[], route:[] });
let S, GEO;
try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY)) || {}); } catch { S = blank(); }
try { GEO = JSON.parse(localStorage.getItem(GKEY)) || {}; } catch { GEO = {}; }
/* ---------- guardado a prueba de cierres ----------
   1) localStorage en cada cambio (rápido, síncrono)
   2) copia en IndexedDB (segunda copia, por si la primera falla o se llena)
   3) si la memoria se llena, se recorta la caché del mapa, nunca la jornada */
const idb = (() => {
  let p;
  const open = () => p || (p = new Promise((ok, ko) => {
    const r = indexedDB.open('rutaDia', 2);
    r.onupgradeneeded = () => { for (const n of ['jobs', 'snap', 'thumbs']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => ko(r.error); r.onblocked = () => ko(new Error('bloqueada'));
    setTimeout(() => ko(new Error('tiempo')), 4000);
  }));
  const tx = (store, mode, fn) => open().catch(e => { p = null; throw e; }).then(db => new Promise((ok, ko) => {
    setTimeout(() => ko(new Error('tiempo')), 4000);
    const t = db.transaction(store, mode), s = t.objectStore(store), r = fn(s);
    t.oncomplete = () => ok(r && r.result); t.onerror = () => ko(t.error);
  }));
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)),
    put: (st, k, v) => tx(st, 'readwrite', s => s.put(v, k)),
    del: (st, k) => tx(st, 'readwrite', s => s.delete(k)),
    all: st => tx(st, 'readonly', s => s.getAll()),
    keys: st => tx(st, 'readonly', s => s.getAllKeys()),
  };
})();
let snapT = null;
function save(){
  const data = JSON.stringify(S);
  try { localStorage.setItem(KEY, data); }
  catch {
    GEO = {};                                    // memoria llena: fuera la caché del mapa
    try { localStorage.removeItem(GKEY); localStorage.setItem(KEY, data); }
    catch { S.review.forEach(r => r.thumb = ''); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} }
  }
  try { localStorage.setItem(GKEY, JSON.stringify(GEO)); } catch { GEO = {}; }
  clearTimeout(snapT); snapT = setTimeout(() => idb.put('snap', 'cur', { t: Date.now(), S: JSON.parse(data) }).catch(() => {}), 400);
}
/* copia de la jornada antes de algo que la cambia mucho (borrar, importar, reoptimizar) */
const keepPrev = () => idb.put('snap', 'prev', { t: Date.now(), S: JSON.parse(JSON.stringify(S)) }).catch(() => {});
try { navigator.storage?.persist?.(); } catch {}   // pide al navegador que no borre los datos
addEventListener('pagehide', () => save());
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const byId = id => S.stops.find(s => s.id === id);
const ordered = () => { syncRoute(); return S.route.map(byId).filter(Boolean); };
function syncRoute(){
  const ids = new Set(S.stops.map(s => s.id));
  S.route = S.route.filter(id => ids.has(id));
  for (const s of S.stops) if (!S.route.includes(s.id)) S.route.push(s.id);
}

/* ---------- navegación ---------- */
function show(v){
  $$('section').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'go') mapFitted = false;
  render(); scrollTo(0, 0);
}
$$('nav button').forEach(b => b.onclick = () => show(b.dataset.v));

/* ---------- diálogo propio ---------- */
let mCb = null;
function ask(txt, cb){ $('#mTxt').textContent = txt; mCb = cb; $('#modal').classList.add('on'); }
$('#mYes').onclick = () => { $('#modal').classList.remove('on'); mCb && mCb(); };
$('#mCancel').onclick = () => $('#modal').classList.remove('on');
function toast(t, ms = 3000){ $('#hdr').textContent = t; clearTimeout(toast.t); toast.t = setTimeout(() => $('#hdr').textContent = counts(), ms); }
function counts(){ const n = S.stops.length, p = S.stops.filter(s => s.prio).length; return n ? `${n} paradas · ${p} prioritarias` : ''; }

/* ---------- toggles prioridad ---------- */
function tog(sel){
  const el = $(sel);
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; el.querySelectorAll('button').forEach(x => x.classList.toggle('act', x === b)); };
  return { get: () => el.querySelector('.act')?.dataset.v === '1', set: v => el.querySelectorAll('button').forEach(x => x.classList.toggle('act', (x.dataset.v === '1') === !!v)) };
}
const mPrio = tog('#mPrio');

/* ---------- añadir ---------- */
function addStop(o){
  const s = { id: uid(), addr: (o.addr||'').trim(), cp: (o.cp||'').trim(), city: (o.city||S.city||'').trim(), extra: (o.extra||'').trim(),
    bultos: Math.max(1, +o.bultos || 1), prio: !!o.prio, doubt: !!o.doubt, checked: !!o.checked, locked: false, status: 'pend', lat: null, lon: null, geo: 'pending', loaded: false };
  if (!s.addr) return null;
  if (o.thumb) idb.put('thumbs', s.id, o.thumb).catch(() => {});
  S.stops.push(s); S.route.push(s.id); save(); render();
  geoErr = false; setTimeout(geocodeAll, 0);   // se sitúa en el mapa mientras sigues añadiendo
  return s;
}
$('#mCity').value = S.city;
$('#mAdd').onclick = () => {
  const s = addStop({ addr: $('#mAddr').value, cp: $('#mCp').value, city: $('#mCity').value, extra: $('#mExtra').value, bultos: $('#mBul').value, prio: mPrio.get() });
  if (!s) { toast('Falta la calle'); return; }
  ['#mAddr','#mCp','#mExtra'].forEach(x => $(x).value = ''); $('#mBul').value = 1; mPrio.set(false); $('#mAddr').focus();
  toast('Parada añadida');
};

/* ---------- lectura de etiquetas ---------- */
const CP_RE = /\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/;
const STREET_RE = /\b(c\/|c\.|calle|carrer|cr\.|avda|av\.|avd|avinguda|avenida|pg\.?|passeig|paseo|pl\.|plaza|pla[cç]a|ctra|carretera|cam[ií]|camino|ronda|rambla|travessera|traves[ií]a|via|v[ií]a|urb\.?|urbanizaci[oó]n|pol[ií]gono|pol\.|pasaje|passatge|glorieta|cuesta|baixada|bajada)\b/i;
const FLOOR_RE = /(\d+\s?[ºª°o]|piso|planta|pta\.?|puerta|porta|bajo|baixos|bjs|[aà]tic|[aá]tico|esc\.?|escalera|escala|entlo|entresuelo|local|izq|dcha|1a|2a)/i;
const DEST_RE = /(destinatari|^\s*para\b|^\s*a:|dest\.|ship\s*to|deliver\s*to|entregar\s*a|recipient|consignee|lliurar)/i;
const SEND_RE = /(remit|^\s*de:|origen|from|sender|exped|shipper|return\s*address|devoluci)/i;

function parseLabel(text){
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const warn = [];
  let block = lines, di = lines.findIndex(l => DEST_RE.test(l)), si = lines.findIndex(l => SEND_RE.test(l));
  if (di >= 0) {
    let end = lines.length;
    if (si > di) end = si;
    block = lines.slice(di, Math.min(end, di + 8));
    block[0] = block[0].replace(DEST_RE, '').replace(/^[\s:.-]+/, '');
  } else if (si >= 0) {
    const sEnd = Math.min(lines.length, si + 5);
    block = lines.slice(0, si).concat(lines.slice(sEnd));
    warn.push('No veo "Destinatario": he quitado el bloque del remitente. Compruébalo.');
  } else {
    warn.push('No distingo remitente y destinatario. Comprueba que NO sea la dirección del remitente.');
  }
  const cps = lines.map(l => l.match(CP_RE)?.[0]).filter(Boolean);
  let cpLine = block.find(l => CP_RE.test(l)) || '';
  const cp = cpLine.match(CP_RE)?.[0] || '';
  const city = cpLine ? cpLine.replace(/\(.*?\)/g, '').replace(CP_RE, '').replace(/[-,()]/g, ' ').replace(/\b(spain|españa|espanya)\b/ig, '').trim() : '';
  let street = block.find(l => STREET_RE.test(l) && l !== cpLine) || block.find(l => /\d/.test(l) && !CP_RE.test(l) && l.length > 6) || '';
  let extra = block.filter(l => l !== street && l !== cpLine && FLOOR_RE.test(l) && !STREET_RE.test(l)).join(' · ');
  const m = street.match(/^(.*?\d+[a-z]?\b)\s*[,\s]\s*(.+)$/i);
  if (m && (FLOOR_RE.test(m[2]) || /^\d/.test(m[2]) || /,/.test(street))) { street = m[1]; extra = [m[2], extra].filter(Boolean).join(' · '); }
  // el lector confunde º con 9/o/°: «39 2» → «3º 2ª»
  extra = extra.replace(/^(\d)\s?[9o°%º]\s*(\d)\s*[aª4]?$/i, '$1º $2ª').replace(/\b(\d)[o°]\b/g, '$1º').replace(/\b(\d)\s?[a](\b|$)/g, '$1ª');
  if (!cp) warn.push('No encuentro el código postal.');
  if (!street) warn.push('No encuentro la calle.');
  else if (!/\d/.test(street)) warn.push('La calle no tiene número.');
  if (di < 0 && new Set(cps).size > 1) warn.push('Hay varios códigos postales en la etiqueta: puede que haya cogido el del remitente.');
  return { addr: street, cp, city, extra, warn };
}

/* ---------- prioridad automática y paradas repetidas ---------- */
const PRIO_RE = /(amazon|inditex|zara|bershka|pull\s*&?\s*bear|stradivarius|massimo\s*dutti|oysho|lefties|adidas|urgente|urgent|premium|prioritari|express|exprés|24\s?h|paq\s?24|paq\s?premium|paq\s?today|entrega\s+garantizada|garantizad)/i;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(c\/|calle|carrer|c\.|cl\.?)\s*/g, '').replace(/\b(de|del|la|el|les|los|d')\b/g, '').replace(/[^a-z0-9]/g, '');
const keyOf = o => norm(o.addr) + '|' + (o.cp || '') + '|' + norm(o.extra);
function addOrMerge(o, mode){
  const k = keyOf(o), ex = S.stops.find(s => keyOf(s) === k);
  const consecutive = mode === 'auto' && addOrMerge.last === k && Date.now() - addOrMerge.t < 15000;
  if (mode === 'auto') { addOrMerge.last = k; addOrMerge.t = Date.now(); }
  if (ex) {
    // misma dirección = mismo cliente con varios paquetes → +1 bulto.
    // En automático, si es la misma etiqueta que acaba de leer (seguida), es el mismo paquete visto dos veces.
    if (consecutive) return { st: 'skip', s: ex };
    ex.bultos++; if (o.prio) ex.prio = true; save(); render();
    return { st: 'merge', s: ex };
  }
  const s = addStop(o); return s ? { st: 'new', s } : null;
}

/* ---------- revisión (solo lo dudoso) ---------- */
if (!Array.isArray(S.review)) S.review = [];
function toReview(p, raw, thumb, prio, lowConf){
  const w = [...p.warn]; if (lowConf) w.push('Lectura poco clara: mira la foto y revisa número, portal y piso.');
  S.review.push({ id: uid(), addr: p.addr, cp: p.cp, city: p.city || S.city, extra: p.extra, prio, warn: w, thumb, raw });
  save(); renderReview();
}
function renderReview(){
  const R = S.review;
  $('#reviewBox').innerHTML = R.length ? `<h3>⚠ Por revisar (${R.length})</h3>` + R.map(r => `
    <div class="rv" data-id="${r.id}">
      ${r.thumb ? `<img src="${r.thumb}" alt="Foto de la etiqueta (tocar para ampliar)" data-zoom="1" style="cursor:zoom-in">` : '<div></div>'}
      <div>
        ${r.warn.map(x => `<div class="w">${esc(x)}</div>`).join('')}
        <input data-f="addr" value="${esc(r.addr)}" placeholder="Calle y número" class="${!r.addr || !/\d/.test(r.addr) ? 'dz-in' : ''}">
        <div class="row"><input data-f="cp" value="${esc(r.cp)}" placeholder="CP" inputmode="numeric" class="${r.cp ? '' : 'dz-in'}"><input data-f="city" value="${esc(r.city)}" placeholder="Población"></div>
        <input data-f="extra" value="${esc(r.extra)}" placeholder="Piso / puerta">
        <div class="row">
          <button class="s ${r.prio ? 'r' : ''}" data-a="prio">${r.prio ? 'PRIORITARIO' : 'No prioritario'}</button>
          <button class="s g" data-a="ok">Añadir</button><button class="s" data-a="no">✕</button>
        </div>
      </div>
    </div>`).join('') : '';
}
$('#reviewBox').onclick = e => {
  if (e.target.dataset.zoom) { viewPhoto(e.target.src); return; }
  const b = e.target.closest('button'); if (!b) return;
  const card = b.closest('.rv'), r = S.review.find(x => x.id === card.dataset.id); if (!r) return;
  card.querySelectorAll('input').forEach(i => r[i.dataset.f] = i.value.trim());
  if (b.dataset.a === 'prio') r.prio = !r.prio;
  if (b.dataset.a === 'ok') { if (!r.addr) return toast('Falta la calle'); const res = addOrMerge({ ...r, doubt: false }, 'tap'); S.review = S.review.filter(x => x !== r); toast(res?.st === 'merge' ? 'Misma dirección: +1 bulto' : 'Parada añadida'); }
  if (b.dataset.a === 'no') S.review = S.review.filter(x => x !== r);
  save(); renderReview();
};

$('#pLabel').onclick = () => { const t = $('#paste').value; if (!t.trim()) return; const p = OCR.parse(t, { area: area() }); toReview(p, t, '', OCR.PRIO_RE.test(t), false); toast('Revísala abajo y pulsa Añadir'); $('#paste').value = ''; };
$('#pLines').onclick = () => {
  let n = 0;
  for (const l of $('#paste').value.split(/\r?\n/)) {
    const t = l.trim(); if (!t) continue;
    const cp = t.match(CP_RE)?.[0] || '';
    const prio = t.startsWith('!') || PRIO_RE.test(t);
    if (addOrMerge({ addr: t.replace(/^!\s*/, '').replace(cp, '').replace(/[,\s]+$/, ''), cp, prio, doubt: !cp }, 'tap')) n++;
  }
  $('#paste').value = ''; toast(n + ' paradas añadidas');
};

/* ---------- lector (Tesseract.js, dentro del móvil; se descarga la primera vez) ---------- */
let sched = null, schedP = null, nWorkers = 1, busy = 0, jobs = [];
const stats = { added: 0, review: 0, skip: 0 };
function loadScript(src){ return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); }); }
function getSched(){
  return schedP || (schedP = (async () => {
    status('Preparando el lector (solo la primera vez, unos 10 MB)…');
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    sched = Tesseract.createScheduler();
    nWorkers = (navigator.hardwareConcurrency || 2) >= 6 ? 2 : 1;
    for (let i = 0; i < nWorkers; i++) sched.addWorker(await Tesseract.createWorker('spa', 1));
    return sched;
  })().catch(e => { schedP = null; throw e; }));
}
function status(t){ $('#ocrStatus').textContent = t; }
function scanInfo(){
  try { confirmLeft(); } catch {}
  const pend = jobs.length + busy;
  const t = `${S.stops.length} paradas · ${S.review.length} por revisar` + (pend ? ` · leyendo ${pend}…` : '');
  $('#scanCnt').textContent = t; $('#camCnt').textContent = `${stats.added} añadidas · ${S.review.length} a revisar` + (pend ? ` · leyendo ${pend}` : '');
}
/* contraste y escala de grises; agranda el texto pequeño */
function rawCrop(src, sx, sy, sw, sh){
  const sc = Math.min(1, 3200 / Math.max(sw, sh)), c = document.createElement('canvas');
  c.width = Math.round(sw * sc); c.height = Math.round(sh * sc);
  c.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return { c, thumb: thumbOf(c) };
}
function enhance(src, sx, sy, sw, sh){
  const target = 1800, sc = Math.max(1, Math.min(3, target / sw));
  const c = document.createElement('canvas'); c.width = Math.round(sw * sc); c.height = Math.round(sh * sc);
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
  x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const thumb = thumbOf(c);
  const d = x.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) { let g = 0.299*a[i] + 0.587*a[i+1] + 0.114*a[i+2]; g = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128)); a[i] = a[i+1] = a[i+2] = g; }
  x.putImageData(d, 0, 0);
  return { c, thumb };
}
function thumbOf(c){ const w = 420, t = document.createElement('canvas'); t.width = w; t.height = Math.round(c.height * w / c.width); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.6); }

/* cada foto se guarda en el móvil hasta que se ha leído: si la app se cierra, se sigue al volver */
function enqueue(job){
  job.id = job.id || uid();
  job.saved = job.saved || new Promise(ok => job.c.toBlob(b => idb.put('jobs', job.id, { id: job.id, b, thumb: job.thumb, prio: job.prio, mode: job.mode, t: Date.now() }).then(ok, ok), 'image/jpeg', 0.9));
  jobs.push(job); scanInfo(); pump();
}
async function resumeJobs(){
  let saved = []; try { saved = await idb.all('jobs'); } catch { return 0; }
  saved.sort((a, b) => a.t - b.t);
  for (const s of saved) {
    try {
      const bmp = await createImageBitmap(s.b), c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
      enqueue({ id: s.id, c, thumb: s.thumb, prio: s.prio, mode: s.mode, saved: Promise.resolve() });
    } catch { idb.del('jobs', s.id).catch(() => {}); }
  }
  return saved.length;
}
async function pump(){
  try { await getSched(); } catch { status('No he podido cargar el lector. ¿Hay conexión? La primera vez necesita internet.'); return; }
  while (busy < nWorkers && jobs.length) {
    const j = jobs.shift(); busy++; scanInfo();
    OCR.read(sched, j.c, { area: area(), fast: j.mode === 'auto' }).then(r => decide(r, j))
      .catch(() => {}).finally(async () => { await Promise.race([j.saved, sleep(3000)]); idb.del('jobs', j.id).catch(() => {}); busy--; scanInfo(); if (!jobs.length && !busy) status(''); pump(); });
  }
  if (jobs.length || busy) status(`Leyendo etiquetas… quedan ${jobs.length + busy}`);
}
/* zona de reparto: los 2 primeros dígitos del CP de la base (o de los CP de mi zona) */
function area(){
  const z = (S.zone || '').match(/\d{5}/g); if (z) return z[0].slice(0, 2);
  const m = (S.base.text || '').match(/\b\d{5}\b/); return m ? m[0].slice(0, 2) : (S.stops[0]?.cp || '').slice(0, 2);
}
function labelThumb(c, rc){
  if (!rc) return null; const w = Math.min(1400, rc.w), t = document.createElement('canvas'); t.width = w; t.height = Math.round(rc.h * w / rc.w);
  t.getContext('2d').drawImage(c, rc.x, rc.y, rc.w, rc.h, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.75);
}
const numsOf = a => (String(a || '').match(/\d+/g) || []).join('-');
const nearSame = (x, y) => numsOf(x.addr) === numsOf(y.addr) && (!x.cp || !y.cp || x.cp === y.cp) && (norm(x.addr) === norm(y.addr) || levD(norm(x.addr), norm(y.addr)) <= Math.max(3, Math.round(norm(x.addr).length * 0.35)));
function decideList(r, j, thumb){
  // pueblo: el más repetido en el listado (arregla «Sant Cugat alles», «Nopinxitado»…)
  const cc = {}; for (const x of r.list) if (x.cp && x.city) cc[x.city] = (cc[x.city] || 0) + 1;
  const lc = Object.entries(cc).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (lc) for (const x of r.list) if (!x.city || x.city !== lc) x.city = lc;
  // listado: entra sola cada fila que sale igual en las dos lecturas y está completa; el resto, a revisar.
  // Si la misma lista se vuelve a leer (vídeo), lo que ya está no se repite.
  let add = 0, rev = 0, dup = 0; const here = new Set();
  for (const x of r.list) {
    const k = keyOf(x), inStops = S.stops.some(s => keyOf(s) === k || nearSame(x, s)), inRev = S.review.some(y => nearSame(x, y));
    if (x.confirmed && x.good) {
      if (inStops && !here.has(k)) { dup++; continue; }
      addOrMerge({ addr: x.addr, cp: x.cp, city: x.city || S.city, extra: x.extra, prio: x.prio || j.prio, thumb }, 'list'); here.add(k); add++; stats.added++;
    } else {
      if (inStops || inRev) { dup++; continue; }
      toReview({ addr: x.addr, cp: x.cp, city: x.city, extra: x.extra, warn: x.warn }, r.text || '', thumb, x.prio || j.prio, false); rev++;
    }
  }
  if (!add && !rev) return feedback('skip', 'Listado ya leído (' + dup + ' direcciones)');
  feedback(rev ? 'rv' : 'ok', `📋 Listado: ${add} añadidas${rev ? ` · ⚠ ${rev} a revisar` : ''}${dup ? ` · ${dup} ya estaban` : ''}`);
}
function decide(r, j){
  const p = r.p, text = r.text || '', thumb = labelThumb(j.c, r.rect) || j.thumb, mode = j.mode;
  if (r.list) return decideList(r, j, thumb);
  const isPrio = j.prio || OCR.PRIO_RE.test(text);
  if (mode === 'auto' && !(p.addr && p.cp)) { stats.skip++; return feedback('skip', 'Nada claro en esa imagen'); }
  if (mode === 'tap' && S.confirm !== false && stream) return confirmShow({ p, isPrio, thumb, raw: text, ok: p.good && r.confirmed, warn: [...p.warn, ...(r.conf < 62 ? ['Lectura poco clara: mira la foto.'] : [])] });
  if (p.good && r.confirmed) {   // dos lecturas iguales y sin avisos
    const res = addOrMerge({ addr: p.addr, cp: p.cp, city: p.city, extra: p.extra, prio: isPrio, thumb }, mode);
    if (res?.st === 'skip') return feedback('skip', 'Ya estaba: ' + p.addr);
    stats.added++;
    return feedback('ok', (res?.st === 'merge' ? '+1 bulto · ' : '✔ ') + p.addr + (isPrio ? ' · PRIORITARIO' : ''));
  }
  if (mode === 'auto' && S.review.some(x => x.cp === p.cp && norm(x.addr) === norm(p.addr))) return feedback('skip', 'Ya está para revisar');
  toReview(p, text, thumb, isPrio, r.conf < 62);
  feedback('rv', '⚠ A revisar: ' + (p.addr || 'sin calle'));
}
/* ---------- revisar cada foto antes de seguir ----------
   Lo leído se guarda también en «Por revisar» hasta que pulsas Siguiente o Descartar: si la app se cierra, no se pierde. */
const CQ = []; let cCur = null, cPrio = false;
function confirmShow(it){
  it.rid = uid();
  S.review.push({ id: it.rid, addr: it.p.addr, cp: it.p.cp, city: it.p.city || S.city, extra: it.p.extra, prio: it.isPrio, warn: it.warn, thumb: it.thumb, raw: it.raw });
  save(); renderReview();
  CQ.push(it); feedback(it.ok ? 'ok' : 'rv', (it.ok ? '✔ ' : '⚠ ') + (it.p.addr || 'sin calle') + ' · revísala');
  if (!cCur) confirmNext();
}
function paintPrio(){ $('#cPrio').classList.toggle('act', cPrio); $('#cPrio').textContent = cPrio ? 'PRIORITARIO' : 'No prioritario'; }
function confirmNext(){
  cCur = CQ.shift() || null;
  if (!cCur) { $('#conf').hidden = true; return; }
  const p = cCur.p;
  $('#cImg').hidden = !cCur.thumb; if (cCur.thumb) $('#cImg').src = cCur.thumb;
  $('#cHead').className = cCur.ok ? 'ok' : 'rv';
  $('#cHead').textContent = cCur.ok ? '✔ Leída bien. Compárala con la foto.' : '⚠ ' + (cCur.warn.join(' ') || 'Revisa los datos con la foto.');
  $('#cAddr').value = p.addr || ''; $('#cCp').value = p.cp || ''; $('#cCity').value = p.city || S.city || ''; $('#cExtra').value = p.extra || '';
  cPrio = !!cCur.isPrio; paintPrio(); confirmLeft();
  $('#conf').hidden = false;
}
function confirmLeft(){ if (!cCur) return; const n = CQ.length, l = jobs.length + busy; $('#cLeft').textContent = n ? `+${n} más esperando` : l ? 'Leyendo la siguiente…' : ''; }
function confirmDone(){ S.review = S.review.filter(x => x.id !== cCur.rid); save(); renderReview(); confirmNext(); }
$('#cPrio').onclick = () => { cPrio = !cPrio; paintPrio(); };
$('#cImg').onclick = () => viewPhoto($('#cImg').src);
$('#cNo').onclick = () => { if (cCur) { feedback('skip', 'Descartada: repite la foto'); confirmDone(); } };
$('#cOk').onclick = () => {
  if (!cCur) return;
  const addr = $('#cAddr').value.trim(), cp = $('#cCp').value.trim();
  if (!addr) return toast('Falta la calle y el número');
  if (!/^\d{5}$/.test(cp)) return toast('El CP tiene que tener 5 cifras');
  const res = addOrMerge({ addr, cp, city: $('#cCity').value.trim(), extra: $('#cExtra').value.trim(), prio: cPrio, thumb: cCur.thumb }, 'tap');
  stats.added++; beep(880);
  feedback('ok', (res?.st === 'merge' ? '+1 bulto · ' : '✔ ') + addr);
  confirmDone();
};
function feedback(kind, txt){
  const el = $('#camLast'); el.className = kind;
  if (kind !== 'skip' || !camAuto) { feedback.h = [txt, ...(feedback.h || [])].slice(0, 3); }
  el.innerHTML = (kind === 'skip' && camAuto ? `<div>${esc(txt)}</div>` : '') + (feedback.h || []).map((t, i) => `<div style="opacity:${1 - i * .3}">${esc(t)}</div>`).join('');
  status(txt); scanInfo();
  if (kind === 'ok') beep(880); if (kind === 'rv') beep(440);
}
let actx = null;
function beep(f){
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = f; g.gain.value = 0.08; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.12); } catch {}
  try { navigator.vibrate && navigator.vibrate(f > 600 ? 40 : [60, 60, 60]); } catch {}
}

/* ---------- cámara continua ---------- */
let stream = null, camPrio = false, camAuto = false, autoT = null;
const V = $('#camV');
async function camOpen(auto){
  camAuto = !!auto;
  getSched().catch(() => {});                                  // se va preparando el lector
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch { toast('No puedo abrir la cámara: usa «Fotos o vídeo de la galería»'); $('#photo').click(); return; }
  V.srcObject = stream; $('#cam').hidden = false; document.body.style.overflow = 'hidden';
  const tr = stream.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {};
  if (cap.focusMode?.includes('continuous')) tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  $('#camTorch').hidden = !cap.torch;
  stats.added = 0; scanInfo(); setAuto(camAuto);
}
function camClose(){
  setAuto(false, true);
  CQ.length = 0; cCur = null; $('#conf').hidden = true;   // lo que quedaba sin revisar sigue en «Por revisar»
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  $('#cam').hidden = true; document.body.style.overflow = ''; render();
}
/* recorte de lo que se ve dentro del recuadro, en píxeles del vídeo */
function guideRect(){
  const vw = V.clientWidth, vh = V.clientHeight, W = V.videoWidth, H = V.videoHeight;
  const sc = Math.max(vw / W, vh / H), ox = (W * sc - vw) / 2, oy = (H * sc - vh) / 2;
  const g = $('#guide').getBoundingClientRect(), v = V.getBoundingClientRect();
  return { x: (g.left - v.left + ox) / sc, y: (g.top - v.top + oy) / sc, w: g.width / sc, h: g.height / sc };
}
/* nitidez de un fotograma (bordes de las letras): cuanto más alto, más enfocado y menos movido */
function focusScore(src, r){
  const c = focusScore.c || (focusScore.c = document.createElement('canvas')), w = 360, h = Math.max(1, Math.round(w * r.h / r.w));
  c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data; let s = 0, n = 0;
  for (let y = 1; y < h - 1; y += 2) for (let i = y * w + 1; i < y * w + w - 1; i += 2) {
    const g = k => d[4*k] * .3 + d[4*k+1] * .59 + d[4*k+2] * .11;
    const l = 4 * g(i) - g(i-1) - g(i+1) - g(i-w) - g(i+w); s += l * l; n++;
  }
  return s / n;
}
let grabbing = false;
async function grab(mode){
  if (!V.videoWidth || grabbing) return;
  grabbing = true; const f = $('#flash'); f.style.opacity = .35;
  const r = guideRect(); let best = null, bestS = -1; const t0 = performance.now();
  while (performance.now() - t0 < 650) {
    const sc = focusScore(V, r);
    if (sc > bestS) { bestS = sc; best = rawCrop(V, r.x, r.y, r.w, r.h); }
    await new Promise(res => setTimeout(res, 60));
  }
  f.style.opacity = 0; grabbing = false;
  enqueue({ c: best.c, thumb: best.thumb, prio: camPrio, mode });
}
$('#camOpen').onclick = () => camOpen(false);
$('#vidOpen').onclick = () => camOpen(true);
$('#camClose').onclick = camClose;
$('#shot').onclick = () => grab('tap');
$('#camPrio').onclick = () => { camPrio = !camPrio; $('#camPrio').classList.toggle('act', camPrio); $('#camPrio').textContent = camPrio ? 'PRIORITARIO' : 'No prioritario'; };
$('#camTorch').onclick = () => { const tr = stream?.getVideoTracks()[0]; if (!tr) return; tr._t = !tr._t; tr.applyConstraints({ advanced: [{ torch: tr._t }] }).catch(() => {}); };
$('#camMode').onclick = () => setAuto(!camAuto);

/* modo automático: captura sola cuando la imagen está quieta, nítida y es un paquete nuevo */
function small(src, sx, sy, sw, sh){
  const c = small.c || (small.c = document.createElement('canvas')); c.width = 96; c.height = 54;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, sx, sy, sw, sh, 0, 0, 96, 54);
  const a = x.getImageData(0, 0, 96, 54).data, g = new Float32Array(96 * 54);
  for (let i = 0; i < g.length; i++) g[i] = 0.299*a[i*4] + 0.587*a[i*4+1] + 0.114*a[i*4+2];
  return g;
}
const diff = (a, b) => { if (!a || !b) return 255; let s = 0; for (let i = 0; i < a.length; i += 2) s += Math.abs(a[i] - b[i]); return s / (a.length / 2); };
function sharp(g){ let s = 0, n = 0; for (let y = 1; y < 53; y++) for (let x = 1; x < 95; x++) { const i = y*96 + x, l = 4*g[i] - g[i-1] - g[i+1] - g[i-96] - g[i+96]; s += l*l; n++; } return s / n; }
function autoLoop(src, rect, st){
  // dispara cuando: ha habido movimiento desde la última captura (paquete nuevo),
  // y ahora la imagen está quieta y nítida. Si te quedas quieta en la misma etiqueta, no repite.
  const g = small(src, rect.x, rect.y, rect.w, rect.h);
  const motion = diff(g, st.prev), crisp = sharp(g) > 60;
  if (st.last === undefined) st.armed = true;
  if (motion > 12 || diff(g, st.last) > 25) st.armed = true;
  st.stable = motion < 6 ? st.stable + 1 : 0; st.prev = g;
  st.ready = st.armed && crisp;
  if (st.armed && st.stable >= 2 && crisp) { st.last = g; st.armed = false; return true; }
  return false;
}
function setAuto(on, silent){
  camAuto = on; clearInterval(autoT);
  $('#cam').classList.toggle('auto', on);
  $('#guide span').textContent = on ? '● VÍDEO · para 1 segundo con la etiqueta aquí' : 'Destinatario aquí · móvil a 25-30 cm'; $('#camMode').classList.toggle('act', on);
  $('#camMode').textContent = on ? '● Automático (sin tocar)' : 'Pasar a automático';
  if (on) {
    const st = { stable: 0 };
    autoT = setInterval(() => {
      if (!V.videoWidth) return;
      const hit = autoLoop(V, guideRect(), st), G = $('#guide');
      G.classList.toggle('ready', !!st.ready && !hit);
      if (hit) grab('auto');
    }, 350);
    if (!silent) feedback('skip', 'Automático: pasa los paquetes despacio, uno a uno, y para 1 segundo en cada etiqueta');
  }
}

/* ---------- fotos y vídeos de la galería ---------- */
function loadImg(file){ return new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); }); }
async function fromVideo(file){
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = URL.createObjectURL(file);
  await new Promise((ok, ko) => { v.onloadedmetadata = ok; v.onerror = ko; });
  const st = { stable: 2 }, W = v.videoWidth, H = v.videoHeight, rect = { x: 0, y: 0, w: W, h: H };
  let found = 0;
  for (let t = 0.2; t < v.duration; t += 0.5) {
    v.currentTime = t; await new Promise(ok => v.onseeked = ok);
    status(`Revisando el vídeo… ${Math.round(t / v.duration * 100)}%`);
    st.stable = 2;   // en el vídeo no esperamos quietud: se busca nitidez y escena nueva
    if (autoLoop(v, rect, st)) { const { c, thumb } = rawCrop(v, 0, 0, W, H); enqueue({ c, thumb, prio: false, mode: 'auto' }); found++; }
  }
  URL.revokeObjectURL(v.src); status(`Vídeo revisado: ${found} imágenes a leer`);
}
$('#photoNative').onchange = e => $('#photo').onchange(e);
$('#photo').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) {
    try {
      if (f.type.startsWith('video')) await fromVideo(f);
      else { const i = await loadImg(f); const { c, thumb } = rawCrop(i, 0, 0, i.width, i.height); URL.revokeObjectURL(i.src); enqueue({ c, thumb, prio: false, mode: 'tap' }); }
    } catch { status('No he podido abrir ' + f.name); }
  }
};

/* ---------- geocodificación (OpenStreetMap, solo la dirección) ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function geocode(q){
  const k = q.toLowerCase();
  if (GEO[k]) return GEO[k];
  const u = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=es&addressdetails=1&q=' + encodeURIComponent(q);
  const r = await fetch(u, { headers: { 'Accept-Language': 'es' } });
  if (!r.ok) throw new Error('geo ' + r.status);
  const j = await r.json(); await sleep(1100);
  const ad = j[0]?.address || {}, res = j[0] ? { lat: +j[0].lat, lon: +j[0].lon, exact: !!ad.house_number, road: ad.road || ad.pedestrian || ad.footway || '', pc: ad.postcode || '', town: ad.city || ad.town || ad.village || ad.municipality || '' } : { fail: true };
  GEO[k] = res; return res;
}
const qOf = s => [s.addr, s.cp, s.city].filter(Boolean).join(', ');
function levD(a, b){ const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1)); return d[a.length][b.length]; }
/* pueblo más repetido entre las paradas (para cuando el lector lo corta: «Sant Cugat alles») */
function commonCity(){
  const c = {}; for (const x of S.stops) if (x.city && x.cp && x.geo !== 'fail') c[x.city] = (c[x.city] || 0) + 1;
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return best ? best[0] : (S.city || '');
}
/* letras que el lector suele confundir: rn↔m, cl↔d, li↔h, ii↔u, vv↔w, l↔i, 0↔o */
const SWAPS = [['mn', 'rn'], ['m', 'r'], ['m', 'rn'], ['rn', 'm'], ['d', 'cl'], ['cl', 'd'], ['h', 'li'], ['u', 'ii'], ['w', 'vv'], ['i', 'l'], ['l', 'i'], ['nn', 'm'], ['m', 'nn']];
function variants(name){
  const out = new Set();
  for (const [a, b] of SWAPS) { let i = -1; while ((i = name.indexOf(a, i + 1)) >= 0) out.add(name.slice(0, i) + b + name.slice(i + a.length)); }
  return [...out].slice(0, 6);
}
/* ---------- CartoCiudad: callejero oficial de España (IGN), con número de portal ----------
   Tolera erratas, pero a veces propone OTRA calle: solo se acepta sola si coinciden nombre, número y CP. */
const TYPE_RE = /^(c\/|cl\.?|calle|carrer|avinguda|avenida|avda\.?|av\.|passeig|paseo|pg\.?|plaza|pla[cç]a|pl\.|rambla|ronda|cam[ií]|camino|carretera|ctra\.?|travessera|traves[ií]a|passatge|pasaje|via|v[ií]a)\s+/i;
const plainName = t => String(t || '').split(',')[0].replace(/\s*\d.*$/, '').replace(TYPE_RE, '').replace(/\b[ld]["'’]\s*/ig, '').trim();
const ES_CA = { mayor: 'major', san: 'sant', fuente: 'font', iglesia: 'esglesia', puente: 'pont', rio: 'riu', nueva: 'nova', nuevo: 'nou', vieja: 'vella', viejo: 'vell', estacion: 'estacio', mar: 'mar', virgen: 'verge', jose: 'josep', juan: 'joan', pedro: 'pere', jaime: 'jaume', jorge: 'jordi', pablo: 'pau', cataluna: 'catalunya', espana: 'espanya' };
const ART = new Set(['d', 'l', 'de', 'del', 'la', 'les', 'els', 'el', 'los', 'las', 'i', 'y', 'dels']);
const nameKey = t => plainName(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(w => w && !ART.has(w)).map(w => ES_CA[w] || w).join('');
const nameMatch = (a, b) => a === b || (!!a && !!b && levD(a, b) <= Math.max(1, Math.floor(Math.min(a.length, b.length) * 0.2)));
const TYPES_C = [[/^(c\/|cl\.?|calle|carrer|cr\.)$/, 'c'], [/^(av\.?|avda\.?|avd\.?|avenida|avinguda)$/, 'av'], [/^(pg\.?|paseo|passeig|pº)$/, 'pg'], [/^(pl\.?|plaza|pla[cç]a)$/, 'pl'], [/^(rambla|rbla\.?)$/, 'rb'], [/^ronda$/, 'rd'], [/^(cam[ií]|camino)$/, 'cm'], [/^(ctra\.?|carretera)$/, 'ct'], [/^(passatge|pasaje|ptge\.?)$/, 'pj'], [/^(travessera|traves[ií]a)$/, 'tr']];
const typeKey = t => { const w = (String(t || '').trim().split(/\s+/)[0] || '').toLowerCase(); for (const [re, k] of TYPES_C) if (re.test(w)) return k; return ''; };
const typeOk = (a, b) => { const x = typeKey(a), y = typeKey(b); return !x || !y || x === y; };
const nearPortal = (list, num) => { const n = +num || 0; return list.slice().sort((a, b) => (Math.abs(a.portalNumber - n) + (a.portalNumber % 2 !== n % 2 ? 1000 : 0)) - (Math.abs(b.portalNumber - n) + (b.portalNumber % 2 !== n % 2 ? 1000 : 0)))[0]; };
/* busca en el callejero: portal exacto, o la misma calle con otro número (para situarla cerca y avisar) */
function ccMatch(s, list){
  const key = nameKey(s.addr), num = numOf(s.addr);
  const same = list.filter(x => x.type === 'portal' && sameTown(s.city, x.muni) && (!s.cp || !x.postalCode || x.postalCode.slice(0, 3) === s.cp.slice(0, 3)) && typeOk(s.addr, x.address) && nameMatch(key, nameKey(x.address)));
  const exact = num && same.find(x => String(x.portalNumber) === num && (!s.cp || x.postalCode === s.cp)) || num && same.find(x => String(x.portalNumber) === num);
  return exact ? { exact } : same.length ? { near: nearPortal(same, num) } : {};
}
const numOf = a => ((String(a || '').match(/(\d+)\s*[a-zA-Z]?\s*$/) || [])[1] || '');
const sameTown = (a, b) => { a = norm(a); b = norm(b); if (!a || !b) return true; const n = Math.min(6, a.length, b.length); return a.slice(0, n) === b.slice(0, n); };
async function carto(s){
  const q = [plainName(s.addr) + (numOf(s.addr) ? ' ' + numOf(s.addr) : ''), s.city || commonCity() || s.cp].filter(Boolean).join(', ');
  const k = 'cc:' + q.toLowerCase(); if (GEO[k]) return GEO[k];
  const r = await fetch('https://www.cartociudad.es/geocoder/api/geocoder/candidates?limit=6&q=' + encodeURIComponent(q));
  if (!r.ok) return [];
  const list = (await r.json() || []).filter(x => /portal|callejero/.test(x.type) && x.lat && x.lng);
  if (list.length) GEO[k] = list; return list;
}
const prettyCarto = (x, s) => { const t = (s.addr.match(TYPE_RE) || [''])[0] || String(x.address || '').split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase()) + ' ';
  const n = plainName(x.address).replace(/"/g, "'").toLowerCase().replace(/(^|[\s'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|Les|Els|El|I)\b/g, w => w.toLowerCase());
  const lart = /\bl["'’]/i.test(x.address) ? "l'" : '';
  return (t || '') + (lart && !/^l'/i.test(n) ? 'de ' + lart : '') + n; };
async function suggest(s){
  // a) CartoCiudad: misma numeración y CP de la zona, nombre casi igual (una o dos letras)
  try {
    const num = numOf(s.addr), key = nameKey(s.addr);
    const fz = (await carto(s)).filter(x => x.type === 'portal' && sameTown(s.city, x.muni) && (!s.cp || !x.postalCode || x.postalCode.slice(0, 3) === s.cp.slice(0, 3)) && levD(key, nameKey(x.address)) <= Math.max(1, Math.floor(key.length * 0.25)));
    if (fz.length) { const ex = fz.find(x => String(x.portalNumber) === num), x = ex || nearPortal(fz, num);
      return { note: ex ? (s.cp && x.postalCode !== s.cp ? `el callejero la pone en el CP ${x.postalCode}` : '') : `ojo: no encuentro el nº ${num} en esa calle, revisa el número`,
        addr: prettyCarto(x, s) + ' ' + num, cp: s.cp || x.postalCode, city: x.muni || s.city, lat: +x.lat, lon: +x.lng, exact: !!ex, road: plainName(x.address), pc: x.postalCode, nearNo: ex ? null : x.portalNumber };
    }
    for (const x of []) {
      if (String(x.portalNumber) !== num) continue;
      if (!sameTown(s.city, x.muni)) continue;
      if (s.cp && x.postalCode && x.postalCode.slice(0, 3) !== s.cp.slice(0, 3)) continue;
      const d = levD(key, nameKey(x.address)); if (d > Math.max(1, Math.round(key.length * 0.2))) continue;
      return { note: s.cp && x.postalCode !== s.cp ? `el callejero la pone en el CP ${x.postalCode}` : '', addr: prettyCarto(x, s) + ' ' + num, cp: s.cp || x.postalCode, city: x.muni || s.city, lat: +x.lat, lon: +x.lng, exact: true, road: plainName(x.address), pc: x.postalCode };
    }
  } catch {}
  return suggestOSM(s);
}
async function suggestOSM(s){
  const m = s.addr.match(/^(.*?)[,\s]+(\d+[a-zA-Z]?)$/); const name = m ? m[1] : s.addr, num = m ? m[2] : '';
  const cc = commonCity(), city = !s.city || sameTown(s.city, cc) ? cc : s.city, tries = [];
  // a) la misma dirección pero con el pueblo bueno o solo con el CP
  if (city && norm(city) !== norm(s.city)) tries.push([s.addr, s.cp, city]);
  if (s.cp) tries.push([s.addr, s.cp]);
  // b) la calle con las letras que se suelen confundir
  for (const v of variants(name)) tries.push([v + (num ? ' ' + num : ''), s.cp, s.cp ? '' : city]);
  // c) quitando una palabra (la mal leída): «Avinguda Alcalde 63, 08174»
  const words = name.split(' ');
  for (let i = 1; i < words.length; i++) if (words[i].length >= 4) tries.push([[...words.slice(0, i), ...words.slice(i + 1)].join(' ') + (num ? ' ' + num : ''), s.cp, s.cp ? '' : city]);
  for (const t of tries.slice(0, 12)) {
    const g = await geocode(t.filter(Boolean).join(', ')); if (g.fail || !g.road) continue;
    const pc = (g.pc || '').slice(0, 5);
    if (s.cp && pc && pc.slice(0, 3) !== s.cp.slice(0, 3)) continue;   // otro pueblo: no vale
    if (s.city && g.town && !sameTown(s.city, g.town)) continue;
    if (levD(bare(name), bare(g.road)) > Math.max(3, Math.round(bare(name).length * 0.3)) && !bare(g.road).includes(bare(name))) continue;
    return { note: s.cp && pc && pc !== s.cp ? `el mapa la pone en el CP ${pc}` : '', addr: g.road + (num ? ' ' + num : ''), cp: s.cp || pc, city: g.town || city || s.city, lat: g.lat, lon: g.lon, exact: g.exact, road: g.road, pc: g.pc };
  }
  return null;
}
async function geocodeAll(){
  return geoRun || (geoRun = (async () => {
    try {
      if (S.base.text && S.base.lat == null) {
        const g = await geocode(S.base.text); if (!g.fail) { S.base.lat = g.lat; S.base.lon = g.lon; save(); }
      }
      let s;
      while ((s = S.stops.find(x => x.geo === 'pending'))) {
        geoInfo();
        // 1.º callejero oficial: solo si coinciden calle, número y CP exactamente
        let g = { fail: true }, near = null;
        try { const m = ccMatch(s, await carto(s));
          if (m.exact) { g = { lat: +m.exact.lat, lon: +m.exact.lng, exact: true, road: plainName(m.exact.address), pc: m.exact.postalCode };
            // nombre oficial (Google Maps / Waze navegan con este texto); se guarda cómo estaba escrito
            if (nameKey(s.addr) !== nameKey(m.exact.address)) { s.orig = s.orig || s.addr; s.addr = (prettyCarto(m.exact, s) + ' ' + ((s.addr.match(/\d+\s*[a-zA-Z]?\s*$/) || [''])[0]).trim()).trim(); }
          }
          near = m.near || null;
        } catch {}
        // 2.º OpenStreetMap (si da el portal exacto, vale; si solo da la calle, mejor el portal más cercano del callejero)
        if (g.fail) { const o = await geocode(qOf(s)); if (!o.fail && (o.exact || !near)) g = o; }
        if (g.fail && near) g = { lat: +near.lat, lon: +near.lng, exact: false, road: plainName(near.address), pc: near.postalCode, nearNo: near.portalNumber };
        if (g.fail) {   // sin número: al menos situarla en su calle
          const street = s.addr.replace(/[,\s]*\d+.*$/, '');
          if (street && street !== s.addr) { g = await geocode([street, s.cp, s.city].filter(Boolean).join(', ')); if (!g.fail) g = { ...g, exact: false }; }
        }
        if (g.fail) { s.sug = await suggest(s).catch(() => null); }
        if (g.fail) s.geo = 'fail'; else { s.lat = g.lat; s.lon = g.lon; s.geo = g.exact ? 'ok' : 'approx'; s.road = g.road || ''; s.pc = g.pc || ''; s.nearNo = g.nearNo || null; s.geoOk = false; s.sug = null; }
        validate(s); save();
      }
    } catch { geoErr = true; }
    geoRun = null; geoInfo();
  })());
}
let geoRun = null, geoErr = false;
/* ---------- comprobaciones de seguridad de cada parada ----------
   Una parada dudosa NO entra en la ruta optimizada: se queda al final en amarillo hasta que la revises. */
const bare = t => norm(String(t || '').replace(/\d.*$/, '').replace(/^(c\/|cl\.?|calle|carrer|avinguda|avenida|avda\.?|av\.|passeig|paseo|pg\.?|plaza|pla[cç]a|pl\.|rambla|ronda|cam[ií]|camino|carretera|ctra\.?|travessera)\s+/i, ''));
function similar(a, b){ a = bare(a); b = bare(b); if (!a || !b) return true; if (a.includes(b) || b.includes(a)) return true;
  const m = Math.max(a.length, b.length); let same = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++; return same / m > 0.7; }
function approxWhy(s){
  if (s.geo !== 'approx' || s.geoOk) return '';
  const n = numOf(s.addr);
  return s.nearNo ? `no encuentro el portal ${n}: la sitúo en el nº ${s.nearNo}. Revisa el número` : `solo encuentro la calle, no el portal ${n}: el punto puede no ser exacto`;
}
function validate(s){
  if (s.checked) { const w = s.geo === 'fail' ? 'sigue sin aparecer en el mapa: no sale en el mapa y va al final de la ruta. Revisa calle y número' : approxWhy(s); s.why = w; s.doubt = !!w; return; }
  const why = [];
  const zone = (S.zone || '').match(/\d{5}/g);
  if (zone && s.cp && !zone.includes(s.cp)) why.push('CP fuera de tu zona');
  if (s.geo === 'fail') why.push('no la encuentro en el mapa');
  if (approxWhy(s)) why.push(approxWhy(s));
  if (s.geo !== 'fail' && s.pc && s.cp && s.pc.slice(0, 5) !== s.cp) why.push(`el mapa dice CP ${s.pc}`);
  if (s.geo !== 'fail' && s.road && !similar(s.addr, s.road)) why.push(`el mapa la sitúa en «${s.road}»`);
  if (s.lat != null && S.base.lat != null) { const km = dist(S.base, s); if (km > (+S.maxKm || 20)) why.push(`a ${Math.round(km)} km de la base`); }
  s.why = why.join(' · '); s.doubt = !!why.length;
}
function geoInfo(){
  const t = S.stops.length, p = S.stops.filter(s => s.geo === 'pending').length;
  const msg = geoErr ? 'Sin conexión con el mapa: se ordenará con lo que haya.' : p ? `Situando direcciones en el mapa: ${t - p}/${t}` : t ? `✔ ${t} direcciones situadas` : '';
  $('#geoStatus').textContent = msg; $('#cnt').textContent = counts() ? counts() + ' · ' + msg : '';
}

/* ---------- optimización ---------- */
function dist(a, b){
  const R = 6371, t = Math.PI / 180, dLa = (b.lat - a.lat) * t, dLo = (b.lon - a.lon) * t;
  const h = Math.sin(dLa/2)**2 + Math.cos(a.lat*t) * Math.cos(b.lat*t) * Math.sin(dLo/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function nearest(start, pts){
  const out = [], left = [...pts]; let cur = start;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((p, i) => { const d = cur ? dist(cur, p) : 0; if (d < bd) { bd = d; bi = i; } });
    cur = left.splice(bi, 1)[0]; out.push(cur);
  }
  return out;
}
function twoOpt(start, path, end){
  const P = [start, ...path, ...(end ? [end] : [])], last = end ? P.length - 2 : P.length - 1;
  const d = (i, j) => (P[i] && P[j]) ? dist(P[i], P[j]) : 0;
  let better = true, guard = 0;
  while (better && guard++ < 50) {
    better = false;
    for (let i = 1; i < last; i++) for (let k = i + 1; k <= last; k++) {
      const delta = d(i-1, k) + d(i, k+1) - d(i-1, i) - d(k, k+1);
      if (delta < -1e-9) { P.splice(i, k - i + 1, ...P.slice(i, k + 1).reverse()); better = true; }
    }
  }
  return P.slice(1, last + 1);
}
function solve(start, pts, end){ if (!pts.length) return []; return twoOpt(start, nearest(start, pts), end); }

async function optimize(){
  $('#opt').disabled = true;
  try { await geocodeAll(); } catch {}
  const prev = ordered(), base = S.base.lat != null ? S.base : null;
  const fixed = new Map(); prev.forEach((s, i) => { if (s.locked) fixed.set(i, s); });
  const free = prev.filter(s => !s.locked && s.status === 'pend' && !s.doubt);
  const doubtful = prev.filter(s => !s.locked && s.status === 'pend' && s.doubt);
  const done = prev.filter(s => !s.locked && s.status !== 'pend');
  const has = s => s.lat != null;
  const pr = free.filter(s => s.prio && has(s)), no = free.filter(s => !s.prio && has(s)), lost = free.filter(s => !has(s));
  const backEnd = S.back && base ? base : null;
  const a = solve(base || pr[0] || no[0], pr, no.length ? null : backEnd);
  const b = solve(a.at(-1) || base || no[0], no, backEnd);
  const seq = [...done, ...a, ...b, ...lost.sort((x, y) => y.prio - x.prio), ...doubtful];
  const out = []; let k = 0;
  for (let i = 0; i < prev.length; i++) out.push(fixed.has(i) ? fixed.get(i) : seq[k++]);
  S.route = out.filter(Boolean).map(s => s.id);
  save();
  const nf = S.stops.filter(s => s.geo === 'fail').length, na = S.stops.filter(s => s.geo === 'approx').length;
  $('#geoStatus').textContent = `Ruta lista. ${nf ? nf + ' sin encontrar (al final, en amarillo). ' : ''}${na ? na + ' situadas solo por la calle.' : ''}`;
  $('#opt').disabled = false; const msg = $('#geoStatus').textContent; render(); $('#geoStatus').textContent = msg;
}
$('#opt').onclick = () => { const nd = S.stops.filter(s => s.doubt && s.status === 'pend').length; if (nd) toast(`⚠ ${nd} paradas sin confirmar: quedan al final, fuera de la ruta, hasta que las revises`, 8000); return goOpt(); };
const goOpt = () => S.stops.some(s => s.loaded)
  ? ask('Ya has marcado cajas como cargadas. Si reoptimizas, los números de caja cambian y tendrás que rotular de nuevo. ¿Seguir?', () => { keepPrev(); S.stops.forEach(s => s.loaded = false); optimize(); })
  : (keepPrev(), optimize());

/* ---------- mapas ---------- */
const dest = s => [s.addr, s.cp, s.city].filter(Boolean).join(', ');
function gUrl(list){
  const last = list.at(-1), way = list.slice(0, -1).map(dest).join('|');
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(dest(last)) + (way ? '&waypoints=' + encodeURIComponent(way) : '');
}
const wUrl = s => s.lat != null ? `https://waze.com/ul?ll=${s.lat},${s.lon}&navigate=yes` : 'https://waze.com/ul?navigate=yes&q=' + encodeURIComponent(dest(s));
const navUrl = s => S.maps === 'w' ? wUrl(s) : gUrl([s]);

/* ---------- render ---------- */
const boxNo = (i, n) => n - i;   // 1.ª entrega = #n … última = #1
function badges(s){
  return (s.prio ? '<span class="badge b-prio">PRIORITARIO</span>' : '') +
    (s.locked ? '<span class="badge b-lock">🔒 fija</span>' : '') +
    (s.doubt ? '<span class="badge b-warn">⚠ REVISAR</span>' : '') +

    (s.bultos > 1 ? `<span class="badge b-warn">📦 ${s.bultos} BULTOS</span>` : '') +
    ({ ok: '<span class="badge b-ok">entregado</span>', aus: '<span class="badge b-warn">ausente/incidencia</span>', rep: '<span class="badge b-norm">reprogramado</span>' }[s.status] || '');
}
const line = s => `<div class="addr">${esc(s.addr)}</div>${s.orig ? `<div class="sub">✎ corregida (estaba escrita «${esc(s.orig)}»)</div>` : ''}${s.geo === 'pending' ? '<div class="sub">⏳ buscándola en el mapa…</div>' : ''}<div class="sub">${esc([s.cp, s.city].filter(Boolean).join(' '))}${s.extra ? ' · ' + esc(s.extra) : ''}</div>${s.doubt && s.why ? `<div style="color:var(--warn);font-size:14px;font-weight:700">⚠ ${esc(s.why)}${s.geo === 'fail' && !s.checked ? ' (seguramente mal leída)' : ''}</div>` : ''}${s.geo === 'approx' && s.doubt && !s.geoOk ? `<div class="row" style="margin-top:6px;gap:6px"><button class="s" data-a="geomap" data-id="${s.id}">🗺 Ver dónde la pongo</button><button class="s" data-a="geook" data-id="${s.id}">📍 Está bien situada</button></div>` : ''}${s.sug && (s.geo === 'fail' || s.geo === 'approx') ? `<div style="margin-top:6px;font-size:16px">¿Es <b>${esc(s.sug.addr)}, ${esc(s.sug.cp)} ${esc(s.sug.city || '')}</b>?${s.sug.note ? ` <span style="color:var(--warn)">(${esc(s.sug.note)})</span>` : ''}</div><button class="g" data-a="sug" data-id="${s.id}" style="margin-top:6px;width:100%;padding:12px;font-size:17px;font-weight:800">✔ Sí, corregir</button>` : ''}`;

function renderRoute(){
  const L = ordered(), n = L.length;
  $('#routeList').innerHTML = n ? L.map((s, i) => `
    <div class="stop ${s.prio ? 'p' : ''} ${s.doubt || s.geo === 'fail' ? 'dz' : ''} ${s.status !== 'pend' ? 'done' : ''}">
      <div class="num">${i + 1}<small>caja #${boxNo(i, n)}</small></div>
      <div data-a="edit" data-id="${s.id}" style="cursor:pointer">${badges(s)}${line(s)}<div class="sub">✎ tocar para editar o mover</div></div>
      <div class="ctl">
        <button data-a="up" data-id="${s.id}" aria-label="Subir">▲</button>
        <button data-a="down" data-id="${s.id}" aria-label="Bajar">▼</button>
        <button data-a="lock" data-id="${s.id}" aria-label="Fijar">${s.locked ? '🔓' : '🔒'}</button>
        <button data-a="prio" data-id="${s.id}" aria-label="Cambiar prioridad">P</button>
        <button data-a="del" data-id="${s.id}" aria-label="Borrar">✕</button>
      </div>
    </div>`).join('') : '<p class="tip">Aún no hay paradas. Añádelas en «Paquetes».</p>';
}
$('#routeList').onclick = e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const id = b.dataset.id, i = S.route.indexOf(id), s = byId(id);
  if (b.dataset.a === 'geomap') { window.open(`https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`, '_blank'); return; }
  if (b.dataset.a === 'geook') { s.geoOk = true; validate(s); save(); render(); return toast('📍 Ubicación confirmada'); }
  if (b.dataset.a === 'sug' && s.sug) { const g = s.sug;
    Object.assign(s, { addr: g.addr, cp: g.cp, city: g.city, lat: g.lat, lon: g.lon, geo: g.exact ? 'ok' : 'approx', road: g.road, pc: g.pc, nearNo: g.nearNo || null, geoOk: false, checked: true }); delete s.sug;
    validate(s); save(); render(); return toast(s.doubt ? '⚠ Corregida, pero ' + s.why : '✔ Corregida: ' + s.addr); }
  if (b.dataset.a === 'edit') return openEdit(s);
  if (b.dataset.a === 'up' && i > 0) [S.route[i-1], S.route[i]] = [S.route[i], S.route[i-1]];
  if (b.dataset.a === 'down' && i < S.route.length - 1) [S.route[i+1], S.route[i]] = [S.route[i], S.route[i+1]];
  if (b.dataset.a === 'lock') s.locked = !s.locked;
  if (b.dataset.a === 'prio') s.prio = !s.prio;
  if (b.dataset.a === 'del') return ask('¿Borrar ' + s.addr + '?', () => { S.stops = S.stops.filter(x => x.id !== id); save(); render(); });
  save(); render();
};

let editing = null;
function openEdit(s){
  editing = s; syncRoute();
  $('#ePos').value = S.route.indexOf(s.id) + 1; $('#ePos').max = S.route.length;
  $('#eAddr').value = s.addr; $('#eCp').value = s.cp; $('#eCity').value = s.city; $('#eExtra').value = s.extra; $('#eBul').value = s.bultos;
  $('#eWhy').textContent = s.doubt ? '⚠ ' + (s.why || 'Lectura dudosa') + '. Compárala con la foto y pulsa Guardar si está bien.' : '';
  $('#eImg').hidden = true; idb.get('thumbs', s.id).then(t => { if (t && editing === s) { $('#eImg').src = t; $('#eImg').hidden = false; } }).catch(() => {});
  $('#edit').classList.add('on');
}
$('#eNo').onclick = () => $('#edit').classList.remove('on');
$('#eOk').onclick = () => {
  const s = editing; if (!s) return;
  const addr = $('#eAddr').value.trim(), cp = $('#eCp').value.trim(), city = $('#eCity').value.trim();
  if (!addr) return;
  if (addr !== s.addr || cp !== s.cp || city !== s.city) { Object.assign(s, { addr, cp, city, lat: null, lon: null, geo: 'pending', doubt: false, sug: null, orig: null }); setTimeout(geocodeAll, 0); }
  s.extra = $('#eExtra').value.trim(); s.bultos = Math.max(1, +$('#eBul').value || 1);
  s.checked = true; s.doubt = false; s.why = '';   // revisada por Ana
  const to = Math.min(S.route.length, Math.max(1, +$('#ePos').value || 1)) - 1;
  S.route = S.route.filter(x => x !== s.id); S.route.splice(to, 0, s.id);
  save(); $('#edit').classList.remove('on'); render();
};

function renderLoad(){
  const L = ordered(), n = L.length;
  const steps = L.map((s, i) => ({ s, box: boxNo(i, n), pos: i + 1 })).reverse();
  const nxId = steps.find(x => !x.s.loaded)?.s.id, nl = L.filter(s => s.loaded).length;
  $('#loadHead').innerHTML = n ? `<div class="sub">Cargadas ${nl}/${n}</div><div class="bar"><i style="width:${Math.round(nl / n * 100)}%;background:var(--y)"></i></div>` : '';
  $('#loadList').innerHTML = n ? steps.map((x, k) => `
    <div class="load ${x.s.loaded ? 'done' : ''} ${x.s.id === nxId ? 'nx' : ''}" id="ld-${x.s.id}">
      <div class="n">#${x.box}${x.s.bultos > 1 ? `<div style="font-size:16px">×${x.s.bultos} cajas</div>` : ''}</div>
      <div><div class="sub">Paso ${k + 1} de ${n} · parada ${x.pos}</div>${badges(x.s)}${line(x.s)}</div>
      <button class="s ${x.s.loaded ? '' : 'y'}" data-id="${x.s.id}">${x.s.loaded ? 'Cargada' : 'Cargar'}</button>
    </div>`).join('') : '<p class="tip">Optimiza la ruta primero.</p>';
}
$('#loadList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const s = byId(b.dataset.id); s.loaded = !s.loaded; save(); renderLoad();
  const nx = document.querySelector('.load.nx'); if (s.loaded && nx) nx.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

function bar(lbl, d, t, col){ const p = t ? Math.round(d / t * 100) : 0; return `<div class="sub">${lbl}: ${d}/${t}</div><div class="bar"><i style="width:${p}%;background:${col}"></i></div>`; }
/* ---------- mapa de la ruta (Leaflet + OpenStreetMap) ---------- */
let map = null, mapLayer = null, mapShown = true, mapFitted = false;
function renderMap(){
  const lib = window.L, wrap = $('#mapWrap');
  wrap.hidden = !mapShown; $('#mapTog').textContent = mapShown ? 'Ocultar mapa' : 'Ver mapa';
  if (!mapShown) return;
  if (!lib) { $('#mapNote').textContent = 'Sin conexión: el mapa no se puede cargar ahora.'; $('#map').hidden = true; return; }
  if (!$('#v-go').classList.contains('on')) return;
  if (!map) {
    map = lib.map('map', { zoomControl: true, attributionControl: true });
    lib.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    mapLayer = lib.layerGroup().addTo(map);
    map.setView([41.56, 2.01], 13);
  }
  map.invalidateSize();
  mapLayer.clearLayers();
  const Ls = ordered(), n = Ls.length, ci = Ls.findIndex(s => s.status === 'pend');
  const pts = [], pend = [];
  const base = S.base.lat != null ? [S.base.lat, S.base.lon] : null;
  if (base) { pts.push(base); lib.marker(base, { icon: lib.divIcon({ className: '', html: '<div class="pin b">B</div>', iconSize: [34, 34] }) }).bindPopup('<b>Base</b><br>' + esc(S.base.text)).addTo(mapLayer); }
  let lastDone = base;
  Ls.forEach((s, i) => {
    if (s.lat == null) return;
    const ll = [s.lat, s.lon], cls = i === ci ? 'c' : s.status !== 'pend' ? 'd' : s.prio ? 'p' : '';
    pts.push(ll);
    if (s.status === 'pend') pend.push(ll); else lastDone = ll;
    lib.marker(ll, { zIndexOffset: i === ci ? 1000 : cls === 'd' ? -500 : 0, icon: lib.divIcon({ className: '', html: `<div class="pin ${cls}">${boxNo(i, n)}</div>`, iconSize: cls === 'c' ? [44, 44] : [34, 34] }) })
      .bindPopup(`<b>Caja #${boxNo(i, n)} · parada ${i + 1}</b>${s.prio ? ' · PRIORITARIO' : ''}<br>${esc(s.addr)}<br>${esc(s.extra)}<br><a href="${esc(navUrl(s))}">Ir aquí</a>`).addTo(mapLayer);
  });
  const done = Ls.filter(s => s.status !== 'pend' && s.lat != null).map(s => [s.lat, s.lon]);
  if (done.length) lib.polyline(base ? [base, ...done] : done, { color: '#777', weight: 4, dashArray: '6 8' }).addTo(mapLayer);
  const ahead = [lastDone, ...pend].filter(Boolean);
  if (S.back && base && pend.length) ahead.push(base);
  if (ahead.length > 1) lib.polyline(ahead, { color: '#ffd400', weight: 5 }).addTo(mapLayer);
  const lost = Ls.filter(s => s.lat == null).length;
  $('#mapNote').textContent = 'Número = caja. Rojo prioritario · amarillo la parada actual · gris hechas. Las líneas unen las paradas en orden (en recto, no por calles).' + (lost ? ` ${lost} parada(s) no salen en el mapa: optimiza la ruta o revisa la dirección.` : '');
  if (!mapFitted && pts.length) { mapFitted = true; setTimeout(() => { map.invalidateSize(); fitMap(pts); }, 80); }
}
function fitMap(pts){ if (!map || !pts.length) return; pts.length === 1 ? map.setView(pts[0], 16) : map.fitBounds(pts, { padding: [30, 30] }); }
$('#mapTog').onclick = () => { mapShown = !mapShown; if (mapShown) mapFitted = false; renderMap(); };
$('#mapFit').onclick = () => { if (!map) return; const p = ordered().filter(s => s.lat != null).map(s => [s.lat, s.lon]); if (S.base.lat != null) p.push([S.base.lat, S.base.lon]); fitMap(p); };

function renderGo(){
  renderMap();
  const L = ordered(), n = L.length, P = L.filter(s => s.prio), N = L.filter(s => !s.prio), fin = s => s.status !== 'pend';
  $('#progress').innerHTML = n ? bar('Prioritarios', P.filter(fin).length, P.length, 'var(--prio)') + bar('Resto', N.filter(fin).length, N.length, 'var(--ok)') : '';
  const ci = L.findIndex(s => s.status === 'pend'), c = L[ci];
  if (!c) { $('#current').innerHTML = `<div class="card"><h3>${n ? 'Ruta terminada ✔' : 'No hay paradas'}</h3>${n && S.back && S.base.text ? `<a href="${esc(gUrl([{ addr: S.base.text }]))}"><button class="y big">Volver a la base</button></a>` : ''}</div>`; $('#nextList').innerHTML = ''; return; }
  const next = L.slice(ci, ci + (+S.tramo || 10));
  $('#current').innerHTML = `
    <div class="card cur">
      <div class="sub">Parada ${ci + 1} de ${n}</div>
      <div class="boxn">#${boxNo(ci, n)}</div>
      ${badges(c)}<div class="addr">${esc(c.addr)}</div><div class="sub">${esc([c.cp, c.city].join(' '))}</div>
      ${c.extra ? `<div style="font-size:20px;font-weight:700;margin:6px 0">${esc(c.extra)}</div>` : ''}
      ${c.doubt ? `<div class="warnbox">⚠ Sin confirmar: ${esc(c.why || 'lectura dudosa')}</div>` : ''}
      <button class="s" data-photo="${c.id}" style="margin-top:6px">📷 Ver etiqueta</button>
      <div class="row" style="margin:12px 0"><a href="${esc(navUrl(c))}" style="flex:2"><button class="y big">Ir con ${S.maps === 'w' ? 'Waze' : 'Google Maps'}</button></a></div>
      <div class="row">
        <a href="${esc(S.maps === 'w' ? gUrl([c]) : wUrl(c))}"><button class="s" style="width:100%">${S.maps === 'w' ? 'Google Maps' : 'Waze'}</button></a>
        ${next.length > 1 ? `<a href="${esc(gUrl(next))}"><button class="s" style="width:100%">Google Maps: próximas ${next.length}</button></a>` : ''}
      </div>
      ${S.auto ? `<p class="tip" style="margin:8px 0 0">Al marcar, se abrirá ${S.maps === 'w' ? 'Waze' : 'Google Maps'} hacia la siguiente parada.</p>` : ''}
      <div class="row" style="margin-top:12px">
        <button class="g big" data-st="ok" data-id="${c.id}">Entregado</button>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="r" data-st="aus" data-id="${c.id}">Ausente / incidencia</button>
        <button data-st="rep" data-id="${c.id}">Reprogramar</button>
      </div>
    </div>`;
  $('#nextList').innerHTML = L.slice(ci + 1, ci + 6).map((s, j) => `<div class="stop ${s.prio ? 'p' : ''}"><div class="num">#${boxNo(ci + 1 + j, n)}</div><div>${badges(s)}${line(s)}</div><div></div></div>`).join('');
  const undo = L.filter(fin).at(-1);
  if (undo) $('#nextList').insertAdjacentHTML('beforeend', `<button class="s" data-undo="${undo.id}" style="margin-top:8px">↶ Deshacer última (${esc(undo.addr)})</button>`);
}
$('#v-go').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.st) {
    byId(b.dataset.id).status = b.dataset.st; save(); renderGo(); scrollTo(0, 0);
    const nx = ordered().find(s => s.status === 'pend');
    if (S.auto && nx) location.href = navUrl(nx);
  }
  if (b.dataset.photo) { idb.get('thumbs', b.dataset.photo).then(t => { if (!t) return toast('Esta parada no tiene foto'); viewPhoto(t); }).catch(() => {}); }
  if (b.dataset.undo) { byId(b.dataset.undo).status = 'pend'; save(); renderGo(); }
};

function render(){
  $('#hdr').textContent = counts(); geoInfo(); renderReview(); scanInfo();
  renderRoute(); renderLoad(); renderGo();
}

/* ---------- exportar / importar ---------- */
function download(name, text, type){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
$('#expCsv').onclick = () => {
  const L = ordered(), n = L.length;
  const rows = [['orden','caja','prioritario','direccion','cp','poblacion','notas','bultos','estado'], ...L.map((s, i) => [i + 1, boxNo(i, n), s.prio ? 'si' : 'no', s.addr, s.cp, s.city, s.extra, s.bultos, s.status])];
  download(`ruta-${day()}.csv`, '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\n'), 'text/csv');
};
$('#expJson').onclick = () => download(`ruta-${day()}.json`, JSON.stringify(S, null, 1), 'application/json');
$('#impBtn').onclick = () => $('#impFile').click();
$('#impFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const t = await f.text();
  try {
    const j = JSON.parse(t);
    if (!Array.isArray(j.stops)) throw 0;
    ask(`¿Cargar ${j.stops.length} paradas? Sustituye la jornada actual.`, () => { keepPrev(); S = Object.assign(blank(), j); if (!Array.isArray(S.review)) S.review = []; save(); render(); toast('Jornada importada'); });
  } catch {
    const rows = t.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean), sep = rows[0]?.includes(';') ? ';' : ',';
    const cells = r => (r.match(new RegExp(`("([^"]|"")*"|[^${sep}]*)(${sep}|$)`, 'g')) || []).map(c => c.replace(new RegExp(sep + '$'), '').replace(/^"|"$/g, '').replace(/""/g, '"'));
    const head = cells(rows[0]).map(h => h.toLowerCase());
    const col = n => head.indexOf(n);
    let k = 0;
    if (col('direccion') >= 0) rows.slice(1).forEach(r => { const c = cells(r); if (addStop({ addr: c[col('direccion')], cp: c[col('cp')], city: c[col('poblacion')], extra: c[col('notas')], bultos: c[col('bultos')], prio: /^s/i.test(c[col('prioritario')] || '') })) k++; });
    else rows.forEach(r => { if (addStop({ addr: r })) k++; });
    toast(k + ' paradas importadas');
  }
};

/* ---------- ajustes ---------- */
function loadSet(){
  $('#sBase').value = S.base.text; $('#sBack').checked = S.back; $('#sCity').value = S.city; $('#sMaps').value = S.maps; $('#sAuto').checked = S.auto !== false; $('#sConfirm').checked = S.confirm !== false; $('#sTramo').value = String(S.tramo || 10); $('#sZone').value = S.zone || ''; $('#sKm').value = S.maxKm || 20;
  $('#baseStatus').textContent = S.base.text ? (S.base.lat != null ? '✔ Base situada en el mapa' : 'Se situará al optimizar') : 'Sin base: la ruta empezará por la parada más cercana a la primera.';
}
$('#sSave').onclick = () => {
  const t = $('#sBase').value.trim();
  if (t !== S.base.text) S.base = { text: t, lat: null, lon: null };
  S.back = $('#sBack').checked; S.city = $('#sCity').value.trim(); S.maps = $('#sMaps').value; S.auto = $('#sAuto').checked; S.confirm = $('#sConfirm').checked; S.tramo = +$('#sTramo').value; S.zone = $('#sZone').value.trim(); S.maxKm = +$('#sKm').value || 20; S.stops.forEach(validate);
  if (!$('#mCity').value) $('#mCity').value = S.city;
  save(); loadSet(); render(); toast('Guardado');
};
$('#sClear').onclick = () => ask('¿Borrar todas las paradas de hoy? (Se guarda una copia por si te equivocas)', () => {
  keepPrev(); S.stops = []; S.route = []; S.review = []; jobs = [];
  idb.keys('jobs').then(ks => ks.forEach(k => idb.del('jobs', k))).catch(() => {});
  save(); render(); prevInfo(); toast('Jornada nueva');
});
/* recuperar la jornada anterior (antes del último borrado, importación u optimización) */
async function prevInfo(){
  const p = await idb.get('snap', 'prev').catch(() => null);
  const b = $('#sPrev'); if (!b) return;
  b.hidden = !p?.S?.stops?.length;
  if (p) b.textContent = `↶ Recuperar jornada anterior (${p.S.stops.length} paradas, ${new Date(p.t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })})`;
}
$('#sPrev').onclick = async () => {
  const p = await idb.get('snap', 'prev').catch(() => null); if (!p) return;
  ask(`¿Recuperar la jornada de las ${new Date(p.t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} con ${p.S.stops.length} paradas? La actual se guarda como copia.`, async () => {
    const cur = JSON.parse(JSON.stringify(S));
    S = Object.assign(blank(), p.S); if (!Array.isArray(S.review)) S.review = [];
    await idb.put('snap', 'prev', { t: Date.now(), S: cur }).catch(() => {});
    save(); loadSet(); render(); prevInfo(); toast('Jornada recuperada');
  });
};

/* ---------- arranque: recuperar y seguir donde lo dejaste ---------- */
const VIEWS = ['add', 'route', 'load', 'go', 'set'];
$$('nav button').forEach(b => b.addEventListener('click', () => { S.view = b.dataset.v; save(); }));
(async () => {
  let recovered = false;
  // si la copia principal se perdió (o está vacía) y la de respaldo tiene datos, se recupera sola
  if (!S.stops.length) {
    const c = await idb.get('snap', 'cur').catch(() => null);
    if (c?.S?.stops?.length) { S = Object.assign(blank(), c.S); if (!Array.isArray(S.review)) S.review = []; save(); recovered = true; }
  }
  loadSet(); show(VIEWS.includes(S.view) ? S.view : 'add'); prevInfo();
  const n = await resumeJobs();
  const done = S.stops.filter(s => s.status !== 'pend').length;
  const msg = [recovered ? 'Recuperada de la copia de seguridad' : '', S.stops.length ? `Jornada guardada: ${S.stops.length} paradas` + (done ? `, ${done} hechas` : '') : '', n ? `retomo ${n} foto(s) que faltaban por leer` : ''].filter(Boolean).join(' · ');
  if (msg && (recovered || done || n || S.view !== 'add')) toast('✔ ' + msg, 7000);
  if (S.stops.some(s => s.geo === 'pending')) geocodeAll();
})();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
$('#sVer').textContent = 'Versión ' + VER;
/* actualizar: borra solo los archivos de la app guardados; las paradas y fotos NO se tocan */
$('#sUpd').onclick = async () => {
  save(); $('#sUpd').textContent = 'Actualizando…';
  try { for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); } catch {}
  location.replace(location.pathname + '?v=' + Date.now());
};
/* visor de la foto de la etiqueta: ampliar, mover, cerrar */
const PH = { z: 1, fit: 1 };
function phSet(z, cx, cy){
  const W = $('#phWrap'), I = $('#phImg'), r = W.getBoundingClientRect();
  cx = cx ?? r.width / 2; cy = cy ?? r.height / 2;
  const fx = (W.scrollLeft + cx) / (I.offsetWidth || 1), fy = (W.scrollTop + cy) / (I.offsetHeight || 1);
  PH.z = Math.max(1, Math.min(6, z));
  I.style.width = Math.round(I.naturalWidth * PH.fit * PH.z) + 'px';
  W.classList.toggle('z', PH.z > 1);
  W.scrollLeft = fx * I.offsetWidth - cx; W.scrollTop = fy * I.offsetHeight - cy;
}
function viewPhoto(src){
  const I = $('#phImg'); $('#photoBox').classList.add('on');
  I.onload = () => { const r = $('#phWrap').getBoundingClientRect(); PH.fit = Math.min(r.width / I.naturalWidth, r.height / I.naturalHeight); phSet(1); };
  I.src = src;
}
{ const W = $('#phWrap'); let drag = null, moved = false;
  W.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; drag = { x: e.clientX, y: e.clientY, l: W.scrollLeft, t: W.scrollTop }; moved = false; });
  W.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 5) moved = true; W.scrollLeft = drag.l - dx; W.scrollTop = drag.t - dy; });
  addEventListener('pointerup', () => { drag = null; });
  W.addEventListener('click', e => { if (moved) return; const r = W.getBoundingClientRect(); phSet(PH.z >= 3 ? 1 : PH.z * 2.5, e.clientX - r.left, e.clientY - r.top); });
  W.addEventListener('wheel', e => { e.preventDefault(); const r = W.getBoundingClientRect(); phSet(PH.z * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
}
$('#phIn').onclick = () => phSet(PH.z * 1.5);
$('#phOut').onclick = () => phSet(PH.z / 1.5);
$('#phClose').onclick = () => $('#photoBox').classList.remove('on');
/* sugerencias al escribir la calle (callejero oficial): evita errores al meterla a mano */
function attachAC(aSel, cpSel, citySel){
  const inp = $(aSel); if (!inp) return;
  const box = document.createElement('div'); box.className = 'acl'; inp.insertAdjacentElement('afterend', box);
  let t = null, seq = 0;
  inp.addEventListener('input', () => {
    clearTimeout(t); const v = inp.value.trim(); if (v.length < 4) { box.innerHTML = ''; return; }
    t = setTimeout(async () => {
      const my = ++seq, num = numOf(v), city = ($(citySel).value || '').trim() || S.city || commonCity();
      let list = [];
      try { const r = await fetch('https://www.cartociudad.es/geocoder/api/geocoder/candidates?limit=10&q=' + encodeURIComponent([plainName(v) + (num ? ' ' + num : ''), city].filter(Boolean).join(', '))); list = await r.json(); } catch {}
      if (my !== seq) return;
      const seen = new Set(), opts = [];
      for (const x of list || []) {
        if (!x.address || !/portal|callejero/.test(x.type)) continue;
        if (city && x.muni && !sameTown(city, x.muni)) continue;
        const k = nameKey(x.address) + '|' + (x.postalCode || ''); const ok = !!num && String(x.portalNumber) === num;
        const prev = opts.find(o => o.k === k); if (prev) { if (ok) Object.assign(prev, { x, ok }); continue; }
        opts.push({ k, x, ok });
      }
      opts.sort((a, b) => b.ok - a.ok);
      box._o = opts.slice(0, 5); box._v = v; box._n = num;
      box.innerHTML = box._o.length ? '<div class="tip" style="margin:4px 0">¿Quisiste decir…? (✔ = existe ese número)</div>' + box._o.map((o, i) => `<button type="button" data-i="${i}">${o.ok ? '✔ ' : ''}${esc(prettyCarto(o.x, { addr: v }))} ${esc(num || '')} <small>· ${esc(o.x.postalCode || '')} ${esc(o.x.muni || '')}</small></button>`).join('') : '';
    }, 450);
  });
  box.addEventListener('mousedown', e => e.preventDefault());
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const o = box._o[+b.dataset.i];
    inp.value = (prettyCarto(o.x, { addr: box._v }) + ' ' + (box._n || '')).trim();
    if (o.x.postalCode) $(cpSel).value = o.x.postalCode; if (o.x.muni) $(citySel).value = o.x.muni;
    box.innerHTML = ''; if (!box._n) { inp.focus(); toast('Añade el número del portal'); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { box.innerHTML = ''; }, 250));
}
attachAC('#mAddr', '#mCp', '#mCity'); attachAC('#eAddr', '#eCp', '#eCity'); attachAC('#cAddr', '#cCp', '#cCity');
addEventListener('keydown', e => { if (e.key === 'Escape') $('#photoBox').classList.remove('on'); });
}

