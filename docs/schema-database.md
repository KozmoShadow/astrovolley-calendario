# Schema del database — proposta

**Stato: proposta da discutere, non implementata.** Non esiste ancora nessun
database: il sito funziona con i JSON in `site/data/`.

## La regola che tiene tutto insieme

Il JSON resta la verità pubblica: calendari, classifiche, risultati, loghi,
anteprime. Il database **non ricopia niente di tutto questo**. Tiene solo ciò
che un file pubblico non può tenere:

| Nel JSON (pubblico) | Nel database (privato) |
|---|---|
| partite, classifiche, risultati | chi sei (account, ruoli) |
| palestre, loghi, anteprime | stato delle quote |
| turni delle palestre | convocazioni, disponibilità |
| | partite interne e compiti |
| | sottoscrizioni alle notifiche |

Conseguenza pratica: se il database si rompe, il sito è intatto; se il sito
cambia forma, il database non se ne accorge.

## Ruoli

Una persona può avere più ruoli insieme (un dirigente può essere anche
refertista). Per questo i ruoli stanno in una tabella, non in una colonna.

| Ruolo | Cosa può fare |
|---|---|
| `atleta` | legge le proprie cose: quote, convocazioni, partite interne |
| `genitore` | come l'atleta, ma per i figli che ha collegati |
| `refertista` | dichiara la propria disponibilità per una partita |
| `dirigente` | scrive tutto tranne gli account; vede tutti gli atleti |
| `admin` | gestisce account, ruoli e impostazioni (probabilmente sei tu) |

## Tabelle

### `persone`
Anagrafica minima. `id` è **lo stesso di `auth.users.id`**: niente doppioni,
niente tabella utenti parallela.

| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | = `auth.users.id` |
| `nome`, `cognome` | text | |
| `data_nascita` | date | serve per la categoria e per capire se è under 14 |
| `email` | text | quella dell'account: per i minori è del genitore |
| `telefono` | text null | facoltativo |
| `creato_il` | timestamptz | |

Cosa **non** mettere: codice fiscale, indirizzo, certificati medici, foto.
Se servono, stanno in GoLee o nel foglio della società.

### `tesseramenti`
Un atleta cambia squadra e stagione: la storia sta qui, non su `persone`.

| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `persona_id` | uuid FK → persone | |
| `squadra_slug` | text | lo stesso slug di `squadre.json` (`misto-cercola`) |
| `stagione` | text | `2026/27` |
| `attivo` | bool | a fine stagione diventa false |

`squadra_slug` è testo libero di proposito: il database non deve avere una
copia delle squadre, e uno slug sconosciuto non deve bloccare un inserimento.

### `tutori`
Collega un genitore ai figli. Solo per i minori.

| Colonna | Tipo | Note |
|---|---|---|
| `tutore_id` | uuid FK → persone | |
| `atleta_id` | uuid FK → persone | |
| PK | (tutore_id, atleta_id) | |

### `ruoli_utente`
| Colonna | Tipo | Note |
|---|---|---|
| `persona_id` | uuid FK | |
| `ruolo` | text | `atleta`, `genitore`, `refertista`, `dirigente`, `admin` |
| PK | (persona_id, ruolo) | |

### `quote`
Una riga per atleta e mese. È la tabella che risponde alla domanda «dicembre
l'ho pagato?».

| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `persona_id` | uuid FK | chi paga: per un minore, il genitore |
| `mese` | date | sempre il primo del mese: `2026-12-01` |
| `importo_cent` | integer | centesimi, mai virgola mobile |
| `stato` | text | `da_pagare`, `pagato`, `esente` |
| `data_pagamento` | date null | |
| `fonte` | text | `golee`, `csv`, `manuale` |
| `note` | text null | |
| UNIQUE | (persona_id, mese) | |

**Mai** dentro questa tabella: numero di carta, IBAN, coordinate, causali
bancarie. I soldi si muovono in GoLee; qui c'è solo il semaforo.

### `convocazioni`
| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `partita_id` | text | l'id breve del JSON (`13vgpyl`) |
| `persona_id` | uuid FK | |
| `stato` | text | `convocato`, `assente`, `da_confermare` |
| `creata_da` | uuid FK | dirigente che ha convocato |
| UNIQUE | (partita_id, persona_id) | |

**Punto delicato**: le partite non sono nel database. `partita_id` è un
riferimento *esterno*, quindi non può avere una chiave esterna. Per non
perdere il senso della riga se la partita cambia o sparisce, si tengono anche
`data_partita`, `casa`, `trasferta` come copia di quello che c'era al momento.
Se l'id non esiste più, la convocazione resta leggibile invece di diventare
un numero.

### `disponibilita_refertisti`
| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `partita_id` | text | id del JSON |
| `persona_id` | uuid FK | |
| `disponibile` | bool | |
| `note` | text null | |
| UNIQUE | (partita_id, persona_id) | |

Sostituisce il modulo dove oggi chiunque può scegliere il nome di un altro:
la persona arriva dalla sessione, non da un menu a tendina.

### `eventi_interni`, `compiti`, `assegnazioni`
Le partite in casa, oggi gestite su WhatsApp. Tre tabelle perché un evento ha
più compiti e ogni compito può avere più persone.

`eventi_interni`

