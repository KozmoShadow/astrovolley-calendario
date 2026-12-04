// Pagina di prenotazione dei turni.
//
// Due canali, per un motivo preciso:
//
//  - LETTURA dal CSV pubblicato del foglio. Google serve quel CSV con
//    Access-Control-Allow-Origin: *, quindi il browser lo legge senza problemi.
//    La pagina Dirigenza lo fa gia' cosi'.
//
//  - SCRITTURA verso la web app Apps Script, che gira con le autorizzazioni
//    della dirigenza e quindi puo' modificare il foglio. Va chiamata in POST con
//    Content-Type text/plain, perche' Apps Script non risponde al preflight
//    OPTIONS: con application/json il browser bloccherebbe la richiesta.
//
// La lettura non passa dalla web app perche' una GET cross-origin verso
// script.google.com viene bloccata da CORS: verificato, manca l'header.
// Il POST invece passa, perche' text/plain non richiede preflight.

import { URL_BACKEND, URL_CSV } from "./config.js";
import { NOMI_REFERTISTI } from "./nomi.js";
import { PALESTRE } from "./palestre.js";
import { caricaFonti, etichettaFonte, classeFonte } from "./fonti.js";
import { titolaNome, impronta, chiavePartita, escapeHtml, escapeAttr, MESI, GIORNI } from "../comune.js";

// Dice a quale partita del calendario corrisponde una riga del foglio. Finche'
// il calendario non e' stato letto risponde sempre null: in quel caso le schede
// usano la data del foglio, mai una data indovinata.
let fonteDi = () => null;

const CHIAVE_NOME = "astrovolley.nome";

// Ultimo nome usato in questa sessione. Serve a capire se chi sta scegliendo ora
// ha appena cambiato persona: in quel caso i turni presi restano al nome vecchio
// e va detto, altrimenti sembrano spariti.
let nomePrecedente = null;

const $ = (id) => document.getElementById(id);
const mostra = (el) => { if (el) el.hidden = false; };
const nascondi = (el) => { if (el) el.hidden = true; };

/** Stessa regola del sito: virgola, punto e virgola o a capo. */
function separaNomi(cella) {
  return String(cella || "")
    .split(/[,;\n]/)
    .map((n) => n.trim())
    .filter(Boolean);
}

/**
 * Parser CSV minimale ma corretto: gestisce virgolette e virgole dentro i campi.
 * Il foglio puo' contenere "Volley, Pimonte" e uno split su virgola lo
 * spezzerebbe in due colonne, sfasando tutto il resto.
 */
function parseCsv(testo) {
  const righe = [];
  let campo = "";
  let riga = [];
  let dentroVirgolette = false;
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (dentroVirgolette) {
      if (c === '"') {
        if (testo[i + 1] === '"') { campo += '"'; i++; }
        else dentroVirgolette = false;
      } else campo += c;
      continue;
    }
    if (c === '"') { dentroVirgolette = true; continue; }
    if (c === ",") { riga.push(campo); campo = ""; continue; }
    if (c === "\n") { riga.push(campo); righe.push(riga); riga = []; campo = ""; continue; }
    if (c === "\r") continue;
    campo += c;
  }
  if (campo !== "" || riga.length) { riga.push(campo); righe.push(riga); }
  return righe.filter((r) => r.some((x) => String(x).trim() !== ""));
}

function indiceColonne(intestazione) {
  const mappa = {};
  intestazione.forEach((h, i) => { mappa[impronta(h)] = i; });
  return mappa;
}

/**
 * Trasforma il CSV del tab Turni nell'elenco che serve alla pagina.
 *
 * I posti liberi si calcolano qui e non nel foglio: sono una regola di
 * presentazione, e il foglio non ha modo di esprimerla.
 */
function turniDaCsv(testo, postiRefertista) {
  const righe = parseCsv(testo);
  if (!righe.length) return [];
  const mappa = indiceColonne(righe[0]);
  const iData = mappa["data"], iCasa = mappa["casa"], iTrasferta = mappa["trasferta"];
  const iRef = mappa["refertisti"], iAdd = mappa["addetti_arbitro"];
  if ([iData, iCasa, iTrasferta].some((i) => i === undefined)) return [];

  const elenco = [];
  for (let r = 1; r < righe.length; r++) {
    const riga = righe[r];
    const data = String(riga[iData] || "").trim();
    const casa = String(riga[iCasa] || "").trim();
    const trasferta = String(riga[iTrasferta] || "").trim();
    if (!data || !casa) continue;
    const refertisti = iRef === undefined ? [] : separaNomi(riga[iRef]);
    const addetti = iAdd === undefined ? [] : separaNomi(riga[iAdd]);
    elenco.push({
      chiave: chiavePartita(data, casa, trasferta),
      data, casa, trasferta, refertisti, addetti,
      postiRefertista: Math.max(0, postiRefertista - refertisti.length),
    });
  }
  return elenco;
}

/**
 * Legge i turni.
 *
 * Prima dal backend, che legge il foglio in quel momento. Il CSV pubblicato
 * arriva da istantanee che Google tiene separate: due letture ravvicinate
 * possono cadere su istantanee diverse e far ballare la pagina tra "sei
 * prenotato" e "non sei prenotato". Il backend non ha questo problema.
 * Il CSV resta come riserva, per quando la web app non risponde.
 */
