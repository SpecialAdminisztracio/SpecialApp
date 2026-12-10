/* =====================================================================
   Special Portál – közös kód (Távollétkezelő, Projektnyilvántartás, kezdőlap)
   A jogosultságokat és szabályokat az ADATBÁZIS tartatja be (01–03 szkript);
   a felület csak megjelenít és kényelmi ellenőrzéseket végez.
   Ebbe a fájlba titok NEM kerülhet: a repó nyilvános.
   ===================================================================== */

const SP_CONFIG = {
  SUPABASE_URL: 'https://rkeqjhadxcscpgjxhzit.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJrZXFqaGFkeGNzY3Bnanhoeml0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4MDkwMjEsImV4cCI6MjExMjM4NTAyMX0.SkLlxiTmIY3XMdfpPWPOlSO1C9B7ebs9lLw6AvWDn24',
  // Az értesítő e-maileket küldő Apps Script webalkalmazás címe (adminisztracio@specialevent.hu fiókban).
  // Üresen hagyva az értesítők nem mennek ki, minden más működik.
  EMAIL_RELAY_URL: 'https://script.google.com/macros/s/AKfycbxhxXwQ9fqLrNSXPLwT2oSpMV1OWNNmCZUBgLbEXzkERDMj4N4wo5JgVVk6hNBrmLXBPA/exec',
  APP_NAME: 'Special Portál',
  COMPANY_DOMAIN: 'specialevent.hu',
};

const sb = (window.SP_TEST_CLIENT) ? window.SP_TEST_CLIENT
  : supabase.createClient(SP_CONFIG.SUPABASE_URL, SP_CONFIG.SUPABASE_ANON_KEY);

