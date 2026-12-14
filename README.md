# UnWired

Telefonos fotó-, kép- és videószerkesztő, telepíthető webalkalmazásként (PWA). Ez a 0.1.0-s verzió az M0 és M1 mérföldkő: alapok és az első szerkeszthető fotó.

## Mi működik ebben a verzióban

- Indítóanimáció, Könyvtár, Beállítások, magyar és angol nyelv
- Fotó importálása (JPEG, PNG, WebP, HEIF, ha a böngésző dekódolja), megosztás az UnWiredbe más appokból
- Előhívás: Fény (6 csúszka) és Szín (4 csúszka), automatikus javítás, előtte/utána, kiégésjelző, hisztogram
- Gesztusok: csípés, kétujjas mozgatás, dupla koppintás, hosszú nyomás (eredeti), kétujjas koppintás (visszavonás), háromujjas koppintás (újra)
- Visszavonás és újra, automatikus mentés legfeljebb 5 másodpercenként, három mentési előzmény
- Teljes felbontású export JPEG, PNG és WebP formátumban, megosztás vagy mentés

RAW, maszkok, rétegek és animáció a következő mérföldkövekben érkezik (lásd a fejlesztési dokumentáció 20. szakaszát).

## Futtatás

Az app csak https-en (vagy localhoston) működik teljesen: a mentés, az offline mód és a telepítés ezt igényli. Helyi fájlként megnyitva nem fut.

```
npm ci
npm test          # egységtesztek
npm run build     # nyelvi kulcsok ellenőrzése, típusellenőrzés, build a dist/ mappába
npm run preview   # a build kipróbálása a gépen: http://localhost:4173
```

Telefonon kipróbálni a gépről: `npm run dev`, majd a telefonon a gép helyi címe. Ez http, ezért a mentés csak a munkamenet végéig él.

## Közzététel GitHub Pagesen (ingyenes, https)

1. Hozz létre egy GitHub-tárolót, és töltsd fel ide a projektet (a `node_modules` és a `dist` nélkül).
2. A tároló Settings › Pages oldalán a Source legyen **GitHub Actions**.
3. Minden `main` ágra küldött változás után a `.github/workflows/deploy.yml` lefuttatja a teszteket, buildel és közzétesz.
4. A telefonon nyisd meg a kapott címet Chrome-ban, majd a menüben válaszd a **Hozzáadás a kezdőképernyőhöz** lehetőséget.

## Felépítés

```
src/
  app/        alkalmazásváz, képernyőváltás, indítás
  commands/   állapot, parancsok, visszavonás, automatikus mentés
  doc/        projektmodell, séma és migráció
  engine/     render worker (WebGL2, lebegőpontos korrekciós lánc), automatikus javítás
  i18n/       hu.json, en.json, ICU-formázó
  io/         OPFS-tárolás, megosztott fájlok fogadása
  theme/      design tokenek, betűtípusok
  ui/         képernyők és komponensek
  sw.ts       service worker: offline gyorsítótár és megosztási cél
tests/        egységtesztek (Vitest) és böngészős végponttól végpontig teszt (Playwright)
```