function caricaTurni(opzioni = {}) {
  const fresca = ultimaLettura.turni && Date.now() - ultimaLettura.quando < DURATA_LETTURA;
  if (fresca && !opzioni.saltaCache) return Promise.resolve(ultimaLettura.turni);
  if (!letturaInCorso) {
    letturaInCorso = leggiTurni()
      .then((turni) => {
        ultimaLettura = { quando: Date.now(), turni };
        return turni;
      })
      .finally(() => {
        letturaInCorso = null;
      });
  }
  return letturaInCorso;
}

/** Lettura che non si accontenta della copia locale: quella e' per l'apertura. */
async function leggiTurniFreschi() {
  const turni = await leggiTurni();
  ultimaLettura = { quando: Date.now(), turni };
  return turni;
}

/**
 * Firma dei turni: serve solo a capire "e' cambiato qualcosa".
 *
 * Volutamente grezza e ordine-dipendente: due letture identiche devono dare la
 * stessa stringa, e una prenotazione in piu' deve cambiarla. Non serve a
 * nient'altro.
 */
function firmaTurni(turni) {
  return (turni || [])
    .map((t) => `${t.chiave}:${(t.refertisti || []).join("+")}:${(t.addetti || []).join("+")}`)
    .join("|");
}

/**
 * Un controllo: chiede i turni e decide cosa fare.
 *
 * Se cambia qualcosa che riguarda me (il mio turno e' stato preso o liberato da
 * un altro) ridisegna subito, perche' lasciarmi con un bottone che non funziona
 * sarebbe peggio di un ridisegno. Se invece e' cambiato altro, non tocco
 * niente: mostro un avviso con un bottone. Ridisegnare di nascosto mentre
 * qualcuno sta leggendo o sta per toccare "Ci sono" sposta le card sotto il
 * dito, e il tocco finirebbe sul turno sbagliato.
 */
async function controllaAggiornamenti() {
  const nome = localStorage.getItem(CHIAVE_NOME);
  if (!nome) return;

  let letti;
  try {
    // Sempre dal backend: la copia locale di 30 secondi serve a non ripetere
    // una lettura quando si apre la pagina, ma qui lo scopo e' proprio sapere
    // se nel frattempo e' cambiato qualcosa.
    letti = await leggiTurniFreschi();
  } catch (err) {
    // Un controllo fallito non e' un errore da mostrare: la pagina funziona
    // lo stesso, e il prossimo giro riprova.
    return;
  }

  const prima = firmaTurni(turniVisti);
  const dopo = firmaTurni(letti);
  if (prima === dopo) return;

  const mieiPrima = turniVisti ? statiMiei(turniVisti, nome) : null;
  const mieiDopo = statiMiei(letti, nome);
  turniVisti = letti;
  ultimaLettura = { quando: Date.now(), turni: letti };

  // In entrambe le direzioni: se un turno mio sparisce dal foglio, il solo
  // confronto sulle chiavi di "dopo" non se ne accorgerebbe.
  const chiavi = new Set([...Object.keys(mieiPrima || {}), ...Object.keys(mieiDopo)]);
  const mioCambiato =
    !mieiPrima ||
    [...chiavi].some((k) => (mieiPrima[k] || null) !== (mieiDopo[k] || null));

  if (mioCambiato) {
    await aggiorna(nome, { turni: letti });
    messaggioBanner("I turni sono cambiati.", "ok");
    return;
  }

  mostraAvvisoAggiorna();
}

/**
 * Mappa chiave -> "mio" / "altro": dice solo se quel turno e' prenotato da me.
 *
 * Deve restare cosi' povera. Distinguere "libero" da "occupato da un altro"
 * farebbe scattare il ridisegno quando e' un altro a prenotare, cioe' proprio il
 * caso in cui vogliamo invece solo avvisare senza muovere le card.
 */
function statiMiei(turni, nome) {
  const mio = impronta(nome);
  const mappa = {};
  for (const t of turni) {
    const preso = (t.refertisti || []).some((x) => impronta(x) === mio);
    mappa[t.chiave] = preso ? "mio" : "altro";
  }
  return mappa;
}

function mostraAvvisoAggiorna() {
  const box = $("prn-aggiorna");
  if (!box) return;
  $("prn-aggiorna-testo").textContent = "Qualcuno ha prenotato: i turni sono cambiati.";
  mostra(box);
}

function nascondiAvvisoAggiorna() {
  const box = $("prn-aggiorna");
  if (box) nascondi(box);
}

