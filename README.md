# Spoločná kasa

Záverečný projekt predmetu Programování mobilních aplikací (AP5PM),
Fakulta aplikované informatiky UTB v Zlíne.

Aplikácia slúži na evidenciu spoločných výdavkov v skupinách.
Každý člen používa vlastný účet a má prístup k údajom skupín,
do ktorých patrí.

## Autori a rozdelenie práce

| Autor | Hlavné oblasti |
| --- | --- |
| Samuel Sýkora | Základ aplikácie, prihlasovanie, skupiny a členovia, správa výdavkov, vlastné podiely, bločky a príprava mobilných zostavení. |
| Jirka Nutil | Vyrovnanie výdavkov, hromadné operácie a používateľské rozhranie. |

Na databázových úpravách v Supabase sa podieľali obaja autori.

## Funkcie

- Registrácia, prihlasovanie a odhlasovanie používateľov.
- Vytvorenie skupiny s menou EUR alebo CZK.
- Pripojenie do skupiny pomocou pozývacieho kódu.
- Zobrazenie a správa členov skupiny.
- Pridávanie výdavkov za prihláseného používateľa.
- Úprava a vymazanie vlastných výdavkov podľa ich stavu.
- Popis výdavku a voliteľný bloček.
- Rovnaké rozdelenie alebo vlastná suma pre každého účastníka.
- Filtrovanie vlastných a všetkých výdavkov.
- Samostatný prehľad pohľadávok a záväzkov.
- Nahlásenie zaplatenia a potvrdenie prijatia platby.
- Jednotlivé aj hromadné vyrovnávanie.
- Uchovávanie spoločných údajov v Supabase.

Vzájomné dlhy sa nezapočítavajú proti sebe.
Ak má používateľ dostať 8 € a zároveň zaplatiť 3 €,
prehľad zobrazuje obe sumy samostatne.

Nahlásenie a potvrdenie platby slúži na evidenciu skutočne
uskutočnenej platby. Aplikácia nevykonáva bankové prevody.

## Technológie

- TypeScript a Angular 22.
- Ionic Framework 9.
- Capacitor 8.
- Supabase Auth, PostgreSQL a Storage.
- Vitest pre unit testy.
- Playwright pre E2E testy.
- GitHub Actions pre automatické kontroly a zostavenie iOS IPA.

## Požiadavky

- Node.js kompatibilný s Angular 22; GitHub Actions používa Node.js 24.
- npm a Git.
- Prístup k repozitáru a nakonfigurovanému Supabase projektu.
- Internetové pripojenie na komunikáciu so Supabase.

Pre Android zostavenie:

- Kompatibilné Android Studio.
- Android SDK 36.
- JDK 21.

Projekt používa Gradle Wrapper uložený v repozitári.

## Získanie projektu a spustenie

Naklonovanie repozitára:

```bash
git clone https://github.com/Sykiprog/spolocna-kasa.git
```

Prechod do projektu:

```bash
cd spolocna-kasa
```

Inštalácia závislostí podľa uzamknutých verzií:

```bash
npm ci
```

Spustenie vývojového servera:

```bash
npm start -- --port 8100
```

Aplikácia bude dostupná na:

http://localhost:8100

V prostredí Windows PowerShell možno použiť `npm.cmd`
a `npx.cmd`, ak je spúšťanie príslušných PowerShell skriptov blokované.

## Nastavenie Supabase

Pri používaní pripravenej spoločnej databázy sa použije jej
existujúca konfigurácia.

Pri príprave nového Supabase projektu:

1. Povoľte prihlasovanie pomocou e-mailu a hesla.
2. V SQL Editore postupne spustite migrácie z priečinka
   `supabase`, od `001_groups.sql` po
   `010_bulk_expense_settlements.sql`.
3. Migrácie spúšťajte v číselnom poradí.
4. Do `src/app/config/supabase.config.ts` nastavte URL projektu
   a jeho verejný publishable kľúč.

Príklad tvaru konfigurácie:

```typescript
export const supabaseConfig = {
  url: 'https://VAS_PROJEKT.supabase.co',
  publishableKey: 'VAS_VEREJNY_PUBLISHABLE_KLUC',
};
```

Konfigurácia klienta používa verejný publishable kľúč.
Prístup k údajom riadia databázové oprávnenia,
Row Level Security a databázové funkcie.

Ak je v Supabase zapnuté potvrdenie e-mailovej adresy,
používateľ musí po registrácii potvrdiť svoj e-mail.
Pre potvrdzovacie odkazy treba nastaviť zodpovedajúcu
adresu aplikácie v konfigurácii Supabase Auth.

