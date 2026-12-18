# Foundation Compass Template

## Pozávodní anketa

Statická stránka `pozavodni-anketa.html` odesílá odpovědi do Netlify Function
`netlify/functions/pozavodni-anketa.mjs`. Závislosti funkcí nainstalujte přes
`npm ci`; testy spusťte přes `npm test`.

Anketa do prohlížeče nic nezapisuje. Jediný přístup k localStorage odstraní
identifikátor ze starší verze. Proti opakovanému odeslání používá server
HMAC-SHA256 z ID ankety, důvěryhodné klientské IP a hlavičky User-Agent.
Netlify Blobs uchovává jen tento hash a konec klouzavé 24hodinové blokace.
Hash je stabilní v rámci ankety (oproti denní rotaci v Plausible) a zůstává
uložený do ručního odstranění dat ankety. Nejde o spolehlivé rozpoznání osoby:
změna sítě/prohlížeče může limit obejít a více lidí se stejnou veřejnou IP
a User-Agentem může sdílet stejný limit.

Podmíněné zápisy `onlyIfNew` / `onlyIfMatch` a silná konzistence chrání i proti
souběžným požadavkům v různých instancích funkce. Při překročení limitu API vrací
HTTP 429 s `Retry-After`. Při výpadku ochrany vrací 503 a odpověď nezapisuje.
Po jednoznačné chybě zápisu rezervaci uvolní. Pokud Google mohl řádek uložit,
ale odpověď se ztratila nebo vrátil 5xx, rezervaci ponechá, aby opakování nevytvořilo
druhý řádek. Google Sheets a Blobs nemají společnou transakci.

Nasazení vyžaduje dostupné Netlify Blobs a stávající proměnné
`SURVEY_SPREADSHEET_ID`, `GOOGLE_PRIVATE_KEY`; volitelně `SURVEY_SHEET_NAME`
(výchozí `2027`) a `GOOGLE_SERVICE_ACCOUNT_EMAIL`. Pro samostatný klíč hashe
lze nastavit `SURVEY_HASH_SECRET` na náhodné tajemství alespoň 32 bajtů; jinak
se použije stávající privátní klíč Google účtu. Tajemství nepatří do klientského
kódu. Změna klíče resetuje rozpoznávání předchozích odpovědí.

Pro anketu 2027 nastavte v Netlify proměnné `SURVEY_ID=epo-survival-2027`
a `SURVEY_SHEET_NAME=2027` ve scope Functions. Jde také o výchozí hodnoty v kódu;
stávající proměnné prostředí je ale přepíší, proto je při přechodu zkontrolujte.
Používá se stejný Google dokument i přihlašovací údaje. V listu `2027` zachovejte
hlavičky a všech 40 sloupců A–AN. Po změně proměnných vytvořte nový deploy.

Úložiště má název `survey-rate-limits-<context.deploy.context>` (výchozí
`production`). Kontext se čte z objektu funkce; buildová proměnná `CONTEXT`
není ve Functions dostupná. Preview a produkce tak mají oddělené limity.
Pro preview prostředí nastavte testovací list nebo dokument, aby testovací
odpovědi nemíchaly produkční data. Netlify automaticky zpřístupňuje přístup k Blobs
funkcím v nasazeném webu; samotný statický HTTP server tuto část nenahradí.

Nové řádky v Google Sheets ponechávají sloupce B–E (dřívější IP, User-Agent,
browser ID a jazyk) prázdné, takže se nezmění umístění odpovědí od sloupce F.
Hash se do tabulky neposílá. Historická data tato změna nemaže.

Před produkčním použitím ověřte v Netlify preview zápis do testovací tabulky
a druhé odeslání s výsledkem 429. Lokální testy používají simulaci Blobs a zápisu
do tabulky, takže nemění produkční odpovědi.

The easiest way to get started with Foundation + Compass.

## Requirements

  * Ruby 1.9+
  * [Node.js](http://nodejs.org)
  * [compass](http://compass-style.org/): `gem install compass`
  * [bower](http://bower.io): `npm install bower -g`

## Quickstart

  * [Download this starter compass project and unzip it](https://github.com/zurb/foundation-compass-template/archive/master.zip)
  * Run `bower install` to install the latest version of Foundation
  
Then when you're working on your project, just run the following command:

```bash
bundle exec compass watch
```

## Upgrading

If you'd like to upgrade to a newer version of Foundation down the road just run:

```bash
bower update
```