/** Fa partire il controllo periodico, una volta sola. */
function avviaControllo() {
  if (timerControllo) return;

  const pausa = () => {
    const fermo = Date.now() - ultimaAttivita;
    return fermo < DURATA_INATTIVITA ? INTERVALLO_CONTROLLO : INTERVALLO_LENTO;
  };

  const giro = async () => {
    const fermo = Date.now() - ultimaAttivita;
    const spento = document.hidden || fermo > DURATA_MASSIMA;
    // Con la pagina in secondo piano i telefoni rallentano i timer e il
    // controllo non serve a nessuno: si risparmia quota Apps Script.
    if (!spento) await controllaAggiornamenti();
    timerControllo = setTimeout(giro, spento ? INTERVALLO_LENTO : pausa());
  };
  timerControllo = setTimeout(giro, INTERVALLO_CONTROLLO);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    // Tornando sulla pagina si controlla subito: e' il momento in cui il
    // rischio di guardare dati vecchi e' piu' alto.
    ultimaAttivita = Date.now();
    controllaAggiornamenti();
  });
  const tocca = () => {
    // Un tocco riporta il ritmo svelto: la persona e' tornata a guardare.
    ultimaAttivita = Date.now();
  };
  document.addEventListener("click", tocca);
  document.addEventListener("scroll", tocca, { passive: true });
}

async function leggiTurni() {
  if (URL_BACKEND) {
    try {
      return await turniDaBackend();
    } catch (err) {
      if (!URL_CSV) throw err;
    }
  }
  return turniDaCsvPubblicato();
}

async function turniDaBackend() {
  const url = `${URL_BACKEND}?azione=turni&_=${Date.now()}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Il backend non risponde (" + res.status + ").");
  const dati = await res.json();
  if (!dati || !dati.ok || !Array.isArray(dati.turni)) {
    throw new Error((dati && dati.errore) || "Il backend ha risposto in modo strano.");
  }
  return dati.turni.map(normalizzaTurno);
}

/** Stessa forma per GET e POST: la web app risponde con lo stesso elenco. */
function normalizzaTurno(t) {
  return {
    chiave: t.chiave || chiavePartita(t.data, t.casa, t.trasferta),
    data: t.data,
    casa: t.casa,
    trasferta: t.trasferta,
    refertisti: (t.refertisti || []).filter(Boolean),
    addetti: (t.addetti || []).filter(Boolean),
    postiRefertista: Math.max(0, POSTI_REFERTISTA - (t.refertisti || []).length),
  };
}

async function turniDaCsvPubblicato() {
  if (!URL_CSV) throw new Error("Indirizzo del foglio mancante in config.js.");
  const url = `${URL_CSV}${URL_CSV.includes("?") ? "&" : "?"}_=${Date.now()}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Il foglio non risponde (" + res.status + ").");
  const testo = await res.text();
  return turniDaCsv(testo, POSTI_REFERTISTA);
}

// Un solo refertista per partita. Deve combaciare con POSTI_REFERTISTA in
// foglio/prenotazioni.gs, che e' chi decide davvero: qui serve solo a mostrare
// "posti liberi". L'addetto all'arbitro lo assegna la dirigenza a mano.
const POSTI_REFERTISTA = 1;

async function chiama(azione, corpo) {
  if (!URL_BACKEND) {
    throw new Error(
      "Prenotazioni non ancora attive: manca l'indirizzo della web app in config.js."
    );
  }
  // text/plain evita il preflight OPTIONS, che Apps Script non gestisce.
  const res = await fetch(URL_BACKEND, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ azione, ...corpo }),
    redirect: "follow",
  });
  const testo = await res.text();
  let dati;
  try { dati = JSON.parse(testo); }
  catch { throw new Error("Risposta non valida dal foglio. Riprova."); }
  if (!dati.ok) throw new Error(dati.errore || "Operazione non riuscita.");
  return dati;
}

/**
 * Spezza "YYYY-MM-DD HH:MM" nei pezzi che servono alla scheda: numero del
 * giorno, mese, giorno della settimana, ora. Mezzogiorno forzato: con la
 * mezzanotte un fuso a ovest mostrerebbe il giorno prima.
 */
function dataParti(testo) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(testo || "");
  if (!m) return { g: "", mese: "", sett: "", ora: "", iso: testo || "" };
  const d = new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0);
  return {
    g: String(d.getDate()),
    mese: MESI[d.getMonth()],
    sett: GIORNI[d.getDay()],
    ora: `${m[4]}:${m[5]}`,
    iso: `${m[1]}-${m[2]}-${m[3]}`,
  };
}

function meseDi(testo) {
  const m = /^(\d{4})-(\d{2})/.exec(testo || "");
  return m ? `${m[1]}-${m[2]}` : "";
}

function nomeMese(chiave) {
  const m = /^(\d{4})-(\d{2})$/.exec(chiave || "");
  return m ? `${MESI[+m[2] - 1]} ${m[1]}` : chiave;
}

/**
 * Tinta stabile per persona: stessa persona, stesso colore, sempre. Senza
 * questa, ogni ridisegno cambierebbe i colori e la pagina sembrerebbe impazzita.
 */
function tinta(nome) {
  let h = 0;
  const s = impronta(nome);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return `hsl(${h} 52% 38%)`;
}

function iniziali(nome) {
  const parti = String(nome || "").trim().split(/\s+/).filter(Boolean);
  if (!parti.length) return "?";
  if (parti.length === 1) return parti[0].slice(0, 2).toUpperCase();
  return (parti[0][0] + parti[parti.length - 1][0]).toUpperCase();
}

