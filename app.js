/* Elek Analizi — granül ve toz elek analizi (PWA, çevrimdışı, veriler cihazda) */
'use strict';

const APP_ID = 'elek-analizi';
const DATA_VERSION = 3; // v3: toz elek açıklıkları da mm

const TYPES = {
  granul: { label: 'Granül analizi', short: 'Granül', unit: 'mm', defaults: [2.5, 2.24, 2.2, 2, 1.8, 1.6, 1.4, 1, 0.8, 0.6, 0.5], sizeDecimals: 3 },
  toz: { label: 'Toz analizi', short: 'Toz', unit: 'mm', defaults: [0.4, 0.25, 0.15, 0.1, 0.075, 0.063, 0.045], sizeDecimals: 3 },
};

/* ---------- küçük yardımcılar ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

function parseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/\s/g, '');
  if (!s) return null;
  // "1.234,5" -> 1234.5 ; "1,5" -> 1.5 ; "1.5" -> 1.5
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return NaN;
  return Number(s);
}
const fmt = (n, d = 2) => (n === null || n === undefined || !Number.isFinite(n)) ? '—' :
  n.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
function fmtSize(n, type) {
  if (!Number.isFinite(n)) return '—';
  const d = 3; // açıklıklar mm, en fazla 3 ondalık
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d });
}
/* Ana birim mm; µm her zaman yanında */
const fmtUm = (mm) => (Math.round(mm * 10000) / 10).toLocaleString('tr-TR', { maximumFractionDigits: 1, useGrouping: false });
const sizeU = (n) => `${fmtSize(n)} mm (${fmtUm(n)} µm)`;
const fmtMmUm = (n) => `${fmtSize(n)} mm · ${fmtUm(n)} µm`;
const fmtDate = (iso) => { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };

