# Notes for Claude sessions working on Colony

Colony by BigAnt Solutions: till, bills, bookings and bar for Résidence Diop SARL, to be sold later as a service in Guinea and West Africa. The whole app is `index.html`, served by GitHub Pages from `main`. Sign-in and sync go through Supabase (connection details in `CLOUD` near the top of the script). Database rules live in `supabase/migrations/`.

## The owner's rules

- Every change goes on a preview branch first, and the owner sees it (screenshots or a preview) before it goes live.
- Nothing is merged or pushed to `main`, and no database migration is applied, until the owner explicitly says so ("push it", "go ahead").
- Never type passwords or approve purchases for the owner.

## Code layout (since v37)

- One file on purpose: an iPad can never end up with half an old version and half a new one.
- The script and styles are formatted with Prettier (print width 110). Keep that style, for example by running `prettier --parser babel --print-width 110` on the script part.
- The script is split into 26 numbered sections, with a contents list at the top. Search for `// 12.` to jump to section 12. Put new code in the section it belongs to.
- **Branches made before v37 will not merge cleanly**, because almost every line moved in the reformat. Start from the current `main` and apply your changes again.

## Releasing

Follow `README.md`:

1. Raise `const APPV = …;` in `index.html`.
2. Set `"v"` **and `"min"`** in `version.json` to the same number, in the same commit. The owner wants every device on the same version, so every release is a required update (the banner has no ✕).
3. Add a note at the top of `"notes"` in `version.json` (`{"v": N, "fr": "…", "en": "…"}`): one short sentence per language, written for the staff, saying what they will notice. It shows in the new-version message and once after updating. Skip it for changes nobody sees and for Cigale-only changes while Cigale is off.

Always fetch and update `main` first: more than one Claude chat works on this repository.

## Cigale (money-out add-on)

- Cigale is not released. Keep `CIG_REL = false`.
- The server also gates it: Cigale works only for a company whose `companies.addons` includes `cigale`, and no company has it yet.
- Records of kind `exp` and `cig` are refused for companies without the add-on, and only admins and accountants can see them.
- Do not switch Cigale on anywhere until the owner says so.

## Server rules worth knowing

- **Roles:** admin, staff, bar (role name `bar`) and accountant (read only). They are enforced by RLS policies and the `docs_guard`, `docs_guard_new` and `docs_addon_guard` triggers.
- **Bar:**
  - On room and long-term (fiche) bills, the bar may add items and, since v36, payments. It can never change or remove either (except, since v60, switching its own cash/OM/MoMo payment to another of those three), and can't touch anything else on those bills.
  - The bar may open bar bills, take payments on them and close them once the receipt exists.