function avatar(nome, classe = "") {
  return `<span class="prn-av ${classe}" style="background:${tinta(nome)}" title="${escapeHtml(nome)}">${escapeHtml(iniziali(nome))}</span>`;
}

function messaggioBanner(testo, tipo = "errore") {
  const b = $("prn-banner");
  if (!testo) return nascondi(b);
  b.textContent = testo;
  b.className = `prn-banner prn-banner-${tipo}`;
  mostra(b);
  // Un tocco lo chiude: essendo fisso in alto coprirebbe la pagina finche'
  // non arriva un altro messaggio, e non tutti tornano a prenotare.
  b.onclick = () => messaggioBanner("");
}

/**
 * Mese aperto nell'elenco. Vuoto = si vedono le card dei mesi.
 * Vive fuori dal DOM perche' ogni prenotazione ridisegna tutto: senza questa
 * variabile si tornerebbe sempre all'elenco dopo aver toccato "Ci sono".
 */
let meseAperto = "";

/** Ultimi turni letti: servono a ridisegnare cambiando mese, senza rifetch. */
let turniCorrenti = [];

/**
 * Lettura gia' partita ma non ancora arrivata.
 *
 * Il backend impiega 1,5-2 secondi a rispondere, quindi la pagina lancia la
 * lettura appena possibile e la riusa quando serve. Senza questa variabile la
 * prima chiamata (fatta per mostrare i nomi) veniva buttata e la seconda
 * ripartiva da zero: due attese in fila per lo stesso dato.
 */
let letturaInCorso = null;

/**
 * Ultima lettura riuscita e quando e' arrivata.
 *
 * Il backend rilegge il foglio a ogni chiamata e ci mette 1,5-2 secondi, quindi
 * due letture ravvicinate sono tempo buttato: si riusa quella appena presa. La
 * scadenza e' breve di proposito, perche' i turni li prende anche altra gente.
 * Le prenotazioni non si fidano di questa copia: dopo un POST si usa lo stato
 * che il backend restituisce, letto dentro il lock.
 */
let ultimaLettura = { quando: 0, turni: null };
const DURATA_LETTURA = 30 * 1000;

/**
 * Ogni quanto si controlla se qualcun altro ha prenotato.
 *
 * Non c'e' modo di ricevere un avviso: il sito e' statico e la web app non ha
 * un canale persistente. L'unica strada e' chiedere. Il costo pero' non e' del
 * browser ma di Apps Script: ogni controllo e' un'esecuzione, e la quota
 * giornaliera e' limitata. Per questo il controllo gira solo con la pagina
 * visibile, si ferma dopo un po' di inattivita' ed e' lento di proposito.
 * Quindici secondi sono un compromesso: chi prenota vede subito il suo
 * risultato, gli altri entro un quarto di minuto.
 */
const INTERVALLO_CONTROLLO = 15 * 1000;

/**
 * Dopo quanto si rallenta il controllo, se nessuno tocca lo schermo.
 *
 * La finestra iniziale e' quella in cui si prenota davvero: pagina aperta da
 * poco, dito sullo schermo. Passati questi minuti la pagina e' quasi sempre
 * lasciata li', e continuare a chiedere ogni quindici secondi consumerebbe la
 * quota di Apps Script per niente.
 */
const DURATA_INATTIVITA = 10 * 60 * 1000;

/** Intervallo dopo DURATA_INATTIVITA: rallentato di proposito. */
const INTERVALLO_LENTO = 60 * 1000;

/**
 * Oltre questo si smette del tutto.
 *
 * Senza limite una pagina dimenticata aperta tutto il giorno terrebbe il
 * controllo acceso per ore: e' il caso che, moltiplicato per sedici telefoni,
 * esaurisce la quota e ferma le prenotazioni.
 */
const DURATA_MASSIMA = 60 * 60 * 1000;

let timerControllo = null;
let ultimaAttivita = Date.now();
let turniVisti = null;

/**
 * Prenotazioni fatte da questo telefono che il CSV non mostra ancora.
 *
 * Il backend scrive il foglio subito, ma il CSV pubblicato da Google si
 * allinea con minuti di ritardo. Rileggendo solo il CSV, la scheda tornava
 * vuota dopo la prenotazione: il messaggio diceva "prenotato" e la partita
 * sembrava libera. Qui si tiene il dato finche' il foglio non lo conferma.
 */
const modificheLocali = new Map();
const DURATA_MODIFICA = 10 * 60 * 1000;

/** Vero se il turno e' prenotato a questo nome. L'addetto non si prenota qui. */
function eMio(turno, nome) {
  const n = impronta(nome);
  return (turno.refertisti || []).some((x) => impronta(x) === n);
}

/**
 * Data da mostrare e su cui si raggruppano i mesi.
 *
 * Il foglio dei turni e' una fotografia: se una gara viene rinviata, la riga
 * resta con giorno e ora vecchi. Il calendario ufficiale invece si aggiorna da
 * solo, quindi quando i due si agganciano vince il calendario. Il foglio resta
 * la fonte dei nomi, e la sua chiave resta quella su cui si scrive.
 */
const dataTurno = (t) => (t.uff && t.uff.data) || t.data;

