/**
 * Special Portál – Spice → Special távollét-átvétel (csak olvasás a Spice-ból)
 *
 * Akiknél a Special portál Munkatársak menüjében be van kapcsolva a
 * „Távollét a Spice portálból” (profiles.tavollet_forras = 'spice'), azoknak
 *   - a Spice-os távolléteit átmásolja a Special adatbázisba (csak olvasható ott),
 *   - a szabadságkeretét (éves + tavalyi) átírja a Special-profiljukba.
 * A Spice adatbázisába SEMMIT nem ír.
 *
 * Telepítés (külön Apps Script projekt, pl. az adminisztracio@specialevent.hu fiókban):
 *   1. script.google.com → Új projekt → ezt a kódot bemásolni → Mentés.
 *   2. Projektbeállítások → Script Properties → három sor:
 *        SPICE_URL              = a Spice Supabase projekt címe (https://….supabase.co)
 *        SPICE_SERVICE_KEY      = a Spice service_role kulcsa
 *        SPECIAL_SERVICE_KEY    = a Special service_role kulcsa
 *      (opcionális) SZINKRON_KEZDET = 2026-01-01   ← ettől a naptól hozza át a távolléteket
 *   3. Futtasd egyszer a szinkronIndit függvényt (engedélyt kér), nézd meg a naplót.
 *   4. Futtasd az idozitoBeallit függvényt → ezután 10 percenként magától fut.
 * A kulcsokat soha ne írd a kódba, és ne küldd el senkinek.
 */
const SPECIAL_URL = 'https://rkeqjhadxcscpgjxhzit.supabase.co';
const ALAP_KEZDET = '2026-01-01';

// Spice-típus → Special-típus (ami nincs a listában, az nem jön át)
const TIPUS_MAP = {
  'szabadság': 'Szabadság',
  'tavalyi szabadság': 'Tavalyi szabadság',
  'betegszabadság': 'Betegszabadság',
  'apaszabadság': 'Apaszabadság', 'apa szabadság': 'Apaszabadság',
  'fizetés nélküli szabadság': 'Fizetés nélküli szabadság',
  'kegyeleti szabadság': 'Kegyeleti szabadság',
  'home office': 'Home office', 'home office (kereten felüli)': 'Home office',
  'rendkívüli ho': 'Home office', 'egyedi ho': 'Home office',
  'csúsztatás': 'Csúsztatás',
  // Tréning, Ügyfél, Lecsúsztatni kívánt órák: szándékosan kimarad
};

function szinkronIndit() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { Logger.log('Már fut egy szinkron, kihagyom.'); return; }
  try { szinkron_(); } finally { lock.releaseLock(); }
}

