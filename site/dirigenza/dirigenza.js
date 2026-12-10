// Area dirigenza: sola lettura. Mostra le partite in casa mese per mese, con
// refertisti e addetti all'arbitro.
//
// I turni arrivano da un Google Sheet pubblicato (vedi dirigenza.json): si
// scrive li' e il sito li vede subito, senza commit. Se il foglio non risponde
// si torna a data/turni.json, cosi' la pagina non resta mai vuota.
//
// Legge solo lo snapshot delle partite: qui contano i turni, non i risultati, e
// il live FIPAV riporta le sole partite della nostra societa', quindi
// scarterebbe quelle dell'altra societa' di cui curiamo il referto.
import {
  escapeHtml, escapeAttr, parseDate, fmtTime, fmtShortDay, fmtDataLunga,
  MESI_LUNGHI, impronta, titolaNome, chiavePartita,
} from "../comune.js";
import {
  settimanaDi, chiaveSettimana, meseDellaSettimana, giorniSettimana,
  messaggioSettimana, linkWhatsApp,
} from "./settimane.js";

const DATA_URL = "../data/schedule.json";
const CONFIG_URL = "../data/dirigenza.json";
const TURNI_URL = "../data/turni.json";
const ALTRA_URL = "../data/partite-altra-societa.json";

const FOGLIO_TIMEOUT = 8000;

const state = {
  competitions: [],
  altra: { societa: "", partite: [] },
  config: { societa: ["astro"], altraSocieta: { nome: "", pattern: "" }, foglio: { id: "", gid: "0", nome: "" } },
  turni: new Map(),
  origineTurni: "file", // foglio | file
  filtro: "casa", // casa | tutte
  mese: "", // "" = elenco dei mesi
  settimana: "", // settimana da raggiungere dentro il mese ("" = in cima)
};

const $ = (sel) => document.querySelector(sel);

// Chiave di una partita. Serve a due cose: agganciare i turni e non contare
// due volte la stessa partita.
const matchKey = (m) => chiavePartita(m.data, m.casa, m.trasferta);

function isOurTeam(name) {
  const n = impronta(name);
  return state.config.societa.some((p) => p && n.includes(p));
}

function isAltraSquadra(name) {
  const p = state.config.altraSocieta.pattern;
  return Boolean(p) && impronta(name).includes(p);
}

// Partita in casa: gioca in casa una squadra nostra, oppure quella di cui
// curiamo il referto.
// Le gare dell'altra societa' arrivano gia' filtrate in casa dall'importer,
// quindi il flag _altra basta: non serve indovinare il nome della squadra.
const inCasa = (m) => m._altra || isOurTeam(m.casa) || isAltraSquadra(m.casa);
const nostre = (m) =>
  m._altra ||
  isOurTeam(m.casa) || isOurTeam(m.trasferta) ||
  isAltraSquadra(m.casa) || isAltraSquadra(m.trasferta);

// Una lista piatta con le partite che ci interessano. Il filtro e' sulla singola
// partita, non sulla squadra: cosi' una partita tra due nostre squadre (es.
// Cercola - Portici) compare una volta sola, non una per squadra.
function tutteLePartite() {
  const rows = [];
  const viste = new Set();
  const fonti = state.competitions.concat(
    state.altra.partite.length
      ? [{
          titolo: state.altra.societa || "Altra societa'",
          fonte: "altra",
          matches: state.altra.partite,
        }]
      : []
  );
  for (const c of fonti) {
    for (const m of c.matches || []) {
      if (!m.data) continue;
      const key = matchKey(m);
      if (viste.has(key)) continue; // rete di sicurezza contro i doppioni
      viste.add(key);
      rows.push({ ...m, _altra: c.fonte === "altra", _comp: c, _key: key });
    }
  }
  return rows.sort((a, b) => a.data.localeCompare(b.data));
}

function partiteFiltrate() {
  const tutte = tutteLePartite();
  return tutte.filter((m) => (state.filtro === "casa" ? inCasa(m) : nostre(m)));
}

const meseDi = (m) => (m.data || "").slice(0, 7);

function nomeMese(chiave) {
  const [anno, mese] = chiave.split("-");
  const nome = MESI_LUNGHI[Number(mese) - 1] || mese;
  return `${nome} ${anno}`;
}

// ---------------------------------------------------------------- caricamento

