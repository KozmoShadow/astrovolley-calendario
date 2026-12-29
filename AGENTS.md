# AGENTS.md — Calendario ASD Astrovolley

## Progetto
Sito statico (HTML/CSS/JS puro, nessun build) con calendario unico delle partite
dell'ASD Astrovolley (FIPAV + ASI) e classifiche dei gironi.

- **Sito online**: https://kozmoshadow.github.io/astrovolley-calendario/
- **Repo**: https://github.com/KozmoShadow/astrovolley-calendario (pubblico)
- **Deploy**: GitHub Pages via `.github/workflows/deploy-pages.yml` (pubblica la cartella `site/`)
- **Aggiornamento dati**: `.github/workflows/update-schedule.yml` (cron giornaliero 06:00 UTC)

## Struttura
- `config.json` — società, comitati, stagione, pattern di match
- `data/manual.json` — competizioni extra inserite a mano (oggi vuoto)
- `data/asi/` — campionati ASI: `<id>.calendario.json` (dal PDF) + `<id>.risultati.json` (a mano)
- `importer/import_schedule.py` — genera `site/data/schedule.json` e `site/data/partite-casa.csv`
- `importer/asi_pdf.py` — estrae il calendario ASI dal PDF (richiede `pdfplumber`)
- `site/` — frontend statico (index.html, styles.css, app.js, assets/, data/)
- `site/data/squadre.json` — squadre del club: slug per i link diretti e nomi usati nei calendari
- `site/dirigenza/` — area dirigenza, sola lettura (vedi sotto)
- `site/data/turni.json` — refertisti e addetti arbitro per partita
- `site/data/dirigenza.json` — configurazione dell'area dirigenza
- `site/data/partite-casa.csv` — gare in casa, generato dall'importer per il tab "Partite" del foglio
- `site/manifest.json` — manifest PWA (nome, icone, scorciatoie per dirigenza e prenota)
- `site/sw.js` — service worker: copia offline dell'interfaccia, dati sempre dalla rete
- `site/pwa.js` — registrazione del service worker, uguale per tutte le pagine
- `site/offline.html` — pagina di riserva quando manca la rete (autonoma, senza file esterni)
- `site/assets/icona-192.png`, `icona-512.png` — icone dell app, logo su fondo bianco
- `site/assets/logo.webp` — logo società nell'header, 192px WebP (vedi «Loghi»)

## Fonti dati
- **FIPAV Napoli** (`https://www.fipavnapoli.it`): **fonte primaria** (importer/fipav_napoli.py).
  - Pagina società (filtro `SId=5690`): elenca TUTTI i campionati della società, uno per
    `<table>` con `<caption>` + link `classifica.aspx?CId=...`. Si usa solo per scoprire i CId.
  - Pagina girone completo (`CId=<id>`, `SId=` vuoto): contiene TUTTE le partite del girone
    (non solo le nostre) e la classifica. È questa la sorgente effettiva.
  - Parametri: `PId=1141`, `StId=2400` (stagione 2026/27), `ComitatoId=20`, `SId=5690`.
  - **IMPORTANTE**: il sito richiede uno User-Agent da browser, altrimenti risponde 404.
  - Le partite future NON hanno palestra/parziali (compaiono solo dopo il referto).
  - Export Excel: `esporta-risultati.aspx`.
- **Spike Volley**: solo fallback se FIPAV non risponde (`importer/import_schedule.py`,
  funzione `scan_spike_fallback`). Più lento e meno preciso.
- **ASI**: non presente su FIPAV. Fonte principale: l'**API pubblica** di Spike Volley
  (`https://www.spikevolley.it/campionati/api/public.php`), usata da `importer/asi_api.py`.
  Nessun login, CORS aperto: funziona anche dal browser (vedi `site/asi-live.js`).
  - `action=campionati&committee_id=<id>` → tornei del comitato; `action=partite&tournament_id=<id>`
    → partite con risultato, parziali, palestra, data, **stato**; `action=classifica` →
    classifica già calcolata (campi camelCase: `scorePoints`, `setsWon`, ...).
  - Non esiste un filtro per società: si scaricano **tutti** i tornei del comitato e si
    tengono quelli che contengono una squadra nostra (`pattern_squadre`). Come per FIPAV.
  - Output: **un file per campionato**, `data/asi/<id>.json` (calendario + risultati +
    stato + `tournament_id`). Gli id sono fissati in `config.json` → `asi.id_per_torneo`
    perché finiscono nei link `?campionato=`: se cambiano, i link già diffusi si rompono.
  - L'API è più aggiornata del PDF: le date cambiano quando una gara viene rinviata
    (es. g1 CS Volley FQL–Kleos: 3/11 sul PDF, giocata il 17/11). Non è un errore.
  - `config.json` → `asi`: `committee_id`, `comitato_nome`, `pattern_squadre`, `dir`,
    `id_per_torneo`. Aggiungere un torneo = aggiungere una voce a `id_per_torneo`.
  - **Partite annullate** (`status: cancelled`): restano in elenco ma in grigio, con badge
    "annullata", e **non hanno risultato** (l'API le manda con 0-0, che non è un
    risultato). Di conseguenza non entrano in classifica. `_calcola_classifica()` le salta
    esplicitamente: non reintrodurre il conteggio degli 0-0.
  - **Vecchio flusso PDF** (`importer/asi_pdf.py` → `<id>.calendario.json` +
    `<id>.risultati.json`): resta supportato da `load_asi()` per i campionati caricati a
    mano. Se per lo stesso id esiste il file unico, vince quello.
  - Il PDF **non** va mai committato: contiene email/cellulari dei referenti (`*.pdf`
    in `.gitignore`).
  - `data/asi/<id>.squadre.json` contiene i loghi scelti a mano: l'importer lo legge e li
    usa solo dove l'API non ne ha uno.
  - Entrambe le squadre del club (Astrovolley Cercola e Astrovolley Portici) sono "nostre".

## Loghi delle squadre

I loghi si servono sempre da GitHub Pages, mai dai portali: FIPAV blocca l'hotlink
(risponde con un placeholder identico per tutti) e ASI serve originali fino a 1,2 MB
per un'immagine che nella scheda si vede a 46px. Entrambi gli importer li scaricano,
li ridimensionano a 512px e li salvano in WebP (`importer/loghi.py`), che mantiene la
trasparenza a una frazione del peso di un PNG.

- `site/assets/logo.webp` — stemma della societa' nell'header. 192px: il CSS lo mostra a
  54px, quindi copre fino a DPR 3.5. Non e' un logo di squadra e non lo tocca l'importer.
- `site/assets/logo-tondo.png` — lo stesso stemma gia' ritagliato in cerchio (angoli
  trasparenti). E' la sorgente delle icone: `favicon.png` (32), `apple-touch-icon.png`
  (180), `icona-192.png` e `icona-512.png` (manifest). Si rigenerano ridimensionando
  questo file, non ridisegnandole: prima erano un'altra immagine, opaca e diversa dallo
  stemma. L'apple-touch-icon va **senza** trasparenza, su fondo `#180c22`: iOS altrimenti
  ci mette il nero.
- `site/assets/loghi/fipav/<id>.webp` — nome = id societa' FIPAV.
- `site/assets/loghi/asi/squadra-<id>.webp` — nome = id squadra dell'API ASI.
- Gli id sono stabili, i nomi delle squadre no: non usare i nomi come nome file.