- **Maintenance blocks:** records of kind `blk`, one per block. Only admins write them.
- **Bons (photos of paper order slips):** private storage bucket `bons`, one folder per bill: `<company id>/<bill id>/<time>-<random>-<who>.jpg` (a receipt keeps its bill's id). Everyone in the company can read; admin, staff and bar can add; only admin can delete. In storage rules, write `objects.name`: a bare `name` inside a `members` lookup means the member's name.

## How sync behaves (v37)

- If two devices change the same bill or booking between syncs, `merge3` keeps both sets of changes:
  - items and payments are merged entry by entry;
  - card fees add up;
  - when the same field changed on both devices, the device that saves next wins.
- Receipts are numbered `YYYYMMDD-XX-NNN`, where `XX` is a till code chosen per device so that no other device uses it. If two receipts still get the same number, the second one is renumbered instead of being lost.

## Recent versions

- **v32–v33:** the bar's "Coming up" section; admins get a message when bookings change on another device.
- **v34:** maintenance blocks for rooms.
- **v35:** closing or cancelling a bill asks for a second tap.
- **v36:** the bar sees orders on rooms and fiches with prices (never room nights), takes payment there, and gets the "Service en cours" summary.
- **v37:** sync and receipt-number fixes; room nights billed correctly when menu prices include VAT; code reformatted into sections.
- **v38:** photos of the paper bons on bills and receipts (kept as backup on paper). Printing and WhatsApp stay the guest's copy; "Copie RD avec bon (PDF)" makes the company's copy with every bon of the bill, two per row, in time order.
- **v39:** "Imprimer avec le bon(s)" next to "Imprimer" once a receipt has a bon (prints the RD copy in one tap); the receipts list's paperclip now shows on every receipt with a bon.
- **v40:** a bill can be VAT exempt (`notva`, optional `tvaref` certificate number), admin only; no VAT on the bill, the tourist tax stays, and the receipt says "Client exonéré de TVA".
- **v41:** NIF and Clé (`cfg.cle`) printed under the company address on every invoice (a receipt's empty NIF/Clé falls back to Settings via `hdOf`); the VAT exemption can be set on a booking and is copied to the bill at check-in.
- **v42:** for an exempt client the price given is what they pay (`roomP`): room line = price − tourist tax, no VAT taken out (650 000 stays 650 000).
- **v43:** the receipt overlay (`#rc`, z-index 40) sits above the header and bottom bar, fits the screen, and has a pinned ✕ (`.rcx`); messages (`#tst`) show above it.
- **v44:** "⬇ Télécharger (PDF)" (`data-a="dl"`, `dlPdf`) in the print window for every role. Receipts and open bills use `buildInvoicePdf` (guest copy, `Facture-<no>` / `Note-<label>`); reports, till closes, the menu and Cigale sheets go through `htmlPdf($("rb"))`, named by the 5th argument of `showHtml` (`DLN`). `saveBlob` does the download; `pdfEsc`/`PDFMAP` are shared.
- **v45:** the NIF and Clé line (`.nif`) is two sizes smaller than the receipt text: 11px on screen, 8.5pt on A4 print, 8pt in the invoice PDF.
- **v46:** Settings (`cfg`) are merged field by field between devices (`cfgMerge`): a field changed on this device since the last sync is kept, every other field takes the server's value, and a field an update added at its default value is not a change (before, the new `cle` default made every device push its whole old settings and wipe the NIF). The till code (`tillOk`) is 1 to 3 letters or digits; anything else is replaced with a new code.
- **v47:** print window buttons, top to bottom: "🖨 Imprimer", "🖨 Imprimer avec le bon" (`#prdb`), "📄 Copie client (PDF)" (`#wab`, `sharePdf`), "📄 Copie RD avec bon (PDF)" (`#rdb`, `bonRd`, no longer inside `#bonw`), then the bons, Modifier/Annuler side by side (`.rcmin`), Fermer. No WhatsApp or Télécharger button on receipts and bills; reports and till closes keep "Télécharger (PDF)" (`#dlb`), the menu has "Menu (PDF)". Every PDF goes through `pdfOut`: share menu on a phone or tablet, Downloads on a computer. Labels are set in `rcBtns()`.
- **v48:** Reçus → "☑ Sélectionner plusieurs reçus" (`SEL`, `vSel`, `selDay`): pick a day (default yesterday, by the date in the receipt number), tick receipts, "Ouvrir" shows them all in the print window (`selOpen`, `WK = "multi"`, `MULTI`), one per page when printed (`.mrec`), as RD copies with their bons when "Avec les bons" is ticked. "Télécharger (PDF)" there makes one PDF (`buildInvoicesPdf`; `buildInvoicePdf` is now `invPages` + `invAssemble`; `bonImgs` gives a bill's bons as JPEG bytes). `pdfOut` decides phone/tablet by `touchDev()` (iPhone/iPad/Android user agent), so touch-screen laptops download. `show(x)` uses `recHtml(x)`. Tick boxes get the browser's own drawing back (`appearance: auto`).
- **v49:** every open bill has "🖨 Imprimer la note" and "📄 Note (PDF)" (`billpdf`) side by side; both build the note with `noteOf(x)` and leave the bill open. PDF names come from `invName(x)`: `Facture-<no>` for a receipt, `Note-<label>-<client>-<day>` for a note. A note's print window also offers "Imprimer avec le bon" and the RD copy with its bons (long-term clients collect bons daily). The bar may use `billpdf` where it may use `bill`.
- **v50:** Cigale launch pass (Cigale still off, `CIG_REL = false`): first-time guide on "Aujourd'hui" (`cgGuide`, closed per person in localStorage `KEY-cgguide-<uid>`); amounts never split across lines on Cigale screens (`cgNb`); signing in as staff or bar on a shared device removes the synced Cigale records from it (`cgDrop`, `S.cloud.cgw` refetches them for the next admin or accountant, `cgRole`); journal per till/bank (`vCigJr`, `V = "cgjr"`, `CJ`, Excel via `cgJrExport`); bank and card payments in Colony take the date on the bank statement (`p.vd`, Cigale books them on it); bank statement import on a bank journal (Ecobank PDF via pdf.js `ebParse`, Excel/CSV via SheetJS `tblParse`, both loaded from jsdelivr on demand), matched to Cigale by `cgRecon`, missing lines become records with `cgStmtNew`.
- **v51:** Cigale money-in type "Encaissement client (hors Colony)" (`encl`, account 411000) for clients paying invoices made outside Colony; Caisse › "Importer un journal vérifié (Excel)" (`cgImpParse`, `cgImpFile`, `cgImpCard`, `cgImpGo`, admin only) loads a checked journal with a "→ Type Cigale" column (the 2026 bank file); each line's id is a hash of its content, so a second import adds nothing.
- **v52:** Ecobank CSV statements: `csvFix` repairs the doubled quote Ecobank puts before some descriptions (`,""Dépôt chèque client…`), which made the CSV import drop cheque deposits and fail the balance check.
- **v53:** each update says what it brings: `version.json` `"notes"` (`[{v, fr, en}]`, newest first) are listed in the new-version message (`updShow`, `updNotes`) and shown once after updating as "✨ Nouveau dans Colony (vN)" with an OK button (`UPD.news`, localStorage `KEY-seenv`; the first time on a device, only its own version's note).
- **v54:** payment method "Compte associé" (`assoc`, last in `MET`; `METS()` shows it to admins only, and the `ap` handler refuses it for other roles): settles a note against the owner's current account with no money coming in. Cigale leaves it out of every till (`cigFlows`); the accounting export books it in journal `OD` on account 462000. Shift closes show it as not counted. Also "🛒 Achat pour le client" (débours) on every note except for the bar (`dbForm`, action `dbadd`, `DBM`): an item with `db: 1`, `m` (till it was paid from) and the price paid, no VAT; not a sale in reports (`repData` `db`) or in `cgSales` (taken off `ttc`); `dbLines()` feeds Cigale a money-out on that till and the export a 411000 debit against it.
- **v55:** iPhone/iPad home-screen app only (`navigator.standalone`): when iOS leaves the page short after the keyboard or a picker closes, the bottom bar floated mid-screen. `navPin()` remembers the full height per screen width (`NAVH`) and, when nothing is being typed and the page is 80 px or more shorter, moves `nav`, `#upd` and `#bkn` down by the gap (CSS `--navg`); leaving a field also redraws the bar (`navRedraw`).
- **v56:** card payment preview (`updFee`, `#fpv` gets class `.cfee`): "Frais carte 3.6 %" as its own line and "Total à payer par carte" in large print (the fee line on the bill and receipt is unchanged, from `lines(x)`). Réglages › Taxes "MTN MoMo utilisé" (`cfg.momo`, default 1, in `NUM`; `momoOn()`): when "Non", MoMo leaves `METS()`, the shift-close input, the débours till list, the receipt-edit list, the report summary and the Cigale tills, unless old data has an amount on it.
- **v57:** the bar's page lists each room once: a room whose guest is away today (`awayOn`) is left out of the bar's rooms (`barRooms`) and shows in "À venir" as "Retour" on its return day; a return today is no longer listed in "À venir" (`barNext`). Departures stay in both, as a heads-up to settle before checkout.
- **v58:** "À venir" on the bar's page counts a guest as arrived when the room has an open bill **or a closed, not voided room receipt** covering the booking's first night (`barNext`, `cov`), so a stay paid and closed on arrival no longer shows as "Arrivée".
- **v59:** extras-only room bill (`xo: 1`): no nights and no tourist tax in `lines`/`ownLines`, not counted as occupancy by `tabOcc` (the paid receipt is), grey room tile "Nuit payée · note extras", banner on the bill instead of the price box. `bkPaid(b)` lists a booking's nights already paid on closed room receipts; the booking page shows "✓ Séjour payé · reçu …" and its check-in button (`bci`) opens an extras bill when every night is paid, starts the bill on the first unpaid night when some are, and refuses an early check-in (booking starting later) when the room is taken tonight (`cibusy`).
- **v60:** the barman can correct the method of a payment he took himself in his current service (`payFix`: `p.by` = his name, `p.ts` after `shiftFrom()`, method in `PAYFIX` = cash / om / momo, no `fee`) with a small menu on the payment (`payFixSel`, `data-pm`, change handler); the first method is kept in `p.mx` and shown as "(Espèces → Orange Money)" (`payWas`). Server: `docs_guard` (migration `20261213220000_bar_fix_pay_method`) lets the bar change only `m`/`mx` of its own cash/OM/MoMo payment without a fee; amounts, card payments, others' payments and removals stay refused. The bar refusal fallback matches payments by time and amount only, so a refused change never doubles a payment.
- **v73:** "Calme" look. Bottom bar on every screen size with line icons (`NAVI`, `nvIco`; `nav > button[data-v]` gets icon + label). Titles in Space Grotesk. Notes page: page title with the date (`dlong`) and the two new-note buttons (`.pgh`, `.pga`), summary cards (`.smr`/`.smc`: still to collect, rooms occupied via `tabOcc`, arrivals today; not for the bar), notes as tiles (`.ntg`/`.ntl`) with a badge `.bdg` d/p/e (À payer, Payé, Vide). Bill: `tabHead` (back ‹, title, badge), the first card is a `<details id="stay">` folded once the bill has its guest/name (`stayOpen`, state kept in `STAYO` by a `toggle` listener, summary from `staySum`), "Reste à payer" in large print (`.row.tot.big`). Bookings calendar turned sideways: rooms are rows, days are columns (`.gtx`, `dcls` shades weekends and today, Σ row at the bottom), opens scrolled to today once per month shown (`RESK`). Cigale Aujourd'hui: title with Transfert / + Dépense (admin) and one card per till.
- **v74:** saving a booking set to "Compte ouvert" (`openAccount`) no longer opens a bill for nights already paid on a closed room receipt (`bkPaid`): every night paid opens nothing, some paid starts the bill on the first unpaid night (room 16 showed unpaid after a paid stay got a second, empty bill).
- **v75:** checkout time. Réglages › "Heures de départ": `cfg.coh` (default 09:00), late checkout suggested time `cfg.lct` (14:00) and % `cfg.lcp` (0). Until checkout time a room is looked at on last night (`nightNow`), so a stay 15 → 16 holds the room until 09:00 on the 16th, paid or not: room tiles (a room paid on a receipt shows grey "Occupée · payée" with "Départ <day> · <time>"), "Chambres occupées" (`roomInUse`, counts paid receipts too) and the bar's rooms. Late checkout ("🕑 Départ tardif", `lcoForm`, actions `lcoadd`/`lcodel`, not the bar): one item per bill with `lco: 1`, `lt` (until), `pc` (% of one night of the bill's rooms, `lcoBase`), `d` = departure day (`lcoDay`), `rm: 1` so VAT is added like a room night; `lateNow()` keeps that room on last night until `lt`, from the bill or the receipt (`lcoLine`). `occDay(rm)` gives the night a room is on now.
- **v76:** Réglages › "Cachet et signature" (admin): a photo of the stamp and signature is cleaned in the browser (`sigMake`: paper to white, dust specks dropped, cropped to the ink, JPEG ≤ 480 px) and kept in `cfg.sig` (`{u, w, h}`), switched by `cfg.sigOn`. `invPages` draws it (`sigPdf`) bottom right under the totals on the client copy only: not with `rd`, not on a voided receipt, not on paper prints (stamped by hand).
- **v78:** the stamp also shows on receipts and notes on screen and on paper, bar included (`sigHtml` in `recHtml`, `.sigr`, 40 mm on a till slip, 50 mm on A4), switched by Réglages › "Sur les reçus et notes imprimés" (`cfg.sigPr`, default 1); not on voided receipts.
- **v79:** "Arrivée" under "À venir" is orange (`.nx-arr`), "Retour" an orange outline. The barman can also switch his own cash/OM/MoMo payment to card (Visa) and back (`PAYFIXC`, `payFixSet`): the card fee is added to the payment and the bill, and taken off again. Server: migration `20261216190000_bar_pay_to_card`. The bar refusal fallback now matches payments by time and who took them (`pk`).

- **v80:** a booking is "paid" only when every night is paid on a closed room receipt (`bstat(b)` uses `bkPaid(b).all`); the calendar and room tiles take each night's own status (`bstat(b, ds)`, `nightRec(rm, d)`, also rooms counted), so a paid stay extended shows the new nights red. The booking page says how many nights are paid and that Check-in opens the bill from the first unpaid night.
- **v81:** checkout time is 06:00 (default `cfg.coh` and `coT()` fallback). `cohFix()` moves settings still on 09:00 to 06:00 once and sets `cfg.coh6`, so a time later chosen by hand in Réglages is kept.
- **v82:** invoices for long-term clients. On a monthly-client (`acct`) note with money still owed, an admin can "Émettre la facture" (`ivCard`, action `ivgo`, second tap, due date `IVDL`/`ivDl`, default +15 days `invDays`): `closeTab(x, 1, dl)` makes a normal numbered receipt with `inv: 1`, `dl` (due date). `invLeft`/`invOpen`/`invLate`/`invSt` give what is owed and the badge (À payer, En retard, Payée). Reçus › "Factures à encaisser" (`ivList`, accountant too); the print window's "💰 Encaisser un paiement" (`#ipb`, admin) opens `V = "ivpay"` (`vIvPay`, `ivsave`): method (no card, `IVM`), amount ≤ balance, date; the payment gets `iv: 1` and its own `ts`, `r.pd` = day fully paid, receipt pushed via `mt`. Reports count an invoice's sale on its date and each payment on its own date (`repData`); open invoices are in "Notes ouvertes (reste dû)" and under "Reste à encaisser". Receipt edit allows payments below the total on an invoice. No server change: only admins update receipts. Booking page "📄 Pro forma du séjour" (`bpf`, `bkPf`, `pfSnap` one line per kind, `pfm: 1`, number `PF-<first night>-<room>`, title `docT`): not saved anywhere, no bons.

## On hold (wait for the owner)

- Push notifications and a badge on the app icon for booking changes.
- A BigAnt console for managing customer companies.
- Each device keeps every receipt in browser storage (about 5 MB on iPads, at roughly 16 KB a day). Plan before it fills up: keep recent months on the device and fetch older receipts from the server for reports.