function szinkron_() {
  const props = PropertiesService.getScriptProperties();
  const spiceUrl = String(props.getProperty('SPICE_URL') || '').replace(/\/+$/, '');
  const spiceKey = props.getProperty('SPICE_SERVICE_KEY');
  const specialKey = props.getProperty('SPECIAL_SERVICE_KEY');
  const kezdet = props.getProperty('SZINKRON_KEZDET') || ALAP_KEZDET;
  if (!spiceUrl || !spiceKey || !specialKey) throw new Error('Hiányzik a SPICE_URL, SPICE_SERVICE_KEY vagy SPECIAL_SERVICE_KEY a Script Properties-ből.');

  // 1) Kik jönnek a Spice-ból?
  const emberek = get_(SPECIAL_URL, specialKey, '/rest/v1/profiles?select=id,email,nev,spice_email,munkaido_keret&tavollet_forras=eq.spice');
  if (!emberek.length) { Logger.log('Nincs Spice-os forrású munkatárs.'); return; }
  const spiceToSpecial = {};
  emberek.forEach(p => { spiceToSpecial[norm_(p.spice_email || p.email)] = p; });
  const spiceEmails = Object.keys(spiceToSpecial);
  const lista = spiceEmails.map(e => '"' + e + '"').join(',');

  // 2) Szabadságkeret átvétele
  const spiceProfilok = get_(spiceUrl, spiceKey, '/rest/v1/profiles?select=email,eves_keret,tavalyi_keret&email=in.(' + encodeURIComponent(lista) + ')');
  let keretDb = 0;
  spiceProfilok.forEach(sp => {
    const cel = spiceToSpecial[norm_(sp.email)];
    if (!cel) return;
    req_(SPECIAL_URL, specialKey, 'patch', '/rest/v1/profiles?id=eq.' + cel.id,
      { eves_keret: Number(sp.eves_keret) || 0, tavalyi_keret: Number(sp.tavalyi_keret) || 0 }, 'return=minimal');
    keretDb++;
  });

  // 3) Spice-távollétek lekérése (user_email vagy email oszlop alapján)
  let spiceSorok;
  try {
    const or = encodeURIComponent('(user_email.in.(' + lista + '),email.in.(' + lista + '))');
    spiceSorok = get_(spiceUrl, spiceKey, '/rest/v1/leave_requests?select=*&or=' + or);
  } catch (e) {   // ha a Spice táblában nincs „email” oszlop
    spiceSorok = get_(spiceUrl, spiceKey, '/rest/v1/leave_requests?select=*&user_email=in.(' + encodeURIComponent(lista) + ')');
  }

  // 4) Átalakítás
  const sorok = [];
  spiceSorok.forEach(r => {
    const cel = spiceToSpecial[norm_(r.user_email || r.email)];
    if (!cel) return;
    const tipus = TIPUS_MAP[String(r.tipus || '').trim().toLowerCase()];
    if (!tipus) return;
    const tol = ymd_(r.kezdo_datum || r.datum), ig = ymd_(r.veg_datum || r.kezdo_datum || r.datum);
    if (!tol || !ig || ig < kezdet) return;
    const st = String(r.status || '').toLowerCase();
    let status;
    if (st === 'approved' || st.indexOf('jóváhagy') >= 0 || st.indexOf('jovahagy') >= 0 || st === '') status = 'approved';
    else if (st.indexOf('pending') === 0) status = 'pending_level1';
    else return;                                  // elutasított / visszavont: nem kell (és törlődik)
    sorok.push({
      kulso_id: 'spice:' + r.id,
      forras: 'spice',
      user_email: cel.email,
      profile_id: cel.id,
      nev: cel.nev,
      tipus: tipus,
      kezdo_datum: tol,
      veg_datum: ig < tol ? tol : ig,
      oraszam: Number(r.oraszam) || null,
      // fél nap: egynapos szabadság legfeljebb 4 órával
      fel_nap: tol === (ig < tol ? tol : ig) && (tipus === 'Szabadság' || tipus === 'Tavalyi szabadság') && Number(r.oraszam) > 0 && Number(r.oraszam) <= 4,
      status: status,
      approved_at: status === 'approved' ? (r.approved_at || r.updated_at || r.created_at || null) : null,
    });
  });

  // 5) Feltöltés (upsert a kulso_id alapján), 500-as adagokban
  for (let i = 0; i < sorok.length; i += 500) {
    req_(SPECIAL_URL, specialKey, 'post', '/rest/v1/leave_requests?on_conflict=kulso_id', sorok.slice(i, i + 500),
      'resolution=merge-duplicates,return=minimal');
  }

  // 6) Ami a Spice-ban már nincs meg (törölték, elutasították, visszavonták): törlés
  const megvan = {};
  sorok.forEach(s => { megvan[s.kulso_id] = true; });
  const nalunk = get_(SPECIAL_URL, specialKey, '/rest/v1/leave_requests?select=id,kulso_id&forras=eq.spice');
  const torlendo = nalunk.filter(x => !megvan[x.kulso_id]).map(x => x.id);
  for (let i = 0; i < torlendo.length; i += 100) {
    req_(SPECIAL_URL, specialKey, 'delete', '/rest/v1/leave_requests?id=in.(' + torlendo.slice(i, i + 100).join(',') + ')', null, 'return=minimal');
  }

  Logger.log('Kész: ' + emberek.length + ' munkatárs, ' + keretDb + ' keret, ' + sorok.length + ' távollét átvéve, ' + torlendo.length + ' törölve.');
}