FIPAV: le pagine delle gare linkano la miniatura `LogoS` da 50px. Sullo stesso
percorso esiste `LogoB`, l'originale caricato dalla societa' (fino a 1000x1200): si
prova quella e si ripiega sulla miniatura, perche' non tutte le societa' la hanno.

Precedenza: il file locale vince sempre. In `app.js` `logoUrl()` riscrive gli URL
FIPAV verso `assets/loghi/fipav/`, e `mergeLiveAsi` mette i loghi dello snapshot
prima di quelli del live. L'URL remoto resta solo come riserva per una squadra nuova,
che non ha ancora il file.

## Area dirigenza (`site/dirigenza/`)
Sola lettura, si apre dal logo in testata. Mostra le card dei mesi e, dentro un mese,
le partite con refertisti e addetti all'arbitro.

### Settimane e messaggio ai refertisti
Dentro un mese le partite sono raggruppate in settimane lunedi-domenica
(`site/dirigenza/settimane.js`), ognuna con un bottone che prepara il messaggio da
mandare su WhatsApp per chiedere le conferme.

- **Una settimana = un blocco = un messaggio.** La settimana non si taglia al mese:
  quella a cavallo si mostra per intero nel mese in cui cade la **maggior parte delle
  sue partite** (`meseDellaSettimana()`), a parita' in quello della prima. Cosi' nessuna
  partita cambia mese e nessun messaggio si spezza in due. Il mese che riceve la coda
  mostra una riga "il 2 gennaio e' nella settimana 4 di dicembre" con il link: senza,
  sembra che quelle partite siano sparite.
- **Numerazione** progressiva fra le settimane che hanno partite: se una settimana e'
  vuota il numero non salta (dicembre fa 1, 2, 3, 4, non 1, 2, 3, 5).
- **Messaggio**: una sezione per refertista in ordine alfabetico, con data, ora e
  palestra, il `@nome` sotto le sue partite e in fondo "Da coprire" per quelle senza
  refertista. Restano fuori trasferte e partite annullate.
- **Card "Questa settimana"** in cima all'elenco dei mesi: la settimana di oggi, o la
  prima con partite se quella di oggi e' vuota.
- **Link a una settimana**: cliccando l'intervallo si apre il mese e si salta a quella
  settimana, che si accende per due secondi. L'indirizzo porta il lunedi'
  (`?mese=2026-12&settimana=2026-12-07`), quindi il link si puo' mandare a qualcuno.
- `scripts/verifica.mjs` controlla i confini della settimana, il mese di appartenenza e
  il testo del messaggio: sono le due cose che si rompono in silenzio.