const store = {
  get(k, def) { try { const v = localStorage.getItem('elek.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem('elek.' + k, JSON.stringify(v)); } catch { /* depolama dolu/kapalı */ } },
};

/* ---------- IndexedDB ---------- */
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open(APP_ID, 1);
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' }); };
      r.onsuccess = () => { this._db = r.result; res(this._db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('records', mode); const s = t.objectStore('records');
      let out; Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', (s) => new Promise((res) => { const r = s.getAll(); r.onsuccess = () => res(r.result || []); })); },
  put(rec) { return this.tx('readwrite', (s) => { s.put(rec); }); },
  del(id) { return this.tx('readwrite', (s) => { s.delete(id); }); },
};

/* ---------- hesap ---------- */
function compute(rec) {
  const type = rec.type;
  const T = parseNum(rec.total);
  const sieves = [...rec.sieves].sort((a, b) => b.size - a.size);
  const warnings = [];
  const totalOk = Number.isFinite(T) && T > 0;
  let filled = 0;
  const rows = sieves.map((s, i) => {
    const w = parseNum(s.w);
    if (Number.isFinite(w)) filled++;
    return {
      size: s.size,
      upper: i === 0 ? null : sieves[i - 1].size,
      w: Number.isFinite(w) ? w : null,
      bad: Number.isNaN(w) || (Number.isFinite(w) && w < 0),
    };
  });
  const panW = parseNum(rec.pan);
  const pan = { w: Number.isFinite(panW) ? panW : null, bad: Number.isNaN(panW) || (Number.isFinite(panW) && panW < 0), lower: sieves.length ? sieves[sieves.length - 1].size : null };
  if (pan.w !== null) filled++;

  const sumW = rows.reduce((a, r) => a + (r.w || 0), 0) + (pan.w || 0);
  let cum = 0;
  rows.forEach((r) => {
    r.pct = totalOk && r.w !== null ? (r.w / T) * 100 : (totalOk ? 0 : null);
    if (totalOk) { cum += r.pct; r.cum = cum; r.pass = 100 - cum; } else { r.cum = r.pass = null; }
  });
  pan.pct = totalOk ? ((pan.w || 0) / T) * 100 : null;
  const loss = totalOk ? T - sumW : null;
  const lossPct = totalOk ? (loss / T) * 100 : null;

  if (rows.some((r) => r.bad) || pan.bad) warnings.push({ k: 'err', t: 'Bazı ağırlıklar geçerli bir sayı değil ya da negatif. Kırmızı alanları düzeltin.' });
  if (!totalOk && filled > 0) warnings.push({ k: 'warn', t: 'Yüzdelerin hesaplanması için önce "Toplam numune ağırlığı" alanını doldurun.' });
  if (totalOk && loss < -1e-9) warnings.push({ k: 'err', t: `Tartılan ağırlıkların toplamı (${fmt(sumW)} g), toplam numune ağırlığından ${fmt(-loss)} g fazla. Tartımları kontrol edin.` });
  else if (totalOk && filled > 0 && lossPct > 1) warnings.push({ k: 'warn', t: `Eleme kaybı %${fmt(lossPct)} (${fmt(loss)} g). %1'in üzerinde; tozuma, elekte kalan malzeme veya tartım hatası olabilir.` });
  if (totalOk && filled > 0 && loss >= -1e-9 && lossPct <= 1 && filled === rows.length + 1) warnings.push({ k: 'ok', t: `Kütle dengesi uygun: kayıp %${fmt(lossPct)}.` });
  if (totalOk && filled > 0 && filled < rows.length + 1) warnings.push({ k: 'info', t: 'Boş bırakılan ağırlık alanları 0 g kabul edildi.' });

  // D değerleri (geçen %'ye göre, log-açıklık üzerinde doğrusal enterpolasyon)
  const pts = totalOk && filled ? rows.map((r) => ({ x: r.size, y: r.pass })) : [];
  const dval = (p) => {
    if (!pts.length) return { v: null };
    // pts: büyükten küçüğe açıklık, geçen % azalır
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if ((a.y >= p && b.y <= p) && a.y !== b.y) {
        const t = (a.y - p) / (a.y - b.y);
        return { v: Math.exp(Math.log(a.x) + t * (Math.log(b.x) - Math.log(a.x))) };
      }
    }
    if (pts[0].y < p) return { v: null, note: '>' + fmtSize(pts[0].x, type) };
    if (pts[pts.length - 1].y > p) return { v: null, note: '<' + fmtSize(pts[pts.length - 1].x, type) };
    const hit = pts.find((q) => q.y === p); return hit ? { v: hit.x } : { v: null };
  };
  const D = { d10: dval(10), d50: dval(50), d90: dval(90) };
  return { type, T: totalOk ? T : null, totalBad: Number.isNaN(T) || (Number.isFinite(T) && T <= 0), rows, pan, sumW, loss, lossPct, warnings, filled, D };
}

/* ---------- durum ----------
   Bir kayıt = bir numune. Numunenin iki bölümü olabilir: granül analizi ve (ardından) toz analizi.
   { id, name, date, note, createdAt, updatedAt, v:2,
     granul: { total, sieves:[{size,w}], pan } | null,
     toz:    { method, total, sieves:[{size,w}], pan } | null } */
const ORDER = ['granul', 'toz'];
const state = {
  type: store.get('lastType', 'granul'),
  view: 'form',
  draft: null,
  records: [],
  filter: 'all',
  q: '',
  selecting: false,
  selected: new Set(),
};

function getSieveDefaults(type) {
  const s = store.get('sieves.' + type, null);
  return Array.isArray(s) && s.length ? s : TYPES[type].defaults.slice();
}
function blankPart(type) {
  const p = { total: '', sieves: getSieveDefaults(type).map((size) => ({ size, w: '' })), pan: '' };
  if (type === 'toz') p.method = 'Kuru';
  return p;
}
function blankDraft() {
  return { id: null, name: '', date: todayISO(), note: '', granul: blankPart('granul'), toz: blankPart('toz') };
}
/* Varsayılan elek serisi güncellendiğinde: cihazda kayıtlı özel seriyi sıfırla, boş taslakları yeni seriye geçir */
const DEFAULTS_VERSION = 3;
/* Toz biriminin µm'den mm'ye geçişi: cihazdaki ayarlar ve taslak bir kez çevrilir */
function migrateTozUnit() {
  if (store.get('tozUnit', 'um') === 'mm') return;
  const conv = (a) => (Array.isArray(a) ? a.map((v) => Math.round(v / 1000 * 1e6) / 1e6) : a);
  const sv = store.get('sieves.toz', null); if (Array.isArray(sv)) store.set('sieves.toz', conv(sv));
  const cu = store.get('custom.toz', null); if (Array.isArray(cu)) store.set('custom.toz', conv(cu));
  const dr = store.get('draft.v2', null);
  if (dr && dr.toz && Array.isArray(dr.toz.sieves)) { dr.toz.sieves = umSievesToMm(dr.toz.sieves); store.set('draft.v2', dr); }
  store.set('tozUnit', 'mm');
}
function migrateSieveDefaults() {
  migrateTozUnit();
  if (store.get('defaultsVersion', 1) >= DEFAULTS_VERSION) return;
  ORDER.forEach((t) => { try { localStorage.removeItem('elek.sieves.' + t); } catch {} });
  const saved = store.get('draft.v2', null);
  if (saved && saved.granul && saved.toz) {
    ORDER.forEach((t) => { if (!partHasData(saved[t])) saved[t] = blankPart(t); });
    store.set('draft.v2', saved);
  }
  store.set('defaultsVersion', DEFAULTS_VERSION);
}
function draft() {
  if (!state.draft) {
    migrateSieveDefaults();
    const saved = store.get('draft.v2', null);
    state.draft = saved && saved.granul && saved.toz ? saved : blankDraft();
  }
  return state.draft;
}
const part = (type = state.type) => draft()[type];
const partInput = (p, type) => ({ ...p, type }); // compute() girdisi
function partHasData(p) {
  if (!p) return false;
  const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';
  return has(p.total) || has(p.pan) || (p.sieves || []).some((s) => has(s.w));
}
let draftTimer = null;
function saveDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(() => store.set('draft.v2', draft()), 250); }
const recParts = (rec) => ORDER.filter((t) => rec[t] && partHasData(rec[t]));
function partTitle(rec, type) {
  const p = rec[type];
  return TYPES[type].label + (type === 'toz' && p && p.method ? ` (${p.method} eleme)` : '');
}

/* ---------- ikonlar ---------- */
const I = {
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 14h8M8 17h5"/></svg>',
  img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/></svg>',
  xls: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/></svg>',
  app: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7l8-4 8 4-8 4z"/><path d="M4 12l8 4 8-4M4 17l8 4 8-4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  sieve: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 4v4M12 10v4M16 16v4"/></svg>',
};

/* ---------- görünüm: analiz formu ---------- */
function rangeLabel(r) {
  if (r.upper === null) return `${fmtSize(r.size)} mm üzeri (> ${fmtUm(r.size)} µm)`;
  return `${fmtSize(r.size)} – ${fmtSize(r.upper)} mm arası (${fmtUm(r.size)} – ${fmtUm(r.upper)} µm)`;
}
function rangeUm(r) { return r.upper === null ? `> ${fmtUm(r.size)}` : `${fmtUm(r.size)} – ${fmtUm(r.upper)}`; }
function rangeShort(r, type) {
  if (r.upper === null) return `> ${fmtSize(r.size, type)}`;
  return `${fmtSize(r.size, type)} – ${fmtSize(r.upper, type)}`;
}

function statusChip(type) {
  const p = part(type); const c = compute(partInput(p, type));
  const done = c.T && c.filled;
  const txt = done ? 'girildi' : partHasData(p) ? 'eksik' : 'boş';
  const cls = done ? 'ok' : partHasData(p) ? 'warn' : '';
  return `<button type="button" class="pstat ${cls}" data-goto="${type}" aria-current="${state.type === type}">
    <span class="n">${ORDER.indexOf(type) + 1}</span><span><b>${TYPES[type].label}</b><small>${txt}</small></span></button>`;
}

function renderForm() {
  const d = draft();
  const type = state.type;
  const p = part();
  const t = TYPES[type];
  const sorted = [...p.sieves].sort((a, b) => b.size - a.size);
  const last = sorted[sorted.length - 1];
  const html = `
  ${backupBannerHTML()}
  ${d.id ? `<div class="edit-flag" style="margin-bottom:12px"><span>Kayıtlı numuneyi düzenliyorsunuz: <b>${esc(d.name || 'adsız')}</b></span><button class="btn small" data-act="newBlank" type="button">Yeni numune</button></div>` : ''}
  <div class="grid two">
    <div class="grid">
      <section class="card">
        <h2><span class="step">1</span>Numune bilgileri</h2>
        <p class="hint">Bir kez girilir; <b>granül ve toz analizi aynı numuneye</b> kaydedilir ve raporda birlikte sunulur.</p>
        <div class="field"><label for="f-name">Numune adı / kodu</label>
          <input type="text" id="f-name" data-f="name" value="${esc(d.name)}" placeholder="örn. Parti 1245 – Silo 2" autocomplete="off"></div>
        <div class="row2">
          <div class="field"><label for="f-date">Analiz tarihi</label><input type="date" id="f-date" data-f="date" value="${esc(d.date)}"></div>
          <div class="field"><label for="f-note">Not <span class="muted" style="font-weight:400">(isteğe bağlı)</span></label>
            <input type="text" id="f-note" data-f="note" value="${esc(d.note)}" placeholder="örn. operatör, nem" autocomplete="off"></div>
        </div>
        <div class="pstats" id="pstats">${ORDER.map(statusChip).join('')}</div>
      </section>

      <section class="card total-input">
        <h2><span class="step">2</span>${t.label}: toplam numune ağırlığı</h2>
        <p class="hint">${type === 'toz' ? 'Toz analizine giren numunenin tartılan ağırlığı.' : 'Granül analizine giren numunenin tartılan ağırlığı.'} <b>Bu analizdeki tüm yüzdeler bu değere göre hesaplanır.</b></p>
        <div class="unit-input" id="totalWrap"><input type="text" inputmode="decimal" id="f-total" data-pf="total" value="${esc(p.total)}" placeholder="örn. 100,00" aria-label="${t.label} toplam numune ağırlığı (gram)"><span class="u">g</span></div>
        ${type === 'toz' ? `<div class="field" style="margin:12px 0 0"><label>Eleme yöntemi</label><div class="chips" role="group">
            ${['Kuru', 'Yaş'].map((m) => `<button type="button" class="chip" data-method="${m}" aria-pressed="${p.method === m}">${m} eleme</button>`).join('')}
          </div></div>` : ''}
      </section>

      <section class="card">
        <div class="sieve-head">
          <div>
            <h2><span class="step">3</span>${t.label}: elek üstü ağırlıklar</h2>
            <p class="hint">Her eleğin <b>üstünde kalan</b> malzemenin ağırlığını yazın. Sıra, elek kulesindeki gibi büyükten küçüğe. En alttaki <b>elek altı (tava)</b> alanını da doldurun.</p>
          </div>
          <button class="btn small" type="button" data-act="editSieves" title="Elek açıklıklarını değiştir">${I.sieve}Elekleri düzenle</button>
        </div>
        <div id="sieveRows">
          ${sorted.map((s, i) => {
            const r = { size: s.size, upper: i === 0 ? null : sorted[i - 1].size };
            return `<div class="srow" data-row="${i}">
              <div><div class="lbl">${sizeU(s.size, type)} elek üstü</div><div class="rng">Aralık: ${rangeLabel(r, type)}</div></div>
              <div class="unit-input"><input type="text" inputmode="decimal" data-w="${s.size}" value="${esc(s.w)}" placeholder="0,00" aria-label="${sizeU(s.size, type)} elek üstü ağırlık (gram)"><span class="u">g</span></div>
              <div class="pct empty" data-pct="${s.size}">%—</div>
            </div>`;
          }).join('')}
          <div class="srow pan">
            <div><div class="lbl">Elek altı (tava)</div><div class="rng">Aralık: ${last ? `${fmtSize(last.size)} mm altı (< ${fmtUm(last.size)} µm)` : '—'}</div></div>
            <div class="unit-input"><input type="text" inputmode="decimal" data-pan="1" value="${esc(p.pan)}" placeholder="0,00" aria-label="Elek altı ağırlık (gram)"><span class="u">g</span></div>
            <div class="pct empty" data-pct="pan">%—</div>
          </div>
          <div class="sum-line"><span>Tartılan toplam</span><span class="num" id="sumLine">— g</span></div>
        </div>
      </section>
    </div>

    <div class="sticky-col">
      <section class="card" id="results"></section>
      <div class="actions" style="margin-top:12px">
        ${type === 'granul' ? `<button class="btn" type="button" data-goto="toz" style="flex-basis:100%">Toz analizine geç →</button>` : `<button class="btn" type="button" data-goto="granul" style="flex-basis:100%">← Granül analizine dön</button>`}
        <button class="btn primary" type="button" data-act="save">${d.id ? 'Numuneyi güncelle' : 'Numuneyi kaydet'}</button>
        ${d.id ? '<button class="btn" type="button" data-act="saveAsNew">Yeni numune olarak kaydet</button>' : ''}
        <button class="btn" type="button" data-act="shareDraft">${I.share}Paylaş</button>
        <button class="btn danger" type="button" data-act="clear">Bu analizi temizle</button>
      </div>
    </div>
  </div>`;
  $('#app').innerHTML = html;
  updateLive();
}

function updateLive() {
  const c = compute(partInput(part(), state.type));
  c.rows.forEach((r) => {
    const el = $(`[data-pct="${r.size}"]`);
    if (el) { const has = c.T && r.w !== null; el.textContent = has ? '%' + fmt(r.pct) : '%—'; el.classList.toggle('empty', !has); }
    const inp = $(`[data-w="${r.size}"]`);
    if (inp) inp.parentElement.style.borderColor = r.bad ? 'var(--err)' : '';
  });
  const pe = $('[data-pct="pan"]');
  if (pe) { const has = c.T && c.pan.w !== null; pe.textContent = has ? '%' + fmt(c.pan.pct) : '%—'; pe.classList.toggle('empty', !has); }
  const pi = $('[data-pan]'); if (pi) pi.parentElement.style.borderColor = c.pan.bad ? 'var(--err)' : '';
  const tw = $('#totalWrap'); if (tw) tw.style.borderColor = c.totalBad ? 'var(--err)' : '';
  const sl = $('#sumLine'); if (sl) sl.textContent = c.filled ? `${fmt(c.sumW)} g` : '— g';
  const ps = $('#pstats'); if (ps) ps.innerHTML = ORDER.map(statusChip).join('');
  updateSegMarks();
  $('#results').innerHTML = resultsHTML(c);
  const cv = $('#chart'); if (cv) drawChartInto(cv, c);
}
function updateSegMarks() {
  $$('#typeSeg button').forEach((b) => {
    const ty = b.dataset.type; const c = compute(partInput(part(ty), ty));
    b.innerHTML = `${ORDER.indexOf(ty) + 1}. ${TYPES[ty].label}${c.T && c.filled ? ' <span class="okmark">✓</span>' : ''}`;
  });
}

function resultsHTML(c, d) {
  const t = TYPES[c.type];
  const head = `<h2><span class="step">4</span>${t.label} sonuçları</h2><p class="hint">Otomatik hesaplanır. Yüzdeler bu analizin toplam numune ağırlığına göredir.</p>`;
  if (!c.T || !c.filled) {
    return head + `<div class="empty-state">${!c.T ? '2. adımda <b>toplam numune ağırlığını</b> girin.' : '3. adımda <b>elek üstü ağırlıkları</b> girin.'}<br>Tablo ve grafik burada oluşacak.</div>` +
      c.warnings.map((w) => `<div class="alert ${w.k}">${esc(w.t)}</div>`).join('');
  }
  const dv = (x) => x.v !== null ? `${fmtSize(x.v)}<small class="um">${fmtUm(x.v)} µm</small>` : (x.note ? esc(x.note) : '—');
  return head + `
  <div class="table-wrap"><table class="res">
    <thead><tr><th>Aralık<br>(mm · µm)</th><th>Ağırlık<br>(g)</th><th class="ret">Elek üstü<br>kalan %</th><th>Kümülatif<br>kalan %</th><th>Geçen<br>%</th></tr></thead>
    <tbody>
      ${c.rows.map((r) => `<tr><td>${rangeShort(r, c.type)}<small class="um">${rangeUm(r)} µm</small></td><td class="num">${r.w === null ? '—' : fmt(r.w)}</td><td class="num ret">${fmt(r.pct)}</td><td class="num">${fmt(r.cum)}</td><td class="num">${fmt(r.pass)}</td></tr>`).join('')}
      <tr class="pan"><td>&lt; ${fmtSize(c.pan.lower)} <span class="muted">elek altı</span><small class="um">&lt; ${fmtUm(c.pan.lower)} µm</small></td><td class="num">${c.pan.w === null ? '—' : fmt(c.pan.w)}</td><td class="num ret">${fmt(c.pan.pct)}</td><td class="num">${fmt(100 - c.lossPct)}</td><td class="num">—</td></tr>
      <tr class="tot"><td>Toplam</td><td class="num">${fmt(c.sumW)}</td><td class="num ret">${fmt(100 - c.lossPct)}</td><td></td><td></td></tr>
    </tbody>
  </table></div>
  <div class="balance">
    <span>Toplam numune ağırlığı</span><span class="num">${fmt(c.T)} g</span>
    <span>Tartılan toplam (elek üstleri + elek altı)</span><span class="num">${fmt(c.sumW)} g</span>
    <span class="strong">Eleme kaybı</span><span class="num strong">${fmt(c.loss)} g · %${fmt(c.lossPct)}</span>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="k">D10 (mm)</div><div class="v">${dv(c.D.d10)}</div></div>
    <div class="kpi"><div class="k">D50 (mm)</div><div class="v">${dv(c.D.d50)}</div></div>
    <div class="kpi"><div class="k">D90 (mm)</div><div class="v">${dv(c.D.d90)}</div></div>
  </div>
  <div class="chart-box"><canvas id="chart" aria-label="Granülometri eğrisi: açıklığa karşı geçen yüzde"></canvas></div>
  ${c.warnings.map((w) => `<div class="alert ${w.k}">${esc(w.t)}</div>`).join('')}`;
}

/* ---------- grafik ---------- */
function niceLogTicks(min, max) {
  const out = [];
  const e0 = Math.floor(Math.log10(min)), e1 = Math.ceil(Math.log10(max));
  for (let e = e0; e <= e1; e++) for (const m of [1, 2, 5]) { const v = m * Math.pow(10, e); if (v >= min * 0.999 && v <= max * 1.001) out.push(v); }
  return out;
}
function drawChart(ctx, X, Y, W, H, c, opt = {}) {
  const f = opt.scale || 1;
  const pts = c.rows.filter((r) => r.pass !== null).map((r) => ({ x: r.size, y: r.pass }));
  const pad = { l: 44 * f, r: 14 * f, t: 12 * f, b: 38 * f };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.fillRect(X, Y, W, H);
  if (!pts.length) { ctx.restore(); return; }
  const xs = pts.map((p) => p.x);
  let lo = Math.min(...xs), hi = Math.max(...xs);
  if (lo === hi) { lo /= 2; hi *= 2; }
  const lmin = Math.log10(lo) - 0.08, lmax = Math.log10(hi) + 0.08;
  const px = (x) => X + pad.l + ((Math.log10(x) - lmin) / (lmax - lmin)) * pw;
  const py = (y) => Y + pad.t + (1 - y / 100) * ph;
  ctx.font = `${12 * f}px -apple-system,Segoe UI,Roboto,Arial,sans-serif`;
  ctx.lineWidth = 1 * f;
  // y ızgara
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let y = 0; y <= 100; y += 20) {
    ctx.strokeStyle = y === 0 ? '#9aa4b2' : '#e6e9ee';
    ctx.beginPath(); ctx.moveTo(X + pad.l, py(y)); ctx.lineTo(X + pad.l + pw, py(y)); ctx.stroke();
    ctx.fillStyle = '#5f6b7a'; ctx.fillText(String(y), X + pad.l - 6 * f, py(y));
  }
  // x ızgara (log)
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let ticks = niceLogTicks(Math.pow(10, lmin), Math.pow(10, lmax));
  if (ticks.length < 2) ticks = xs.slice();
  ticks.forEach((v) => {
    ctx.strokeStyle = '#eef0f3'; ctx.beginPath(); ctx.moveTo(px(v), Y + pad.t); ctx.lineTo(px(v), Y + pad.t + ph); ctx.stroke();
    ctx.fillStyle = '#5f6b7a'; ctx.fillText(fmtSize(v, c.type), px(v), Y + pad.t + ph + 6 * f);
  });
  // eksen başlıkları
  ctx.fillStyle = '#18202b'; ctx.font = `600 ${12 * f}px -apple-system,Segoe UI,Roboto,Arial,sans-serif`;
  ctx.fillText(`Elek açıklığı (mm, log ölçek)`, X + pad.l + pw / 2, Y + pad.t + ph + 21 * f);
  ctx.save(); ctx.translate(X + 12 * f, Y + pad.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'middle'; ctx.fillText('Geçen %', 0, 0); ctx.restore();
  // eğri
  const s = [...pts].sort((a, b) => a.x - b.x);
  ctx.strokeStyle = '#0f766e'; ctx.lineWidth = 2.5 * f; ctx.lineJoin = 'round';
  ctx.beginPath(); s.forEach((p, i) => (i ? ctx.lineTo(px(p.x), py(p.y)) : ctx.moveTo(px(p.x), py(p.y)))); ctx.stroke();
  s.forEach((p) => { ctx.beginPath(); ctx.arc(px(p.x), py(p.y), 4.2 * f, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#0f766e'; ctx.lineWidth = 2 * f; ctx.stroke(); });
  ctx.restore();
}
function drawChartInto(cv, c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = cv.clientWidth || 600, h = cv.clientHeight || 260;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawChart(ctx, 0, 0, w, h, c);
}

/* ---------- rapor (PNG / PDF) ---------- */
/* ---------- rapor (PNG / PDF) ---------- */
function reportPage(rec, type, idx, n) {
  const c = compute(partInput(rec[type], type));
  const t = TYPES[type];
  const W = 1240, H = 1754, M = 90; // A4 @150 dpi
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const F = (w, s) => `${w} ${s}px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif`;
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#0f766e'; x.fillRect(0, 0, W, 14);
  let y = M;
  x.fillStyle = '#18202b'; x.font = F(700, 44); x.textBaseline = 'alphabetic'; x.fillText('Elek Analizi Raporu', M, y + 10);
  x.font = F(600, 26); x.fillStyle = '#0f766e'; x.fillText(`${n > 1 ? idx + '. ' : ''}${partTitle(rec, type)}${n > 1 && idx > 1 ? ' (granül analizinin ardından)' : ''}`, M, y + 54);
  if (n > 1) { x.textAlign = 'right'; x.font = F(600, 22); x.fillStyle = '#5f6b7a'; x.fillText(`Sayfa ${idx}/${n}`, W - M, y + 10); x.textAlign = 'left'; }
  y += 100;
  // bilgi bloğu
  const info = [['Numune', rec.name || '—'], ['Tarih', fmtDate(rec.date)]];
  if (rec.note) info.push(['Not', rec.note]);
  if (n > 1) info.push(['Analiz sırası', recParts(rec).map((ty, i) => `${i + 1}. ${TYPES[ty].label}`).join('  →  ')]);
  info.push([`${t.label}: toplam ağırlık`, c.T ? fmt(c.T) + ' g' : '—']);
  x.font = F(400, 24);
  info.forEach(([k, v]) => {
    x.fillStyle = '#5f6b7a'; x.font = F(600, 23); x.fillText(k, M, y + 26);
    x.fillStyle = '#18202b'; x.font = F(400, 24);
    const lines = wrapText(x, String(v), W - M * 2 - 330);
    lines.slice(0, 3).forEach((ln, i) => x.fillText(ln, M + 330, y + 26 + i * 32));
    y += 40 + (Math.min(lines.length, 3) - 1) * 32;
  });
  y += 20;
  // tablo
  const cols = [{ h: 'Aralık: mm (µm)', w: 390, a: 'left' }, { h: 'Ağırlık (g)', w: 140 }, { h: 'Elek üstü %', w: 160 }, { h: 'Kümülatif kalan %', w: 215 }, { h: 'Geçen %', w: 155 }];
  const tw = cols.reduce((a, b) => a + b.w, 0);
  const sx = M; let cx;
  { const bandH = 50 + (c.rows.length + 1) * 46 + 50; x.fillStyle = '#e3f3f1'; x.fillRect(sx + cols[0].w + cols[1].w, y, cols[2].w, bandH); }
  x.fillStyle = '#eef6f5'; x.fillRect(sx, y, cols[0].w + cols[1].w, 50); x.fillRect(sx + cols[0].w + cols[1].w + cols[2].w, y, tw - (cols[0].w + cols[1].w + cols[2].w), 50);
  x.font = F(700, 21); x.fillStyle = '#18202b';
  cx = sx; cols.forEach((col) => { x.textAlign = col.a === 'left' ? 'left' : 'right'; x.fillText(col.h, col.a === 'left' ? cx + 14 : cx + col.w - 14, y + 33); cx += col.w; });
  y += 50;
  const rowsData = c.rows.map((r) => [`${rangeShort(r, type)}  (${rangeUm(r)})`, r.w === null ? '—' : fmt(r.w), fmt(r.pct), fmt(r.cum), fmt(r.pass)]);
  rowsData.push([`< ${fmtSize(c.pan.lower)}  (< ${fmtUm(c.pan.lower)}) elek altı`, c.pan.w === null ? '—' : fmt(c.pan.w), fmt(c.pan.pct), c.T ? fmt(100 - c.lossPct) : '—', '—']);
  x.font = F(400, 23);
  rowsData.forEach((rd, i) => {
    if (i === rowsData.length - 1) { x.fillStyle = '#f5f8f7'; x.fillRect(sx, y, cols[0].w + cols[1].w, 46); x.fillRect(sx + cols[0].w + cols[1].w + cols[2].w, y, tw - (cols[0].w + cols[1].w + cols[2].w), 46); }
    cx = sx; x.fillStyle = '#18202b';
    rd.forEach((v, j) => { const col = cols[j]; x.textAlign = col.a === 'left' ? 'left' : 'right'; x.font = j === 2 ? F(700, 24) : F(400, 23); x.fillStyle = j === 2 ? '#0f766e' : '#18202b'; x.fillText(v, col.a === 'left' ? cx + 14 : cx + col.w - 14, y + 31); cx += col.w; });
    x.strokeStyle = '#dfe4ea'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(sx, y + 46); x.lineTo(sx + tw, y + 46); x.stroke();
    y += 46;
  });
  x.strokeStyle = '#18202b'; x.lineWidth = 3; x.beginPath(); x.moveTo(sx, y); x.lineTo(sx + tw, y); x.stroke();
  x.font = F(700, 23); x.fillStyle = '#18202b';
  cx = sx; ['Toplam', fmt(c.sumW), c.T ? fmt(100 - c.lossPct) : '—', '', ''].forEach((v, j) => { const col = cols[j]; x.fillStyle = j === 2 ? '#0f766e' : '#18202b'; x.textAlign = col.a === 'left' ? 'left' : 'right'; x.fillText(v, col.a === 'left' ? cx + 14 : cx + col.w - 14, y + 34); cx += col.w; });
  y += 92;
  x.textAlign = 'left';
  // denge + D
  const bal = [['Tartılan toplam (elek üstleri + elek altı)', `${fmt(c.sumW)} g`], ['Eleme kaybı', `${fmt(c.loss)} g · %${fmt(c.lossPct)}`]];
  const dv = (d) => d.v !== null ? fmtSize(d.v) : (d.note || '—');
  const du = (d) => d.v !== null ? fmtUm(d.v) : (d.note ? d.note[0] + fmtUm(parseNum(d.note.slice(1))) : '—');
  bal.push(['D10 / D50 / D90', `${dv(c.D.d10)} / ${dv(c.D.d50)} / ${dv(c.D.d90)} mm  (${du(c.D.d10)} / ${du(c.D.d50)} / ${du(c.D.d90)} µm)`]);
  bal.forEach(([k, v]) => { x.font = F(600, 23); x.fillStyle = '#5f6b7a'; x.fillText(k, M, y); x.font = F(700, 24); x.fillStyle = '#18202b'; x.textAlign = 'right'; x.fillText(v, sx + tw, y); x.textAlign = 'left'; y += 40; });
  y += 14;
  // grafik
  const chH = Math.min(560, H - y - 130);
  if (chH > 250) {
    x.strokeStyle = '#dfe4ea'; x.lineWidth = 2; roundRect(x, M, y, tw, chH, 14); x.stroke();
    x.save(); x.beginPath(); roundRect(x, M + 1, y + 1, tw - 2, chH - 2, 13); x.clip();
    drawChart(x, M + 10, y + 10, tw - 20, chH - 20, c, { scale: 1.9 });
    x.restore();
  }
  // altbilgi
  x.font = F(400, 19); x.fillStyle = '#8a94a3'; x.textAlign = 'left';
  x.fillText('Yüzdeler toplam numune ağırlığına göre hesaplanmıştır. Geçen % = 100 − kümülatif kalan %.', M, H - 70);
  x.fillText(`Oluşturulma: ${new Date().toLocaleString('tr-TR')} · Elek Analizi${n > 1 ? ` · Sayfa ${idx}/${n}` : ''}`, M, H - 42);
  return cv;
}

function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function wrapText(ctx, text, maxW) {
  const words = text.split(/\s+/); const lines = []; let cur = '';
  words.forEach((w) => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur); return lines.length ? lines : [''];
}
const canvasBlob = (cv, type, q) => new Promise((res) => cv.toBlob(res, type, q));
function reportPages(rec) {
  const types = recParts(rec);
  return types.map((ty, i) => reportPage(rec, ty, i + 1, types.length));
}
async function makePDF(recs) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  let first = true;
  recs.forEach((r) => reportPages(r).forEach((cv) => {
    if (!first) doc.addPage(); first = false;
    doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
  }));
  return doc.output('blob');
}
async function makePNG(rec) {
  const pages = reportPages(rec);
  if (pages.length === 1) return canvasBlob(pages[0], 'image/png');
  const gap = 24;
  const out = document.createElement('canvas');
  out.width = pages[0].width; out.height = pages.reduce((a, p) => a + p.height, 0) + gap * (pages.length - 1);
  const x = out.getContext('2d'); x.fillStyle = '#dfe4ea'; x.fillRect(0, 0, out.width, out.height);
  let y = 0; pages.forEach((p) => { x.drawImage(p, 0, y); y += p.height + gap; });
  return canvasBlob(out, 'image/png');
}

function partAOA(rec, type, no, n) {
  const c = compute(partInput(rec[type], type)); const t = TYPES[type];
  const dv = (d) => d.v !== null ? Number(d.v.toFixed(4)) : (d.note || '');
  const r2 = (v) => (v === null || !Number.isFinite(v)) ? '' : Math.round(v * 100) / 100;
  return [
    [`${n > 1 ? no + '. ' : ''}${partTitle(rec, type).toLocaleUpperCase('tr')}${n > 1 && no > 1 ? ' (granül analizinin ardından)' : ''}`],
    ['Toplam numune ağırlığı (g)', c.T ?? ''],
    ['Elek açıklığı (mm)', 'Elek açıklığı (µm)', 'Aralık (mm)', 'Aralık (µm)', 'Ağırlık (g)', 'Elek üstü kalan %', 'Kümülatif kalan %', 'Geçen %'],
    ...c.rows.map((r) => [r.size, Math.round(r.size * 10000) / 10, rangeShort(r, type), rangeUm(r), r.w ?? '', r2(r.pct), r2(r.cum), r2(r.pass)]),
    ['Elek altı (tava)', '', `< ${fmtSize(c.pan.lower)}`, `< ${fmtUm(c.pan.lower)}`, c.pan.w ?? '', r2(c.pan.pct), c.T ? r2(100 - c.lossPct) : '', ''],
    ['Toplam', '', '', '', r2(c.sumW), c.T ? r2(100 - c.lossPct) : '', '', ''],
    ['Tartılan toplam (g)', r2(c.sumW)], ['Eleme kaybı (g)', r2(c.loss)], ['Eleme kaybı (%)', r2(c.lossPct)],
    ['D10 (mm)', dv(c.D.d10)], ['D50 (mm)', dv(c.D.d50)], ['D90 (mm)', dv(c.D.d90)],
  ];
}
function makeXLSX(recs) {
  const wb = XLSX.utils.book_new();
  const used = new Set();
  recs.forEach((rec) => {
    const types = recParts(rec);
    let aoa = [['Elek Analizi'], ['Numune', rec.name || ''], ['Tarih', fmtDate(rec.date)], ['Not', rec.note || '']];
    if (types.length > 1) aoa.push(['Analiz sırası', types.map((ty, i) => `${i + 1}. ${TYPES[ty].label}`).join(' → ')]);
    types.forEach((ty, i) => { aoa.push([]); aoa = aoa.concat(partAOA(rec, ty, i + 1, types.length)); });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 28 }, { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 17 }, { wch: 17 }, { wch: 10 }];
    const base = (rec.name || 'Numune').replace(/[\\/?*[\]:]/g, ' ').slice(0, 24).trim() || 'Numune';
    let nm = base, k = 2; while (used.has(nm.toLowerCase())) nm = `${base.slice(0, 22)} ${k++}`;
    used.add(nm.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, nm);
  });
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function makeJSON(recs) {
  return new Blob([JSON.stringify({ app: APP_ID, version: DATA_VERSION, exportedAt: new Date().toISOString(), records: recs }, null, 1)], { type: 'application/json' });
}
function fileBase(recs) {
  const safe = (s) => (s || '').normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (recs.length === 1) return `ElekAnalizi_${safe(recs[0].name) || 'Numune'}_${recs[0].date || todayISO()}`;
  return `ElekAnalizi_${recs.length}_numune_${todayISO()}`;
}

async function shareOrDownload(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return 'shared';
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Dosya indirildi: ' + filename);
  return 'downloaded';
}

/* ---------- paylaşım menüsü ---------- */
function openShareSheet(recs) {
  if (!recs.length) return;
  const one = recs.length === 1;
  sheet(`
    <div class="close-row"><h3>${one ? 'Numuneyi paylaş' : `${recs.length} numuneyi paylaş`}</h3><button class="icon-btn" data-close>${I.x}</button></div>
    <p class="hint">Telefonun paylaşım menüsü açılır; WhatsApp, e-posta vb. seçebilirsiniz.</p>
    <button class="opt" data-fmt="pdf"><span class="ic">${I.pdf}</span><span><b>PDF rapor</b><span>Tablo + grafik, herkes açabilir. Granül ve toz analizi aynı dosyada, sırayla ayrı sayfalarda.</span></span></button>
    ${one ? `<button class="opt" data-fmt="png"><span class="ic">${I.img}</span><span><b>Görsel (PNG)</b><span>WhatsApp'ta doğrudan görünür. İki analiz alt alta, tek görselde.</span></span></button>` : ''}
    <button class="opt" data-fmt="xlsx"><span class="ic">${I.xls}</span><span><b>Excel</b><span>Granül ve toz analizi aynı sayfada alt alta.${one ? '' : ' Her numune ayrı sayfa.'}</span></span></button>
    <button class="opt" data-fmt="json"><span class="ic">${I.app}</span><span><b>Uygulama dosyası</b><span>Karşı taraf da Elek Analizi kullanıyorsa "Yedek &amp; Ayar → Dosyadan içe aktar" ile numuneyi kendi kayıtlarına ekler.</span></span></button>
  `, async (root, close) => {
    $$('[data-fmt]', root).forEach((b) => b.addEventListener('click', async () => {
      const f = b.dataset.fmt; const base = fileBase(recs);
      b.disabled = true;
      try {
        let blob, name;
        if (f === 'pdf') { blob = await makePDF(recs); name = base + '.pdf'; }
        else if (f === 'png') { blob = await makePNG(recs[0]); name = base + '.png'; }
        else if (f === 'xlsx') { blob = makeXLSX(recs); name = base + '.xlsx'; }
        else { blob = makeJSON(recs); name = base + '.elek.json'; }
        close();
        await shareOrDownload(blob, name, 'Elek analizi');
      } catch (e) { console.error(e); toast('Dosya oluşturulamadı: ' + (e.message || e)); b.disabled = false; }
    }));
  });
}

/* ---------- modal yardımcıları ---------- */
function sheet(inner, onMount) {
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${inner}</div>`;
  document.body.appendChild(ov); document.body.style.overflow = 'hidden';
  const close = () => { ov.remove(); document.body.style.overflow = ''; };
  ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
  onMount && onMount(ov, close);
  return close;
}
function confirmBox(text, okText = 'Evet', danger = true) {
  return new Promise((res) => {
    sheet(`<h3 style="margin-bottom:8px">${esc(text)}</h3><div class="actions" style="margin-top:14px"><button class="btn" data-no>Vazgeç</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okText)}</button></div>`, (root, close) => {
      $('[data-no]', root).onclick = () => { close(); res(false); };
      $('[data-yes]', root).onclick = () => { close(); res(true); };
      root.addEventListener('click', (e) => { if (e.target === root) res(false); });
    });
  });
}
let toastT;
function toast(msg) {
  $$('.toast').forEach((t) => t.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 3200);
}

/* ---------- elek düzenleyici ---------- */
/* Standart elek kataloğu (mm). Her iki analizde de aç/kapa listesi olarak görünür. */
const STD_SIEVES_MM = [2.5, 2.24, 2.2, 2, 1.8, 1.6, 1.4, 1, 0.8, 0.6, 0.5, 0.4, 0.25, 0.15, 0.1, 0.075, 0.063, 0.045];
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const mmToUnit = (mm) => r6(mm);
function sieveLabel(v) { return { main: `${fmtSize(v)} mm`, alt: `${fmtUm(v)} µm` }; }
function getCustomSieves(type) { const c = store.get('custom.' + type, []); return Array.isArray(c) ? c.filter((n) => Number.isFinite(n) && n > 0) : []; }

function openSieveEditor() {
  const d = part(); const type = state.type; const t = TYPES[type];
  const stdSet = new Set(STD_SIEVES_MM.map((mm) => mmToUnit(mm, type)));
  let custom = getCustomSieves(type).filter((v) => !stdSet.has(v));
  // aktif seri ve ağırlıklar
  const active = new Set(d.sieves.map((s) => s.size));
  const weighted = new Set(d.sieves.filter((s) => String(s.w ?? '').trim() !== '').map((s) => s.size));
  d.sieves.forEach((s) => { if (!stdSet.has(s.size) && !custom.includes(s.size)) custom.push(s.size); });
  const allSizes = () => [...new Set([...stdSet, ...custom])].sort((a, b) => b - a);
  const rowsHTML = () => allSizes().map((v) => {
    const on = active.has(v); const lb = sieveLabel(v, type); const isCustom = !stdSet.has(v);
    return `<div class="trow${on ? ' on' : ''}">
      <button type="button" class="tgl" role="switch" aria-checked="${on}" data-tg="${v}" aria-label="${esc(lb.main)} eleği ${on ? 'açık' : 'kapalı'}"><span class="knob"></span></button>
      <button type="button" class="tlbl" data-tg="${v}"><b>${esc(lb.main)}</b>${lb.alt ? `<small>${esc(lb.alt)}</small>` : ''}${isCustom ? '<span class="ctag">elle eklendi</span>' : ''}${weighted.has(v) ? `<span class="wtag${on ? '' : ' warn'}">${on ? 'ağırlık girili' : 'kapatılırsa ağırlığı silinir'}</span>` : ''}</button>
      ${isCustom ? `<button class="icon-btn danger" data-delc="${v}" title="Listeden kaldır" type="button">${I.trash}</button>` : '<span></span>'}
    </div>`;
  }).join('');
  const countHTML = () => `<b>${active.size}</b> elek açık · sıralama otomatik (büyükten küçüğe), elek altı (tava) otomatik eklenir`;
  sheet(`
    <div class="close-row"><h3>Elekleri düzenle · ${t.label}</h3><button class="icon-btn" data-close>${I.x}</button></div>
    <p class="hint">Kullanacağın elekleri <b>aç</b>, kullanmayacaklarını <b>kapat</b>. Listede olmayan bir elek için aşağıdan elle ekle.</p>
    <div class="tcount" id="eCount">${countHTML()}</div>
    <div class="tquick"><button class="btn small" type="button" data-defaults>Varsayılan seriyi aç</button><button class="btn small" type="button" data-none>Hepsini kapat</button></div>
    <div id="eRows" class="tlist">${rowsHTML()}</div>
    <div class="field" style="margin:14px 0 6px"><label for="eNew">Elle elek ekle (${t.unit})</label>
      <div style="display:flex;gap:8px"><div class="unit-input" style="flex:1"><input type="text" inputmode="decimal" id="eNew" placeholder="${type === 'toz' ? 'örn. 0,09' : 'örn. 3,15'}" aria-label="Yeni elek açıklığı (${t.unit})"><span class="u">${t.unit}</span></div>
      <button class="btn" type="button" data-addc>${I.plus}Ekle</button></div></div>
    <div id="eErr"></div>
    <label style="display:flex;gap:10px;align-items:center;margin:10px 0 12px;font-size:14.5px"><input type="checkbox" class="check" id="eDefault" checked>Bu seriyi sonraki ${t.short.toLowerCase()} analizlerinde de kullan</label>
    <div class="actions"><button class="btn" type="button" data-close>Vazgeç</button><button class="btn primary" type="button" data-apply>Uygula</button></div>
    <p class="hint" style="margin-top:10px">Varsayılan seri: ${t.defaults.map((v) => fmtSize(v)).join(' · ')} mm</p>
  `, (root, close) => {
    const redraw = () => { $('#eRows', root).innerHTML = rowsHTML(); $('#eCount', root).innerHTML = countHTML(); };
    const err = (m) => { $('#eErr', root).innerHTML = m ? `<div class="alert err" style="margin-bottom:8px">${esc(m)}</div>` : ''; };
    const addCustom = () => {
      const inp = $('#eNew', root); const v = parseNum(inp.value);
      if (!Number.isFinite(v) || v <= 0) return err(`Geçerli bir açıklık yazın (sıfırdan büyük, birim ${t.unit}).`);
      if (v > 50) return err(`Birim mm. ${fmtUm(v / 1000)} µm demek istediysen ${fmtSize(v / 1000)} yaz.`);
      const val = r6(v);
      if (!stdSet.has(val) && !custom.includes(val)) custom.push(val);
      active.add(val); inp.value = ''; err(''); redraw();
    };
    root.addEventListener('click', (e) => {
      const tg = e.target.closest('[data-tg]');
      if (tg) { const v = Number(tg.dataset.tg); active.has(v) ? active.delete(v) : active.add(v); err(''); redraw(); return; }
      const dc = e.target.closest('[data-delc]');
      if (dc) { const v = Number(dc.dataset.delc); custom = custom.filter((x) => x !== v); active.delete(v); redraw(); return; }
      if (e.target.closest('[data-addc]')) { addCustom(); return; }
      if (e.target.closest('[data-defaults]')) { active.clear(); TYPES[type].defaults.forEach((v) => { active.add(v); if (!stdSet.has(v) && !custom.includes(v)) custom.push(v); }); redraw(); return; }
      if (e.target.closest('[data-none]')) { active.clear(); redraw(); return; }
      if (e.target.closest('[data-apply]')) {
        if (!active.size) return err('En az bir elek açık olmalı.');
        const sorted = [...active].sort((a, b) => b - a);
        const old = new Map(d.sieves.map((s) => [s.size, s.w]));
        d.sieves = sorted.map((size) => ({ size, w: old.get(size) ?? '' }));
        store.set('custom.' + type, custom);
        if ($('#eDefault', root).checked) store.set('sieves.' + type, sorted);
        saveDraft(); close(); renderForm(); toast(`Elek serisi güncellendi · ${sorted.length} elek`);
      }
    });
    $('#eNew', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } });
  });
}

/* ---------- kayıt işlemleri ---------- */
function cleanPart(p, type) {
  if (!partHasData(p)) return null;
  const num = (v) => { const n = parseNum(v); return Number.isFinite(n) ? n : null; };
  const out = { total: num(p.total), sieves: [...p.sieves].filter((s) => Number.isFinite(s.size) && s.size > 0).sort((a, b) => b.size - a.size).map((s) => ({ size: s.size, w: num(s.w) })), pan: num(p.pan) };
  if (type === 'toz') out.method = p.method === 'Yaş' ? 'Yaş' : 'Kuru';
  return out;
}
function cleanRecord(d) {
  const now = new Date().toISOString();
  return {
    id: d.id || uid(), name: (d.name || '').trim(), date: d.date || todayISO(), note: (d.note || '').trim(),
    granul: cleanPart(d.granul, 'granul'), toz: cleanPart(d.toz, 'toz'),
    createdAt: d.createdAt || now, updatedAt: d.updatedAt || now, v: DATA_VERSION,
  };
}
/* Sürüm 1 kaydı (tek analiz) -> sürüm 2 numune kaydı */
const umSievesToMm = (sv) => (sv || []).map((x) => ({ ...x, size: Math.round(x.size / 1000 * 1e6) / 1e6 }));
function migrateRecord(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.v >= 3) return (r.granul && partHasData(r.granul)) || (r.toz && partHasData(r.toz)) ? r : null;
  if (r.v === 2 || r.granul !== undefined || r.toz !== undefined) {
    if (!((r.granul && partHasData(r.granul)) || (r.toz && partHasData(r.toz)))) return null;
    // v2: toz açıklıkları µm idi -> mm
    return { ...r, toz: r.toz ? { ...r.toz, sieves: umSievesToMm(r.toz.sieves) } : r.toz, v: DATA_VERSION };
  }
  if (!TYPES[r.type] || !Array.isArray(r.sieves)) return null;
  const p = { total: r.total, sieves: r.type === 'toz' ? umSievesToMm(r.sieves) : r.sieves, pan: r.pan }; if (r.type === 'toz') p.method = r.method || 'Kuru';
  return cleanRecord({ id: r.id, name: r.name, date: r.date, note: r.note, createdAt: r.createdAt, updatedAt: r.updatedAt, granul: r.type === 'granul' ? p : null, toz: r.type === 'toz' ? p : null });
}

async function saveCurrent(asNew) {
  const d = draft();
  const withData = ORDER.filter((t) => partHasData(d[t]));
  if (!withData.length) { toast('Kaydetmek için en az bir analizin ağırlıklarını girin'); return; }
  for (const t of withData) {
    const c = compute(partInput(d[t], t));
    const fix = (msg) => { toast(`${TYPES[t].label}: ${msg}`); if (state.type !== t) { state.type = t; store.set('lastType', t); render(); } };
    if (!c.T) return fix('toplam numune ağırlığı eksik');
    if (!c.filled) return fix('elek ağırlıkları eksik');
    if (c.rows.some((r) => r.bad) || c.pan.bad || c.totalBad) return fix('hatalı ağırlık alanlarını düzeltin');
  }
  if (!d.name.trim()) { const ok = await confirmBox('Numune adı boş. Adsız olarak kaydedilsin mi?', 'Kaydet', false); if (!ok) { $('#f-name')?.focus(); return; } }
  const now = new Date().toISOString();
  const isNew = asNew || !d.id;
  const existing = !isNew ? state.records.find((r) => r.id === d.id) : null;
  const rec = cleanRecord({ ...d, id: isNew ? uid() : d.id, createdAt: existing?.createdAt || now, updatedAt: now });
  await DB.put(rec);
  if (isNew) store.set('sinceBackup', store.get('sinceBackup', 0) + 1);
  await loadRecords();
  requestPersist();
  d.id = rec.id; d.createdAt = rec.createdAt; saveDraft();
  renderForm();
  const missing = ORDER.filter((t) => !rec[t]);
  toast((isNew ? 'Numune kaydedildi' : 'Numune güncellendi') + (missing.length ? ` · ${TYPES[missing[0]].label} henüz girilmedi` : ''));
}
function loadIntoForm(rec) {
  const s = (n) => (n === null || n === undefined) ? '' : String(n).replace('.', ',');
  const toDraftPart = (p, type) => {
    if (!p) return blankPart(type);
    const o = { total: s(p.total), sieves: p.sieves.map((x) => ({ size: x.size, w: s(x.w) })), pan: s(p.pan) };
    if (type === 'toz') o.method = p.method || 'Kuru';
    return o;
  };
  state.draft = { id: rec.id, createdAt: rec.createdAt, name: rec.name, date: rec.date, note: rec.note, granul: toDraftPart(rec.granul, 'granul'), toz: toDraftPart(rec.toz, 'toz') };
  store.set('draft.v2', state.draft);
  state.type = recParts(rec)[0] || 'granul'; store.set('lastType', state.type);
  go('form');
}
async function loadRecords() {
  try {
    const raw = await DB.all();
    const out = [];
    for (const r of raw) {
      if (r.v >= DATA_VERSION) { out.push(r); continue; }
      const m = migrateRecord(r); if (m) { await DB.put(m); out.push(m); }
    }
    state.records = out.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } catch (e) { console.error(e); state.records = []; }
  const b = $('#recBadge'); b.textContent = state.records.length; b.classList.toggle('hidden', !state.records.length);
}

/* ---------- görünüm: kayıtlar ---------- */
function partSummary(rec, type) {
  const p = rec[type];
  if (!p) return `<div class="m"><span class="tag ${type} off">${TYPES[type].short}</span>girilmedi</div>`;
  const c = compute(partInput(p, type)); const u = TYPES[type].unit;
  const d50 = c.D.d50.v !== null ? `${fmtSize(c.D.d50.v)} mm (${fmtUm(c.D.d50.v)} µm)` : (c.D.d50.note ? `${c.D.d50.note} ${u}` : '—');
  return `<div class="m"><span class="tag ${type}">${TYPES[type].short}</span>${fmt(c.T)} g${type === 'toz' && p.method ? ' · ' + esc(p.method) : ''} · elek altı %${fmt(c.pan.pct)} · D50 ${d50} · kayıp %${fmt(c.lossPct)}</div>`;
}
function renderRecords() {
  const q = state.q.trim().toLocaleLowerCase('tr');
  const list = state.records.filter((r) => (state.filter === 'all' || (state.filter === 'both' ? (r.granul && r.toz) : r[state.filter])) && (!q || `${r.name} ${r.note}`.toLocaleLowerCase('tr').includes(q)));
  const sel = state.selected;
  $('#app').innerHTML = `
  ${backupBannerHTML()}
  <section class="card">
    <h2 style="margin-bottom:12px">Numuneler <span class="muted" style="font-weight:500;font-size:15px">(${state.records.length})</span></h2>
    <div class="toolbar">
      <input type="text" id="q" placeholder="Numune adı veya notta ara" value="${esc(state.q)}" autocomplete="off">
      <div class="chips">
        ${[['all', 'Tümü'], ['both', 'Granül + Toz'], ['granul', 'Granül var'], ['toz', 'Toz var']].map(([k, l]) => `<button class="chip" type="button" data-filter="${k}" aria-pressed="${state.filter === k}">${l}</button>`).join('')}
      </div>
      ${list.length ? `<button class="btn small" type="button" data-act="toggleSelect">${state.selecting ? 'Seçimi bitir' : 'Çoklu seç'}</button>` : ''}
    </div>
    ${state.selecting ? `<div class="selbar"><span>${sel.size} seçili</span><span style="display:flex;gap:6px">
      <button class="btn small" type="button" data-act="selAll">Tümünü seç</button>
      <button class="btn small primary" type="button" data-act="shareSel" ${sel.size ? '' : 'disabled'}>${I.share}Paylaş</button>
      <button class="btn small danger" type="button" data-act="delSel" ${sel.size ? '' : 'disabled'}>Sil</button></span></div>` : ''}
    <div>
      ${list.length ? list.map((r) => `<div class="rec${state.selecting ? ' sel' : ''}" data-id="${r.id}">
          ${state.selecting ? `<input type="checkbox" class="check" data-sel="${r.id}" ${sel.has(r.id) ? 'checked' : ''} aria-label="Seç">` : ''}
          <div style="min-width:0" data-act="open" role="button" tabindex="0">
            <div class="t">${esc(r.name || 'Adsız numune')} <span class="muted" style="font-weight:500;font-size:14px">· ${fmtDate(r.date)}</span></div>
            ${ORDER.map((t) => partSummary(r, t)).join('')}
          </div>
          ${state.selecting ? '' : `<div class="ops">
            <button class="icon-btn" data-act="share" title="Paylaş" type="button">${I.share}</button>
            <button class="icon-btn" data-act="open" title="Aç / düzenle" type="button">${I.edit}</button>
            <button class="icon-btn danger" data-act="del" title="Sil" type="button">${I.trash}</button></div>`}
        </div>`).join('') : `<div class="empty-state">${state.records.length ? 'Aramaya uyan numune yok.' : 'Henüz kayıt yok. Analiz ekranında sonuçları girip <b>Numuneyi kaydet</b>\'e basın.'}</div>`}
    </div>
  </section>`;
}

/* ---------- görünüm: yedek & ayar ---------- */
function backupBannerHTML() {
  if (!state.records.length) return '';
  const last = store.get('lastBackup', null); const since = store.get('sinceBackup', 0);
  const days = last ? (Date.now() - new Date(last).getTime()) / 864e5 : Infinity;
  if (since === 0 && days < 7) return '';
  if (since < 5 && days < 7) return '';
  const why = !last ? 'Henüz hiç yedek alınmadı.' : `Son yedekten bu yana ${since} yeni numune kaydı var${days >= 7 ? ` (son yedek ${Math.floor(days)} gün önce)` : ''}.`;
  return `<div class="banner"><span>${why} Kayıtlar yalnızca bu cihazda; yedek almanız önerilir.</span><button class="btn small" type="button" data-act="backup">Yedek al</button></div>`;
}
async function renderSettings() {
  const last = store.get('lastBackup', null);
  let persisted = null, est = null;
  try { persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null; } catch {}
  try { est = navigator.storage?.estimate ? await navigator.storage.estimate() : null; } catch {}
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  $('#app').innerHTML = `
  <section class="card settings">
    <h2>Yedekleme</h2>
    <p class="hint">Kayıtlar yalnızca bu cihazda, bu uygulamanın içinde tutulur. Uygulamayı silmek ya da tarayıcıda "site verilerini/çerezleri temizlemek" kayıtları silebilir. Düzenli yedek alın; yedek dosyasını Drive'a veya WhatsApp'a gönderebilirsiniz.</p>
    <div class="balance" style="margin-bottom:12px">
      <span>Numune sayısı</span><span class="num">${state.records.length}</span>
      <span>Son yedek</span><span class="num">${last ? new Date(last).toLocaleString('tr-TR') : 'hiç alınmadı'}</span>
      <span>Kalıcı depolama izni</span><span class="num">${persisted === null ? 'bilinmiyor' : persisted ? 'verildi' : 'verilmedi'}</span>
      ${est ? `<span>Kullanılan alan</span><span class="num">${fmt((est.usage || 0) / 1024, 0)} KB</span>` : ''}
    </div>
    <div class="actions">
      <button class="btn primary" type="button" data-act="backup" ${state.records.length ? '' : 'disabled'}>${I.share}Tüm kayıtları yedekle</button>
      <button class="btn" type="button" data-act="import">Dosyadan içe aktar / geri yükle</button>
    </div>
    <p class="hint" style="margin-top:8px">İçe aktarma mevcut kayıtları silmez; dosyadaki kayıtlar eklenir, aynı kaydın daha yeni sürümü varsa güncellenir. Başkasının paylaştığı "uygulama dosyası" da buradan eklenir.</p>

    <h3>Ana ekrana ekleme</h3>
    ${standalone ? '<div class="alert ok">Uygulama ana ekrandan çalışıyor.</div>' : '<div class="alert info">Şu an tarayıcıda açık. Kalıcı kullanım için ana ekrana ekleyin ve kayıtları hep oradan girin.</div>'}
    <ol>
      <li><b>iPhone / iPad:</b> Safari'de Paylaş <span class="muted">(kare + ok)</span> → <b>Ana Ekrana Ekle</b>. Not: Ana ekrandaki uygulamanın kayıtları Safari'dekinden ayrıdır; ölçümleri hep ana ekrandaki uygulamadan girin.</li>
      <li><b>Android:</b> Chrome menüsü (⋮) → <b>Uygulamayı yükle</b> veya <b>Ana ekrana ekle</b>.</li>
      <li><b>Windows / Linux / Mac (Chrome, Edge):</b> Adres çubuğundaki yükle simgesi veya menü → <b>Uygulamayı yükle</b>.</li>
      <li><b>Mac (Safari):</b> Dosya → <b>Dock'a Ekle</b>.</li>
    </ol>

    <h3>Elek serileri</h3>
    <p class="hint" style="margin-bottom:8px">Granül: ${getSieveDefaults('granul').map((v) => fmtSize(v, 'granul')).join(' · ')} mm<br>Toz: ${getSieveDefaults('toz').map((v) => fmtSize(v)).join(' · ')} mm<br>Değiştirmek için analiz ekranında "Elekleri düzenle".</p>

    <h3>Hesaplama</h3>
    <p class="hint">Her numunede granül ve toz analizi ayrı hesaplanır; her biri kendi toplam ağırlığını kullanır. Kalan % = elek üstü ağırlık ÷ o analizin toplam numune ağırlığı × 100. Kümülatif kalan % = o eleğe kadar (dahil) kalanların toplamı. Geçen % = 100 − kümülatif kalan %. Eleme kaybı = toplam numune ağırlığı − (elek üstleri + elek altı). D10/D50/D90, geçen % eğrisinde log-açıklık üzerinden doğrusal enterpolasyonla bulunur; aralık dışındaysa "&lt;" veya "&gt;" ile gösterilir.</p>
  </section>`;
}
async function doBackup() {
  if (!state.records.length) { toast('Yedeklenecek kayıt yok'); return; }
  const blob = makeJSON(state.records);
  const r = await shareOrDownload(blob, `ElekAnalizi_yedek_${todayISO()}.elek.json`, 'Elek analizi yedeği');
  if (r !== 'cancelled') { store.set('lastBackup', new Date().toISOString()); store.set('sinceBackup', 0); }
  if (state.view === 'settings') renderSettings(); else render();
}
async function doImport(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || data.app !== APP_ID || !Array.isArray(data.records)) throw new Error('Bu dosya bir Elek Analizi dosyası değil.');
    let added = 0, updated = 0, skipped = 0;
    const byId = new Map(state.records.map((r) => [r.id, r]));
    for (const raw of data.records) {
      const m = migrateRecord(raw);
      if (!m) { skipped++; continue; }
      const rec = cleanRecord(m); // alanları normalize et
      const ex = byId.get(rec.id);
      if (!ex) { await DB.put(rec); byId.set(rec.id, rec); added++; }
      else if ((rec.updatedAt || '') > (ex.updatedAt || '')) { await DB.put(rec); updated++; }
      else skipped++;
    }
    await loadRecords();
    toast(`${added} numune eklendi${updated ? `, ${updated} güncellendi` : ''}${skipped ? `, ${skipped} zaten vardı` : ''}`);
    requestPersist();
    render();
  } catch (e) { toast('İçe aktarılamadı: ' + (e.message || e)); }
}

