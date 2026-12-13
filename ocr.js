/* Lector de etiquetas — compartido por cámara, vídeo y galería. Todo ocurre dentro del móvil.
   OCR.read(sched, canvas, {area, fast})  → { p:{addr,cp,city,extra,warn,good}, text, conf, ... }
   Mejoras frente a la v1:
   - busca la etiqueta blanca dentro de la foto y la recorta y agranda (letra pequeña, paquete lejos)
   - mide el tamaño de la letra leída y, si es pequeña, vuelve a leer más grande
   - varias pasadas con distintos tratamientos (contraste por niveles, umbral local para reflejos,
     sombras y tinta gastada, enfoque para borrosas) y se queda con la mejor
   - prueba girada (90/270/180) si casi no lee nada
   - corrige confusiones típicas (O→0, I/l→1, S→5, B→8) en códigos postales y números
   - elige el CP del destinatario por posición, palabras clave, tamaño de letra y zona de reparto
*/
window.OCR = (() => {
const CP_RE = /\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/;
const STREET_RE = /(^|\s)(c\/|c\.|cl\.?|calle|carrer|cr\.|avda\.?|av\.|avd\.?|avinguda|avenida|pg\.?|passeig|paseo|pº|pl\.|plaza|pla[cç]a|ctra\.?|carretera|cam[ií]|camino|ronda|rambla|rbla\.?|travessera|traves[ií]a|via|v[ií]a|urb\.?|urbanizaci[oó]n|pol[ií]gono|pol\.|pasaje|passatge|ptge\.?|glorieta|cuesta|baixada|bajada|costa|riera|torrent|carrera|plaça)(\s|$)/i;
const FLOOR_RE = /(\b\d{1,2}\s?[ºª°o]|\bpiso\b|\bplanta\b|\bpta\.?|\bpuerta\b|\bporta\b|\bbajo\b|\bbaixos?\b|\bbjs\b|[aà]tic|[aá]tico|\besc\.?|\bescalera\b|\bescala\b|\bentlo\b|entresuelo|\blocal\b|\bizq|\bdcha|\b\d\s?[ºª]\s?\d)/i;
const DEST_RE = /(destinatari|^\s*para\b|^\s*a:|\bdest\.|ship\s*to|deliver\s*to|entregar\s*a|recipient|consignee|lliurar\s*a)/i;
const SEND_RE = /(remit|^\s*de:|\borigen\b|\bfrom\b|\bsender\b|exped|shipper|return\s*address|devoluci|retorno)/i;
const PRIO_RE = /(amazon|inditex|zara|bershka|pull\s*&?\s*bear|stradivarius|massimo\s*dutti|oysho|lefties|adidas|urgente|urgent|premium|prioritari|express|exprés|24\s?h|paq\s?24|paq\s?premium|paq\s?today|entrega\s+garantizada|garantizad)/i;

/* ---------- utilidades de texto ---------- */
const clean = s => String(s || '').replace(/[|_~`´¨“”"«»]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.,:;\-–—]+|[\s,;\-–—]+$/g, '').trim();
// O→0, I/l/|→1, S→5, B→8, Z→2 en palabras que son casi todo números
const DIG = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', i: '1', '|': '1', '!': '1', S: '5', s: '5', B: '8', Z: '2', z: '2', G: '6', g: '9' };
const fixNum = w => (w.replace(/[^0-9]/g, '').length >= Math.ceil(w.length * 0.6)) ? w.replace(/[OoDQIli|!SsBZzGg]/g, c => DIG[c]) : w;
const fixDigits = s => s.replace(/[0-9OoDQIli|!SsBZzGg]{4,6}/g, w => /\d/.test(w) ? fixNum(w) : w);
const small = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'les', 'i', 'y', 'd', 'l', 'en']);
function tc(s){   // MAYÚSCULAS → Tipo Título (más fácil de leer)
  if (!s || s !== s.toUpperCase() || !/[A-ZÀ-Ú]{3}/.test(s)) return s;
  return s.toLowerCase().split(' ').map((w, i) => (i && small.has(w.replace(/'.*/, ''))) ? w : w.replace(/^(\p{L})/u, c => c.toUpperCase()).replace(/^(d'|l')(\p{L})/u, (m, a, b) => a + b.toUpperCase())).join(' ').replace(/^C\//i, 'C/');
}
function fixFloor(e){
  // «3% 23», «3? ?*», «3 2», «5* 4*» → «3º 2ª» (el lector no ve bien los º y ª)
  return e.split(' · ').map(p => {
    const t = p.trim().split(/\s+/);
    if (t.length === 2 && /^\d{1,2}[^a-zA-Z0-9\s]?[o9]?$|^\d{1,2}[%*?º°]$/.test(t[0].replace(/[º°%*?]/, m => m)) && /^\d([ªa3*?%4]|[^\s]?)$/.test(t[1]))
      { const f = t[0].match(/^\d{1,2}/)[0]; return (f.length === 2 && /[90]$/.test(f) ? f[0] : f) + 'º ' + t[1][0] + 'ª'; }
    if (t.length === 1 && /^\d{1,2}[º°%*?o]$/.test(t[0])) return t[0].match(/^\d{1,2}/)[0] + 'º';
    return p.replace(/\b(\d{1,2})\s?[o°]\b/g, '$1º').replace(/\b(\d)\s?a\b/g, '$1ª').trim();
  }).filter(Boolean).join(' · ');
}
/* tipo de vía con una letra mal leída: «Rambia» → «Rambla» */
const TYPES = ['rambla', 'carrer', 'calle', 'avinguda', 'avenida', 'passeig', 'paseo', 'plaza', 'plaça', 'ronda', 'camino', 'carretera', 'travessera', 'travesía', 'pasaje', 'passatge', 'glorieta', 'urbanización', 'polígono', 'baixada', 'bajada', 'riera'];
function lev(a, b){ if (Math.abs(a.length - b.length) > 2) return 9; const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function fixType(line){
  return line.replace(/^\s*([\p{L}]{5,})/u, (m, w) => { const lw = w.toLowerCase(); if (STREET_RE.test(' ' + lw + ' ')) return m; const t = TYPES.find(x => lev(lw, x) === 1); return t ? m.replace(w, w[0] === w[0].toUpperCase() ? t[0].toUpperCase() + t.slice(1) : t) : m; });
}

/* ---------- interpretar el texto ---------- */
function parse(input, opts = {}){
  const L = (typeof input === 'string' ? input.split(/\r?\n/).map(t => ({ t, h: 0 })) : input)
    .map(o => ({ t: fixType(clean(o.t)), h: o.h || 0, nc: o.nc ?? 100, nw: o.nw })).filter(o => /[a-z0-9]/i.test(o.t) && o.t.length >= 2);
  const T = L.map(o => o.t), warn = [];
  const di = T.findIndex(t => DEST_RE.test(t)), si = T.findIndex(t => SEND_RE.test(t));
  const sendSet = new Set();
  if (si >= 0) { const end = di > si ? di : Math.min(T.length, si + 4); for (let i = si; i < end; i++) sendSet.add(i); }
  const maxH = Math.max(1, ...L.map(o => o.h));
  // candidatos a código postal
  const cands = [];
  T.forEach((t, i) => {
    const fx = fixDigits(t); let m = null;
    for (const w of fx.split(/\s+/)) { const ww = w.replace(/^(c\.?p\.?:?)/i, '').replace(/[,.;:()]+$/, ''); if (/^\d{5}$/.test(ww) && CP_RE.test(ww)) { m = [ww]; break; } }
    if (!m) return;
    let sc = 0;
    if (sendSet.has(i)) sc -= 10;
    if (di >= 0) sc += i > di ? 6 : -4;
    if (opts.area && m[0].startsWith(opts.area)) sc += 4;
    if (L[i].h) { sc += 2 * L[i].h / maxH; if (L[i].h >= maxH * 0.8) sc += 2; if (L[i].h < maxH * 0.6) sc -= 3; }
    for (let k = i - 1; k >= Math.max(0, i - 4); k--) if (STREET_RE.test(T[k]) || /\d/.test(T[k]) && /\p{L}{3}/u.test(T[k])) { sc += 3; break; }
    if (/espa[ñn]a|spain/i.test(T[i + 1] || '')) sc += 1;
    cands.push({ i, cp: m[0], line: fx, sc });
  });
  cands.sort((a, b) => b.sc - a.sc);
  const best = cands[0];
  if (!best) warn.push('No encuentro el código postal.');
  if (cands.length > 1 && best && cands[1].cp !== best.cp && cands[1].sc >= best.sc - 1.5 && !(opts.area && best.cp.startsWith(opts.area) && !cands[1].cp.startsWith(opts.area))) warn.push('Hay dos direcciones posibles: comprueba que es la del destinatario.');
  if (!best && !L.length) return { addr: '', cp: '', city: '', extra: '', warn: ['No he podido leer nada.'], good: false, score: -5 };

  // calle: la línea más cercana por encima del CP (o en la misma línea, antes del CP)
  let si2 = -1, street = '', extraParts = [], city = '';
  const ci = best ? best.i : T.length;
  const lo = Math.max(0, ci - 5);
  for (let k = ci - 1; k >= lo && si2 < 0; k--) if (!sendSet.has(k) && STREET_RE.test(T[k])) si2 = k;
  for (let k = ci - 1; k >= lo && si2 < 0; k--) if (!sendSet.has(k) && /\d/.test(T[k]) && /\p{L}{3}/u.test(T[k]) && !FLOOR_RE.test(T[k]) && !CP_RE.test(fixDigits(T[k]))) si2 = k;
  if (si2 >= 0) street = T[si2];
  if (best) {
    const idx = best.line.indexOf(best.cp), before = clean(best.line.slice(0, idx)), after = clean(best.line.slice(idx + 5));
    city = clean(after.replace(/\(.*?\)?$/g, '').replace(/\b(espa[ñn]a|spain|espanya)\b/ig, '').replace(/[()]/g, ''));
    if (!street && STREET_RE.test(before)) street = before;
    else if (!city && before && !/\d/.test(before)) city = before;
    if (si2 >= 0) for (let k = si2 + 1; k < ci; k++) if (!sendSet.has(k)) extraParts.push(T[k]);
  }
  if (!street && !best && di >= 0) street = T.slice(di + 1).find(t => /\d/.test(t)) || '';
  street = street.replace(DEST_RE, '').trim();
  const typeAt = street.search(STREET_RE);
  if (typeAt > 0) street = street.slice(typeAt).trim();
  const typed = STREET_RE.test(street) || /^\S+\s/.test(street) && STREET_RE.test(' ' + street);
  // número de calle: corrige letras confundidas en la última palabra
  street = street.replace(/(\s)([0-9OoIlSB|]{1,4})([a-z]?)(?=([,\s].*)?$)/, (m, sp, n, l) => /\d/.test(n) ? sp + fixNum(n) + l : m);
  // piso pegado a la calle: «Calle X 23, 3º 2ª» o «Calle X 23 3º 2ª»
  const m = street.match(/^(.*?\d+\s?[a-zA-Z]?\b)\s*[,\s]\s*(.+)$/);
  if (m && (FLOOR_RE.test(m[2]) || /^\d/.test(m[2]) || /,/.test(street))) { street = m[1]; extraParts.unshift(m[2]); }
  let extra = fixFloor(extraParts.map(clean).filter(e => e && !/^(espa[ñn]a|spain)$/i.test(e) && (FLOOR_RE.test(e) || /^\d{1,2}\s?\S?\s+\d\S?$/.test(e) || /^(esc|bloq|blq|portal|casa|nave)\b/i.test(e))).join(' · '));
  street = clean(street.replace(/(\d+[a-zA-Z]?)(\s+[^\d\s]{1,2})+\s*$/, '$1'));   // «104 E» → «104»
  city = city.replace(/[^\p{L})]+$/u, '').replace(/(\s+[\p{L}\d]{1})+$/u, '');
  street = tc(street); city = tc(city);
  if (!street) warn.push('No encuentro la calle.');
  else if (!/\d|s\/n/i.test(street)) warn.push('La calle no tiene número.');
  if (di < 0 && si < 0 && !opts.area && new Set(cands.map(c => c.cp)).size > 1) warn.push('No distingo remitente y destinatario.');
  if (street && !STREET_RE.test(street)) warn.push('No reconozco el tipo de vía (calle, avenida…): compruébalo.');
  const wc = (i, pred) => { const ws = L[i]?.nw; if (!ws) return L[i] ? L[i].nc : 100; const w = ws.find(pred); return w ? w.c : 100; };
  const portal = (street.match(/\d+/) || [''])[0];
  const nc = Math.min(si2 >= 0 ? wc(si2, w => portal && w.t.replace(/\D/g, '') === portal) : (best ? wc(best.i, w => portal && w.t.replace(/\D/g, '') === portal) : 100),
                      best ? wc(best.i, w => fixDigits(w.t).includes(best.cp)) : 100);
  if (street && best && nc < 50) warn.push('Número o código postal poco claros: compruébalos con la foto.');
  const soft = street && best && nc < 70 ? ['Número con algo de duda: compruébalo con la foto.'] : [];
  const good = !!(street && best && /\d|s\/n/i.test(street) && !warn.length);
  const score = (best ? 3 : 0) + (street ? 2 : 0) + (/\d/.test(street) ? 2 : 0) + (STREET_RE.test(street) ? 1 : 0) + (extra ? .5 : 0) - warn.length * 1.5;
  return { addr: street, cp: best ? best.cp : '', city, extra, warn, soft, good, score };
}

/* versión 1 (la de antes), solo para comparar en el banco de pruebas */
function parseV1(text){
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean), warn = [];
  const CP = /\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/, ST = /\b(c\/|c\.|calle|carrer|cr\.|avda|av\.|avd|avinguda|avenida|pg\.?|passeig|paseo|pl\.|plaza|pla[cç]a|ctra|carretera|cam[ií]|camino|ronda|rambla|travessera|traves[ií]a|via|v[ií]a|urb\.?|urbanizaci[oó]n|pol[ií]gono|pol\.|pasaje|passatge|glorieta|cuesta|baixada|bajada)\b/i;
  const FL = /(\d+\s?[ºª°o]|piso|planta|pta\.?|puerta|porta|bajo|baixos|bjs|[aà]tic|[aá]tico|esc\.?|escalera|escala|entlo|entresuelo|local|izq|dcha|1a|2a)/i;
  const DE = /(destinatari|^\s*para\b|^\s*a:|dest\.|ship\s*to|deliver\s*to|entregar\s*a|recipient|consignee|lliurar)/i, SE = /(remit|^\s*de:|origen|from|sender|exped|shipper|return\s*address|devoluci)/i;
  let block = lines; const di = lines.findIndex(l => DE.test(l)), si = lines.findIndex(l => SE.test(l));
  if (di >= 0) { const end = si > di ? si : lines.length; block = lines.slice(di, Math.min(end, di + 8)); block[0] = block[0].replace(DE, '').replace(/^[\s:.-]+/, ''); }
  else if (si >= 0) { block = lines.slice(0, si).concat(lines.slice(Math.min(lines.length, si + 5))); warn.push('x'); } else warn.push('x');
  const cps = lines.map(l => l.match(CP)?.[0]).filter(Boolean), cpLine = block.find(l => CP.test(l)) || '', cp = cpLine.match(CP)?.[0] || '';
  const city = cpLine ? cpLine.replace(/\(.*?\)/g, '').replace(CP, '').replace(/[-,()]/g, ' ').replace(/\b(spain|españa|espanya)\b/ig, '').trim() : '';
  let street = block.find(l => ST.test(l) && l !== cpLine) || block.find(l => /\d/.test(l) && !CP.test(l) && l.length > 6) || '';
  let extra = block.filter(l => l !== street && l !== cpLine && FL.test(l) && !ST.test(l)).join(' · ');
  const m = street.match(/^(.*?\d+[a-z]?\b)\s*[,\s]\s*(.+)$/i);
  if (m && (FL.test(m[2]) || /^\d/.test(m[2]) || /,/.test(street))) { street = m[1]; extra = [m[2], extra].filter(Boolean).join(' · '); }
  extra = extra.replace(/^(\d)\s?[9o°%º]\s*(\d)\s*[aª4]?$/i, '$1º $2ª');
  if (!cp) warn.push('x'); if (!street) warn.push('x'); else if (!/\d/.test(street)) warn.push('x');
  if (di < 0 && new Set(cps).size > 1) warn.push('x');
  return { addr: street, cp, city, extra, warn, good: !!(street && cp && /\d/.test(street) && !warn.length) };
}

/* ---------- tratamiento de imagen ---------- */
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
function grayOf(c){
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, g = new Float32Array(c.width * c.height);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return g;
}
function putGray(c, g){
  const x = c.getContext('2d', { willReadFrequently: true }), im = x.createImageData(c.width, c.height), d = im.data;
  for (let i = 0; i < g.length; i++) { const v = g[i] < 0 ? 0 : g[i] > 255 ? 255 : g[i]; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
}
function level(g){   // estira el contraste entre el 2 % más oscuro y el 2 % más claro
  const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[g[i] | 0]++;
  let lo = 0, hi = 255, acc = 0; const n = g.length;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break; } }
  const r = Math.max(30, hi - lo); for (let i = 0; i < n; i++) g[i] = (g[i] - lo) * 255 / r;
  return g;
}
function integrals(g, w, h){
  const W = w + 1, S = new Float64Array(W * (h + 1)), Q = new Float64Array(W * (h + 1));
  for (let y = 1; y <= h; y++) { let s = 0, q = 0; const ro = y * W, rp = (y - 1) * W, gi = (y - 1) * w;
    for (let x = 1; x <= w; x++) { const v = g[gi + x - 1]; s += v; q += v * v; S[ro + x] = S[rp + x] + s; Q[ro + x] = Q[rp + x] + q; } }
  return { S, Q };
}
function sauvola(g, w, h, k = 0.18){   // umbral local: aguanta reflejos, sombras y tinta gastada
  const { S, Q } = integrals(g, w, h), W = w + 1, r = Math.max(8, Math.round(Math.min(w, h) / 45)), out = new Float32Array(g.length);
  for (let y = 0; y < h; y++) { const y0 = y - r < 0 ? 0 : y - r, y1 = y + r + 1 > h ? h : y + r + 1;
    for (let x = 0; x < w; x++) { const x0 = x - r < 0 ? 0 : x - r, x1 = x + r + 1 > w ? w : x + r + 1, n = (x1 - x0) * (y1 - y0);
      const m = (S[y1 * W + x1] - S[y0 * W + x1] - S[y1 * W + x0] + S[y0 * W + x0]) / n, q = (Q[y1 * W + x1] - Q[y0 * W + x1] - Q[y1 * W + x0] + Q[y0 * W + x0]) / n;
      const sd = Math.sqrt(q - m * m > 0 ? q - m * m : 0); out[y * w + x] = g[y * w + x] > m * (1 + k * (sd / 128 - 1)) ? 255 : 0; } }
  return out;
}
function unsharp(g, w, h, amt = 1.2){   // enfoque para fotos movidas o borrosas
  const { S } = integrals(g, w, h), W = w + 1, r = Math.max(1, Math.round(w / 900)), out = new Float32Array(g.length);
  for (let y = 0; y < h; y++) { const y0 = y - r < 0 ? 0 : y - r, y1 = y + r + 1 > h ? h : y + r + 1;
    for (let x = 0; x < w; x++) { const x0 = x - r < 0 ? 0 : x - r, x1 = x + r + 1 > w ? w : x + r + 1, n = (x1 - x0) * (y1 - y0);
      const m = (S[y1 * W + x1] - S[y0 * W + x1] - S[y1 * W + x0] + S[y0 * W + x0]) / n; out[y * w + x] = g[y * w + x] + amt * (g[y * w + x] - m); } }
  return out;
}
/* busca la etiqueta (la zona clara más grande) dentro de la foto */
function findLabel(src){
  const W = src.width, H = src.height, sw = 160, sh = Math.max(1, Math.round(H * sw / W)), c = mk(sw, sh);
  c.getContext('2d').drawImage(src, 0, 0, sw, sh);
  const g = grayOf(c), hist = new Uint32Array(256); for (const v of g) hist[v | 0]++;
  let sum = 0; for (let v = 0; v < 256; v++) sum += v * hist[v];
  let sB = 0, wB = 0, best = 0, thr = 128;   // umbral de Otsu
  for (let v = 0; v < 256; v++) { wB += hist[v]; if (!wB) continue; const wF = g.length - wB; if (!wF) break; sB += v * hist[v]; const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; thr = v; } }
  const mask = new Uint8Array(g.length); for (let i = 0; i < g.length; i++) mask[i] = g[i] > thr ? 1 : 0;
  const seen = new Uint8Array(g.length); let bestC = null;
  for (let i = 0; i < g.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let n = 0, x0 = sw, y0 = sh, x1 = 0, y1 = 0; const st = [i]; seen[i] = 1;
    while (st.length) { const p = st.pop(), x = p % sw, y = (p / sw) | 0; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - sw, p + sw]) if (q >= 0 && q < g.length && mask[q] && !seen[q] && Math.abs((q % sw) - x) <= 1) { seen[q] = 1; st.push(q); } }
    if (!bestC || n > bestC.n) bestC = { n, x0, y0, x1, y1 };
  }
  if (!bestC) return null;
  const frac = ((bestC.x1 - bestC.x0 + 1) * (bestC.y1 - bestC.y0 + 1)) / g.length;
  if (frac < 0.02 || frac > 0.8) return null;
  const k = W / sw, mx = (bestC.x1 - bestC.x0) * 0.06 + 2, my = (bestC.y1 - bestC.y0) * 0.06 + 2;
  const x = Math.max(0, (bestC.x0 - mx) * k), y = Math.max(0, (bestC.y0 - my) * k);
  return { x, y, w: Math.min(W, (bestC.x1 + mx + 1) * k) - x, h: Math.min(H, (bestC.y1 + my + 1) * k) - y };
}
/* recorta, agranda, gira y trata */
function prep(src, r, kind, scale, rot = 0){
  const maxW = 4200, sc = Math.min(scale, maxW / r.w), w = r.w * sc, h = r.h * sc;
  let c = mk(w, h); const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
  x.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  if (rot) { const c2 = rot % 180 ? mk(c.height, c.width) : mk(c.width, c.height), x2 = c2.getContext('2d'); x2.translate(c2.width / 2, c2.height / 2); x2.rotate(rot * Math.PI / 180); x2.drawImage(c, -c.width / 2, -c.height / 2); c = c2; }
  if (kind === 'v1') {
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) { let g = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]; g = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128)); a[i] = a[i + 1] = a[i + 2] = g; }
    c.getContext('2d').putImageData(d, 0, 0); return c;
  }
  let g = level(grayOf(c));
  if (kind === 'sauvola') g = sauvola(g, c.width, c.height);
  if (kind === 'otsu') {   // blanco y negro con un único corte: sencillo, va bien en etiquetas limpias
    const hist = new Array(256).fill(0); for (const v of g) hist[v | 0]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 128; const N = g.length;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = t; } }
    for (let i = 0; i < g.length; i++) g[i] = g[i] > th ? 255 : 0;
  }
  if (kind === 'sharp') g = sauvola(level(unsharp(g, c.width, c.height)), c.width, c.height, 0.12);
  putGray(c, g); return c;
}

/* ---------- leer ---------- */
/* ---------- LISTADOS: varias direcciones en una misma imagen (una por fila) ---------- */
const NOPRIO = /\bno\s*-?\s*prioritari\w*/ig;
function rowFloor(t){   // «29 19» → «2º 1ª», «19» → «1º», «39 24» → «3º 2ª», «Planta Baja», «Bajo B»
  const named = t.match(/\b(planta\s+baja|bajos?(\s+[a-z])?\b|baixos?|[aá]tico|àtic|entlo\.?|entresuelo|local)/i);
  if (named) return named[0].replace(/^./, c => c.toUpperCase());
  const w = t.split(/[\s,]+/).filter(Boolean);
  const pl = x => { const m = x.match(/^(\d{1,2})[º°o9]$/) || x.match(/^(\d{1,2})$/); return m ? (m[1].length === 2 && /[90]$/.test(m[1]) ? m[1][0] : m[1]) : null; };
  const pt = x => { const m = x.match(/^(\d)[ªa4*]?$/) || x.match(/^([a-hA-H])$/); return m ? m[1].toUpperCase() : null; };
  const f = w[0] && pl(w[0]); if (!f) return fixFloor(t.trim());
  const p = w[1] && pt(w[1]);
  return f + 'º' + (p ? ' ' + p + (/\d/.test(p) ? 'ª' : '') : '');
}
function parseRow(raw, opts = {}){
  let t = clean(raw).replace(/^\d{1,3}[.)]?\s+(?=\p{L})/u, '');   // número de fila del listado
  t = fixType(t);
  const m = t.match(STREET_RE); if (!m) return null;
  t = t.slice(m.index + m[1].length);
  const prio = PRIO_RE.test(t.replace(NOPRIO, ''));
  t = t.replace(NOPRIO, ' ').replace(/\(?\b(prioritari\w*|amazon|urgente)\b\)?/ig, ' ').replace(/\s+/g, ' ').trim();
  const nm = t.match(/^(.+?)[,\s]+(\d{1,4}[a-zA-Z]?|s\/n)\b[,\s]*(.*)$/i);
  if (!nm) return { addr: tc(t.replace(/[,\s]+$/, '')), cp: '', city: '', extra: '', prio, warn: ['Sin número de portal.'], good: false };
  const addr = tc(nm[1].replace(/[,\s]+$/, '')) + ' ' + nm[2];
  let rest = fixDigits(nm[3]); const cpm = rest.match(CP_RE);
  let floor = cpm ? rest.slice(0, cpm.index) : rest.replace(/[A-ZÀ-Ú][\p{L}' ]+$/u, '');
  let city = cpm ? rest.slice(cpm.index + 5) : rest.slice(floor.length);
  floor = floor.replace(/[,\s]+$/, '').trim(); city = clean(city.replace(/^[,\s-]+/, ''));
  const warn = [];
  if (!cpm) warn.push('Falta el código postal en esta fila.');
  if (cpm && opts.area && !cpm[0].startsWith(opts.area)) warn.push('El CP no es de tu zona.');
  return { addr, cp: cpm ? cpm[0] : '', city: city ? tc(city) : '', extra: floor ? rowFloor(floor) : '', prio, warn, good: !warn.length };
}
function parseList(L, opts = {}){
  const rows = [];
  for (const l of L) {
    const t = clean(l.t); if (!t) continue;
    const r = parseRow(t, opts);
    if (r) { r.nc = l.nc ?? 100; rows.push(r); continue; }
    // continuación de la fila anterior («del Vallès»): solo texto, sin números
    const last = rows[rows.length - 1];
    if (last && !/\d/.test(t) && t.length >= 4 && t.length < 40 && /^[\p{L}' ]+$/u.test(t) && last.city) last.city = tc(clean(last.city + ' ' + t.replace(NOPRIO, '').replace(/\bprioritari\w*/ig, '')));
  }
  for (const r of rows) if (r.good && r.nc < 70) { r.good = false; r.warn.push('Número poco claro: míralo en la foto.'); }
  // es un listado solo si 2+ filas llevan calle y CP en la misma línea y no hay marcas de etiqueta
  // (una etiqueta normal tiene remitente + destinatario: eso NO es un listado)
  if (L.some(l => DEST_RE.test(l.t) || SEND_RE.test(l.t))) return null;
  return rows.filter(r => r.cp).length >= 2 ? rows : null;
}
async function rec(sched, c){ const { data } = await sched.addJob('recognize', c, {}, { text: true, blocks: true }); return data; }
function linesOf(data){
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) { const nw = (l.words || []).filter(w => /^\d{1,5}[a-zA-Z]?[,.]?$/.test(w.text)); out.push({ t: l.text.trim(), h: l.bbox.y1 - l.bbox.y0, nc: nw.length ? Math.min(...nw.map(w => w.confidence)) : 100, nw: nw.map(w => ({ t: w.text, c: w.confidence })) }); }
  return out.length ? out : (data.text || '').split('\n').map(t => ({ t, h: 0 }));
}
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

async function read(sched, src, opts = {}){
  const full = { x: 0, y: 0, w: src.width, h: src.height };
  if (opts.legacy) {   // v1: como antes
    const c = prep(src, full, 'v1', Math.max(1, Math.min(3, 1800 / src.width)));
    const data = await rec(sched, c), p = parseV1(data.text || '');
    return { p, text: data.text, conf: data.confidence, tries: ['v1'] };
  }
  const lab = opts.noFind ? null : findLabel(src);
  let rect = lab || full, best = null; const tries = [];
  const base = r => Math.max(1, Math.min(4, 2000 / r.w));
  const run = async (kind, scale, rot = 0, rr = rect) => {
    if (!rot && tries.filter(t => !t.includes('@')).length >= (opts.fast ? 3 : 5)) return { p: { good: false }, conf: 0, chars: 0, h: 0 };   // tope de pasadas
    const data = await rec(sched, prep(src, rr, kind, scale, rot)), L = linesOf(data);
    const p = parse(L, opts), conf = data.confidence || 0;
    const res = { list: parseList(L, opts), p, text: data.text, conf, kind, scale, rot, rect: rr, h: median(L.map(l => l.h).filter(h => h > 3)), chars: ((data.text || '').match(/[a-z0-9]/gi) || []).length };
    res.score = p.score + conf / 50;
    tries.push(`${kind}${rot ? '@' + rot : ''}×${scale.toFixed(1)}`);
    if (!best || res.score > best.score) best = res;
    return res;
  };
  // SEGURIDAD: solo se da por buena si DOS lecturas con tratamientos distintos coinciden
  // en calle, número y CP. Si no, va a «Por revisar» con aviso. Nunca se acepta sola una lectura dudosa.
  const ok = r => r.p.good && r.conf >= 62;
  const nums = r => (r.p.addr.match(/\d+/g) || []).join('-') + '|' + r.p.cp;
  const name = r => r.p.addr.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  const sameName = (a, b) => { const x = name(a), y = name(b); if (x === y) return true; if (Math.abs(x.length - y.length) > 2) return false; let d = 0; for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) d++; return d <= 2 || lev(x, y) <= 2; };
  const key = r => nums(r);
  const oks = []; let agreed = null;
  const check = r => { if (!ok(r)) return false; const m = oks.find(o => key(o) === key(r) && sameName(o, r)); if (m) agreed = m.conf >= r.conf ? m : r; oks.push(r); return !!agreed; };
  const fin = () => {
    if (agreed) return { ...agreed, tries, label: !!lab, confirmed: true };
    const msg = oks.length > 1 ? 'Las lecturas no coinciden entre sí: compruébala con la foto.' : oks.length ? 'Solo una lectura clara: compruébala con la foto.' : '';
    const p = { ...best.p, good: false, warn: [...best.p.warn, ...(best.p.soft || []), ...(msg ? [msg] : [])] };
    return { ...best, p, tries, label: !!lab, confirmed: false };
  };
  let r = await run('level', base(rect));
  if (r.h && r.h < 26 && rect.w * base(rect) < 4000) { r = await run('level', Math.min(8, base(rect) * Math.min(3, 34 / r.h))); }
  // LISTADO: cada fila tiene que salir igual en dos lecturas distintas para entrar sola
  if (r.list) {
    const first = r; let other = await run('sauvola', r.scale);
    if (!other.list) other = await run('sharp', r.scale);
    const k2 = x => (x.addr.match(/\d+/g) || []).join('-') + '|' + x.cp;
    const nm = x => x.addr.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
    const rows = first.list.map(x => {
      const y = (other.list || []).find(o => k2(o) === k2(x) && (nm(o) === nm(x) || lev(nm(o), nm(x)) <= 2));
      const confirmed = !!y && x.good && y.good;
      return { ...x, confirmed, warn: confirmed || !x.good ? x.warn : [...x.warn, 'Las dos lecturas no coinciden: compruébala con la foto.'] };
    });
    return { ...first, list: rows, tries, label: !!lab, confirmed: false };
  }
  check(r);
  for (const k of ['sauvola', 'otsu', 'sharp']) { if (opts.fast && k === 'sharp') break; r = await run(k, best.scale); if (check(r)) return fin(); }
  if (opts.fast) return fin();
  if (lab) { r = await run('level', base(full), 0, full); if (check(r)) return fin(); }
  if (!oks.length && !(best.p.addr && /d/.test(best.p.addr) && best.p.cp && best.p.cp.startsWith(opts.area || ''))) for (const rot of [90, 270]) {
    r = await run('level', base(rect), rot); check(r);
    if (ok(r)) { r = await run('sauvola', base(rect), rot); if (check(r)) return fin(); break; }
  }
  return fin();
}

return { read, parse, parseV1, PRIO_RE, CP_RE, findLabel, prep };
})();