| Colonna | Tipo |
|---|---|
| `id` | uuid PK |
| `data`, `ora` | date, time |
| `avversario` | text |
| `luogo` | text |
| `note` | text null |
| `stato` | `bozza`, `pubblicato`, `chiuso` |

`compiti`

| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `evento_id` | uuid FK | |
| `tipo` | text | `arbitro`, `segnapunti`, `refertista`, `pallone`, `biglietteria` |
| `posti` | integer | quanti ne servono |
| `note` | text null | |

`assegnazioni`

| Colonna | Tipo | Note |
|---|---|---|
| `compito_id` | uuid FK | |
| `persona_id` | uuid FK | |
| `stato` | text | `proposto`, `confermato`, `rinunciato` |
| PK | (compito_id, persona_id) | |

Questa è la parte che generalizza i turni delle palestre: stessa forma (posti
da coprire, qualcuno che si segna), tipo di evento diverso.

### `push_sottoscrizioni`
| Colonna | Tipo | Note |
|---|---|---|
| `id` | uuid PK | |
| `persona_id` | uuid FK | |
| `endpoint` | text | |
| `p256dh`, `auth` | text | chiavi del dispositivo |
| `piattaforma` | text | `android`, `ios-pwa`, `desktop` |
| `creata_il`, `ultimo_uso` | timestamptz | per buttare le scadute |

### `log_attivita`
Chi ha scritto cosa. Con soldi e convocazioni in mezzo, serve.

| Colonna | Tipo |
|---|---|
| `id` | bigserial PK |
| `persona_id` | uuid FK |
| `azione` | text (`quota.pagata`, `convocazione.aggiunta`, …) |
| `tabella`, `riga_id` | text |
| `quando` | timestamptz |

## Regole di accesso (RLS), in parole

Supabase le chiama Row Level Security: ogni riga dichiara chi può vederla e chi
può scriverla. È la parte che rende inutile fidarsi del codice del browser.

| Tabella | Legge | Scrive |
|---|---|---|
| `persone` | ognuno la propria riga; dirigente e admin tutte | admin |
| `tesseramenti` | atleta i propri; dirigente tutti | dirigente |
| `quote` | atleta le proprie (o il genitore quelle dei figli); dirigente tutte | dirigente |
| `convocazioni` | atleta le proprie; dirigente tutte | dirigente |
| `disponibilita_refertisti` | refertista la propria; dirigente tutte | ognuno la propria |
| `eventi_interni` | tutti gli utenti autenticati | dirigente |
| `assegnazioni` | ognuno le proprie; dirigente tutte | dirigente, oppure l'assegnato per `rinunciato` |
| `push_sottoscrizioni` | ognuno le proprie | ognuno le proprie |

La regola d'oro: **il browser non decide mai chi sei**. Ogni scrittura passa da
`auth.uid()`, mai da un id che arriva dal client.

## Accesso (login)

Email con link monouso (magic link), senza password: meno assistenza, e non
c'è una password da far ricordare a un quindicenne. Per gli under 14 l'email è
quella del genitore, che è anche chi riceve i solleciti sulle quote.

Il primo accesso crea la riga in `persone` e chiede l'accettazione
dell'informativa (per i minori, dal genitore).

## Cosa resta fuori, di proposito

- **Calendari e classifiche**: sono nel JSON, il database non li tocca.
- **Certificati medici**: dati sanitari, restano dove sono adesso.
- **Pagamenti e coordinate bancarie**: restano in GoLee.
- **Foto degli atleti**: non servono all'app.

## Ordine di lavoro consigliato

| Fase | Contenuto | Serve a |
|---|---|---|
| 1 | auth, `persone`, `ruoli_utente`, `quote` in sola lettura | l'atleta vede «dicembre non pagato» |
| 2 | `disponibilita_refertisti` | fine delle prenotazioni a nome altrui |
| 3 | `eventi_interni` + `compiti` + `assegnazioni` | partite in casa fuori da WhatsApp |
| 4 | `push_sottoscrizioni` + Edge Function | solleciti e convocazioni come notifica |

Ogni fase è utile da sola e non blocca la successiva. La 1 è l'unica
obbligatoria per le altre.

## Manutenzione

- **Pausa del piano free**: il progetto va in pausa dopo 7 giorni di attività
  insufficiente. Una GitHub Action che fa una richiesta al giorno lo tiene
  sveglio; i dati non si perdono (si ripristina per un anno).
- **Backup**: il piano free non ne ha. Serve un `pg_dump` notturno verso un
  **repository privato** (o un archivio cifrato). Mai nel repository pubblico
  del sito: dentro ci sono dati personali.
- **Fine stagione**: gli atleti che non si ritesserano vanno cancellati o
  anonimizzati, non lasciati lì per anni.

## Domande aperte

1. **Chi è l'account di un minore**: il ragazzo con l'email del genitore, o
   direttamente il genitore? Cambia le regole di accesso e chi riceve i
   solleciti.
2. **Le quote arrivano da GoLee o a mano?** Da questo dipende se serve
   l'import CSV o se basta la spunta del dirigente.
3. **I refertisti sono soci o esterni?** Se sono esterni, hanno bisogno di un
   account senza tesseramento.
4. **Le partite interne le vedono tutti o solo chi è coinvolto?**