/** "sab 19 dic · 20:00": la data come la legge una persona. */
function testoData(data) {
  const p = dataParti(data);
  return p.g ? `${p.sett} ${p.g} ${p.mese} · ${p.ora}` : String(data || "");
}

/**
 * Aggancia ogni turno alla partita del calendario ufficiale.
 *
 * Senza questo, un turno rinviato mostra la data vecchia e il refertista
 * prenota il giorno sbagliato credendo di aver letto giusto.
 */
function collegaCalendario(turni) {
  const perPartita = new Map();

  for (const t of turni) {
    const voce = fonteDi(t.data, t.casa, t.trasferta);
    // Il foglio la mette in casa, il calendario la da' in trasferta: non e' un
    // turno da refertista e non si mostra.
    t.nascosta = !!voce && voce.stato === "nonCasa";
    t.uff = voce && voce.stato !== "dubbia" && voce.stato !== "nonCasa" ? voce : null;
    t.dubbia = !!voce && voce.stato === "dubbia";
    t.alternative = (voce && voce.alternative) || [];
    t.annullata = !!(t.uff && t.uff.annullata);
    t.doppia = false;
    if (!t.uff) continue;
    const k = chiavePartita(t.uff.data, t.uff.casa, t.uff.trasferta);
    if (!perPartita.has(k)) perPartita.set(k, []);
    perPartita.get(k).push(t);
  }

  // Due righe agganciate alla stessa partita (la vecchia rimasta e quella
  // nuova) sono un foglio da sistemare: lasciarle prenotabili darebbe due
  // refertisti alla stessa gara.
  for (const lista of perPartita.values()) {
    if (lista.length < 2) continue;
    for (const t of lista) t.doppia = true;
  }
}

function schedaHtml(turno, nome) {
  const mio = eMio(turno, nome);
  const occupato = (turno.refertisti || []).length > 0;
  const d = dataParti(dataTurno(turno));
  const spostata = !!(turno.uff && turno.uff.data !== turno.data);
  const annullata = !!turno.annullata;
  const bloccato = turno.dubbia || turno.doppia;

  const classi = ["prn-turno"];
  if (annullata) classi.push("prn-turno-annullata");
  else if (mio) classi.push("prn-turno-mio");
  else if (occupato) classi.push("prn-turno-pieno");

  // Un solo posto: o l'avatar di chi c'e', o il cerchio tratteggiato vuoto.
  const stack = occupato
    ? avatar(turno.refertisti[0], "sm")
    : `<span class="prn-slot"></span>`;

  // La palestra e' indicizzata sulla data del calendario: con un turno rinviato
  // la chiave del foglio non la trova, quella ufficiale si'.
  const chiaveCalendario = turno.uff
    ? chiavePartita(turno.uff.data, turno.uff.casa, turno.uff.trasferta)
    : turno.chiave;
  const palestra = PALESTRE[chiaveCalendario] || PALESTRE[turno.chiave] || "";

  // La fonte arriva dal calendario ufficiale, incrociata per data e squadre.
  // Se il foglio ha un nome scritto diversamente non si trova: meglio nessun
  // badge di un badge sbagliato.
  const etichetta = etichettaFonte(turno.uff);
  const badge = etichetta
    ? `<span class="prn-ente prn-ente-${escapeHtml(classeFonte(turno.uff))}">${escapeHtml(etichetta)}</span>`
    : "";
  const badgeAnnullata = annullata
    ? `<span class="prn-ente prn-ente-annullata">Annullata</span>`
    : "";

  let avviso = "";
  if (turno.doppia) {
    avviso = `<p class="prn-nota prn-nota-dubbia">Questa partita compare due volte nel foglio: la prenotazione e' bloccata. Avvisa la dirigenza.</p>`;
  } else if (turno.dubbia) {
    const quando = turno.alternative.map((x) => testoData(x)).join(" oppure ");
    avviso = `<p class="prn-nota prn-nota-dubbia">Il foglio non basta a capire di quale partita si tratta: il calendario ha ${quando}. Prenotazione bloccata, avvisa la dirigenza.</p>`;
  } else if (spostata) {
    avviso = `<p class="prn-nota prn-nota-spostata">Partita spostata: il foglio riporta ancora ${escapeHtml(testoData(turno.data))}.</p>`;
  }

  let bottone;
  if (annullata) {
    bottone = `<button class="prn-btn" type="button" disabled title="Partita annullata: non c'e' niente da refertare">Annullata</button>`;
  } else if (mio) {
    bottone = `<button class="prn-btn prn-btn-on" data-azione="libera" data-chiave="${escapeAttr(turno.chiave)}" type="button">Ci sono ✓</button>`;
  } else if (occupato) {
    bottone = `<button class="prn-btn" type="button" disabled title="Turno gia' preso da ${escapeAttr(turno.refertisti.join(", "))}">Occupato</button>`;
  } else if (bloccato) {
    bottone = `<button class="prn-btn" type="button" disabled title="Turno da verificare con la dirigenza">Da verificare</button>`;
  } else {
    bottone = `<button class="prn-btn" data-azione="prenota" data-chiave="${escapeAttr(turno.chiave)}" type="button">Ci sono</button>`;
  }

  return `
    <article class="${classi.join(" ")}">
      <div class="prn-data">
        <span class="d">${escapeHtml(d.g)}</span>
        <span class="m">${escapeHtml(d.mese.slice(0, 3))}</span>
        <span class="w">${escapeHtml(d.sett.slice(0, 3))}</span>
      </div>
      <div class="prn-info">
        <h3>${escapeHtml(titolaNome(turno.casa))} – ${escapeHtml(titolaNome(turno.trasferta))}</h3>
        <div class="prn-meta">
          ${badge}
          ${badgeAnnullata}
          <span>${escapeHtml(d.sett)} ${escapeHtml(d.g)} ${escapeHtml(d.mese)}${annullata ? "" : ` · ${escapeHtml(d.ora)}`}</span>
          ${palestra ? `<span class="dot">·</span>
          <span class="prn-palestra">${escapeHtml(titolaNome(palestra))}</span>` : ""}
        </div>
        ${avviso}
      </div>
      <div class="prn-side">
        <div class="prn-stack">${stack}</div>
        ${bottone}
      </div>
    </article>`;
}

