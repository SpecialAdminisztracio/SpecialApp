# Special Portál

A Special Event Budapest Kft. belső portálja: Távollétkezelő és Projektnyilvántartás.

- Élő cím: https://specialadminisztracio.github.io/SpecialApp/
- Adatbázis: Supabase, `special-portal` projekt (Frankfurt). A jogosultságokat és szabályokat
  az adatbázis tartatja be (01–03 SQL-szkript), a felület csak megjelenít.
- Belépés: Google-fiók (@specialevent.hu). Csak aktív munkatársi profillal lehet bármit látni.

## Fájlok
| Fájl | Mi ez |
|---|---|
| `index.html` | Kezdőlap (alkalmazásválasztó) |
| `tavollet.html` | Távollétkezelő: kérelmek, naptár, jóváhagyás, bérszámfejtés, adminisztráció |
| `projektnyilvantartas.html` | Projektnyilvántartás: órák rögzítése munkaszámra, havi áttekintés, csapat órái, nyitási kérelmek, havi lezárás, munkaszámok, tevékenységek |
| `assets/app.js` | Közös kód: Supabase-kapcsolat, belépés, dátum- és munkanap-segédek, e-mail |
| `assets/portal.css`, `assets/arculat.css` | Megjelenés, Special Event színek |
| `apps-script/munkaszam-szinkron.gs` | Maconomy-munkaszámlista (Google Sheet) → Supabase, 5 percenként |
| `apps-script/email-relay.gs` | Az értesítő e-maileket küldő Apps Script (az adminisztracio@ fiókban fut) |
| `manifest.json`, `sw.js` | Telepíthető app (PWA) |

## Szabályok
- A repó nyilvános: titok (service kulcs, jelszó) ide nem kerülhet. Az anon kulcs nyilvános, ez rendben van.
- Olvasás a `leave_requests_visible` / `profiles_visible` nézetekből, írás a táblákba.