/** 10 percenkénti időzítő (egyszer kell lefuttatni) */
function idozitoBeallit() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'szinkronIndit').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('szinkronIndit').timeBased().everyMinutes(10).create();
  Logger.log('Időzítő beállítva: 10 percenként.');
}

/* ---------- segédek ---------- */
function norm_(e) { return String(e || '').trim().toLowerCase(); }
function ymd_(d) {
  if (!d) return null;
  const s = String(d).trim().split('T')[0].split(' ')[0].replace(/[.\/]/g, '-');
  const p = s.split('-').map(x => x.trim()).filter(Boolean);
  if (p.length !== 3) return null;
  let [y, m, dd] = p;
  if (y.length === 2) y = '20' + y;
  return y.padStart(4, '0') + '-' + m.padStart(2, '0') + '-' + dd.padStart(2, '0');
}
function get_(base, key, path) {
  const out = []; const step = 1000;
  for (let from = 0; ; from += step) {
    const r = UrlFetchApp.fetch(base + path, { method: 'get', muteHttpExceptions: true,
      headers: { apikey: key, Authorization: 'Bearer ' + key, Range: from + '-' + (from + step - 1), 'Range-Unit': 'items' } });
    const code = r.getResponseCode();
    if (code >= 300) throw new Error('Lekérdezési hiba (' + code + '): ' + path.split('?')[0] + ' – ' + r.getContentText().slice(0, 300));
    const data = JSON.parse(r.getContentText() || '[]');
    out.push.apply(out, data);
    if (data.length < step) break;
  }
  return out;
}
function req_(base, key, method, path, body, prefer) {
  const opt = { method: method, muteHttpExceptions: true, contentType: 'application/json',
    headers: { apikey: key, Authorization: 'Bearer ' + key, Prefer: prefer || 'return=minimal' } };
  if (body != null) opt.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch(base + path, opt);
  if (r.getResponseCode() >= 300) throw new Error('Írási hiba (' + r.getResponseCode() + '): ' + path.split('?')[0] + ' – ' + r.getContentText().slice(0, 300));
}

/** Hibakereséshez: kiírja, kit keres a szinkron, és mit talál róla a Spice-ban. */
function diagnosztika() {
  const props = PropertiesService.getScriptProperties();
  const spiceUrl = String(props.getProperty('SPICE_URL') || '').replace(/\/+$/, '');
  const spiceKey = props.getProperty('SPICE_SERVICE_KEY');
  const specialKey = props.getProperty('SPECIAL_SERVICE_KEY');
  const emberek = get_(SPECIAL_URL, specialKey, '/rest/v1/profiles?select=email,nev,spice_email&tavollet_forras=eq.spice');
  emberek.forEach(p => {
    const keresett = norm_(p.spice_email || p.email);
    Logger.log('— ' + p.nev + ' | Special: ' + p.email + ' | Spice-ban keresett cím: ' + keresett);
    const nev = String(p.nev || '').split(' ')[0];
    const prof = get_(spiceUrl, spiceKey, '/rest/v1/profiles?select=email,nev,eves_keret,tavalyi_keret&or=' +
      encodeURIComponent('(email.ilike.*' + keresett.split('@')[0] + '*,nev.ilike.*' + nev + '*)'));
    Logger.log('   Spice profilok (hasonló cím vagy név): ' + JSON.stringify(prof));
    const lr = get_(spiceUrl, spiceKey, '/rest/v1/leave_requests?select=id&user_email=eq.' + encodeURIComponent(keresett));
    Logger.log('   Spice távollétek user_email = keresett cím: ' + lr.length + ' db');
  });
  const minta = get_(spiceUrl, spiceKey, '/rest/v1/leave_requests?select=*&limit=1');
  Logger.log('Spice leave_requests oszlopai: ' + (minta[0] ? Object.keys(minta[0]).join(', ') : '(üres)'));
}