async function requestPersist() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {}
}

/* ---------- yönlendirme ---------- */
function go(view) { state.view = view; if (view !== 'records') { state.selecting = false; state.selected.clear(); } render(); window.scrollTo(0, 0); }
function render() {
  $$('#typeSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.type === state.type)));
  $('#typeSeg').classList.toggle('hidden', state.view !== 'form');
  $('#newBtn').classList.toggle('hidden', state.view !== 'form');
  $$('nav.bottom [data-view]').forEach((b) => { if (b.dataset.view === state.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (state.view === 'form') renderForm();
  else if (state.view === 'records') renderRecords();
  else renderSettings();
}

/* ---------- olaylar ---------- */
function bind() {
  $('#typeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]'); if (!b) return;
    state.type = b.dataset.type; store.set('lastType', state.type); go('form');
  });
  $('nav.bottom').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) go(b.dataset.view); });
  $('#newBtn').addEventListener('click', async () => { if (ORDER.some((t) => partHasData(part(t))) && !draft().id && !(await confirmBox('Yeni numuneye geçilsin mi? Kaydedilmemiş değerler silinir.', 'Yeni numune'))) return; newBlank(); });
  $('#importFile').addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) doImport(f); e.target.value = ''; });

  const app = $('#app');
  app.addEventListener('input', (e) => {
    const t = e.target;
    if (state.view === 'form') {
      const d = draft(); const p = part();
      if (t.dataset.f) { d[t.dataset.f] = t.value; saveDraft(); return; }
      if (t.dataset.pf) { p[t.dataset.pf] = t.value; saveDraft(); updateLive(); return; }
      if (t.dataset.w !== undefined) { const s = p.sieves.find((x) => String(x.size) === t.dataset.w); if (s) s.w = t.value; saveDraft(); updateLive(); return; }
      if (t.dataset.pan) { p.pan = t.value; saveDraft(); updateLive(); return; }
    }
    if (state.view === 'records' && t.id === 'q') { state.q = t.value; const pos = t.selectionStart; renderRecords(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); }
  });
  // Enter ile bir sonraki ağırlık alanına geç
  app.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || state.view !== 'form') return;
    const t = e.target; if (!(t.matches('[data-w],[data-pan],#f-total'))) return;
    e.preventDefault();
    const order = [$('#f-total'), ...$$('[data-w]'), $('[data-pan]')].filter(Boolean);
    const i = order.indexOf(t); if (i >= 0 && order[i + 1]) order[i + 1].focus(); else t.blur();
  });
  app.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.sel) { t.checked ? state.selected.add(t.dataset.sel) : state.selected.delete(t.dataset.sel); renderRecords(); }
  });
  app.addEventListener('click', async (e) => {
    const m = e.target.closest('[data-method]');
    if (m) { part().method = m.dataset.method; saveDraft(); $$('[data-method]').forEach((b) => b.setAttribute('aria-pressed', String(b === m))); return; }
    const g = e.target.closest('[data-goto]');
    if (g) { state.type = g.dataset.goto; store.set('lastType', state.type); go('form'); return; }
    const f = e.target.closest('[data-filter]'); if (f) { state.filter = f.dataset.filter; renderRecords(); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act; const recEl = a.closest('[data-id]'); const rec = recEl ? state.records.find((r) => r.id === recEl.dataset.id) : null;
    if (state.selecting && recEl && act === 'open') { const id = recEl.dataset.id; state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id); renderRecords(); return; }
    switch (act) {
      case 'editSieves': openSieveEditor(); break;
      case 'save': saveCurrent(false); break;
      case 'saveAsNew': saveCurrent(true); break;
      case 'newBlank': newBlank(); break;
      case 'clear': if (await confirmBox(`${TYPES[state.type].label} değerleri silinsin mi? Numune bilgileri ve diğer analiz kalır; kayıtlı numuneler etkilenmez.`, 'Temizle')) {
        draft()[state.type] = blankPart(state.type); saveDraft(); renderForm();
      } break;
      case 'shareDraft': {
        const ok = ORDER.filter((t) => { const c = compute(partInput(part(t), t)); return c.T && c.filled; });
        if (!ok.length) { toast('Paylaşmak için önce ağırlıkları girin'); break; }
        const rec = cleanRecord({ ...draft(), id: draft().id || 'taslak' });
        ORDER.forEach((t) => { if (!ok.includes(t)) rec[t] = null; });
        openShareSheet([rec]); break;
      }
      case 'open': if (rec) loadIntoForm(rec); break;
      case 'share': if (rec) openShareSheet([rec]); break;
      case 'del': if (rec && await confirmBox(`"${rec.name || 'Adsız numune'}" kaydı silinsin mi? Bu işlem geri alınamaz.`, 'Sil')) {
        await DB.del(rec.id);
        if (state.draft && state.draft.id === rec.id) { state.draft.id = null; store.set('draft.v2', state.draft); }
        await loadRecords(); renderRecords(); toast('Numune silindi');
      } break;
      case 'toggleSelect': state.selecting = !state.selecting; state.selected.clear(); renderRecords(); break;
      case 'selAll': { const vis = $$('[data-sel]').map((x) => x.dataset.sel); const all = vis.every((id) => state.selected.has(id)); vis.forEach((id) => all ? state.selected.delete(id) : state.selected.add(id)); renderRecords(); break; }
      case 'shareSel': openShareSheet(state.records.filter((r) => state.selected.has(r.id))); break;
      case 'delSel': if (await confirmBox(`${state.selected.size} numune silinsin mi? Bu işlem geri alınamaz.`, 'Sil')) {
        for (const id of state.selected) await DB.del(id);
        state.selected.clear(); state.selecting = false; await loadRecords(); renderRecords(); toast('Kayıtlar silindi');
      } break;
      case 'backup': doBackup(); break;
      case 'import': $('#importFile').click(); break;
    }
  });
  app.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); } });
  let rT; window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { const cv = $('#chart'); if (cv && state.view === 'form') drawChartInto(cv, compute(partInput(part(), state.type))); }, 150); });
}
function newBlank() {
  state.draft = blankDraft(); state.type = 'granul'; store.set('lastType', 'granul');
  store.set('draft.v2', state.draft);
  go('form');
}

/* ---------- başlat ---------- */
(async function init() {
  bind();
  await loadRecords();
  render();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW kaydı başarısız', e); }
  }
})();