/** Sovrappone al CSV le prenotazioni locali non ancora pubblicate. */
function applicaModifiche(turni) {
  const adesso = Date.now();
  // Copia, non modifica sul posto: gli stessi oggetti stanno nella cache delle
  // letture, e scriverci sopra una prenotazione locale la sporcherebbe.
  const risultato = turni.slice();
  for (const [chiave, m] of modificheLocali) {
    const i = risultato.findIndex((x) => x.chiave === chiave);
    const t = i < 0 ? null : risultato[i];
    // Scaduta, oppure la partita non c'e' piu': la memoria non serve.
    if (adesso - m.quando > DURATA_MODIFICA || !t) {
      modificheLocali.delete(chiave);
      continue;
    }
    const nelFoglio = (n) => t.refertisti.some((x) => impronta(x) === impronta(n));
    // Il foglio ha gia' lo stato voluto: da qui in poi comanda lui.
    const allineato = m.refertisti.length
      ? m.refertisti.every(nelFoglio)
      : t.refertisti.length === 0;
    if (allineato) {
      modificheLocali.delete(chiave);
      continue;
    }
    risultato[i] = {
      ...t,
      refertisti: m.refertisti.slice(),
      postiRefertista: Math.max(0, POSTI_REFERTISTA - m.refertisti.length),
    };
  }
  return risultato;
}

/** Ricorda l'esito di una prenotazione, per non mostrarla annullata. */
function ricordaModifica(azione, chiave, nome) {
  const t = turniCorrenti.find((x) => x.chiave === chiave);
  if (!t) return;
  const altri = (t.refertisti || []).filter((x) => impronta(x) !== impronta(nome));
  modificheLocali.set(chiave, {
    refertisti: azione === "libera" ? altri : [...altri, nome],
    quando: Date.now(),
  });
}

/**
 * Card di un mese nell'elenco. Il colore del bordo dice se resta qualcosa da
 * prendere: e' l'informazione che serve per capire dove andare, senza aprire.
 */
/**
 * Quanti posti restano da prendere e quante partite sono gia' mie.
 *
 * "Libero" vuol dire un posto che posso ancora prendere io: una partita a cui
 * sono gia' prenotato e' fatta, non libera. Sta qui e non dentro cardMese
 * perche' lo usano sia la card sia l'intestazione del mese aperto.
 */
function contaMese(lista, nome) {
  const mie = lista.filter((t) => eMio(t, nome)).length;
  const liberi = lista.filter((t) => !eMio(t, nome) && t.postiRefertista > 0).length;
  return { liberi, mie };
}

function cardMese(chiave, lista, nome) {
  const { liberi, mie } = contaMese(lista, nome);
  const primo = dataParti(dataTurno(lista[0]));

  let stato = "pieno";
  if (liberi > 0) stato = liberi === lista.length ? "libero" : "parziale";
  else if (mie > 0) stato = "mio";

  let testo;
  if (liberi === 0 && mie === 0) testo = "tutto preso";
  else if (liberi === 0) testo = mie === 1 ? "ci sei tu" : `ci sei tu (${mie} partite)`;
  else {
    testo = liberi === 1 ? "1 posto libero" : `${liberi} posti liberi`;
    if (mie > 0) testo += mie === 1 ? " · 1 tua" : ` · ${mie} tue`;
  }

  return `
    <button class="prn-mese-card prn-mese-${stato}" type="button" data-mese="${escapeHtml(chiave)}">
      <span class="prn-mese-nome">${escapeHtml(nomeMese(chiave))}</span>
      <span class="prn-mese-n">${lista.length === 1 ? "1 partita" : `${lista.length} partite`}</span>
      <span class="prn-mese-prima">prima: ${escapeHtml(primo.sett)} ${escapeHtml(primo.g)} · ${escapeHtml(primo.ora)}</span>
      <span class="prn-mese-stato">${escapeHtml(testo)}</span>
    </button>`;
}