/* ---------- Általános segédek ---------- */
const SP = {
  me: null,            // a bejelentkezett munkatárs profilja (profiles_visible)
  profiles: [],        // látható aktív profilok
  holidays: new Map(), // 'YYYY-MM-DD' -> tipus
  settings: {},
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function normEmail(e) { return String(e || '').trim().toLowerCase(); }

function ymd(d) {
  const x = (d instanceof Date) ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
function parseYmd(s) { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d, 12); }
function todayYmd() { return ymd(new Date()); }
function addDays(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }
function huDate(s) { if (!s) return ''; return String(s).slice(0, 10).replace(/-/g, '.') + '.'; }
function huDateTime(s) {
  if (!s) return '';
  const d = new Date(s);
  return `${ymd(d).replace(/-/g, '.')}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const HU_MONTHS = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
const HU_DAYS_SHORT = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];

/* Munkanap: hétköznap, nem ünnep/pihenőnap – vagy áthelyezett munkanap (az adatbázis tk_munkanap szabálya) */
function isWorkday(s) {
  const t = SP.holidays.get(s);
  if (t === 'áthelyezett munkanap') return true;
  const dow = parseYmd(s).getDay();
  if (dow === 0 || dow === 6) return false;
  if (t === 'ünnepnap' || t === 'pihenőnap') return false;
  return true;
}
function countWorkdays(from, to) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) n++;
  return n;
}

/* ---------- Távollét-típusok ---------- */
const LEAVE_TYPES = [
  { tipus: 'Szabadság',                 code: 'SZ', bg: '#00A7B9', fg: '#ffffff' },
  { tipus: 'Tavalyi szabadság',         code: 'T',  bg: '#007F8C', fg: '#ffffff' },
  { tipus: 'Betegszabadság',            code: 'B',  bg: '#E73332', fg: '#ffffff' },
  { tipus: 'Apaszabadság',              code: 'A',  bg: '#6366f1', fg: '#ffffff' },
  { tipus: 'Fizetés nélküli szabadság', code: 'FN', bg: '#f59e0b', fg: '#111827' },
  { tipus: 'Kegyeleti szabadság',       code: 'K',  bg: '#334155', fg: '#ffffff' },
  { tipus: 'Home office',               code: 'HO', bg: '#E0F5F7', fg: '#007F8C' },
];
const MASKED_TYPE = { tipus: 'Távol', code: 'TV', bg: '#64748b', fg: '#ffffff' };
function leaveType(tipus) { return LEAVE_TYPES.find(t => t.tipus === tipus) || ((tipus === 'Távol' || tipus === 'Csúsztatás') ? MASKED_TYPE : { tipus, code: '?', bg: '#94a3b8', fg: '#fff' }); }

const STATUS_LABEL = {
  pending_level1: { t: 'Jóváhagyásra vár', cls: 'warning' },
  pending_admin:  { t: 'Adminnál',         cls: 'warning' },
  approved:       { t: 'Jóváhagyva',       cls: 'success' },
  rejected:       { t: 'Elutasítva',       cls: 'danger' },
  cancelled:      { t: 'Visszavonva',      cls: 'secondary' },
};
function statusBadge(s) { const x = STATUS_LABEL[s] || { t: s, cls: 'secondary' }; return `<span class="badge text-bg-${x.cls}">${esc(x.t)}</span>`; }

const ROLE_LABEL = { user: 'Munkatárs', manager: 'Manager', boss: 'Boss', admin: 'Admin' };

/* ---------- Jogkörök (csak megjelenítéshez; a valódi védelem a szerveren) ---------- */
function role(p = SP.me) { return p?.jogosultsag || 'user'; }
function hasTab(name, p = SP.me) { return new RegExp(name, 'i').test(p?.latott_fulek || ''); }
function isAdmin(p = SP.me) { return role(p) === 'admin'; }
function canManageProfiles(p = SP.me) { return isAdmin(p) || hasTab('adminisztr', p); }
function canSeePayroll(p = SP.me) { return isAdmin(p) || role(p) === 'boss' || hasTab('bérszám|berszam', p); }
function isPnAdmin(p = SP.me) { return isAdmin(p) || hasTab('projekt ?admin', p); }
function isLeader(p = SP.me) { return ['manager', 'boss', 'admin'].includes(role(p)); }

/* ---------- Adatbetöltés ---------- */
async function spFetchAll(builderFn) {
  const out = []; const step = 1000;
  for (let from = 0; ; from += step) {
    const { data, error } = await builderFn().range(from, from + step - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < step) break;
  }
  return out;
}

async function spLoadCommon() {
  let [hol, set, prof] = await Promise.all([
    sb.from('holidays').select('datum, nev, tipus'),
    sb.from('system_settings').select('key, value'),
    spFetchAll(() => sb.from('profiles_visible').select('*').order('nev')),
  ]);
  SP.holidays = new Map((hol.data || []).map(h => [String(h.datum).slice(0, 10), h.tipus]));
  SP.holidayNames = new Map((hol.data || []).map(h => [String(h.datum).slice(0, 10), h.nev]));
  SP.settings = Object.fromEntries((set.data || []).map(s => [s.key, s.value]));
  SP.allProfiles = spMaskProfiles(prof);
  prof = SP.allProfiles;
  SP.profiles = prof.filter(p => !p.rendszerfiok);
}
function isActiveProfile(p, onDate = todayYmd()) {
  if (!p) return false;
  if (/^inakt/i.test(p.statusz || '')) return false;
  if (p.kilepett && String(p.kilepett).slice(0, 10) < onDate) return false;
  return true;
}
function profileByEmail(e) { e = normEmail(e); return (SP.allProfiles || []).find(p => p.email === e); }
function nameOf(e) { const p = profileByEmail(e); return p ? p.nev : (e || ''); }

/* ---------- Bejelentkezés ---------- */
async function spRequireLogin() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const back = window.location.href.split('#')[0];
    await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, queryParams: { hd: SP_CONFIG.COMPANY_DOMAIN, prompt: 'select_account' } } });
    return null;
  }
  const email = normEmail(session.user?.email);
  const { data, error } = await sb.from('profiles_visible').select('*').eq('email', email).maybeSingle();
  if (error || !data || !isActiveProfile(data)) {
    spShowNoAccess(email);
    return null;
  }
  SP.me = data;
  await spStartViewAsIfAny();
  return session;
}
async function spLogout() {
  await sb.auth.signOut();
  window.location.href = 'index.html';
}
function spShowNoAccess(email) {
  document.body.innerHTML = `
    <div class="container py-5" style="max-width:520px">
      <div class="card sp-card p-4 text-center">
        <img src="assets/logo-480.png" alt="Special Event" class="mx-auto mb-3" style="width:200px">
        <h5 class="fw-bold">Nincs hozzáférésed a portálhoz</h5>
        <p class="text-muted small mb-3">Bejelentkezve: <strong>${esc(email || '–')}</strong><br>
        Ehhez a fiókhoz nincs aktív munkatársi profil. Ha szerinted ez hiba, írj az
        <a href="mailto:adminisztracio@specialevent.hu">adminisztracio@specialevent.hu</a> címre.</p>
        <button class="btn btn-outline-dark btn-sm" onclick="spLogout()">Kijelentkezés / másik fiók</button>
      </div>
    </div>`;
}

/* ---------- E-mail értesítő (Apps Script relay, a bejelentkezett munkamenettel azonosít) ---------- */
async function spSendEmail(to, subject, text, html) {
  if (SP.viewAs) return false;   // megtekintés módban nem megy ki levél
  if (!SP_CONFIG.EMAIL_RELAY_URL || !to || !String(to).includes('@')) return false;
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) return false;
    const res = await fetch(SP_CONFIG.EMAIL_RELAY_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: session.access_token, to: normEmail(to), subject, body: text, htmlBody: html || text }),
    });
    return res.ok;
  } catch (e) { console.warn('[E-mail] nem ment ki:', e); return false; }
}
function spMailHtml(title, lines, color = '#00A7B9', link = '') {
  const BASE = 'https://specialadminisztracio.github.io/SpecialApp/';
  const page = (location.pathname.split('/').pop() || 'index.html');
  const app = page.startsWith('projekt') ? 'Projektnyilvántartás' : page.startsWith('tavollet') ? 'Távollétkezelő' : 'Special Portál';
  const url = BASE + (link || page);
  const body = lines.filter(Boolean).map(l => `<p style="margin:0 0 8px;font-size:15px;line-height:1.5;color:#111">${l}</p>`).join('');
  const F = "font-family:Arial,Helvetica,sans-serif";
  return `<div style="background:#f3f3f1;padding:24px 12px;${F}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;border-collapse:collapse">
  <tr><td style="background:#ffffff;padding:22px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td><img src="${BASE}assets/logo-email-white.png" alt="Special Event" width="150" style="display:block;width:150px;height:auto;border:0"></td>
      <td align="right" style="${F};font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#8a8a8a">${esc(app)}</td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:0;line-height:0;font-size:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td width="50%" style="background:#00A7B9;height:6px;line-height:6px;font-size:0">&nbsp;</td>
    <td width="50%" style="background:#E73332;height:6px;line-height:6px;font-size:0">&nbsp;</td></tr></table></td></tr>
  <tr><td style="background:#ffffff;padding:30px 28px 10px">
    <div style="${F};font-size:24px;line-height:1.15;font-weight:900;text-transform:uppercase;color:#0b0b0b;margin:0">${esc(title)}</div>
    <div style="width:36px;height:5px;background:${color};margin:12px 0 22px;font-size:0;line-height:0">&nbsp;</div>
    <div style="border-left:5px solid ${color};background:#f6f6f4;padding:16px 18px;${F}">${body}</div>
  </td></tr>
  <tr><td style="background:#ffffff;padding:22px 28px 30px">
    <a href="${url}" style="display:inline-block;background:#0b0b0b;color:#ffffff;text-decoration:none;${F};font-size:13px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;padding:14px 26px">Megnyitás a portálon &rarr;</a>
  </td></tr>
  <tr><td style="padding:16px 28px;${F};font-size:12px;line-height:1.5;color:#8a8a8a">
    Ezt a levelet a Special Portál küldte automatikusan.
  </td></tr>
</table></div>`;
}

/* ---------- UI segédek ---------- */
function spToast(msg, type = 'success') {
  let box = document.getElementById('spToastBox');
  if (!box) { box = document.createElement('div'); box.id = 'spToastBox'; box.className = 'toast-container position-fixed top-0 end-0 p-3'; box.style.zIndex = 2000; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = `toast align-items-center text-bg-${type} border-0 show`;
  el.innerHTML = `<div class="d-flex"><div class="toast-body">${msg}</div><button type="button" class="btn-close btn-close-white me-2 m-auto"></button></div>`;
  el.querySelector('button').onclick = () => el.remove();
  box.appendChild(el);
  setTimeout(() => el.remove(), type === 'danger' ? 9000 : 4500);
}
function spError(e, prefix = 'Hiba') {
  console.error(e);
  const msg = e?.message || String(e);
  spToast(`<strong>${esc(prefix)}:</strong> ${esc(msg)}`, 'danger');
}
function spModal(title, bodyHtml, footerHtml = '', size = '') {
  let m = document.getElementById('spModal');
  if (!m) {
    m = document.createElement('div'); m.id = 'spModal'; m.className = 'modal fade'; m.tabIndex = -1;
    m.innerHTML = `<div class="modal-dialog modal-dialog-centered modal-dialog-scrollable"><div class="modal-content sp-card">
      <div class="modal-header"><h5 class="modal-title fw-bold"></h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
      <div class="modal-body"></div><div class="modal-footer"></div></div></div>`;
    document.body.appendChild(m);
  }
  m.querySelector('.modal-dialog').className = `modal-dialog modal-dialog-centered modal-dialog-scrollable ${size}`;
  m.querySelector('.modal-title').textContent = title;
  m.querySelector('.modal-body').innerHTML = bodyHtml;
  const f = m.querySelector('.modal-footer');
  f.innerHTML = footerHtml || '<button class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Bezárás</button>';
  const inst = bootstrap.Modal.getOrCreateInstance(m);
  inst.show();
  return inst;
}
function spCloseModal() { const m = document.getElementById('spModal'); if (m) bootstrap.Modal.getOrCreateInstance(m).hide(); }
function spConfirm(title, html, okText = 'Rendben', okCls = 'btn-primary') {
  return new Promise(resolve => {
    const inst = spModal(title, html, `<button class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Mégse</button><button class="btn ${okCls} btn-sm" id="spConfirmOk">${esc(okText)}</button>`);
    let ok = false;
    document.getElementById('spConfirmOk').onclick = () => { ok = true; inst.hide(); };
    document.getElementById('spModal').addEventListener('hidden.bs.modal', () => resolve(ok), { once: true });
  });
}

/* ---------- Service worker (telepíthető app) ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}


/* =====================================================================
   „MEGTEKINTÉS ÍGY” MÓD – az admin (rendszerfiók) megnézheti, mit lát egy munkatárs.
   Csak olvasható: írás, módosító RPC és e-mail le van tiltva. Minden megnyitás és
   kilépés naplózva (admin_nezet_naplo). A mód a böngészőlap bezárásáig vagy a
   Kilépésig tart (a Távollétkezelő és a Projektnyilvántartás között is megmarad).
   Az adatbázis közben az admint látja, ezért a munkatárs láthatóságát itt, a
   böngészőben utánozzuk (spInScope); a valódi védelmet ettől függetlenül a szerver adja.
   ===================================================================== */
const SP_VIEW_KEY = 'sp_view_as';
const SP_READ_RPC = ['pn_nyitas_osszesito', 'tk_ho_egyenleg'];
async function spStartViewAsIfAny() {
  let target = null;
  try { target = sessionStorage.getItem(SP_VIEW_KEY); } catch (e) { }
  if (!target) return;
  if (SP.me.jogosultsag !== 'admin') { try { sessionStorage.removeItem(SP_VIEW_KEY); } catch (e) { } return; }
  const { data } = await sb.from('profiles_visible').select('*').eq('email', target).maybeSingle();
  if (!data) { try { sessionStorage.removeItem(SP_VIEW_KEY); } catch (e) { } return; }
  SP.realMe = SP.me;
  SP.me = data;
  SP.viewAs = true;
  spInstallReadOnly();
  spShowViewAsBar();
}
function spViewAsAllowed() { return (SP.realMe || SP.me)?.jogosultsag === 'admin'; }
async function spViewAs(email) {
  if (!spViewAsAllowed()) return;
  const p = profileByEmail(email);
  try { await spRawSb().from('admin_nezet_naplo').insert({ cel_email: email, cel_nev: p?.nev || email, esemeny: 'megnyitas' }); }
  catch (e) { console.warn('[Megtekintés] napló', e); }
  try { sessionStorage.setItem(SP_VIEW_KEY, email); } catch (e) { return spToast('A böngésző nem engedi a megtekintés módot.', 'danger'); }
  window.location.href = window.location.pathname.split('/').pop().startsWith('projekt') ? 'projektnyilvantartas.html' : 'tavollet.html';
}
async function spExitViewAs() {
  const btn = document.querySelector('#spViewAsBar button'); if (btn) btn.disabled = true;
  try { sessionStorage.removeItem(SP_VIEW_KEY); } catch (e) { }
  try { await spRawSb().from('admin_nezet_naplo').insert({ cel_email: SP.me.email, cel_nev: SP.me.nev, esemeny: 'kilepes' }); } catch (e) { }
  // Teljes újratöltés kell (ha már a tavollet.html-en vagyunk, a puszta # váltás nem töltene újra)
  window.location.replace('tavollet.html?v=' + Date.now() + '#admin');
}
let SP_RAW_FROM = null, SP_RAW_RPC = null;
function spRawSb() { return SP_RAW_FROM ? { from: SP_RAW_FROM, rpc: SP_RAW_RPC } : sb; }
function spInstallReadOnly() {
  if (SP_RAW_FROM) return;
  SP_RAW_FROM = sb.from.bind(sb); SP_RAW_RPC = sb.rpc.bind(sb);
  const deny = () => { const e = new Error('Megtekintés módban nem lehet módosítani.'); spToast(e.message, 'warning'); throw e; };
  sb.from = (t) => {
    const q = SP_RAW_FROM(t);
    ['insert', 'update', 'upsert', 'delete'].forEach(m => { q[m] = deny; });
    return q;
  };
  sb.rpc = (fn, args) => SP_READ_RPC.includes(fn) ? SP_RAW_RPC(fn, args) : deny();
}
function spShowViewAsBar() {
  const bar = document.createElement('div');
  bar.id = 'spViewAsBar';
  bar.innerHTML = `<i class="bi bi-eye-fill me-2"></i><strong>${esc(SP.me.nev)}</strong>&nbsp;nézete – csak megtekintés
    <button class="btn btn-sm btn-dark ms-3 py-0" onclick="spExitViewAs()">Kilépés</button>`;
  bar.style.cssText = 'position:sticky;top:0;z-index:2000;background:#facc15;color:#111;font-size:.85rem;padding:.45rem 1rem;display:flex;align-items:center;justify-content:center;flex-wrap:wrap';
  document.body.prepend(bar);
}
/* A megnézett munkatárs kiket láthatna részletesen (a szerveri my_leave_scope mása) */
function spInScope(email) {
  if (!SP.viewAs) return true;
  const me = SP.me;
  if (['admin', 'boss'].includes(me.jogosultsag) || /(adminisztr|betekint|bérszám|berszam|payroll)/i.test(me.latott_fulek || '')) return true;
  email = normEmail(email);
  if (email === me.email) return true;
  const t = profileByEmail(email);
  if (t && (t.manager_email === me.email || t.boss_email === me.email)) return true;
  return (SP.viewAsSubstituted || []).some(m => t && (t.manager_email === m || t.boss_email === m || t.email === m));
}
function spMaskLeaves(rows) {
  if (!SP.viewAs) return rows;
  const t = todayYmd();
  SP.viewAsSubstituted = rows.filter(l => l.helyettes_email === SP.me.email && l.status === 'approved' && l.tipus !== 'Home office'
    && l.kezdo_datum <= t && l.veg_datum >= t).map(l => l.user_email);
  return rows.map(l => spInScope(l.user_email) ? l : {
    ...l, megjegyzes: null,
    tipus: ['Betegszabadság', 'Kegyeleti szabadság'].includes(l.tipus) ? 'Távol' : l.tipus });
}
function spMaskProfiles(rows) {
  if (!SP.viewAs) return rows;
  return rows.filter(p => !p.rendszerfiok || false).map(p => spInScope(p.email) ? p
    : { ...p, statusz: /beteg/i.test(p.statusz || '') ? 'tartósan távol' : p.statusz });
}
