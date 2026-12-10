/**
 * Special Portál – Maconomy munkaszám-szinkron (Google Sheet → Supabase)
 *
 * A „Maconomy_seb_api” táblázat (5 percenként frissül a Maconomyból) sorait
 * (Munkaszám, Project Manager, Ügyfél, Projekt neve, Létrehozva, Lezárva, Vevőkód – a többi
 * oszlopot figyelmen kívül hagyja) felviszi / frissíti a Supabase projects táblájában. Új munkaszám → új sor,
 * meglévő → a változott adatok frissülnek. Törölni soha nem töröl, és a belső
 * tételekhez (B01, B02 …) nem nyúl.
 *
 * Telepítés (egyszer):
 *   1. A táblázatban: Bővítmények → Apps Script → új fájl → ezt a kódot bemásolni.
 *      (Önálló projektként is működik, a táblázatot az azonosítója alapján nyitja meg.)
 *   2. Projektbeállítások (fogaskerék) → Szkripttulajdonságok → Tulajdonság hozzáadása:
 *        SUPABASE_SERVICE_KEY = a Supabase service_role (secret) kulcsa
 *      A kulcs CSAK ide kerülhet – soha ne a kódba, ne a repóba, ne e-mailbe.
 *   3. Futtasd egyszer kézzel a  szinkronIndit  függvényt (engedélyek megadása),
 *      majd a  idozitoBeallit  függvényt: ez 5 percenkénti automatikus futást állít be.
 *   Napló: Végrehajtások menü.
 */

const SZ_SUPABASE_URL = 'https://rkeqjhadxcscpgjxhzit.supabase.co';
const SZ_SHEET_ID = '1slGBS3FrayHC6Ba_ypJ1Nq3KMiknjcNSWWJwtl6v5ik';
const SZ_SHEET_NAME = '';            // üres = az első munkalap
const SZ_BATCH = 500;
// Special Event munkaszám: 1 + év (2 jegy) + sorszám (3–4 jegy), opcionális al-szám: 125032-10
const SZ_MUNKASZAM_RE = /^1\d{2}\d{3,4}(-\d{1,3})?$/;

/** Ezt hívja az időzítő is. */
function szinkronIndit() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.log('Előző futás még tart, kihagyva.'); return; }
  try {
    const key = PropertiesService.getScriptProperties().getProperty('SUPABASE_SERVICE_KEY');
    if (!key) throw new Error('Hiányzik a SUPABASE_SERVICE_KEY szkripttulajdonság.');

    const rows = beolvas_();
    // Ha a lista nem változott az előző futás óta, nincs teendő
    const digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(rows)));
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('UTOLSO_DIGEST') === digest) { console.log(`Nincs változás (${rows.length} munkaszám).`); return; }

    const now = new Date().toISOString();
    rows.forEach(r => r.szinkron_at = now);
    for (let i = 0; i < rows.length; i += SZ_BATCH) feltolt_(rows.slice(i, i + SZ_BATCH), key);

    props.setProperty('UTOLSO_DIGEST', digest);
    props.setProperty('UTOLSO_FUTAS', now);
    console.log(`Szinkron kész: ${rows.length} munkaszám frissítve.`);
  } finally {
    lock.releaseLock();
  }
}

/** A táblázat beolvasása fejléc alapján (az oszlopok sorrendje változhat). */
function beolvas_() {
  const ss = SpreadsheetApp.openById(SZ_SHEET_ID);
  const sh = SZ_SHEET_NAME ? ss.getSheetByName(SZ_SHEET_NAME) : ss.getSheets()[0];
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
  const head = values[0].map(norm);
  const col = name => head.indexOf(norm(name));
  const c = {
    munkaszam: col('Munkaszám'), pm: col('Project Manager'), ugyfel: col('Ügyfél'), nev: col('Projekt neve'),
    letrehozva: col('Létrehozva'), lezarva: col('Lezárva'), vevo: col('Vevőkód'),
  };
  if (c.munkaszam < 0) throw new Error('Nem találom a „Munkaszám” oszlopot.');

  const txt = v => { const s = String(v == null ? '' : v).trim(); return s === '' ? null : s; };
  const datum = v => {
    if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Budapest', 'yyyy-MM-dd');
    const s = txt(v); if (!s) return null;
    const m = s.replace(/[./]/g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
  };
  const igaz = v => v === true || /^(true|igaz|igen|1|x)$/i.test(String(v).trim());

  const out = new Map();   // munkaszám szerint egyedi (ha duplikált sor van, az utolsó nyer)
  let kihagyott = 0;
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    let ms = r[c.munkaszam];
    ms = (typeof ms === 'number') ? String(Math.round(ms)) : String(ms || '').trim();
    if (!ms) continue;
    if (!SZ_MUNKASZAM_RE.test(ms)) { kihagyott++; continue; }
    const lezarva = c.lezarva >= 0 ? igaz(r[c.lezarva]) : false;
    out.set(ms, {
      munkaszam: ms,
      megnevezes: c.nev >= 0 ? txt(r[c.nev]) : null,
      ugyfel: c.ugyfel >= 0 ? txt(r[c.ugyfel]) : null,
      projekt_manager: c.pm >= 0 ? txt(r[c.pm]) : null,
      letrehozva: c.letrehozva >= 0 ? datum(r[c.letrehozva]) : null,
      lezarva: lezarva,
      aktiv: !lezarva,
      vevokod: c.vevo >= 0 ? txt(r[c.vevo]) : null,
      belso: false,
    });
  }
  if (kihagyott) console.log(`${kihagyott} sor kihagyva (nem Special Event-formátumú munkaszám).`);
  return [...out.values()].sort((a, b) => a.munkaszam.localeCompare(b.munkaszam));
}

/** Upsert a Supabase-be (új sor beszúrása, meglévő frissítése; törlés nincs). */
function feltolt_(batch, key) {
  const headers = { apikey: key, Prefer: 'resolution=merge-duplicates,return=minimal' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;   // régi (JWT) service_role kulcs
  const res = UrlFetchApp.fetch(SZ_SUPABASE_URL + '/rest/v1/projects?on_conflict=munkaszam', {
    method: 'post', contentType: 'application/json', headers: headers,
    payload: JSON.stringify(batch), muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code >= 300) throw new Error(`Supabase hiba (${code}): ${res.getContentText().slice(0, 500)}`);
}

/** 5 percenkénti automatikus futás beállítása (a régi időzítőket lecseréli). */
function idozitoBeallit() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'szinkronIndit').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('szinkronIndit').timeBased().everyMinutes(5).create();
  console.log('Időzítő beállítva: 5 percenként.');
}

/** Teljes újraküldés kényszerítése (pl. ha az adatbázisban kézzel változtattál). */
function teljesUjraszinkron() {
  PropertiesService.getScriptProperties().deleteProperty('UTOLSO_DIGEST');
  szinkronIndit();
}