function render(turni, nome) {
  const futuri = turni
    .filter((t) => !t.nascosta && dataTurno(t))
    .sort((a, b) => (dataTurno(a) < dataTurno(b) ? -1 : dataTurno(a) > dataTurno(b) ? 1 : 0));

  nascondi($("prn-loading"));

  if (!futuri.length) {
    nascondi($("prn-turni"));
    const e = $("prn-empty");
    e.textContent = "Nessun turno disponibile al momento.";
    mostra(e);
    return;
  }

  const perMese = new Map();
  futuri.forEach((t) => {
    const k = meseDi(dataTurno(t));
    if (!perMese.has(k)) perMese.set(k, []);
    perMese.get(k).push(t);
  });

  // Se il mese aperto non esiste piu' (foglio cambiato) si torna all'elenco.
  if (meseAperto && !perMese.has(meseAperto)) meseAperto = "";

  if (!meseAperto) {
    $("prn-lista").innerHTML = `<div class="prn-mesi">${[...perMese.entries()]
      .map(([k, lista]) => cardMese(k, lista, nome))
      .join("")}</div>`;
    $("prn-sub").textContent =
      `${futuri.length} partite in casa, da ${nomeMese(meseDi(dataTurno(futuri[0])))}. Scegli il mese.`;
  } else {
    const lista = perMese.get(meseAperto);
    const { liberi } = contaMese(lista, nome);
    $("prn-lista").innerHTML = `
      <button class="prn-indietro" type="button" data-mesi-tutti>← tutti i mesi</button>
      <section class="prn-mese">
        <h3 class="prn-mese-tit">${escapeHtml(nomeMese(meseAperto))}
          <span class="prn-mese-conta">${lista.length === 1 ? "1 partita" : `${lista.length} partite`}${liberi ? ` · ${liberi} con posti` : ""}</span>
        </h3>
        ${lista.map((t) => schedaHtml(t, nome)).join("")}
      </section>`;
    $("prn-sub").textContent = `${nomeMese(meseAperto)}: ${lista.length === 1 ? "1 partita" : `${lista.length} partite`}, ${liberi} con posti.`;
  }
  mostra($("prn-turni"));
  nascondi($("prn-empty"));
}

/**
 * Rilegge il foglio e ridisegna.
 *
 * Non azzera il banner: dopo una prenotazione il messaggio di conferma deve
 * restare visibile. Chi vuole toglierlo lo fa passando `pulisci: true`.
 */
async function aggiorna(nome, opzioni = {}) {
  try {
    if (opzioni.pulisci) messaggioBanner("");
    const letti = opzioni.turni || (await caricaTurni(opzioni));
    // Cio' che e' stato letto, senza le modifiche locali: e' il termine di
    // paragone per capire, al controllo dopo, se e' cambiato qualcosa.
    turniVisti = letti;
    const turni = applicaModifiche(letti);
    collegaCalendario(turni);
    turniCorrenti = turni;
    render(turni, nome);
    nascondiAvvisoAggiorna();
  } catch (err) {
    nascondi($("prn-loading"));
    messaggioBanner(err.message, "errore");
  }
}

function impostaNome(nome) {
  const precedente = localStorage.getItem(CHIAVE_NOME) || nomePrecedente;
  localStorage.setItem(CHIAVE_NOME, nome);
  nomePrecedente = null;
  messaggioBanner("");
  const nota = $("prn-io-nota");
  if (nota) nota.hidden = !(precedente && precedente !== nome);
  $("prn-io-nome").textContent = nome;
  mostra($("prn-io"));
  avviaControllo();
  nascondi($("prn-identita"));
  aggiorna(nome);
}

/**
 * Scelta del nome. L'elenco viene dal foglio (tab "Persone"); se il foglio non
 * lo ha, si scrive a mano. In entrambi i casi resta una scelta una volta sola.
 */
function chiediNome(persone) {
  nascondi($("prn-loading"));
  nascondi($("prn-turni"));
  mostra($("prn-identita"));
  const elenco = persone || [];
  $("prn-nomi").innerHTML = elenco
    .map((n) => `<button class="prn-nome" data-nome="${escapeHtml(n)}" type="button">${avatar(n)}${escapeHtml(n)}</button>`)
    .join("");
  // Senza campo libero un elenco vuoto bloccherebbe chiunque: meglio dirlo, e
  // togliere il suggerimento normale che a quel punto sarebbe un doppione.
  const suggerimento = document.querySelector("#prn-identita > .prn-hint-small");
  if (!elenco.length) {
    $("prn-nomi").innerHTML =
      '<p class="prn-hint prn-hint-small">Nessun nome disponibile: ' +
      "l'elenco non si e' caricato. Ricarica la pagina; se resta vuoto, " +
      "avvisa la dirigenza.</p>";
  }
  if (suggerimento) suggerimento.hidden = !elenco.length;
}

/**
 * Ordina per cognome. Con sedici nomi, cercare "Maiella" a occhio in un elenco
 * ordinato per nome non funziona: il cognome e' quello che si ricorda.
 */
function perCognome(a, b) {
  const parti = (n) => {
    const p = String(n || "").trim().split(/\s+/).filter(Boolean);
    return p.length > 1 ? [p[p.length - 1], p[0]] : [p[0] || "", ""];
  };
  const [ca, na] = parti(a);
  const [cb, nb] = parti(b);
  return ca.localeCompare(cb, "it") || na.localeCompare(nb, "it");
}