async function loadJson(url, etichetta) {
  const res = await fetch(`${url}?v=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`${etichetta}: HTTP ${res.status}`);
  return res.json();
}

function leggiConfig(cfg) {
  const societa = (cfg.societa || ["astro"]).map(impronta).filter(Boolean);
  const altra = cfg.altra_societa || {};
  const foglio = cfg.foglio_turni || {};
  return {
    societa: societa.length ? societa : ["astro"],
    altraSocieta: { nome: altra.nome || "", pattern: impronta(altra.pattern) },
    foglio: { id: foglio.id || "", gid: foglio.gid ?? "0", nome: foglio.nome || "" },
  };
}

function leggiTurni(doc) {
  const mappa = new Map();
  for (const t of doc.turni || []) {
    const key = chiavePartita(t.data, t.casa, t.trasferta);
    mappa.set(key, {
      refertisti: (t.refertisti || []).filter(Boolean),
      addetti: (t.addetti_arbitro || []).filter(Boolean),
    });
  }
  return mappa;
}

// Modifiche locali rimosse: i turni ora stanno sul Google Sheet, che si modifica
// direttamente da li'. Resta solo la mappa dei turni letti (foglio o file).

// I turni effettivi, per chiave partita.
function turniDi(key) {
  return state.turni.get(key) || { refertisti: [], addetti: [] };
}

// Una partita e' coperta quando ha almeno un refertista.
const coperta = (m) => turniDi(m._key).refertisti.length > 0;

// ---------------------------------------------------------------- Google Sheet

// Parser CSV vero: i nomi possono contenere virgole tra virgolette, e un
// semplice split(",") spezzerebbe "Rossi, Mario" in due.
function parseCsv(testo) {
  const righe = [];
  let riga = [];
  let campo = "";
  let dentro = false;
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (dentro) {
      if (c === '"') {
        if (testo[i + 1] === '"') {
          campo += '"';
          i++;
        } else dentro = false;
      } else campo += c;
    } else if (c === '"') {
      dentro = true;
    } else if (c === ",") {
      riga.push(campo);
      campo = "";
    } else if (c === "\n") {
      riga.push(campo);
      righe.push(riga);
      riga = [];
      campo = "";
    } else if (c !== "\r") {
      campo += c;
    }
  }
  if (campo !== "" || riga.length) {
    riga.push(campo);
    righe.push(riga);
  }
  return righe.filter((r) => r.some((v) => v.trim() !== ""));
}

// I nomi si separano con la virgola; i ";" e i ritorni a capo dentro la cella
// arrivano da chi scrive di fretta, quindi valgono uguale.
function separaNomi(cella) {
  return (cella || "")
    .split(/[,;\n]/)
    .map((n) => n.trim())
    .filter(Boolean);
}

// L'intestazione si cerca per nome, non per posizione: cosi' il foglio si puo'
// riordinare o allargare senza rompere la pagina.
function indiceColonne(intestazione) {
  const normCol = (s) => impronta(s).replace(/[^a-z0-9]/g, "");
  const idx = {};
  intestazione.forEach((nome, i) => {
    const n = normCol(nome);
    if (n === "data") idx.data = i;
    else if (n === "casa") idx.casa = i;
    else if (n === "trasferta") idx.trasferta = i;
    else if (n.startsWith("refertist")) idx.refertisti = i;
    else if (n.startsWith("addett")) idx.addetti = i;
  });
  return idx;
}

// Da CSV del foglio alla stessa mappa usata dal file JSON.
function turniDaCsv(testo) {
  const righe = parseCsv(testo);
  const mappa = new Map();
  if (!righe.length) return mappa;
  const idx = indiceColonne(righe[0]);
  if (idx.data === undefined || idx.casa === undefined || idx.trasferta === undefined) {
    throw new Error("intestazione senza data/casa/trasferta");
  }
  for (const r of righe.slice(1)) {
    const data = (r[idx.data] || "").trim();
    const casa = (r[idx.casa] || "").trim();
    const trasferta = (r[idx.trasferta] || "").trim();
    if (!data || !casa || !trasferta) continue;
    const refertisti = idx.refertisti !== undefined ? separaNomi(r[idx.refertisti]) : [];
    const addetti = idx.addetti !== undefined ? separaNomi(r[idx.addetti]) : [];
    if (!refertisti.length && !addetti.length) continue;
    mappa.set(chiavePartita(data, casa, trasferta), { refertisti, addetti });
  }
  return mappa;
}

// URL del foglio in CSV. Accetta tre formati, perche' il link che si copia da
// Google cambia a seconda di come si e' pubblicato:
//   - .../d/<id>/edit          foglio normale condiviso in lettura
//   - .../d/e/<id>/pubhtml     pubblicato sul web (quello consigliato)
//   - il solo id, nudo
// Nel formato pubblicato il tab non si sceglie per nome ma per gid, quindi li'
// si usa il primo foglio pubblicato.
function urlFoglio(foglio) {
  const grezzo = (foglio.id || "").trim();
  if (!grezzo) return "";
  const daUrl = grezzo.match(/\/d\/(?:e\/)?([A-Za-z0-9_-]+)/);
  const id = daUrl ? daUrl[1] : grezzo;
  const pubblicato = id.startsWith("2PACX-");
  if (pubblicato) {
    const gid = String(foglio.gid ?? "0").trim() || "0";
    // Il CSV pubblicato viene servito con max-age=300: senza un parametro che
    // cambia, Google puo' restituire una copia vecchia di 5 minuti. Il cache-buster
    // fa arrivare sempre la versione fresca.
    return `https://docs.google.com/spreadsheets/d/e/${id}/pub?output=csv&gid=${encodeURIComponent(gid)}&_=${Date.now()}`;
  }
  const base = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv`;
  const nome = (foglio.nome || "").trim();
  return nome ? `${base}&sheet=${encodeURIComponent(nome)}` : base;
}

async function caricaTurniDaFoglio(foglio) {
  const url = urlFoglio(foglio);
  if (!url) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FOGLIO_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const testo = await res.text();
    // Un foglio privato risponde 200 con la pagina di login di Google.
    if (/^\s*<!DOCTYPE html/i.test(testo)) throw new Error("foglio non pubblico");
    const mappa = turniDaCsv(testo);
    return mappa;
  } finally {
    clearTimeout(t);
  }
}

// Il giorno senza l'ora, per capire se una partita esiste ma a un altro orario.
const giornoDi = (data) => impronta(data).slice(0, 10);

function aggiungiA(mappa, chiave, valore) {
  if (!mappa.has(chiave)) mappa.set(chiave, []);
  mappa.get(chiave).push(valore);
}

// Riallinea le chiavi del foglio alle partite vere. Il foglio lo compila una
// persona, quindi si recuperano gli errori di battitura piu' probabili, uno alla
// volta e solo quando la partita resta certa:
//   1. stessa data e ora, trasferta scritta in altro modo;
//   2. stesso giorno e stesse squadre, ora diversa: una squadra non gioca due
//      volte lo stesso giorno contro lo stesso avversario, quindi la partita e'
//      quella. Si aggancia e si segnala l'ora sbagliata, invece di lasciare il
//      turno appeso.
// Se la partita non si identifica con certezza non si indovina niente: la voce
// torna fra le segnalazioni, con il motivo, perche' un refertista attribuito
// alla partita sbagliata e' peggio di uno da riassegnare a mano.
function riallineaTurni(turniFoglio, partite) {
  const perChiave = new Map();
  const perDataCasa = new Map();
  const perGiornoSquadre = new Map();
  const perGiornoCasa = new Map();
  for (const m of partite) {
    perChiave.set(chiavePartita(m.data, m.casa, m.trasferta), m._key);
    aggiungiA(perDataCasa, `${impronta(m.data)}|${impronta(m.casa)}`, m);
    aggiungiA(perGiornoSquadre, `${giornoDi(m.data)}|${impronta(m.casa)}|${impronta(m.trasferta)}`, m);
    aggiungiA(perGiornoCasa, `${giornoDi(m.data)}|${impronta(m.casa)}`, m);
  }

  const allineati = new Map();
  const orfani = [];
  for (const [k, v] of turniFoglio) {
    const [data, casa, trasferta] = k.split("|");
    const diretto = perChiave.get(chiavePartita(data, casa, trasferta));
    if (diretto) {
      allineati.set(diretto, v);
      continue;
    }

    const candidate = perDataCasa.get(`${impronta(data)}|${impronta(casa)}`) || [];
    if (candidate.length === 1) {
      allineati.set(candidate[0]._key, v);
      continue;
    }

    const stesse = perGiornoSquadre.get(`${giornoDi(data)}|${impronta(casa)}|${impronta(trasferta)}`) || [];
    if (stesse.length === 1) {
      allineati.set(stesse[0]._key, v);
      orfani.push({
        data, casa, trasferta, motivo: "ora", agganciata: true,
        atteso: [stesse[0].data],
      });
      continue;
    }

    // Qui non si aggancia. Il motivo serve a dire cosa correggere: se quel
    // giorno in casa gioca piu' di una squadra, l'ora e' l'unico modo per
    // distinguerle e va scritta esatta.
    const stessoGiorno = perGiornoCasa.get(`${giornoDi(data)}|${impronta(casa)}`) || [];
    orfani.push({
      data,
      casa,
      trasferta,
      motivo: stessoGiorno.length ? "ambiguo" : "assente",
      atteso: stessoGiorno.map((m) => m.data),
    });
  }
  return { allineati, orfani };
}

// ------------------------------------------------------------------- rendering

function chipEnte(fonte) {
  const f = impronta(fonte);
  // Anche l'altra societa' viene da FIPAV: il chip non deve dire "Manuale".
  const etichetta = f === "fipav" || f === "altra" ? "FIPAV" : f === "asi" ? "ASI" : "Manuale";
  const classe = f === "altra" ? "fipav" : f || "manuale";
  return `<span class="dir-ente dir-ente-${escapeAttr(classe)}">${etichetta}</span>`;
}

function etichettaAltra(m) {
  const daFile = m._altra;
  if (!daFile && !isAltraSquadra(m.casa) && !isAltraSquadra(m.trasferta)) return "";
  const nome = state.config.altraSocieta.nome || state.altra.societa || "altra società";
  return `<span class="dir-alien">Referto ${escapeHtml(nome)}</span>`;
}

function renderMesi() {
  const rows = partiteFiltrate();
  const grid = $("#mesi-grid");
  const empty = $("#dir-empty");

  $("#mesi-sub").textContent =
    state.filtro === "casa"
      ? `${rows.length} partite in casa in stagione`
      : `${rows.length} partite in stagione, in casa e in trasferta`;

  if (!rows.length) {
    grid.innerHTML = "";
    empty.hidden = false;
    empty.textContent = "Nessuna partita da mostrare.";
    return;
  }
  empty.hidden = true;
  renderSettimanaCorrente(rows);

  const perMese = new Map();
  for (const m of rows) {
    const k = meseDi(m);
    if (!perMese.has(k)) perMese.set(k, []);
    perMese.get(k).push(m);
  }

  grid.innerHTML = [...perMese.entries()]
    .map(([k, partite]) => {
      const prima = partite[0];
      const d = parseDate(prima.data);
      // Le trasferte non hanno turni da coprire: contarle come "scoperte"
      // renderebbe rosso ogni mese del filtro "Tutte le partite".
      const inCasaMese = partite.filter((m) => !(!inCasa(m) && nostre(m)));
      const coperte = inCasaMese.filter(coperta).length;
      const scoperte = inCasaMese.length - coperte;
      const stato =
        inCasaMese.length === 0 ? "neutro" : scoperte === 0 ? "ok" : coperte === 0 ? "ko" : "warn";
      const testo =
        inCasaMese.length === 0
          ? "Solo trasferte"
          : scoperte === 0
            ? "Tutte coperte"
            : coperte === 0
              ? `Nessun refertista`
              : `${coperte}/${inCasaMese.length} coperte`;
      return `
        <button class="mese-card mese-${stato}" type="button" data-mese="${escapeAttr(k)}">
          <span class="mese-nome">${escapeHtml(nomeMese(k))}</span>
          <span class="mese-conteggio">${partite.length} ${partite.length === 1 ? "partita" : "partite"}</span>
          <span class="mese-prima">${d ? `${escapeHtml(fmtShortDay(d))} · ${escapeHtml(fmtTime(d))}` : "—"}</span>
          <span class="mese-stato ${stato}">${testo}</span>
        </button>`;
    })
    .join("");
}

function bloccoNomi(titolo, nomi) {
  const vuoto = `<span class="dir-vuoto">da assegnare</span>`;
  return `
    <div class="dir-turno">
      <span class="dir-turno-tit">${escapeHtml(titolo)}</span>
      <span class="dir-turno-nomi">${
        nomi.length ? nomi.map((n) => `<span class="dir-persona">${escapeHtml(n)}</span>`).join("") : vuoto
      }</span>
    </div>`;
}

function rigaPartita(m) {
  const d = parseDate(m.data);
  const t = turniDi(m._key);
  const annullata = (m.stato || "") === "cancelled";
  const risultato = (m.risultato || "").trim();
  const trasferta = !inCasa(m) && nostre(m);
  // Le trasferte si mostrano e basta: nessun turno da coprire, quindi niente
  // verde/rosso. Il colore qui significa "manca il refertista", e in trasferta
  // il referto non lo curiamo noi.
  const stato = trasferta ? "esterna" : coperta(m) ? "coperta" : "scoperta";

  return `
    <article class="partita-riga ${stato}${annullata ? " annullata" : ""}">
      <div class="pr-quando">
        <span class="pr-giorno">${d ? escapeHtml(fmtDataLunga(d)) : "—"}</span>
        <span class="pr-ora">${d ? escapeHtml(fmtTime(d)) : "--:--"}</span>
      </div>
      <div class="pr-incontro">
        <div class="pr-squadre">
          <span class="pr-casa">${escapeHtml(titolaNome(m.casa))}</span>
          <span class="pr-vs">${risultato ? escapeHtml(risultato) : "vs"}</span>
          <span class="pr-trasferta">${escapeHtml(titolaNome(m.trasferta))}</span>
        </div>
        <div class="pr-meta">
          ${chipEnte(m._comp.fonte)}
          <span class="pr-comp">${escapeHtml(titolaNome(m.campionato || m._comp.titolo || ""))}</span>
          ${trasferta ? `<span class="dir-esterna">trasferta</span>` : ""}
          ${etichettaAltra(m)}
          ${annullata ? `<span class="dir-annullata">annullata</span>` : ""}
        </div>
        ${m.palestra ? `<p class="pr-palestra">${escapeHtml(titolaNome(m.palestra))}</p>` : ""}
      </div>
      ${
        trasferta
          ? ""
          : `<div class="pr-turni">
        ${bloccoNomi("Refertisti", t.refertisti)}
        ${bloccoNomi("Addetti arbitro", t.addetti)}
      </div>`
      }
    </article>`;
}

/**
 * Settimane con almeno una partita, in ordine di calendario, numerate dentro il
 * mese del loro lunedi'.
 *
 * Una settimana che scavalca il mese resta una settimana sola: la trovi nel
 * mese in cui comincia, per intero, con le partite che cadono anche nell'altro.
 * Il numero e' progressivo fra le settimane che hanno partite, cosi' non ci sono
 * buchi quando una settimana e' vuota (a dicembre 21-27 non si gioca, ma la
 * successiva resta la 4, non la 5).
 */
function settimaneNumerate(partite) {
  const perChiave = new Map();
  for (const m of partite) {
    const s = settimanaDi(m.data);
    if (!s) continue;
    const k = chiaveSettimana(s);
    if (!perChiave.has(k)) perChiave.set(k, { settimana: s, partite: [] });
    perChiave.get(k).partite.push(m);
  }
  const contatori = new Map();
  return [...perChiave.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([chiave, voce]) => {
      const mese = meseDellaSettimana(voce.partite);
      const numero = (contatori.get(mese) || 0) + 1;
      contatori.set(mese, numero);
      return { chiave, numero, mese, settimana: voce.settimana, partite: voce.partite };
    });
}

/**
 * Le partite che hanno un referto da confermare: niente trasferte (il referto
 * non lo curiamo noi) e niente partite annullate.
 */
function vociMessaggio(partite) {
  return partite
    .filter((m) => inCasa(m) && (m.stato || "") !== "cancelled")
    .map((m) => ({
      data: m.data,
      casa: m.casa,
      trasferta: m.trasferta,
      palestra: m.palestra || m.impianto || "",
      refertisti: turniDi(m._key).refertisti,
    }));
}

const ICONA_WHATSAPP =
  `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">` +
  `<path d="M12 2a10 10 0 0 0-8.6 15L2 22l5.1-1.3A10 10 0 1 0 12 2Zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 20Zm4.5-5.9c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.1-.2 0-.4.1-.5l.4-.5.2-.4v-.4l-.7-1.7c-.2-.4-.4-.4-.5-.4h-.5a1 1 0 0 0-.7.3c-.2.2-.8.8-.8 2s.8 2.3 1 2.5a9 9 0 0 0 3.5 3.1c1.5.6 1.8.5 2.2.5.4 0 1.3-.5 1.5-1.1.2-.5.2-1 .1-1.1 0-.1-.2-.2-.4-.3Z"/></svg>`;

/**
 * Conta la settimana e prepara il bottone WhatsApp.
 *
 * Se la settimana non ha partite da confermare il bottone non compare: un
 * messaggio vuoto non serve a nessuno.
 */
function contaSettimana(voce) {
  const voci = vociMessaggio(voce.partite);
  const scoperte = voci.filter((v) => !v.refertisti.length).length;
  const link = voci.length
    ? `<a class="dir-wa" href="${escapeAttr(
        linkWhatsApp(messaggioSettimana(voci, { settimana: voce.settimana, numero: voce.numero }))
      )}" target="_blank" rel="noopener" title="Apre WhatsApp con il messaggio gia' scritto">${ICONA_WHATSAPP}WhatsApp</a>`
    : "";
  return { voci, scoperte, link };
}

function testoConteggio(voci, scoperte) {
  if (!voci.length) return "solo trasferte";
  return [`${voci.length} da confermare`, scoperte ? `${scoperte} senza refertista` : ""]
    .filter(Boolean)
    .join(" · ");
}

/** Riga di apertura della settimana dentro il mese. */
function intestazioneSettimana(voce) {
  const { voci, scoperte, link } = contaSettimana(voce);
  const conta = testoConteggio(voci, scoperte);
  return `
    <div class="dir-sett" data-settimana="${escapeAttr(voce.chiave)}">
      <h3 class="dir-sett-tit">Settimana ${voce.numero}
        <span class="dir-sett-giorni">${escapeHtml(giorniSettimana(voce.settimana))}</span>
      </h3>
      <span class="dir-sett-conta${scoperte ? " dir-sett-scoperte" : ""}">${escapeHtml(conta)}</span>
      ${link}
    </div>`;
}

/** "il 2 aprile", "il 1 e 2 gennaio", "dal 1 al 3 gennaio" */
function giorniNelMese(partite, mese) {
  const giorni = partite
    .filter((m) => meseDi(m) === mese)
    .map((m) => Number(m.data.slice(8, 10)))
    .sort((a, b) => a - b);
  const nome = MESI_LUNGHI[Number(mese.slice(5, 7)) - 1].toLowerCase();
  if (giorni.length === 1) return `il ${giorni[0]} ${nome}`;
  if (giorni.length === 2) return `il ${giorni[0]} e ${giorni[1]} ${nome}`;
  return `dal ${giorni[0]} al ${giorni[giorni.length - 1]} ${nome}`;
}

function renderMese() {
  const tutte = partiteFiltrate();
  const delMese = tutte.filter((m) => meseDi(m) === state.mese);
  const settimane = settimaneNumerate(tutte);
  const mie = settimane.filter((s) => s.mese === state.mese);

  const lista = $("#mese-lista");
  $("#mese-titolo").textContent = nomeMese(state.mese);

  if (!mie.length) {
    $("#mese-sub").textContent =
      `${delMese.length} ${delMese.length === 1 ? "partita" : "partite"} · ` +
      (state.filtro === "casa" ? "solo in casa" : "tutte");
    lista.innerHTML = `<p class="dir-empty">Nessuna partita in questo mese.</p>`;
    return;
  }

  // Una settimana che scavalca il mese porta qui anche le partite del mese
  // dopo: il conteggio lo dice, altrimenti sembrano partite in piu'.
  const fuoriMese = mie.flatMap((s) => s.partite.filter((m) => meseDi(m) !== state.mese));
  const meseDopo = fuoriMese.length
    ? MESI_LUNGHI[Number(fuoriMese[0].data.slice(5, 7)) - 1].toLowerCase()
    : "";
  const sub =
    `${delMese.length} ${delMese.length === 1 ? "partita" : "partite"}` +
    (fuoriMese.length ? ` · ${fuoriMese.length} a ${meseDopo}` : "") +
    " · " +
    (state.filtro === "casa" ? "solo in casa" : "tutte");

  // Le settimane che sono cominciate il mese prima finiscono qui: senza una
  // riga che lo dice, sembra che quelle partite siano sparite dal mese.
  const inArrivo = settimane.filter(
    (s) => s.mese !== state.mese && s.partite.some((m) => meseDi(m) === state.mese)
  );
  const note = inArrivo
    .map(
      (s) => `
      <p class="dir-nota-mese">
        ${escapeHtml(giorniNelMese(s.partite, state.mese))} ${
          s.partite.filter((m) => meseDi(m) === state.mese).length === 1 ? "e'" : "sono"
        } nella settimana ${s.numero} di ${nomeMese(s.mese).split(" ")[0].toLowerCase()}
        <button class="dir-nota-link" type="button" data-mese="${escapeAttr(s.mese)}" data-settimana="${escapeAttr(
          s.chiave
        )}">apri ${escapeHtml(
          nomeMese(s.mese).split(" ")[0].toLowerCase()
        )} →</button>
      </p>`
    )
    .join("");

  $("#mese-sub").textContent = sub;
  lista.innerHTML =
    note +
    mie
      .map((voce) => intestazioneSettimana(voce) + voce.partite.map(rigaPartita).join(""))
      .join("");
}

/**
 * Card in cima all'elenco dei mesi: la settimana in corso, senza dover cercare
 * il mese giusto. Se la settimana di oggi non ha partite (o la stagione non e'
 * ancora cominciata) si passa alla prima successiva.
 */
function renderSettimanaCorrente(tutte) {
  const box = $("#settimana-corrente");
  const settimane = settimaneNumerate(tutte);
  const oggi = new Date();
  const due = (n) => String(n).padStart(2, "0");
  const chiaveOggi = chiaveSettimana(
    settimanaDi(`${oggi.getFullYear()}-${due(oggi.getMonth() + 1)}-${due(oggi.getDate())}`)
  );

  let voce = settimane.find((s) => s.chiave === chiaveOggi);
  let etichetta = "Questa settimana";
  if (!voce) {
    voce = settimane.find((s) => s.chiave > chiaveOggi);
    etichetta = "Prossima settimana";
  }
  if (!voce) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  const { voci, scoperte, link } = contaSettimana(voce);
  box.hidden = false;
  box.innerHTML = `
    <div class="dir-sc-testo">
      <span class="dir-sc-eti">${etichetta}</span>
      <button class="dir-sc-range" type="button" data-mese="${escapeAttr(
        voce.mese
      )}" data-settimana="${escapeAttr(voce.chiave)}">${escapeHtml(
        giorniSettimana(voce.settimana)
      )}</button>
      <span class="dir-sc-conta${scoperte ? " dir-sett-scoperte" : ""}">${escapeHtml(
        testoConteggio(voci, scoperte)
      )}</span>
    </div>
    ${link}`;
}

// ------------------------------------------------------------------ navigazione

function mostraMesi() {
  state.mese = "";
  state.settimana = "";
  $("#mese-view").hidden = true;
  $("#mesi-view").hidden = false;
  renderMesi();
  syncUrl();
}

function apriMese(chiave, settimana = "") {
  state.mese = chiave;
  state.settimana = settimana;
  $("#mesi-view").hidden = true;
  $("#mese-view").hidden = false;
  renderMese();
  syncUrl();
  if (settimana) vaiAllaSettimana(settimana);
  else window.scrollTo({ top: 0, behavior: "smooth" });
}

/**
 * Porta la vista sulla settimana indicata e la accende per un attimo.
 *
 * Senza l'accensione non si capisce se il salto e' avvenuto: la riga della
 * settimana e' piccola e in mezzo a tante partite si perde.
 */
function vaiAllaSettimana(chiave) {
  const riga = document.querySelector(`.dir-sett[data-settimana="${CSS.escape(chiave)}"]`);
  if (!riga) return;
  // Sedici pixel di aria sopra la riga: appiccicata al bordo sembra tagliata.
  const alto = riga.getBoundingClientRect().top + window.scrollY - 16;
  window.scrollTo({ top: Math.max(0, alto), behavior: "smooth" });
  // La classe va tolta e rimessa dopo un frame, altrimenti cliccando due volte
  // di fila l'animazione non riparte.
  riga.classList.remove("dir-sett-accesa");
  requestAnimationFrame(() => riga.classList.add("dir-sett-accesa"));
  setTimeout(() => riga.classList.remove("dir-sett-accesa"), 2000);
}

function setFiltro(filtro) {
  state.filtro = filtro === "tutte" ? "tutte" : "casa";
  $("#filtro-casa").setAttribute("aria-pressed", String(state.filtro === "casa"));
  $("#filtro-tutte").setAttribute("aria-pressed", String(state.filtro === "tutte"));
  if (state.mese) renderMese();
  else renderMesi();
  syncUrl();
}

function syncUrl(opts = {}) {
  if (!window.history?.pushState) return;
  const params = new URLSearchParams();
  if (state.filtro !== "casa") params.set("filtro", state.filtro);
  if (state.mese) params.set("mese", state.mese);
  if (state.settimana) params.set("settimana", state.settimana);
  const qs = params.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  if (url === `${window.location.pathname}${window.location.search}`) return;
  if (opts.replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

function leggiUrl() {
  const p = new URLSearchParams(window.location.search);
  state.filtro = p.get("filtro") === "tutte" ? "tutte" : "casa";
  state.mese = /^\d{4}-\d{2}$/.test(p.get("mese") || "") ? p.get("mese") : "";
  state.settimana = /^\d{4}-\d{2}-\d{2}$/.test(p.get("settimana") || "") ? p.get("settimana") : "";
  $("#filtro-casa").setAttribute("aria-pressed", String(state.filtro === "casa"));
  $("#filtro-tutte").setAttribute("aria-pressed", String(state.filtro === "tutte"));
}

function bind() {
  $("#filtro-casa").addEventListener("click", () => setFiltro("casa"));
  $("#filtro-tutte").addEventListener("click", () => setFiltro("tutte"));
  $("#torna-mesi").addEventListener("click", mostraMesi);
  for (const sel of ["#mesi-grid", "#mese-lista", "#settimana-corrente"]) {
    $(sel).addEventListener("click", (e) => {
      const card = e.target.closest("[data-mese]");
      if (card) apriMese(card.dataset.mese, card.dataset.settimana || "");
    });
  }
  window.addEventListener("popstate", () => {
    leggiUrl();
    if (state.mese) apriMese(state.mese, state.settimana);
    else mostraMesi();
  });
}

// --------------------------------------------------------------------- avvisi

// Se il foglio non si legge, lo si dice invece di mostrare turni vuoti come se
// non ci fosse nulla da fare.
function mostraAvvisoFoglio(motivo) {
  const el = $("#dir-banner");
  if (!el) return;
  el.hidden = false;
  el.className = "dir-banner dir-banner-errore";
  el.querySelector(".dir-banner-testo").textContent =
    `Turni non aggiornati dal foglio (${motivo}). Sto mostrando i turni salvati nel file.`;
  el.querySelector(".dir-banner-btn")?.remove();
}

// Turni scritti nel foglio che non corrispondono a nessuna partita: quasi sempre
// un nome squadra o una data diversi da schedule.json. Meglio dirlo che far
// sparire il turno senza spiegazioni.
// Descrive una voce del foglio che non combacia alla lettera, dicendo cosa
// correggere. Un avviso generico costringe a ricontrollare tutto a mano.
function motivoOrfano(o) {
  if (o.motivo === "ora") {
    const giusta = (o.atteso || [])[0];
    const oraGiusta = giusta ? giusta.slice(11, 16) : "";
    const oraScritta = o.data.slice(11, 16);
    // Il turno e' agganciato lo stesso: va detto, altrimenti sembra perso.
    return oraGiusta
      ? `turno agganciato lo stesso, ma nel foglio c'e' ${oraScritta} invece di ${oraGiusta}`
      : "turno agganciato lo stesso, ma l'ora non torna";
  }
  if (o.motivo === "ambiguo") {
    const orari = (o.atteso || []).map((d) => d.slice(11, 16)).join(", ");
    return orari
      ? `non agganciato: quel giorno in casa giocano piu' squadre (${orari}), l'ora deve essere esatta`
      : "non agganciato: quel giorno ci sono piu' partite in casa, l'ora deve essere esatta";
  }
  return "non agganciato: partita non trovata nel calendario";
}

function mostraTurniOrfani(orfani) {
  const el = $("#turni-nota");
  if (!el) return;
  const elenco = orfani
    .map((o) => `${o.data} ${o.casa} - ${o.trasferta} (${motivoOrfano(o)})`)
    .join("; ");
  el.textContent =
    `${orfani.length === 1 ? "1 voce del foglio da controllare" : `${orfani.length} voci del foglio da controllare`}` +
    `: ${elenco}.`;
  el.classList.add("turni-nota-avviso");
}

// Nota discreta sull'origine dei turni, per capire se i dati sono live.
function aggiornaNotaTurni() {
  const el = $("#turni-nota");
  if (!el) return;
  if (!state.config.foglio.id) {
    el.textContent = "Turni letti da data/turni.json.";
    return;
  }
  el.textContent =
    state.origineTurni === "foglio"
      ? "Turni in tempo reale dal Google Sheet."
      : "Turni letti da data/turni.json.";
}

// ----------------------------------------------------------------------- init

function renderHeader() {
  const doc = state.competitions[0]?._doc;
  if (doc) {
    if (doc.societa) $("#societa").textContent = doc.societa;
    if (doc.stagione) $("#stagione").textContent = doc.stagione;
    const g = doc.generato_il ? parseDate(doc.generato_il.slice(0, 19)) : null;
    $("#updated").textContent = g
      ? `Dati aggiornati: ${new Intl.DateTimeFormat("it-IT", {
          day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
        }).format(g)}`
      : "";
  }
}

async function init() {
  bind();
  leggiUrl();

  try {
    const [schedule, cfg, turni, altra] = await Promise.all([
      loadJson(DATA_URL, "calendario"),
      loadJson(CONFIG_URL, "configurazione").catch(() => ({})),
      loadJson(TURNI_URL, "turni").catch(() => ({ turni: [] })),
      // Facoltativo: se il file non c'e' la pagina funziona come prima.
      loadJson(ALTRA_URL, "altra societa'").catch(() => ({ partite: [] })),
    ]);

    state.config = leggiConfig(cfg);
    state.altra = {
      societa: (altra.societa || "").trim(),
      partite: Array.isArray(altra.partite) ? altra.partite : [],
    };
    state.turni = leggiTurni(turni);
    state.competitions = (schedule.competitions || []).map((c) => ({ ...c, _doc: schedule }));
    renderHeader();

    // Prima il foglio (live, senza commit). Se non risponde si usa il file, che
    // resta come rete di sicurezza quando Google e' giu' o il foglio torna privato.
    let origine = "file";
    let orfani = [];
    if (state.config.foglio.id) {
      try {
        const daFoglio = await caricaTurniDaFoglio(state.config.foglio);
        if (daFoglio) {
          const esito = riallineaTurni(daFoglio, tutteLePartite());
          state.turni = esito.allineati;
          orfani = esito.orfani;
          origine = "foglio";
        }
      } catch (err) {
        console.warn("Foglio turni non leggibile, uso data/turni.json:", err.message);
        mostraAvvisoFoglio(err.message);
      }
    }
    state.origineTurni = origine;
    aggiornaNotaTurni();
    if (orfani.length) mostraTurniOrfani(orfani);

    if (state.mese) apriMese(state.mese, state.settimana);
    else mostraMesi();
  } catch (err) {
    $("#dir-empty").hidden = false;
    $("#dir-empty").textContent = `Impossibile caricare i dati (${err.message}).`;
  }
}

init();
