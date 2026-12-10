/**
 * Special Portál – e-mail értesítő (Google Apps Script webalkalmazás)
 *
 * Telepítés az adminisztracio@specialevent.hu fiókban:
 *   1. script.google.com → Új projekt → ezt a kódot bemásolni.
 *   2. Telepítés → Új telepítés → Típus: Webalkalmazás
 *        Végrehajtás mint: Én (adminisztracio@specialevent.hu)
 *        Hozzáférés: Bárki
 *   3. A kapott „/exec” végű címet az assets/app.js fájlban az EMAIL_RELAY_URL-be kell írni.
 *
 * Védelem: csak bejelentkezett, aktív Special-munkatárs küldhet (a Supabase-munkamenet
 * tokenjével azonosít), csak @specialevent.hu címre, és percenként korlátozott számban.
 * Titkot nem tartalmaz: az anon kulcs nyilvános.
 */
const SUPABASE_URL = 'https://rkeqjhadxcscpgjxhzit.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJrZXFqaGFkeGNzY3Bnanhoeml0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4MDkwMjEsImV4cCI6MjExMjM4NTAyMX0.SkLlxiTmIY3XMdfpPWPOlSO1C9B7ebs9lLw6AvWDn24';
const ALLOWED_DOMAIN = '@specialevent.hu';
const MAX_PER_MINUTE = 20;   // feladónként

function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents || '{}');
    const to = String(p.to || '').trim().toLowerCase();
    if (!p.token || !to || !p.subject) return out_({ ok: false, error: 'hiányos kérés' });
    if (!to.endsWith(ALLOWED_DOMAIN)) return out_({ ok: false, error: 'nem engedélyezett címzett' });

    // 1) Ki küldi? (Supabase-munkamenet ellenőrzése)
    const u = UrlFetchApp.fetch(SUPABASE_URL + '/auth/v1/user', {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + p.token }, muteHttpExceptions: true });
    if (u.getResponseCode() !== 200) return out_({ ok: false, error: 'érvénytelen munkamenet' });
    const sender = String(JSON.parse(u.getContentText()).email || '').toLowerCase();

    // 2) Aktív munkatárs-e?
    const a = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/is_active_employee', {
      method: 'post', contentType: 'application/json', payload: '{}',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + p.token }, muteHttpExceptions: true });
    if (a.getResponseCode() !== 200 || a.getContentText().trim() !== 'true') return out_({ ok: false, error: 'nem aktív munkatárs' });

    // 3) Korlátozás feladónként
    const cache = CacheService.getScriptCache();
    const key = 'rl_' + sender;
    const n = Number(cache.get(key) || 0);
    if (n >= MAX_PER_MINUTE) return out_({ ok: false, error: 'túl sok üzenet' });
    cache.put(key, String(n + 1), 60);

    MailApp.sendEmail({
      to: to,
      subject: String(p.subject).slice(0, 200),
      body: String(p.body || ''),
      htmlBody: String(p.htmlBody || p.body || ''),
      name: 'Special Portál',
      replyTo: sender,
    });
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Próbalevél: a szerkesztőben válaszd ki ezt a függvényt és nyomd meg a Futtatás gombot.
 * Első futtatáskor a Google engedélyt kér (e-mail küldése, külső kérések) – ezt egyszer el kell fogadni.
 */
function probaLevel() {
  const me = Session.getActiveUser().getEmail();
  MailApp.sendEmail({
    to: me,
    subject: 'Special Portál – próbalevél',
    htmlBody: '<div style="font-family:Arial,sans-serif;max-width:520px;padding:20px;border:1px solid #e2e8f0;border-radius:10px">'
      + '<img src="https://specialadminisztracio.github.io/SpecialApp/assets/logo-email-white.png" alt="Special Event" style="width:180px;margin-bottom:12px">'
      + '<h3 style="color:#00A7B9;margin:0 0 10px;font-size:16px">Működik az e-mail küldés ✔</h3>'
      + '<p style="font-size:14px;color:#333">Ha ezt a levelet látod, a Special Portál értesítései innen fognak kimenni.</p></div>',
    name: 'Special Portál',
  });
  Logger.log('Próbalevél elküldve: ' + me + ' | Mai keret még: ' + MailApp.getRemainingDailyQuota());
}