/**
 * Elenco dei nomi da proporre.
 *
 * Quello fisso di nomi.js ha la precedenza: e' l'unico modo per far comparire
 * chi non ha ancora mai prenotato. Se non e' compilato si ripiega sui nomi gia'
 * presenti nei turni del foglio, cosi' la pagina resta usabile.
 */
function personeDaProporre(turni) {
  if (NOMI_REFERTISTI && NOMI_REFERTISTI.length) {
    return NOMI_REFERTISTI.slice().sort(perCognome);
  }
  const visti = new Set();
  const nomi = [];
  turni.forEach((t) => {
    (t.refertisti || []).forEach((n) => {
      const k = impronta(n);
      if (k && !visti.has(k)) { visti.add(k); nomi.push(n); }
    });
  });
  return nomi.sort(perCognome);
}

async function avvia() {
  const salvato = localStorage.getItem(CHIAVE_NOME);
  if (salvato) {
    impostaNome(salvato);
    return;
  }

  // Con l'elenco fisso dei nomi la schermata di scelta non dipende dal foglio:
  // si mostra subito, mentre la lettura dei turni viaggia in sottofondo. Prima
  // si aspettavano due secondi per mostrare sedici nomi che sono in un file
  // locale.
  if (NOMI_REFERTISTI && NOMI_REFERTISTI.length) {
    chiediNome(personeDaProporre([]));
    // Parte ora, non quando si tocca il nome: la lettura e' condivisa, quindi
    // impostaNome() la trova gia' in corso e aspetta solo quel che manca.
    caricaTurni().catch(() => {});
    return;
  }

  // Senza elenco fisso i nomi vanno dedotti dai turni: qui il foglio serve.
  try {
    const turni = await caricaTurni();
    chiediNome(personeDaProporre(turni));
  } catch (err) {
    nascondi($("prn-loading"));
    messaggioBanner(err.message, "errore");
    chiediNome([]);
  }
}

function bind() {
  document.addEventListener("click", async (ev) => {
    const scelta = ev.target.closest("[data-nome]");
    if (scelta) { impostaNome(scelta.dataset.nome); return; }

    const card = ev.target.closest("[data-mese]");
    if (card) {
      meseAperto = card.dataset.mese;
      render(turniCorrenti, localStorage.getItem(CHIAVE_NOME) || "");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (ev.target.closest("[data-mesi-tutti]")) {
      meseAperto = "";
      render(turniCorrenti, localStorage.getItem(CHIAVE_NOME) || "");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const bottone = ev.target.closest("[data-azione]");
    if (!bottone) return;
    const nome = localStorage.getItem(CHIAVE_NOME);
    if (!nome) return chiediNome([]);

    bottone.disabled = true;
    const originale = bottone.textContent;
    bottone.textContent = "…";
    try {
      const esito = await chiama(bottone.dataset.azione, {
        nome,
        chiave: bottone.dataset.chiave,
      });
      messaggioBanner(esito.messaggio || "Fatto.", "ok");
      ricordaModifica(bottone.dataset.azione, bottone.dataset.chiave, nome);
      // La web app restituisce gia' i turni aggiornati, letti dentro il lock
      // subito dopo la scrittura: sono lo stato vero, e usarli evita una
      // seconda lettura da 1,5-2 secondi. Se per qualche motivo non ci sono,
      // si rilegge come prima.
      if (Array.isArray(esito.turni)) {
        const turni = esito.turni.map(normalizzaTurno);
        ultimaLettura = { quando: Date.now(), turni };
        await aggiorna(nome, { turni });
      } else {
        await aggiorna(nome, { saltaCache: true });
      }
    } catch (err) {
      messaggioBanner(err.message, "errore");
      bottone.disabled = false;
      bottone.textContent = originale;
    }
  });

  $("prn-aggiorna-btn").addEventListener("click", async () => {
    const nome = localStorage.getItem(CHIAVE_NOME);
    if (!nome) return;
    nascondiAvvisoAggiorna();
    await aggiorna(nome, { saltaCache: true });
  });

  $("prn-cambia").addEventListener("click", () => {
    // Il nome va ricordato prima di cancellarlo: e' quello che permette alla
    // nota di dire "i turni sono rimasti a X".
    nomePrecedente = localStorage.getItem(CHIAVE_NOME);
    localStorage.removeItem(CHIAVE_NOME);
    nascondi($("prn-io"));
    nascondi($("prn-turni"));
    nascondi($("prn-io-nota"));
    messaggioBanner("");
    avvia();
  });

}

bind();
avvia();

// Il calendario serve a correggere le date dei turni, quindi non deve ritardare
// ne' i nomi ne' i turni: si legge in sottofondo e, quando arriva, si ridisegna
// l'elenco gia' a schermo. Se i file non si leggono resta la data del foglio.
(async () => {
  fonteDi = await caricaFonti();
  const nome = localStorage.getItem(CHIAVE_NOME) || "";
  if (nome && turniCorrenti.length) {
    collegaCalendario(turniCorrenti);
    render(turniCorrenti, nome);
  }
})();