I turni si leggono da un **Google Sheet pubblico** (configurato in
`dirigenza.json` → `foglio_turni.id`): chi li assegna scrive nel foglio e il sito li
vede al reload, senza commit. `site/data/turni.json` resta come **riserva**: se il
foglio non risponde (privato, 404, Google giu', timeout 8 s) la pagina usa il file e
mostra un avviso. Senza `id` la pagina legge solo il file.

- **Nessuna scrittura e nessun token**: la pagina legge solo file statici. Non c'e' piu'
  nessun percorso che scriva sul repo dal browser (l'admin e il worker OAuth sono stati
  rimossi).
- **Filtro**: chip "Solo in casa" (predefinito) e "Tutte le partite". Sta fuori dalle due
  viste, cosi' resta raggiungibile anche dentro un mese. Lo stato va nell'indirizzo
  (`?filtro=tutte&mese=2027-01`).
- **Casa e trasferta** si decidono con `playingHome()` in `app.js` e con `inCasa()` qui:
  con una squadra aperta conta il lato di *quella* squadra. In Open Misto Promozionale
  giocano Cercola e Portici, quindi "astro" compare da entrambe le parti.
- **Nessun doppione**: le partite si filtrano una per una, non per squadra. Il derby
  Cercola-Portici e' una partita sola e deve comparire una volta, non una per squadra.
  C'e' anche una deduplica esplicita su `data|casa|trasferta`.
- **Altra societa'**: le sue gare in casa arrivano da `data/partite-altra-societa.json`
  (vedi «Altra societa'» sotto) e prendono il badge "Referto <nome>". In
  `dirigenza.json` restano `altra_societa.pattern` e `.nome` per le gare che stessero
  gia' in `schedule.json`: servono solo a quelle, il file nuovo non ne ha bisogno.
- **Niente live**: la pagina usa solo lo snapshot. Il live FIPAV riporta le sole partite
  della nostra societa' e scarterebbe quelle dell'altra societa'.
- **Turni mancanti**: una voce che non trova la partita non rompe la pagina. La card del
  mese mostra quanti turni mancano.
- **Aggancio tollerante**: `riallineaTurni()` confronta `data|casa|trasferta` in forma
  ripulita (minuscole, accenti, spazi doppi), cosi' "asd astrovolley" combacia con
  "ASD ASTROVOLLEY". Se la trasferta e' scritta male ma data+casa sono univoche, il
  turno si aggancia lo stesso; altrimenti finisce negli **orfani**, segnalati sotto la
  lista. Il ripiego su data+casa non scatta se due partite in casa cadono lo stesso
  giorno: li' non si puo' indovinare.
- **Nome e cognome**: nella cella i nomi si separano con la virgola, quindi scrivere
  "Rossi, Mario" crea due persone. Va scritto "Mario Rossi". 

## Refresh live nel browser (opzione C)
- `site/fipav-live.js` replica in JS il parser Python e legge FIPAV **direttamente dal
  browser** ad ogni apertura della pagina (FIPAV manda `access-control-allow-origin: *`).
- `site/asi-live.js` fa lo stesso per ASI, chiamando l'API pubblica
  `spikevolley.it/campionati/api/public.php` (`action=partite&tournament_id=...`).
  CORS aperto su qualunque origine: nessun proxy. I tornei da leggere sono in
  `schedule.json` → `asi.tornei` (id interno + `tournament_id`), scritti dall'importer:
  il sito non deve indovinare quali campionati sono suoi.
- `site/app.js` (`init` → `fetchLiveFipav`/`fetchLiveAsi` → `mergeLive`/`mergeLiveAsi`):
  sostituisce le competizioni di **quella** fonte, lascia intatte le altre. Se il live di
  una fonte fallisce, per quella resta lo snapshot `site/data/schedule.json`.
- **Entita' HTML nei nomi FIPAV**: il sito federale scrive gli accenti come entita'
  numeriche (`ASD PARCO CITT&#192;`), non come caratteri. Il testo va decodificato dal
  browser (`decodeEntities`, via `<textarea>`), non con una lista di `replace`: una lista
  copre solo i casi elencati e lascia in pagina il codice (`CITT&#192;`). Il difetto e'
  **intermittente** e insidioso, perche' lo snapshot dell'importer e' gia' corretto: si
  vede solo quando vince il dato letto dal vivo. Se un nome mostra codici, il sospetto
  numero uno e' un `stripTags`/`decodeEntities` incompleto, non l'encoding del file.
- L'header mostra **un bollino per fonte**: verde (`in diretta`) se letta dal vivo, rosso
  (`da archivio`) se si sta usando lo snapshot. Le fonti senza competizioni nel calendario
  non compaiono. `state.liveFonti[fonte]` tiene l'esito.
- `generato_il` è UTC **con** il fuso (`+00:00`): va passato intero a `new Date()`.
  Troncarlo (`.slice(0,19)`) lo fa leggere come ora locale e in Italia il dato sembra
  vecchio di un'ora appena scritto.
- **Nomi propri scritti a mano**: `site/comune.js` raccoglie `impronta`, `titolaNome`,
  `slugify`, `escapeHtml`, `escapeAttr`, `parseDate`, i formattatori di data e i nomi di
  mesi e giorni, condivisi da `app.js`, `prenota.js` e `dirigenza.js`. `titolaNome` si applica
  **solo al rendering**: i dati grezzi restano quelli federali/del foglio, perche' le
  chiavi delle prenotazioni (`data|casa|trasferta`, vedi `site/prenota/palestre.js`) sono
  costruite sui nomi originali. Formattare il dato invece della sua resa romperebbe
  l'abbinamento con i turni gia' prenotati. Il modulo sta fuori dalle singole pagine
  perche' due copie divergono in silenzio: e' successo davvero con la normalizzazione
  degli accenti (vedi sotto). Non va confuso con `site/prenota/nomi.js`, che e' l'elenco
  dei refertisti.
- **`impronta()` esiste in tre lingue e deve restare identica**: `site/comune.js` (sito),
  `scripts/genera_palestre.py` (generatore delle chiavi) e `foglio/prenotazioni.gs`
  (backend). Se una copia smette di togliere gli accenti, la pagina non da' errore:
  semplicemente non trova piu' i dati. E' il modo in cui 30 partite hanno perso la
  palestra per mesi. `node scripts/verifica.mjs` controlla che le tre copie siano
  allineate e che ogni chiave di `palestre.js` sia raggiungibile: gira in CI prima del
  deploy e va lanciato a mano dopo aver rigenerato i dati.
- `app.js` è un **modulo ES** (`<script type="module">`), quindi `file://` non funziona:
  serve un server HTTP.

## Limite importante: il live NON funziona da telefono
FIPAV rileva il dispositivo dallo **User-Agent** e ai browser mobili risponde con un
`302` verso `/mobile/`, che non contiene le tabelle (e la versione mobile non riporta
nemmeno le date delle partite). Il browser mobile non può cambiare il proprio User-Agent,
quindi dal telefono il fetch live fallisce sempre e si usa lo snapshot.
- Conseguenza: lo snapshot deve essere fresco. Il cron in `update-schedule.yml` chiede
  ogni 10 minuti nella fascia 17-22 UTC (19-23 italiane, quando si gioca).
- **Il cron di GitHub non è puntuale**: su un repo pubblico poco attivo le run arrivano
  ogni 2-5 ore, non ogni 10 minuti (verificato sulle run reali). Non è un bug nostro e
  non si può correggere dal workflow. Per questo il live nel browser è la fonte
  principale e lo snapshot è solo la riserva (serve soprattutto da telefono).
- L'importer riscrive `schedule.json` **solo se i dati cambiano davvero**, così il cron
  frequente non genera commit inutili e `generato_il` resta l'ora dell'ultimo
  aggiornamento reale (è questo che il sito mostra come "Dati aggiornati: ...").
- Non provare a "forzare" la versione desktop dal browser: è bloccato lato server.
- Da PC il live funziona normalmente.

## Portale FIPAV ufficiale (per riferimento)
`public.fipavonline.it` espone `app.fipavonline.it/api/v2/{commettees,calendar/.../...,tables/...}`,
ma copre solo 12 regioni e **non include la Campania** → non utilizzabile per questo club.

## Aggiornamento del sito dopo un salvataggio (importante)
La catena è: si aggiorna `data/asi/*.risultati.json` → push → workflow "Aggiorna
calendario" (che prima rilancia `importer/asi_api.py`, poi `import_schedule.py`)
rigenera `site/data/schedule.json` → deploy GitHub Pages.
`_applica_risultati_manuali()` fa vincere i risultati scritti a mano su quelli dell'API:
l'API può essere in ritardo o non avere un dato corretto.

Due trappole già risolte, da non reintrodurre:
- Il push del bot usa `GITHUB_TOKEN`, che **non** fa partire altri workflow. Per
  questo `update-schedule.yml` avvia il deploy con `gh workflow run
  deploy-pages.yml` (richiede `actions: write` nei permessi). Senza questo, i
  dati freschi non arrivavano mai sul sito.
- La CDN di GitHub Pages serve i file con `cache-control: max-age=600`. Per
  questo `app.js` fetcha `schedule.json` con `?v=<timestamp>`; senza, i risultati
  nuovi restano invisibili fino a 10 minuti.

Tempi tipici: salvataggio ~1 s, sito aggiornato ~30 s.

## Turni (Google Sheet + site/data/turni.json)
La fonte normale e' il Google Sheet. Il file JSON resta come riserva e come formato di
scambio.

**Il foglio** ha una riga di intestazione con queste colonne, cercate per nome (l'ordine
non conta, le colonne in piu' si ignorano):

| colonna | contenuto |
|---|---|
| `data` | `YYYY-MM-DD HH:MM`, identica a `schedule.json` |
| `casa` | squadra di casa |
| `trasferta` | squadra ospite |
| `refertisti` | nomi separati da virgola |
| `addetti_arbitro` | nomi separati da virgola |

Il foglio va **pubblicato sul web** (File → Condividi → Pubblica sul web → *questo
foglio*), non condiviso con "chiunque abbia il link": cosi' si espone solo il tab dei
turni e il resto del documento resta privato. In cambio Google **non permette di
pubblicare solo alcuni tab**: il CSV contiene tutti i tab pubblicati, e `gid` sceglie
quale leggere.

Con un foglio pubblicato il link e' `.../d/e/2PACX-.../pubhtml` e il tab si indica con
`gid` (il numero dopo `gid=`), non con `nome`. `urlFoglio()` riconosce entrambi i
formati, piu' il solo id. Il CSV pubblicato esce con `max-age=300`, quindi l'URL porta
un cache-buster `_=<timestamp>`: senza, si leggerebbe una copia vecchia di 5 minuti.

**Ma il CSV pubblicato non e' una fotografia sola.** Google serve il file da piu'
istantanee (`doc-XX-.../pub/<id>/<timestamp>/`) e due letture ravvicinate possono
cadere su istantanee diverse: la pagina di prenotazione che leggeva solo il CSV
oscillava tra "sei prenotato" e "non sei prenotato" a ogni ricarica, mentre il
foglio era corretto. Per questo `site/prenota/` legge i turni dal backend
(`?azione=turni`, che apre il foglio in quel momento) e usa il CSV solo come
riserva. La pagina dirigenza legge ancora il CSV: li' un dato di 5 minuti non
cambia nulla, e il CSV evita di far girare Apps Script a ogni visita.

**Il file** (`turni.json`) usa lo stesso schema con `addetti_arbitro` come chiave:
ogni voce si aggancia con `data` + `casa` + `trasferta` scritti come in `schedule.json`.
Le voci senza partita vengono ignorate, quindi un rinvio non rompe la pagina.
Ma un rinvio **cambia la chiave**, quindi la voce non viene piu' trovata: la
recupera `site/prenota/fonti.js` per la pagina prenota (sezione sotto) e
`foglio/aggiungi-turni.gs` per il foglio (sezione "Tab Turni").
Il file e' ancora vuoto: finche' il foglio non e' compilato la pagina mostra "da
assegnare".

**Il verde lo da' solo il nome.** `coperta(m)` e' `turniDi(m._key).refertisti.length > 0`:
una riga nel foglio con data e squadre ma refertisti vuoti viene scartata in lettura
(`if (!refertisti.length && !addetti.length) continue`) e la partita resta rossa. Quindi
copiare una partita nel foglio non basta a coprirla, e non serve a farla comparire: le
righe le disegna `schedule.json`, non il foglio.

**Le trasferte sono neutre.** Con `filtro=tutte` compaiono anche le gare fuori casa, con
classe `.partita-riga.esterna`: nessun verde/rosso e nessun blocco turni, perche' in
trasferta il referto non si cura e il colore sarebbe un allarme falso. Per lo stesso
motivo i contatori dei mesi escludono le trasferte da "scoperte", e un mese di sole
trasferte usa `.mese-card.mese-neutro` invece di `mese-ko`.

### Tab "Partite" del foglio: generato, non compilato
`importer/import_schedule.py` → `scrivi_csv_casa()` scrive `site/data/partite-casa.csv`
(include le gare in casa dell'altra societa' via `extra`; **non aggiungere colonne**:
il foglio le importa con IMPORTDATA e una colonna in piu' sposterebbe i dati,
sovrascrivendo i refertisti scritti a mano)
con le sole gare in casa (45 oggi), ordinate per data, e il workflow lo committa insieme
a `schedule.json`. Il foglio lo importa con `=IMPORTDATA("<url raw>")`.

Due trappole gia' pagate:
- il CSV si scrive **prima** del controllo "nessun cambiamento nei dati", che esce con
  `return 0`: se lo si mettesse dopo, alla prima esecuzione non verrebbe mai creato;
- `IMPORTDATA` mette in cache anche gli **errori**. Se il foglio ha letto l'URL quando il
  file non esisteva, continua a dire "Risorsa all'url indicato non trovata" anche dopo il
  push: si scavalca cambiando l'URL (`?v=1`). jsDelivr
  (`cdn.jsdelivr.net/gh/<owner>/<repo>@main/<path>`) e' l'alternativa: serve `text/csv` e
  non ha i limiti di frequenza di GitHub, ma tiene cache 12 ore.

### Altra societa' (solo area dirigenza)
Serve quando curiamo i referti di una societa' che non e' la nostra, senza mostrarne
il calendario nel sito pubblico.

- `config.json` → `altra_societa.societa_id` e' l'id FIPAV (`SId` nella sua pagina
  `risultati-classifiche.aspx`). Se e' vuoto la funzione resta spenta.
- `fipav_napoli.fetch_society_matches()` legge **solo** la pagina societa', non i
  gironi completi: quella pagina contiene gia' le sole sue partite (verificato: 40
  gare, nessuna estranea), quindi basta una richiesta e non serve indovinare il nome
  della squadra. Il nome si ricava da quello che ricorre in tutte le gare.
- `import_schedule.scrivi_altra_societa()` tiene solo le gare **in casa** e scrive
  `site/data/partite-altra-societa.json`, file separato: queste partite non entrano
  in `schedule.json`, quindi il sito pubblico non le vede.
- Le stesse gare in casa finiscono **anche** in `partite-casa.csv` (parametro
  `extra` di `scrivi_csv_casa`): il tab Partite del foglio e' l'unico posto da cui
  si copiano le righe su cui scrivere i turni, quindi senza di loro i referti
  dell'altra societa' non si potrebbero assegnare. Il CSV resta a tre colonne.
- `dirigenza.js` le unisce alle nostre con il flag `_altra` e mostra il badge
  "Referto <nome>". Arrivano gia' filtrate in casa, quindi non passa da `isAltraSquadra`.

### Calendario ufficiale nella pagina prenota (`site/prenota/fonti.js`)
Il foglio dei turni e' una **fotografia**: ha data, squadre e nomi, e non si
aggiorna quando una gara viene rinviata. Il calendario (`data/schedule.json`
**piu'** `data/partite-altra-societa.json`) invece si aggiorna da solo. `fonti.js`
incrocia i due e restituisce la partita ufficiale, che serve a tre cose:

- **la data mostrata**: giorno e ora vengono dal calendario, non dal foglio. Senza
  questo un refertista prenota il 19 credendo di leggere il 19, e la gara e' il 20
  (successo davvero, UISP Ercolano di dicembre). La chiave del foglio resta quella
  su cui si scrive, quindi prenotazione e rinuncia continuano a funzionare;
- **la palestra**: `PALESTRE` e' indicizzata sulla data del calendario, quindi con
  un turno rinviato solo la chiave ufficiale la trova;
- **il badge FIPAV/ASI**: le gare FLAT SPORT sono campionati FIPAV, come in
  dirigenza.

I livelli, dal piu' certo al meno: esatto, data+ora+casa, giorno+casa+trasferta,
poi casa+trasferta entro `FINESTRA_GIORNI` (28). I primi tre valgono **solo se la
corrispondenza e' unica**; il quarto sceglie la partita **piu' vicina** alla data
del foglio, che e' quella che il foglio stava descrivendo.

- Se due candidate sono a pari distanza la risposta e' `stato: "dubbia"`: la
  scheda mostra la data del foglio, dice quali partite sono in gioco e **blocca
  la prenotazione** (la rinuncia resta possibile). Serve solo per il pari
  merito: con 9/1/2027 (entrambe le squadre contro L'Impronta Andromeda, 18:00 e
  20:00) vince la 18:00, che e' la piu' vicina al 17:00 scritto nel foglio.
- Se il calendario ha le stesse squadre **a parti invertite** la risposta e'
  `stato: "nonCasa"` e la riga non si mostra: e' una trasferta, e in trasferta
  il referto non si cura. Caso vero: 20/3/2027, il foglio la segna in casa, il
  calendario la da' a Poggiomarino.
- Partita annullata nel calendario (`stato: "cancelled"`, succede in ASI): la
  scheda resta in elenco ma spenta, con badge "Annullata", senza orario e con il
  bottone disabilitato. Non si prenota, e chi era gia' prenotato si vede ancora.
- Due righe agganciate alla stessa partita sono un foglio da sistemare: anche li'
  la prenotazione si blocca, altrimenti la stessa gara prende due refertisti.
- Una riga che non trova nessuna partita si mostra come prima, senza avvisi: il
  calendario potrebbe essere incompleto e un allarme a ogni riga sarebbe rumore.
- Le fonti si leggono in sottofondo, dopo `avvia()`: se i file non arrivano la
  pagina funziona identica, con le date del foglio e senza badge.
- Su 364 partite il badge coincide sempre con quello di `chipEnte()` in
  dirigenza. Se cambia la regola, va cambiata in entrambi i posti.

### Turni non agganciati: come si recuperano
`riallineaTurni()` in `dirigenza.js` prova tre livelli, dal piu' certo al meno:

1. **data+ora+casa+trasferta** esatti (confronto con `impronta`, che ignora
   maiuscole, accenti e spazi doppi);
2. **data+ora+casa**, trasferta scritta in altro modo: si aggancia se quella
   coppia e' unica;
3. **giorno+casa+trasferta**, ora diversa: si aggancia perche' una squadra non
   gioca due volte lo stesso giorno contro lo stesso avversario. Il turno viene
   agganciato **e** segnalato, con l'ora giusta nel messaggio.

Se resta ambiguo (piu' partite in casa lo stesso giorno **e** avversario non
riconoscibile) non si aggancia niente e l'avviso dice gli orari in gioco. La
regola: meglio un turno da riassegnare a mano che un refertista sulla partita
sbagliata. Con due partite lo stesso giorno contro lo stesso avversario (non
esiste in pratica) il livello 3 non scatta, perche' la chiave non e' unica.

### Tab Turni: ricostruzione con i nomi che seguono la partita
`foglio/aggiungi-turni.gs` e' uno script Apps Script che gira **dentro** il foglio
dell'utente (non nel repo). Non incolla righe: **ricostruisce** il tab Turni in
ordine di data, prendendo le partite dal tab Partite e i nomi da un indice
`chiave -> valori compilati`. Cosi' un nome segue la sua partita anche quando la
partita cambia riga.

Prima di ogni riscrittura salva il tab Turni in `Storico turni`; la voce di menu
"Ripristina nomi dallo storico" usa quella fotografia per rimediare a un incolla
che ha sfasato i nomi. Lo storico tiene solo l'ultima copia.

Le partite sparite dal calendario non vengono eliminate: finiscono in fondo con i
loro nomi, per non perdere la traccia di un turno assegnato.

**Gare rinviate.** La chiave contiene la data, quindi un rinvio la rompe e il
nome resterebbe appeso alla data vecchia (era il difetto vero: turni con date
vecchie nella pagina prenota). `ricostruisci()` fa un secondo passaggio: un nome
che non combacia viene riattaccato alla partita **piu' vicina** fra quelle con la
stessa coppia casa/trasferta entro `FINESTRA_GIORNI` (28), se quella partita e'
ancora senza nomi. E' la stessa regola di `fonti.js`: se le due implementazioni
divergono, la pagina e il foglio raccontano due storie diverse.

Due gare a pari distanza non si scelgono: il turno resta orfano. E resta orfano
anche una riga che nel calendario ha le squadre invertite (una trasferta segnata
in casa): lo script non cancella righe con dei nomi sopra.

Provato sui dati veri: 7 turni rinviato riagganciati (fra cui il 9/1, che finisce
sulla 18:00 e non sulla 20:00), 1 orfano (il 20/3 con le parti invertite).

Il tab Turni si riallinea da solo solo se c'e' un trigger: `installaTrigger()`
(menu "Installa aggiornamento orario") ne crea uno orario e non ne duplica uno
esistente. Senza trigger il tab resta indietro finche' qualcuno non lancia il
riordino a mano — ed e' esattamente cosi' che sono nate le date vecchie.

La chiave di confronto e' la stessa del sito: `impronta(data)|impronta(casa)|
impronta(trasferta)`. Attenzione a `dataInTesto()`: Sheets puo' restituire la data
come oggetto `Date`, e senza conversione la chiave diventerebbe
`Sat Nov 08 2026 18:00:00 GMT+0100` invece di `2026-11-08 18:00`.

**Trappola:** con `societa_id` vuoto la pagina FIPAV elenca tutto il comitato (59
competizioni). `fetch_society_matches()` solleva `ValueError` invece di importare
mezzo campionato: non togliere quel controllo.

## Trappole gia' pagate (leggere prima di toccare le viste)
- **Una sola lista di partite.** Fino alla vista Calendario esistevano due
  elenchi: la lista cronologica (`renderList`, dentro `#calendar`) e la giornata
  (`renderChampionship`). Il pannello "Tutte le partite" veniva ridisegnato da
  `renderList` **anche** dopo `aggiornaDalVivo()`, e sovrascriveva la vista
  nuova: il filtro contava 8 partite ma ne mostrava 0. Se aggiungi una vista,
  assicurati che ogni `render*` che tocca `#calendar` disegni quella giusta.
- **Il CSS legato a una classe morta non si vede.** `.annullata` era stilata solo
  come `.match.is-cancelled .annullata`: rimossa `.match`, l'etichetta e'
  diventata testo bianco 16px in mezzo alla card. Quando elimini una classe,
  cerca le regole che la usano come **antenato**, non solo come selettore.
- Le velature di esito sono due regole distinte (`.round-match`, `.fixture-row`)
  con gli stessi valori: se ne cambi una, cambia l'altra. Verifica con
  `getComputedStyle().backgroundImage` che siano identiche, non a occhio.
- **Animazioni a cascata: usa `--i`, non `nth-child`.** Le card avevano quattro
  regole `nth-child(1..4)`: con sei squadre le ultime due entravano senza
  animazione. Ora `app.js` scrive `style="--i:<indice>"` sulla card e il CSS fa
  `animation-delay: calc(min(var(--i), 8) * 90ms)`. Cosi' vale per qualunque
  numero di card e regge se l'elenco cambia.
- **`prefers-reduced-motion` deve azzerare anche `animation-delay`.** Con
  `animation-fill-mode: both` e un ritardo non azzerato, l'elemento resta
  invisibile per tutta la durata del ritardo: chi chiede meno movimento vede la
  pagina vuota per ~400ms. Il blocco in `tema.css` azzera durata **e** ritardo.
- **Apps Script: `foglio/` e' un progetto solo, con due file che condividono i
  nomi.** `aggiungi-turni.gs` (riordino) e `prenotazioni.gs` (backend della
  pagina prenota) stanno nello stesso progetto: vince chi si carica dopo, e in
  ordine alfabetico e' `prenotazioni.gs`. Le sue `impronta()`,
  `chiavePartita()`, `dataInTesto()` e `apriFoglio()` sono quindi quelle che
  girano anche nel riordino (oggi identiche, ma vanno cambiate in entrambi i
  posti). `trovaRiga()` invece non e' identica: quella del backend vuole un
  oggetto con `.mappa` e indicizza `t.mappa["data"]`, quindi chiamarla dal
  riordino moriva con `Cannot read properties of undefined (reading 'data')` —
  e solo quando c'era almeno un turno orfano da ricomporre, cioe' raramente.
  La funzione del riordino ora si chiama `trovaRigaTurni()`: un nome nuovo qui
  va scelto diverso da quelli del backend.

## Filtri del calendario (site/app.js)
- La barra in alto mostra **due chip**: l'etichetta della vista attiva
  (`.chip-current`, sola indicazione) e il bottone **Filtri** che apre
  `#filters-panel`. Cosi' il numero di chip resta fisso anche con molte squadre.
- Il pannello ha due gruppi: **Vista** (`ours` / `week`) e **Squadra**.
  Non c'e' piu' un gruppo Campionato ne' una barra di ricerca: il campionato ha
  un pannello suo (vedi sotto) e la ricerca e' stata rimossa perche' inutile.
- `state.team` contiene lo **slug** di una squadra, non il nome: cosi' due
  squadre omonime in campionati diversi restano distinguibili e il link non
  cambia se FIPAV/ASI riscrivono il nome.
- `ourTeams()` parte da `site/data/squadre.json` (slug, nome mostrato, `nomi`
  accettati, `campionato` come filtro) e aggiunge i nomi che contengono "astro"
  ma non sono in configurazione, con slug `auto-*`: una squadra nuova compare
  lo stesso, anche prima che qualcuno la aggiunga al file.
- I nomi delle squadre sono in **maiuscolo** via CSS (`text-transform`), non nei
  dati: cosi' "Minerva Medica Flyer" e "MINERVA MEDICA FLYER", che nei dati sono
  la stessa squadra scritta in due modi, diventano identici. Il testo nei JSON
  resta invariato.
- Il maiuscolo allunga i nomi di circa il 10%: per questo `.team-name` sta a
  **13.5px** e non 15px. A 15px i nomi lunghi andavano a capo e la scheda
  cresceva da 117 a 141px. A 13.5px tornano su una riga e la scheda e' piu'
  bassa di prima (113px). A 360px restano 2 nomi su 116 che vanno a capo: se si
  tocca la dimensione, ricontrollare a 360px, non solo a 390.
- La vista `week` = da oggi a 7 giorni, solo partite nostre, raggruppate per data.
- `state.view` vale solo `ours` o `week`. Il campionato **non** e' piu' una vista:
  la lista resta sempre cronologica e il campionato si apre in un pannello.

## Pannello Campionato (carosello delle giornate)
- Il pulsante **Campionato** (`#toggle-campionato`) apre `#campionato-panel`,
  esattamente come **Classifica** apre il suo. La lista delle partite resta
  sempre visibile sotto, cronologica: il pannello non la sostituisce.
- Dentro: un `<select>` per scegliere il campionato (mostrato solo se ce n'e'
  piu' di uno), le frecce `#round-prev`/`#round-next`, la riga
  "Giornata N / N di M · K partite" e una striscia di tab numerate
  (`.round-strip`, scorrevole in orizzontale) con le partite della giornata.
- `state.panel` = id del campionato aperto (`""` = chiuso), `state.round` = numero
  della giornata selezionata (`null` = non ancora scelta).
- `defaultRound()` apre la giornata della **prossima partita da giocare** (la data
  piu' vicina nel futuro senza risultato), non "la prima giornata incompleta":
  un rinvio in una giornata vecchia farebbe altrimenti aprire quella. A
  campionato finito apre l'ultima giornata.
- `roundsOf(comp)` raggruppa per `giornata` e **aggancia `_comp`** a ogni
  partita: `comp.matches` non passa da `allMatches()`, quindi senza questo
  `matchCard` esplode leggendo `m._comp.fonte`.
- Le partite del pannello hanno indici propri (`state.panelRows`): gli indici di
  `state.rows` sono un'altra lista, e confonderli apre la partita sbagliata.
- Un campionato senza numeri di giornata (es. un torneo inserito a mano) non ha
  frecce ne' striscia: mostra tutte le sue partite in un unico elenco.
- Le partite del pannello mostrano un **blocchetto calendario** (`whenBlock`)
  invece del solo orario: mese+anno nella barretta, giorno in grande, ora sotto.
  Serve perche' le partite di una giornata cadono in giorni diversi. Nella lista
  principale il blocchetto non c'e': il giorno e' gia' nell'intestazione di data,
  e ripeterlo sarebbe rumore. `matchCard(m, i, { showDate: true })` accende il
  blocchetto.
- L'anno sta **dentro la barretta del mese** (`NOV 26`), non sotto: la stagione
  scavalca il 31 dicembre, quindi senza anno "11/11" e "11/01" sarebbero
  indistinguibili. La barretta e' larga 58px su mobile e `SET 27` ne occupa 28:
  c'e' margine.
- Gli span visivi del blocchetto sono `aria-hidden`, con un `sr-only` che dice
  "mar 17 nov 2026, ore 20:45": uno screen reader leggerebbe "NOV 26 17 20:45",
  che e' incomprensibile.
- `?campionato=<id>` apre il sito con il pannello gia' aperto. Serve solo per i
  link gia' diffusi: viene letto all'apertura e poi tolto dall'indirizzo (vedi
  "Indirizzo corto"). Il vecchio `?vista=<id>` funziona allo stesso modo.

## Link diretti a una squadra (`?squadra=`, `?vista=`)
- `?squadra=<slug>` apre il sito gia' filtrato su quella squadra, con
  "Le nostre partite" selezionato: e' il link da mettere nei gruppi.
  `?squadra=<slug>&vista=week` apre la stessa squadra su "Questa settimana".
  `?campionato=<id-campionato>` apre il pannello su quel campionato.
  `?vista=calendario` apre direttamente la vista Calendario (solo partite, tutte).
- Gli slug sono in `site/data/squadre.json` e **non vanno cambiati** una volta
  diffusi: i link gia' incollati smetterebbero di funzionare. Per cambiare il
  nome mostrato si modifica `nome`, non `slug`. (Slug attuali: `under-19`,
  `misto-dirigenziale`, `misto-cercola`, `misto-portici`,
  `seconda-divisione-femminile`, `seconda-divisione-maschile`,
  `open-femminile`.)
- **Una squadra nuova non compare da sola**: `squadre.json` e' anche l'elenco
  delle card della home e la regola con cui il sito attribuisce le partite a una
  squadra. Se l'importer scarica un campionato nuovo dove giochiamo (l'API ASI
  lo fa da sola, cercando i nomi in `nomi`) ma `squadre.json` non ha la voce,
  le partite entrano in `schedule.json` e restano invisibili. Aggiungere la
  voce *e* il `campionato` giusto, altrimenti la nuova squadra si prende anche
  le partite dell'Under 19: hanno lo stesso nome, "ASD Astrovolley".
- I tornei ASI hanno un id stabile scritto in `config.json`
  (`asi.id_per_torneo`). Senza, l'id viene ricavato dal titolo del campionato e
  cambia se il titolo cambia, portandosi dietro file, link e anteprime.
- **Non confondere lo slug della squadra con l'id del campionato**: `?campionato=`
  usa l'id (`asi-open-misto-elite`, `fipav-94273`), che e' anche il nome dei
  file in `data/asi/`. Rinominare quello significa rinominare i file e
  riscrivere i riferimenti in `schedule.json`.
- Cambiare filtro lascia una voce di cronologia (`syncUrl`, `pushState`), quindi
  il tasto Indietro annulla il filtro invece di uscire dal sito. `popstate`
  rilegge lo stato della voce, non l'indirizzo (vedi "Indirizzo corto").
- Uno slug sconosciuto non e' un errore: si apre il calendario normale. Se
  `squadre.json` manca o e' rotto, il sito funziona con i nomi "astro".
- `nomi` accetta tutte le grafie con cui la stessa squadra compare nei
  calendari. Il confronto ignora maiuscole, accenti e spazi (`impronta`).
- **`ASD ASTROVOLLEY` (Under 19) e `ASD Astrovolley` (Open Misto Elite) sono due
  squadre diverse**, non due grafie della stessa: e' per questo che ogni voce
  dichiara il proprio `campionato`.

## Indirizzo corto (`?squadra=`, `?partita=` e basta)
- **Nell'indirizzo restano solo `squadra` e `partita`**: sono le due cose che
  servono a chi riceve il link. Vista, filtro e pannello del campionato non ci
  sono piu': stanno nello **stato della voce di cronologia**
  (`history.pushState(statoDellaVista(), "", url)`).
- Effetto voluto: l'indirizzo non arriva piu' a
  `?squadra=misto-cercola&campionato=...&vista=calendario`, ma resta
  `?squadra=misto-cercola`.
- **Ricaricare e tornare indietro funzionano lo stesso**, perche' `history.state`
  sopravvive al ricaricamento e ogni voce porta la propria vista. In `init()` e
  in `popstate` si legge prima `history.state` e solo in mancanza si torna a
  leggere l'indirizzo (`applicaVista` da' la precedenza alla voce).
- **Costo, da conoscere**: chi copia l'indirizzo dalla barra del browser prende
  la squadra ma non la vista. Per condividere una partita c'e' il pulsante
  "Condividi partita", che passa dalla pagina `/partite/<id>/`: quello resta
  completo.
- **Gli indirizzi lunghi di prima continuano a funzionare**: vengono letti,
  applicati e poi sostituiti con la forma corta (`replaceState`), quindi un link
  gia' incollato in un gruppo non si rompe.
- `scripts/verifica.mjs` controlla che nessuno rimetta `vista`, `campionato` o
  `filtro` nella query: sarebbe una regressione silenziosa, il sito
  funzionerebbe lo stesso ma con l'indirizzo lungo.

## Link diretti a una partita (`?partita=`)
- `?partita=<id>` apre direttamente la scheda di dettaglio di quella partita,
  sopra la vista corrente: e' il link che produce "Condividi partita".
- Le partite **non hanno un id** in `schedule.json`. L'id e' un hash FNV-1a a
  32 bit in base36 (5-7 caratteri) di `matchKey()` (`data|casa|trasferta|id
  campionato`), calcolato in `matchId()`. Le 346 partite attuali non hanno
  collisioni.
- L'id **dipende da data, nomi delle squadre e id del campionato**: se l'importer
  cambia uno di questi (refuso corretto, squadra rinominata) il link gia'
  condiviso non trova piu' la partita. In quel caso la pagina resta normale e il
  parametro viene tolto dall'indirizzo, senza errori.
- `?partita=` non e' un filtro: non compare nel valore di ritorno di
  `applyUrlState()` e non apre la vista Calendario. Da solo, con un id
  sconosciuto, lascia la landing con le card.
- Aprire la scheda scrive il parametro (`pushState`), chiuderla lo toglie
  (`replaceState`): "Indietro" chiude la scheda invece di uscire dal sito, e
  ricaricare la pagina dopo averla chiusa non la riapre.

## Vista "Calendario" (`?vista=calendario`)
- La sezione **non e' una pagina a parte**: e' una vista della stessa pagina.
  `#vista-squadra` (classifica + giornata in corso) e `#vista-calendario` stanno
  entrambe nel documento; `mostraVistaCalendario(on)` nasconde l'una e mostra
  l'altra. Cosi' il tasto Indietro non ricarica nulla.
- **Si entra dalla card della home**, non dal tasto Classifica: la card intera
  porta al calendario (`?squadra=<slug>&vista=calendario`), il tasto Classifica
  dentro la card porta alla classifica. `showCalendar(slug, vista)` prende
  `"calendario"` o `"classifica"`; il vecchio parametro booleano non esiste piu'.
- Dentro la vista il tasto **Classifica** (con la coppa, lo stesso simbolo delle
  card) riporta a classifica e giornata. Sta a destra del titolo, sulla stessa
  riga: `.cal-head` e' un flex con logo, blocco testo (`flex: 1`) e tasto.
- **Il titolo e' il nome della squadra**, non "Calendario". Il sottotitolo e' il
  campionato. Senza squadra scelta il tasto Classifica e' nascosto (`hidden`):
  non ci sarebbe una classifica da aprire.
- **Il filtro di partenza e' "tutte"**, ma le pillole restano: Tutte /
  Disputate / Da disputare, ognuna con il conteggio. Chi apre il calendario
  vuole l'elenco completo, poi semmai lo restringe. `state.filtro` vive
  nell'indirizzo solo se diverso da "tutte" (`&filtro=disputate`).
- Struttura: `.cal-head` (logo, titolo, tasto), `.cal-progress` (barra + `N/M`),
  poi `.fixture-row`.
- La riga mostra: giornata + data breve, **icona casa/trasferta**, `vs`, logo e
  nome dell'avversario, poi risultato (o orario) con lo stato.
- **Le icone sono le stesse della card della home**: `venueIcon(inCasa, size,
  cls)` disegna il tetto in casa e l'aereo in trasferta. In home va a 26px, nel
  calendario a 14px: cambia la misura, non il disegno. Non reintrodurre un
  pullman o altri simboli: la card e la riga devono parlare la stessa lingua. Le icone sono `aria-hidden` con un
  `sr-only` che dice "In casa"/"In trasferta"; l'`aria-label` della riga
  ripete il luogo, perche' il testo visibile da solo non lo direbbe.
- Casa e trasferta si distinguono **anche dal colore** (viola in casa, grigio
  fuori): a 14px il tetto e il pullman si somigliano.
- `.next-match` evidenzia la prossima partita da giocare (`prossimaPartita`),
  con la stessa tolleranza di 6 ore di `defaultRound`.
- `state.calRows` tiene le righe mostrate: la scheda dettagli si apre con
  quell'indice, non con quello di un'altra lista.
- **Un click = una voce di cronologia.** `showCalendar` chiama `applyView` e
  `mostraVistaCalendario` con `fromUrl: true` e scrive l'indirizzo una volta
  sola alla fine. Se si lascia che entrambe facciano `syncUrl()`, il tasto
  Indietro si ferma su uno stato intermedio (calendario aperto, URL senza
  `vista`) e serve premerlo due volte.
- **Attenzione ai tag nei template.** Il tasto Classifica della card e' passato
  da `<button>` a `<a>`: lasciando `</button>` il browser annidava "Prossima
  partita" dentro il link e le card crescevano di 100px. Se si cambia il tag di
  apertura, cambiare anche quello di chiusura.
- **`eDisputata` / `eAnnullata` / `MESI_BREVI` stanno in `app.js` e servono al
  calendario.** Se si tocca il blocco del calendario, controllare che restino:
  cancellandole la pagina si svuota con "eDisputata is not defined".

## Schede partita su telefono (site/styles.css, media <=640px)
- Il badge dell'ente (FIPAV/ASI) sta **sotto l'orario**, nella colonna sinistra,
  e `.match-body` occupa entrambe le righe. In fondo occupava una riga sua (scheda
  piu' alta); in alto a destra si scontrerebbe col punteggio o allargherebbe la
  scheda. Cosi' lo spazio liberato va nel respiro: `margin-top: 10px` su `.meta`.
- Il badge mostra **l'ente** (`fonte`: FIPAV/ASI), non la `categoria` del
  campionato: era un bug (il campionato ASI mostrava "Open Misto").

## App installabile (`site/sw.js`, `site/pwa.js`, `site/manifest.json`)
Il sito si può aggiungere alla schermata Home e funziona senza rete. Non c'è
nessuna app da pubblicare: è lo stesso sito, con un service worker davanti.

- **Strategie**: navigazioni e file in `site/data/` vanno **prima in rete** (così
  i dati delle partite sono sempre freschi) e solo se la rete manca si usa la
  copia; gli altri file del sito vanno da cache aggiornandosi in sottofondo.
- **Risposta non-ok = rete assente**: un 502 del proxy o la pagina di un captive
  portal non sono il sito. `pagina()` e `dati()` trattano `!risposta.ok` come un
  errore e tornano alla copia salvata. Senza questo, offline si vedeva la pagina
  d'errore del proxy invece del calendario.
- **Chiave di cache senza query string**: `app.js` chiede i dati con
  `?v=<timestamp>`, ma in cache deve restare una copia sola per file.
- **`VERSIONE` in `sw.js`**: cambiarla quando cambia `FILE_GUSCIO`. All'attivazione
  le cache con un'altra versione vengono cancellate; senza il cambio, un file
  aggiunto alla lista non entra mai in cache per chi ha già installato.
- **`offline.html` è autonoma**: viene servita anche per indirizzi che non sono
  in cache, quindi non può richiamare `assets/`: stili e logo sono in linea
  (base64). Un `<img src="assets/...">` lì dentro si rompe.
- **`pwa.js` ricava la radice da `document.currentScript`**: registrare
  `"sw.js"` con percorso relativo alla pagina darebbe scope `/dirigenza/` da
  dirigenza. Lo stesso file va bene per tutte e tre le pagine.
- **Icone**: tutte nascono da `logo-tondo.png` ridimensionato all'**86%** del lato
  e appoggiato su **fondo bianco** (`icona-192`, `icona-512`, `apple-touch-icon`).
  Niente fondo viola scuro e niente trasparenza: iOS riempie di nero i pixel
  trasparenti, quindi un'icona trasparente diventa «logo su
  quadrato nero». L'86% lascia il cerchio intero dentro il ritaglio circolare di
  Android.
- **Invito a installare** (`pwa.js`): un pannello in fondo allo schermo, creato dal
  codice (nessun markup nelle pagine), che compare dopo 2,5 s solo su schermi
  stretti o con dito (`pointer: coarse`). Su Android/Chrome usa
  `beforeinstallprompt`; su iOS, dove quell'evento non esiste, spiega i due tocchi
  (Condividi → Aggiungi a Home). La × o «Ho capito» scrivono
  `astrovolley-installa-nascosto` in `localStorage`: chi l'ha chiuso non lo rivede.
  Non compare se il sito gira già come app (`display-mode: standalone`).
- **Anteprima dei link condivisi**: le tre pagine hanno i tag `og:*` con
  **indirizzi assoluti** (`https://kozmoshadow.github.io/astrovolley-calendario/…`)
  e `assets/og-immagine.png` 1200×630. I crawler di WhatsApp e dei social non
  risolvono i percorsi relativi: con `og:image` relativo il link arriva senza
  anteprima. Se cambia il dominio di pubblicazione vanno aggiornati i tag nelle
  pagine **e** la costante `BASE_PUBBLICA` in `scripts/verifica.mjs`.
- **`launch_handler`**: il manifest chiede `client_mode: ["navigate-existing", "auto"]`,
  così un link aperto mentre l'app è in uso riusa la finestra già aperta invece
  di aprirne una seconda. Chromium lo rispetta, gli altri lo ignorano.
- **Controlli**: `node scripts/verifica.mjs` verifica manifest, icone presenti,
  esistenza di ogni file di `FILE_GUSCIO`, presenza di `pwa.js` nelle tre pagine,
  tag Open Graph con indirizzi assoluti e immagine di anteprima esistente.
- **Prova offline a mano**: `python3 -m http.server 12000 --directory site`,
  aprire `http://localhost:12000`, ricaricare una volta (il service worker si
  installa al primo caricamento e serve dal secondo), poi fermare il server e
  ricaricare: la home e `/dirigenza/` devono comparire, un indirizzo mai visto
  deve mostrare «Sei offline».

## Anteprima delle singole partite (`scripts/anteprime.py`, `site/partite/`)
Condividendo una partita, WhatsApp deve mostrare i due loghi, la data e l'ora.
I crawler dei social non eseguono JavaScript e leggono solo l'HTML che trovano
all'indirizzo: su un hosting statico serve **un file per partita**. Lo genera
`scripts/anteprime.py`, che il workflow «Aggiorna calendario» lancia a ogni
aggiornamento (Pillow e' gia' installato li' per i loghi).

- **Cosa produce**: `site/partite/<id>/index.html` (tag `og:` della partita +
  rimando a `../../?squadra=<slug>&partita=<id>`),
  `site/partite/<id>/anteprima-<impronta>.jpg`
  (card 1200×630) e `site/data/anteprime.json` (elenco degli id).
- **`<id>` e' lo stesso di `idMatch()` in `site/comune.js`** (FNV-1a 32 bit in
  base36 di `data|casa|trasferta|campionato`). Il calcolo esiste in due
  linguaggi: se divergono, il link condiviso apre la partita sbagliata senza
  dare errore. `scripts/verifica.mjs` ricalcola gli id con la funzione del sito
  e li confronta con le cartelle generate, quindi il deploy si ferma prima di
  pubblicare un disallineamento.
- **Il nome dell'immagine contiene un'impronta** dei campi che finiscono nella
  card: se cambia la data, cambia il nome e il browser non serve la vecchia.
  Alzando `VERSIONE_IMMAGINE` si rigenerano tutte le card.
- **Il pulsante di condivisione usa la pagina statica solo se l'id e' in
  `data/anteprime.json`**; altrimenti torna a `?partita=<id>`. Serve per le
  partite che arrivano dal vivo e non sono ancora nel calendario salvato: il
  link funziona sempre, solo senza anteprima.
- **Limite noto**: WhatsApp tiene in cache l'anteprima per indirizzo. Se una
  partita viene rinviata, il link gia' condiviso mostra la vecchia data finche'
  la cache non scade (giorni). L'indirizzo resta valido: si e' scelto di non
  mettere l'impronta nel percorso, che avrebbe rotto i link gia' diffusi.
- **Font**: `scripts/fonti/*.ttf` sono i due caratteri del sito ridotti ai soli
  glifi usati (96 kB in tutto). Servono solo alla generazione, non al sito.
- **Aggiungere una partita a mano** non serve: si rigenera tutto con
  `python3 scripts/anteprime.py` dopo aver aggiornato il calendario.

## Statistiche delle visite (GoatCounter)
- Account `kozmoshadow`. Lo script sta nelle tre pagine vere (`index.html`,
  `dirigenza/index.html`, `prenota/index.html`) e **non** nelle pagine
  `/partite/<id>/`.
- **Perché non nelle pagine di anteprima**: le scarica anche il crawler di
  WhatsApp per costruire la card del link. Con lo script dentro, ogni link
  condiviso conterebbe come visita. `verifica.mjs` controlla entrambe le
  direzioni (presente nelle tre pagine, assente nelle anteprime).
- Nessun cookie e nessun IP salvato: nessun banner, nessun consenso. Non
  aggiungere altri traccianti senza un motivo che regga.
- Oltre alle visite si manda un **evento** `scheda-partita` a ogni apertura
  della scheda (`contaScheda()` in `app.js`): dice quante persone guardano
  davvero il dettaglio di una partita, non solo la home.
- GoatCounter **non conta da localhost né dai browser pilotati** (`is_bot()`).
  Per provarlo in locale servono `window.goatcounter = { allow_local: true }` e
  `navigator.webdriver = false`; nei test Playwright le richieste verso
  `*.goatcounter.com` vanno intercettate, altrimenti si sporcano i numeri veri.
- Dettaglio per squadra, se un giorno servisse: `data-goatcounter-settings`
  con `{"allow_query": true}` conta anche la query. Non è attivo perché
  frammenterebbe le statistiche per `partita=<id>`.

## Convenzioni
- Tutti i colori del sito stanno nel blocco `:root` in cima a `site/styles.css`.
- L'esito delle partite (`esito-win`/`esito-loss` in `site/app.js`) si applica
  **solo alle partite dell'Astrovolley** e si calcola dal suo punto di vista,
  quindi una vittoria in trasferta resta verde. Niente lettera V/P: solo colore.
  La velatura copre **tutto il riquadro** (verde o rosso) e sfuma nel viola
  societario verso destra; vale sia per la giornata in corso sia per la vista
  Calendario, e le due regole CSS devono restare allineate.
- Il sito è senza dipendenze JS; non introdurre build step.
- L'importer usa solo la libreria standard di Python.
- `site/data/schedule.json` è generato: in caso di conflitto git, rigenerarlo con
  `python3 importer/import_schedule.py` invece di risolvere a mano.

## TODO noti
- Scheda dettaglio partita al click (parziali, indirizzo, logo).
- Nessuno aperto.

## Comandi utili
```bash
# rigenera i dati del sito
python3 importer/import_schedule.py
# calendario ASI dal PDF (richiede: pip install pdfplumber)
python3 importer/asi_pdf.py "CALENDARIO.pdf" --id asi-open-misto-promozionale \
  --titolo "Open Misto Promozionale ASI" \
  --out data/asi/asi-open-misto-promozionale.calendario.json
# sito in locale (app.js è un modulo ES: serve un server HTTP)
python3 -m http.server 12000 --directory site
```