## Kontroly a testy

Kontrola lintu, formátovania a typov E2E testov:

```bash
npm run lint
```

Unit testy:

```bash
npm run test:unit
```

Produkčné zostavenie:

```bash
npm run build
```

Na podporovanom operačnom systéme možno pripraviť Chromium:

```bash
npx playwright install chromium
```

A spustiť E2E testy:

```bash
npm run test:e2e
```

Playwright si podľa `playwright.config.ts` spúšťa vývojový
server na porte 4200 a používa mobilnú konfiguráciu Pixel 7.

Základné unit testy kontrolujú vytvorenie komponentov.
E2E testy kontrolujú presmerovanie neprihláseného používateľa
a prepínanie medzi prihlásením a registráciou.

Zdieľanie údajov, výpočty a natívnu aplikáciu overujeme
samostatnými používateľskými scenármi.

Workflow `.github/workflows/checks.yml` spúšťa lint,
unit testy, produkčný build a E2E testy na GitHube.
Výsledky sú dostupné v záložke Actions.

## Zostavenie Android APK

Najprv zostavte aktuálnu webovú aplikáciu:

```bash
npm run build
```

Preneste ju do Android projektu:

```bash
npx cap sync android
```

Otvorte projekt v Android Studiu:

```bash
npx cap open android
```

Po dokončení synchronizácie Gradle vyberte variant `debug`
a použite:

Build → Generate Bundle(s) / APK(s) → Generate APK(s)

Výsledné APK sa nachádza v:

`android/app/build/outputs/apk/debug/app-debug.apk`

Po každej zmene webového kódu je pred vytvorením nového APK
potrebné zopakovať produkčný build a synchronizáciu Capacitoru.

## Zostavenie iOS

Workflow `.github/workflows/ios.yml` zostavuje aplikáciu
na macOS runneri v GitHub Actions.

Po dostupnosti workflow na hlavnej vetve ho možno spustiť cez:

Actions → iOS IPA → Run workflow

Artefakt `spolocna-kasa-ios` obsahuje súbor:

`spolocna-kasa-unsigned.ipa`

IPA je nepodpísané. Pred inštaláciou na fyzický iPhone
vyžaduje podpísanie, napríklad pomocou Sideloadly.

## Kontrolný používateľský scenár

Použite dva samostatné účty v jednej testovacej skupine s menou EUR.

1. Samuel vytvorí výdavok 10 €:
   jeho podiel je 2 € a Jirkov podiel je 8 €.
2. Jirka vytvorí výdavok 6 €:
   jeho podiel je 3 € a Samuelov podiel je 3 €.
3. Samuel vidí pohľadávku 8 € a záväzok 3 €.
4. Jirka môže zobraziť priložený bloček, ale nemôže
   upraviť ani vymazať Samuelov výdavok.
5. Jirka nahlási zaplatenie 8 € a Samuel potvrdí prijatie.
6. Samuelova pohľadávka bude 0 € a záväzok zostane 3 €.
7. Po zatvorení a opätovnom otvorení aplikácie overte
   zachovanie údajov.

## Prevádzka

Spoločné údaje sú uložené v Supabase.
Pri bežnom používaní nainštalovanej aplikácie nemusí
na počítači bežať vývojový server.

Komunikácia so spoločnou databázou vyžaduje internetové pripojenie.
## Ikona a mobilné zostavenia na GitHube

Zdroj vlastnej ikony je uložený v `assets/icon.svg`.
Ikony a spúšťacie obrazovky generuje `@capacitor/assets`.

Po odoslaní zmien do vetvy `main` alebo `chore/finalizacia`
sa spúšťajú mobilné zostavenia:

| Workflow | Artefakt | Súbor v stiahnutom ZIPe |
| --- | --- | --- |
| Android APK | spolocna-kasa-android | app-debug.apk |
| iOS IPA | spolocna-kasa-ios | spolocna-kasa-unsigned.ipa |

Artefakty sú po úspešnom zostavení dostupné v GitHub Actions
v detaile príslušného behu. Uchovávajú sa 30 dní.

Android APK je debug zostavenie určené na školské testovanie.
Podpis izolovaných CI zostavení sa môže líšiť od staršej
lokálnej inštalácie. Pri konflikte podpisov môže byť potrebné
starú testovaciu aplikáciu odinštalovať a potom sa znovu prihlásiť.
Údaje uložené v Supabase zostávajú zachované.

iOS IPA je nepodpísané a pred inštaláciou na iPhone
vyžaduje podpísanie.
