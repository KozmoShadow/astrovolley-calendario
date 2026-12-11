import { fetchLiveFipav, fetchLiveFipavMobile } from "./fipav-live.js";
import { fetchLiveAsi } from "./asi-live.js";
import {
  impronta, titolaNome, slugify,
  escapeHtml, escapeAttr, parseDate,
  fmtDay, fmtShortDay, fmtTime, MESI, MESI_BREVI,
  chiaveMatch, idMatch,
} from "./comune.js";

const OUR_PATTERN = "astro";
const DATA_URL = "data/schedule.json";
const SQUADRE_URL = "data/squadre.json";
const ANTEPRIME_URL = "data/anteprime.json";

const state = {
  data: null,
  competitions: [],
  squadre: [], // configurazione delle squadre (data/squadre.json)
  team: "", // "" = tutte le nostre squadre, altrimenti lo slug di una squadra
  panel: "", // id del campionato aperto nel pannello ("" = chiuso)
  round: null, // giornata selezionata nel pannello
  live: false, // true se almeno una fonte e' stata letta dal vivo adesso
  liveFonti: {}, // fonte -> true se letta dal vivo, false se da snapshot
  liveError: null,
  panelRows: [], // partite mostrate nella giornata del pannello (indici separati)
  calendario: false, // true = vista "Calendario" (solo partite, senza classifica)
  filtro: "tutte", // filtro della vista calendario: tutte|disputate|da-disputare
  calRows: [], // partite mostrate nella vista calendario (per la scheda dettagli)
  partita: "", // id breve della partita aperta nella scheda ("" = scheda chiusa)
  anteprime: new Set(), // id delle partite che hanno la pagina statica per l'anteprima
};

const $ = (sel) => document.querySelector(sel);

const isOurs = (name) => (name || "").toLowerCase().includes(OUR_PATTERN);
const matchIsOurs = (m) => isOurs(m.casa) || isOurs(m.trasferta);

// Il lato della partita che stiamo guardando. Con una squadra aperta conta
// quella: in Promozionale giocano Cercola e Portici, e "astro" compare da
// entrambe le parti, quindi senza questo controllo il derby risultava in casa
// anche sul calendario della squadra che giocava fuori.
function ourSide(m) {
  const cfg = state.team ? teamConfig(state.team) : null;
  if (cfg) {
    const nomi = (cfg.nomi || []).map(impronta);
    if (nomi.includes(impronta(m.casa))) return "casa";
    if (nomi.includes(impronta(m.trasferta))) return "trasferta";
  }
  if (isOurs(m.casa)) return "casa";
  if (isOurs(m.trasferta)) return "trasferta";
  return "";
}

// true quando la partita si gioca in casa nostra. Con una squadra aperta il
// verdetto e' sul suo lato; senza, sul primo lato che riconosciamo come nostro.
const playingHome = (m) => ourSide(m) === "casa";

// Esito dal punto di vista della squadra che stiamo guardando: con una squadra
// aperta il punteggio va letto dal suo lato, non dal primo "astro" trovato.
function esitoOf(m, parts) {
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return "";
  const lato = ourSide(m);
  if (!lato) return "";
  const nostri = lato === "casa" ? a : b;
  const loro = lato === "casa" ? b : a;
  return nostri > loro ? "esito-win" : "esito-loss";
}

// Il sito FIPAV blocca l'hotlink dei loghi: al browser serve un placeholder
// identico per tutti. I loghi veri vengono scaricati dall'importer in
// assets/loghi/fipav/, gia' ridimensionati: qui riscriviamo gli URL FIPAV
// verso quei file locali.
function logoUrl(url) {
  // I loghi FIPAV si servono in locale: il portale blocca l'hotlink e le
  // miniature sono da 50px. Il file scaricato dall'importer si chiama con
  // l'id societa' (es. 5690.webp) ed e' gia' ottimizzato.
  const m = /\/img\/(\d+)\/Loghi\//i.exec(url || "");
  if (m) return `assets/loghi/fipav/${m[1]}.webp`;
  // Gli altri percorsi (locali ASI, o URL remoti di riserva) passano invariati.
  return url || "";
}

// Link a Google Maps per le indicazioni: si preferisce quello fornito da FIPAV
// (che ha le coordinate esatte), altrimenti si cerca palestra + indirizzo.
function mapsUrl(m) {
  if (m.mappa) return m.mappa;
  const q = [m.palestra, m.indirizzo].filter(Boolean).join(", ") || m.impianto || "";
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : "";
}

function allMatches() {
  const rows = [];
  for (const comp of state.competitions) {
    for (const m of comp.matches) rows.push({ ...m, _comp: comp });
  }
  return rows;
}

function teamConfig(slug) {
  return (state.squadre || []).find((t) => t.slug === slug) || null;
}

// Una partita appartiene a una squadra se una delle due squadre in campo ha un
// nome elencato in configurazione. Se la squadra dichiara un campionato, la
// partita deve stare in un campionato con quel testo nel titolo: cosi' due
// squadre omonime in campionati diversi restano distinte.
function matchBelongsToTeam(m, cfg) {
  if (!cfg) return false;
  const casa = impronta(m.casa);
  const trasferta = impronta(m.trasferta);
  const nomi = (cfg.nomi || []).map(impronta);
  if (!nomi.includes(casa) && !nomi.includes(trasferta)) return false;
  if (!cfg.campionato) return true;
  const titolo = impronta(m._comp?.titolo || m.campionato || "");
  return titolo.includes(impronta(cfg.campionato));
}

// Le squadre del club, prese da data/squadre.json. Una squadra compare solo se
// ha almeno una partita nei calendari, cosi' il filtro non mostra voci vuote.
// I nomi che contengono "astro" ma non sono in configurazione restano
// selezionabili lo stesso: meglio un'etichetta in piu' che una squadra che
// sparisce dal filtro senza che nessuno se ne accorga.
function ourTeams() {
  const rows = allMatches();
  const out = [];
  const coperti = new Set();

  for (const cfg of state.squadre || []) {
    const partite = rows.filter((m) => matchBelongsToTeam(m, cfg));
    if (!partite.length) continue;
    (cfg.nomi || []).forEach((n) => coperti.add(impronta(n)));
    out.push({
      slug: cfg.slug,
      nome: cfg.nome || cfg.slug,
      partite: partite.length,
      comp: competitionLabelOf(partite),
    });
  }

  const extra = new Map();
  for (const m of rows) {
    for (const name of [m.casa, m.trasferta]) {
      if (!isOurs(name) || coperti.has(impronta(name))) continue;
      extra.set(name, (extra.get(name) || 0) + 1);
    }
  }
  for (const [nome, partite] of extra) {
    out.push({
      slug: uniqueSlug(`auto-${slugify(nome)}`, out),
      nome,
      partite,
      comp: competitionLabelOf(rows.filter((m) => m.casa === nome || m.trasferta === nome)),
      auto: true,
    });
  }

  return out.sort((a, b) => a.nome.localeCompare(b.nome, "it"));
}

// Due nomi diversi possono ridursi allo stesso slug ("ASD ASTROVOLLEY" e
// "ASD Astrovolley"): senza un suffisso il link non distinguerebbe le due.
function uniqueSlug(base, usati) {
  const presi = new Set(usati.map((t) => t.slug));
  if (!presi.has(base)) return base;
  let i = 2;
  while (presi.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

function competitionLabelOf(rows) {
  const titoli = [...new Set(rows.map((m) => m._comp?.titolo).filter(Boolean))];
  return titoli.join(" · ");
}

// Una squadra "automatica" (nome non in configurazione) si filtra per nome
// esatto; le altre passano dalla configurazione.
function teamMatcher(slug) {
  const cfg = teamConfig(slug);
  if (cfg) return (m) => matchBelongsToTeam(m, cfg);
  const t = ourTeams().find((x) => x.slug === slug);
  if (!t) return () => false;
  const nome = impronta(t.nome);
  return (m) => impronta(m.casa) === nome || impronta(m.trasferta) === nome;
}

function teamName(slug) {
  if (!slug) return "";
  const t = ourTeams().find((x) => x.slug === slug);
  return t ? t.nome : "";
}

// Alias storico: il campionato di una squadra ora e' dentro ourTeams().
function teamCompetition(slug) {
  return ourTeams().find((t) => t.slug === slug)?.comp || "";
}



// Senza filtri la lista mostra tutte le nostre partite, o solo quelle della
// squadra aperta.
function visibleMatches() {
  let rows = allMatches().filter(matchIsOurs);
  if (state.team) rows = rows.filter(teamMatcher(state.team));
  return rows.sort((a, b) => (a.data || "").localeCompare(b.data || ""));
}

// Apre una squadra e ridisegna tutto: intestazione, classifica, giornata e
// calendario. Il filtro del calendario vale solo dentro la vista calendario.
function applyView(view, team, opts = {}) {
  state.team = team || "";
  renderTeamHead();
  renderStandings();
  renderChampionship();
  renderCalendario();
  if (!opts.fromUrl) syncUrl();
}

function isPanelOpen() {
  return true;
}

// L'indirizzo porta solo la squadra e la partita aperta: sono le due cose che
// servono a chi riceve il link. Vista, filtro e pannello restano fuori
// dall'indirizzo e viaggiano nello stato della voce di cronologia, cosi'
// ricaricare la pagina o tornare indietro li ritrova lo stesso, ma
// l'indirizzo resta corto e leggibile.
//
// I cambi fatti dall'utente finiscono comunque nella cronologia: il tasto
// Indietro annulla la vista invece di uscire dal sito, anche quando
// l'indirizzo non cambia.
function statoDellaVista() {
  return {
    squadra: state.team,
    campionato: state.panel,
    vista: state.calendario ? "calendario" : "",
    filtro: state.calendario ? state.filtro : "",
    partita: state.partita,
  };
}

function syncUrl(opts = {}) {
  if (!window.history?.pushState) return;
  const params = new URLSearchParams();
  if (state.team) params.set("squadra", state.team);
  // La partita aperta va nell'indirizzo: e' quello che rende il link
  // condivisibile.
  if (state.partita) params.set("partita", state.partita);
  const qs = params.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  const vista = statoDellaVista();
  const attuale = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const vistaAttuale = JSON.stringify(window.history.state || {});
  // Niente da registrare: stesso indirizzo e stessa vista. Senza questo
  // controllo ogni ridisegno lascerebbe una voce di cronologia in piu'.
  if (url === attuale && JSON.stringify(vista) === vistaAttuale) return;
  if (opts.replace) window.history.replaceState(vista, "", url);
  else window.history.pushState(vista, "", url);
}

// Riconosce uno stato salvato in una voce di cronologia (o ricavato
// dall'indirizzo). Uno slug o un campionato sconosciuto non devono rompere la
// pagina: si apre il calendario normale.
function applicaVista({ squadra = "", campionato = "", vista = "", filtro = "", partita = "" }) {
  state.team = squadra && ourTeams().some((t) => t.slug === squadra) ? squadra : "";
  state.calendario = vista === "calendario";
  if (["tutte", "disputate", "da-disputare"].includes(filtro)) state.filtro = filtro;
  // I vecchi link usavano ?vista=<id campionato> per aprire un campionato:
  // ora il campionato e' un pannello, quindi si accetta anche quella forma.
  const legacy = vista && !["week", "ours", "calendario"].includes(vista) ? vista : "";
  const scelto = campionato || legacy;
  state.panel = state.competitions.some((c) => c.id === scelto) ? scelto : "";
  state.round = null;
  state.partita = (partita || "").trim();
  // `partita` non entra qui: non e' un filtro che cambia la vista, e' solo una
  // scheda da aprire sopra la pagina. Se l'id e' sconosciuto si resta sulla
  // landing invece di finire su un calendario vuoto di senso.
  return Boolean(state.team || state.panel || state.calendario);
}

// All'apertura la vista arriva dall'indirizzo. Gli indirizzi lunghi di prima
// (?vista=, ?campionato=, ?filtro=) continuano a funzionare: vengono letti,
// applicati e poi sostituiti con la forma corta.
function applyUrlState() {
  const params = new URLSearchParams(window.location.search);
  return applicaVista({
    squadra: (params.get("squadra") || "").trim(),
    vista: (params.get("vista") || "").trim(),
    campionato: (params.get("campionato") || "").trim(),
    filtro: (params.get("filtro") || "").trim(),
    partita: (params.get("partita") || "").trim(),
  });
}


// Card della giornata: due squadre ai lati e il calendarietto al centro, come
// nel riferimento. Il resto delle informazioni sta sotto, in una riga sola.
function roundMatchCard(m, idx) {
  const d = parseDate(m.data);
  const ours = matchIsOurs(m);
  const annullata = (m.stato || "") === "cancelled";
  const parts = (m.risultato || "").split(/\s*[-–]\s*/);
  const hasScore = parts.length === 2;
  const esito = hasScore && ours ? esitoOf(m, parts) : "";
  const fonte = (m._comp.fonte || "manuale").toLowerCase();
  const ente = (m._comp.fonte || "manuale").toUpperCase();

  // Quadratino calendario come nella sezione Campionato del sito: mese e anno
  // nella barretta, giorno in grande, ora sotto. La stagione scavalca il 31
  // dicembre, quindi l'anno sta nella barretta.
  const quando = d
    ? `<div class="cal">
         <span class="m" aria-hidden="true">${MESI_BREVI[d.getMonth()]} ${String(d.getFullYear()).slice(2)}</span>
         <span class="g" aria-hidden="true">${String(d.getDate()).padStart(2, "0")}</span>
         <span class="t" aria-hidden="true">${fmtTime(d)}</span>
         <span class="sr-only">${escapeHtml(fmtDay(d))}, ore ${fmtTime(d)}</span>
       </div>`
    : `<div class="cal"><span class="m">—</span><span class="g">--</span><span class="t">--:--</span></div>`;

  const logoCasa = logoUrl(m.logo_casa);
  const logoTrasf = logoUrl(m.logo_trasferta);
  const logo = (url, nome) =>
    url
      ? `<img class="rm-logo" src="${escapeAttr(url)}" alt="" width="26" height="26" loading="lazy" onerror="this.remove()" />`
      : "";

  const risultato = annullata
    ? `<span class="annullata">annullata</span>`
    : hasScore
      ? `<span class="rm-score">${escapeHtml(m.risultato)}</span>`
      : "";

  return `
    <article class="round-match ${ours ? "is-ours" : ""} ${esito} ${annullata ? "is-cancelled" : ""}"
             data-idx="${idx}" tabindex="0" role="button"
             aria-label="Dettagli partita${annullata ? " (annullata)" : ""}">
      <div class="rm-side rm-casa">
        ${logo(logoCasa, m.casa)}
        <span class="rm-team ${isOurs(m.casa) ? "ours" : ""}">${escapeHtml(titolaNome(m.casa) || "—")}</span>
      </div>
      <div class="rm-center">
        ${quando}
        ${risultato}
      </div>
      <div class="rm-side rm-ospite">
        <span class="rm-team ${isOurs(m.trasferta) ? "ours" : ""}">${escapeHtml(titolaNome(m.trasferta) || "—")}</span>
        ${logo(logoTrasf, m.trasferta)}
      </div>
      <span class="rm-foot">
        <span class="badge ${fonte}">${ours ? '<span class="badge-star" aria-hidden="true">★</span>' : ""}${escapeHtml(ente)}</span>
      </span>
    </article>`;
}



/* ---------------------------------------------------------------------------
   Vista "Calendario": le stesse partite, senza classifica ne' giornata in
   corso. E' una vista della stessa pagina, non un sito a parte: cambia solo
   cosa si vede, e l'indirizzo (?vista=calendario) la rende condivisibile.
   --------------------------------------------------------------------------- */

// Annullata e disputata si escludono: una gara saltata non si e' giocata e non
// si giochera', quindi non sta in nessuno dei due gruppi.
const eAnnullata = (m) => (m.stato || "") === "cancelled";
const eDisputata = (m) => !eAnnullata(m) && Boolean((m.risultato || "").trim());

// La prossima partita da giocare: la prima senza risultato con data non
// ancora passata. Serve solo a evidenziare una riga.
function prossimaPartita(rows) {
  const soglia = Date.now() - 6 * 3600 * 1000;
  return (
    rows.find((m) => {
      if (eDisputata(m) || eAnnullata(m)) return false;
      const d = parseDate(m.data);
      return d && d.getTime() >= soglia;
    }) || null
  );
}

// Il filtro attivo. "tutte" e' il valore di partenza: chi apre il calendario
// vuole vedere l'elenco completo, poi semmai restringerlo.
const FILTRI = ["tutte", "disputate", "da-disputare"];
const filtroCalendario = () => (FILTRI.includes(state.filtro) ? state.filtro : "tutte");

function righeCalendario(rows) {
  const f = filtroCalendario();
  if (f === "disputate") return rows.filter(eDisputata);
  if (f === "da-disputare") return rows.filter((m) => !eDisputata(m) && !eAnnullata(m));
  return rows;
}

function fixtureRow(m, idx, prossimaKey) {
  const d = parseDate(m.data);
  const inCasa = playingHome(m);
  const avversario = inCasa ? m.trasferta : m.casa;
  const logo = logoUrl(inCasa ? m.logo_trasferta : m.logo_casa);
  const giocata = eDisputata(m);
  const parts = (m.risultato || "").split(/\s*[-–]\s*/);
  const hasScore = parts.length === 2;
  const esito = hasScore && giocata ? esitoOf(m, parts) : "";
  const annullata = eAnnullata(m);
  const eProssima = prossimaKey && matchKey(m) === prossimaKey;
  const iniziale = (titolaNome(avversario) || "?").charAt(0).toUpperCase();

  const badge = logo
    ? `<img class="mini-logo" src="${escapeAttr(logo)}" alt="" width="24" height="24" loading="lazy" onerror="this.remove()" />`
    : `<span class="mini-badge" aria-hidden="true">${escapeHtml(iniziale)}</span>`;

  const stato = annullata
    ? `<div class="time-val muted">—</div><div class="status-label">Annullata</div>`
    : giocata
      ? `<div class="time-val">${escapeHtml(m.risultato)}</div><div class="status-label">Terminata</div>`
      : `<div class="time-val">${d ? fmtTime(d) : "--:--"}</div><div class="status-label">Da giocare</div>`;

  return `
    <article class="fixture-row ${esito} ${eProssima ? "next-match" : ""} ${annullata ? "is-cancelled" : ""}"
             data-idx="${idx}" tabindex="0" role="button"
             aria-label="${inCasa ? "In casa" : "In trasferta"} contro ${escapeAttr(titolaNome(avversario))}: dettagli partita">
      <div class="round-col">
        <div class="round-num">${escapeHtml(String(m.giornata || "—"))}</div>
        <div class="round-date">${d ? `${String(d.getDate()).padStart(2, "0")} ${MESI[d.getMonth()].slice(0, 3)}` : "—"}</div>
      </div>
      <div class="ha-tag ${inCasa ? "in-casa" : "in-trasferta"}"
           title="${inCasa ? "In casa" : "In trasferta"}">
        ${venueIcon(inCasa, 14, "ha-icon")}
        <span class="sr-only">${inCasa ? "In casa" : "In trasferta"}</span>
      </div>
      <div class="opp-col">
        <span class="vs-label" aria-hidden="true">vs</span>
        ${badge}
        <span class="opp-name">${escapeHtml(titolaNome(avversario) || "—")}</span>
        ${eProssima ? `<span class="next-badge">Prossima</span>` : ""}
      </div>
      <div class="status-col">${stato}</div>
    </article>`;
}

function renderRiepilogoCalendario(rows) {
  const tot = rows.length;
  const giocate = rows.filter(eDisputata).length;
  const daGiocare = rows.filter((m) => !eDisputata(m) && !eAnnullata(m)).length;
  const perc = tot ? Math.round((giocate / tot) * 100) : 0;

  const label = $("#progress-label");
  if (label) label.textContent = `${tot} partite · ${giocate} disputate · ${daGiocare} da disputare`;
  const ratio = $("#progress-ratio");
  if (ratio) ratio.textContent = `${giocate}/${tot}`;
  const fill = $("#progress-fill");
  if (fill) fill.style.width = `${perc}%`;
  const bar = $("#progress-bar");
  if (bar) {
    bar.setAttribute("aria-valuenow", String(perc));
    bar.setAttribute("aria-valuetext", `${giocate} partite disputate su ${tot}`);
  }

  // Le pillole portano il conteggio: cosi' si vede se un gruppo e' vuoto
  // senza doverlo aprire.
  document.querySelectorAll(".pill[data-filtro]").forEach((b) => {
    const f = b.dataset.filtro;
    const n = f === "disputate" ? giocate : f === "da-disputare" ? daGiocare : tot;
    let c = b.querySelector(".pill-count");
    if (!c) {
      c = document.createElement("span");
      c.className = "pill-count";
      b.appendChild(c);
    }
    c.textContent = String(n);
    const attivo = f === filtroCalendario();
    b.classList.toggle("active", attivo);
    b.setAttribute("aria-pressed", String(attivo));
  });
}

function renderCalendario() {
  const box = $("#calendar");
  if (!box) return;
  const tutte = visibleMatches();

  // Il titolo e' la squadra, non "Calendario": si sa subito di chi sono le
  // partite, e la classifica resta a un tocco.
  const titolo = $("#cal-titolo");
  if (titolo) {
    titolo.textContent =
      titolaNome(teamName(state.team)) || "Tutte le squadre";
  }
  const comp = $("#cal-comp");
  if (comp) {
    comp.textContent = state.team
      ? titolaNome(teamCompetition(state.team)) || "—"
      : "FIPAV e ASI, in ordine di data";
  }
  // Senza squadra non c'e' una classifica da aprire: il tasto non serve.
  const vai = $("#vai-classifica");
  if (vai) vai.hidden = !state.team;

  renderRiepilogoCalendario(tutte);

  const rows = righeCalendario(tutte);
  if (!rows.length) {
    const messaggi = {
      tutte: "Nessuna partita in calendario.",
      disputate: "Nessuna partita disputata finora.",
      "da-disputare": "Nessuna partita da giocare: il calendario e' completo.",
    };
    box.innerHTML = `<p class="empty">${messaggi[filtroCalendario()]}</p>`;
    state.calRows = [];
    return;
  }

  const prossima = prossimaPartita(tutte);
  const chiave = prossima ? matchKey(prossima) : "";
  box.innerHTML = rows.map((m, i) => fixtureRow(m, i, chiave)).join("");
  state.calRows = rows;
  box.querySelectorAll(".fixture-row").forEach((el) =>
    el.addEventListener("click", () => openMatchModal(state.calRows[Number(el.dataset.idx)]))
  );
}

// Mostra una delle due viste della pagina. Classifica e giornata restano nel
// documento (nascoste): tornando indietro non si ricarica nulla.
function mostraVistaCalendario(on, opts = {}) {
  state.calendario = Boolean(on);
  const squadra = $("#vista-squadra");
  const cal = $("#vista-calendario");
  if (squadra) squadra.hidden = state.calendario;
  if (cal) cal.hidden = !state.calendario;
  document.body.classList.toggle("on-calendario", state.calendario);
  if (state.calendario) renderCalendario();
  if (!opts.fromUrl) syncUrl();
}

// Ritrova la partita dall'id nell'indirizzo e ne apre la scheda. L'id puo'
// essere vecchio o sbagliato (partita sparita dal calendario): in quel caso
// non si apre niente e la pagina resta quella normale.
function apriPartitaDaUrl() {
  const id = state.partita;
  if (!id) return;
  const m = allMatches().find((x) => matchId(x) === id);
  if (!m) {
    // Id che non corrisponde a niente: si toglie dall'indirizzo, cosi' un
    // ricaricamento non riprova all'infinito un link morto.
    state.partita = "";
    syncUrl({ replace: true });
    return;
  }
  openMatchModal(m, { fromUrl: true });
}

function openMatchModal(m, opts = {}) {
  if (!m) return;
  const d = parseDate(m.data);
  const giorno = d ? fmtDay(d) : "";
  const ora = d ? `Ore ${fmtTime(d)}` : "";
  const quando = d ? `${fmtDay(d)} · ore ${fmtTime(d)}` : "Data da definire";

  const icona = (nome) => `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none"
      stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${nome}</svg>`;
  const ICONE = {
    palla: '<circle cx="12" cy="12" r="9"/><path d="M12 3c3.5 3.2 3.5 14.8 0 18M3 12c3.2-3.5 14.8-3.5 18 0"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    calendario: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    orologio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="2.6"/>',
    mappa: '<path d="M3 11l18-8-8 18-2.5-7.5L3 11z"/>',
    condividi: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.2l2.4 2.4 4.6-4.8"/>',
  };

  const parziali = (m.parziali || "").trim();
  const setChips = parziali
    ? `<div class="set-chips">${parziali
        .split(/\s+/)
        .filter(Boolean)
        .map((s) => `<span class="set-chip">${escapeHtml(s)}</span>`)
        .join("")}</div>`
    : "";

  const logoImg = (url, nome) =>
    url
      ? `<img src="${escapeAttr(logoUrl(url))}" alt="Logo ${escapeAttr(titolaNome(nome))}" loading="lazy"
           class="logo-zoom" role="button" tabindex="0"
           data-logo="${escapeAttr(logoUrl(url))}" data-nome="${escapeAttr(titolaNome(nome))}" />`
      : `<span class="logo-fallback">${escapeHtml(iniziali(nome))}</span>`;

  const annullata = (m.stato || "") === "cancelled";
  const giocata = !!m.risultato && !annullata;

  const esito = annullata
    ? `<div class="esito annullata">${icona(ICONE.x)}<span>Annullata</span></div>`
    : giocata
      ? `<div class="esito finale">${icona(ICONE.check)}<span>Finale</span></div>`
      : `<div class="esito dagiocare">${icona(ICONE.orologio)}<span>Da giocare</span></div>`;

  const centro = annullata
    ? `<div class="detail-result annullata">—</div>`
    : giocata
      ? `<div class="detail-result">${escapeHtml(m.risultato)}</div>`
      : `<div class="detail-result vs">vs</div>`;

  const indirizzo = (m.indirizzo || "").trim();
  const maps = mapsUrl(m);
  const bloccoPalestra = (m.palestra || indirizzo)
    ? `<div class="info-card">
        <div class="info-icon">${icona(ICONE.pin)}</div>
        <div class="info-text">
          <h4>${escapeHtml(titolaNome(m.palestra) || "Palestra da definire")}</h4>
          ${indirizzo ? `<p>${escapeHtml(indirizzo)}</p>` : ""}
        </div>
        ${maps ? `<a class="btn-mappa" href="${escapeAttr(maps)}" target="_blank" rel="noopener">${icona(ICONE.mappa)}<span>Mappa</span></a>` : ""}
      </div>`
    : "";

  const fonte = (m._comp.fonte || "manuale").toLowerCase();
  const ente = (m._comp.fonte || "manuale").toUpperCase();
  const nomeComp = titolaNome(m._comp.titolo || m.campionato || "");

  $("#modal-content").innerHTML = `
    <header class="sheet-head">
      <div class="sheet-title">
        <span class="sheet-title-icon">${icona(ICONE.palla)}</span>
        <h2>Dettagli partita</h2>
      </div>
      <button class="sheet-close" type="button" data-close>
        <span>Chiudi</span>${icona(ICONE.x)}
      </button>
    </header>

    <div class="sheet-body">
      <div class="sheet-meta">
        <span class="chip-comp"><span class="chip-dot"></span>${escapeHtml(ente)} • ${escapeHtml(nomeComp)}</span>
        <div class="meta-row">
          ${giorno ? `<span class="meta-item">${icona(ICONE.calendario)}<b>${escapeHtml(giorno)}</b></span>` : ""}
          ${ora ? `<span class="meta-item">${icona(ICONE.orologio)}<b>${escapeHtml(ora)}</b></span>` : ""}
        </div>
      </div>

      <section class="match-box" aria-label="Il match">
        <h3 class="match-box-title">Il match</h3>
        <div class="match-grid">
          <div class="team-side">
            <div class="logo-ring">${logoImg(m.logo_casa, m.casa)}</div>
            <span class="sheet-team-name ${isOurs(m.casa) ? "ours" : ""}">${escapeHtml(titolaNome(m.casa) || "—")}</span>
          </div>
          <div class="score-side">
            ${centro}
            ${esito}
            ${setChips}
          </div>
          <div class="team-side">
            <div class="logo-ring">${logoImg(m.logo_trasferta, m.trasferta)}</div>
            <span class="sheet-team-name ${isOurs(m.trasferta) ? "ours" : ""}">${escapeHtml(titolaNome(m.trasferta) || "—")}</span>
          </div>
        </div>
      </section>

      ${bloccoPalestra}

      <div class="sheet-actions">
        <button class="btn-share" type="button" id="share-match">
          ${icona(ICONE.condividi)}<span>Condividi partita</span>
        </button>
      </div>

      <div class="sheet-foot">
        <span class="badge ${fonte}">${escapeHtml(ente)}</span>
        ${m.giornata ? `<span class="foot-giornata">Giornata ${escapeHtml(String(m.giornata))}</span>` : ""}
      </div>
    </div>
  `;

  // I listener [data-close] sono agganciati una volta sola all'avvio: il
  // pulsante qui dentro nasce dopo, quindi va collegato a mano.
  document.querySelector(".modal-card")?.classList.add("sheet-card");
  $("#modal-content .sheet-close")?.addEventListener("click", closeModal);
  $("#share-match")?.addEventListener("click", () => condividiPartita(m, quando));
  openModal();
  contaScheda();
  // L'indirizzo porta la partita aperta: cosi' il link incollato in chat
  // riapre questa scheda e non la lista intera.
  state.partita = matchId(m);
  if (!opts.fromUrl) syncUrl();
}

// Un evento a parte per l'apertura di una scheda: dice quante persone guardano
// davvero il dettaglio di una partita, non solo la home. Se GoatCounter non e'
// caricato (bloccato, offline) non succede niente.
function contaScheda() {
  try {
    window.goatcounter?.count?.({ path: "scheda-partita", event: true });
  } catch {
    // statistiche facoltative: un errore qui non deve rompere la scheda
  }
}

// Iniziali per il segnaposto quando manca il logo: "ASD Astrovolley" -> "AA".
function iniziali(nome) {
  const pulito = (nome || "").replace(/[^\p{L}\s]/gu, " ").trim();
  if (!pulito) return "?";
  const parole = pulito.split(/\s+/);
  return parole.length > 1 ? (parole[0][0] + parole[1][0]).toUpperCase() : parole[0].slice(0, 2).toUpperCase();
}

// Il link da condividere. Se la partita ha la sua pagina statica si usa
// quella: e' l'unica che mostra su WhatsApp la card con i loghi e la data,
// perche' i crawler non eseguono JavaScript. Senza pagina statica (partita
// appena arrivata dal vivo, non ancora nel calendario salvato) si torna al
// link diretto: funziona sempre, ma l'anteprima e' quella della societa'.
function linkPartita(m) {
  const id = matchId(m);
  if (state.anteprime.has(id)) return new URL(`partite/${id}/`, document.baseURI).href;
  // Il link deve portare alla scheda di QUESTA partita, non alla pagina che
  // si sta guardando: si parte dall'indirizzo attuale (che tiene filtri e
  // vista) e si impone l'id, cosi' non si perdono ?squadra= o ?campionato=.
  const params = new URLSearchParams(window.location.search);
  params.set("partita", id);
  return `${window.location.origin}${window.location.pathname}?${params.toString()}`;
}

async function condividiPartita(m, quando) {
  const testo = `${titolaNome(m.casa)} - ${titolaNome(m.trasferta)}${
    quando ? ` · ${quando}` : ""
  }${m.palestra ? ` · ${titolaNome(m.palestra)}` : ""}`;
  const url = linkPartita(m);
  if (navigator.share) {
    try {
      await navigator.share({ title: "ASD Astrovolley", text: testo, url });
      return;
    } catch {
      // Condivisione annullata o non disponibile: si prova il ripiego.
    }
  }
  try {
    await navigator.clipboard.writeText(`${testo}\n${url}`);
    const btn = $("#share-match span");
    if (btn) {
      const prima = btn.textContent;
      btn.textContent = "Link copiato";
      setTimeout(() => { btn.textContent = prima; }, 1800);
    }
  } catch {
    window.prompt("Copia il link della partita:", url);
  }
}

function openModal() {
  const modal = $("#match-modal");
  modal.hidden = false;
  document.body.classList.add("modal-open");
  modal.querySelector(".modal-close").focus();
}

function closeModal(opts = {}) {
  const modal = $("#match-modal");
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  document.body.classList.remove("modal-open");
  // Chiudere la scheda deve togliere ?partita=: altrimenti ricaricando la
  // pagina si riaprirebbe il dettaglio appena chiuso. Si sostituisce la voce
  // di cronologia invece di aggiungerne una, altrimenti "Indietro" passerebbe
  // da URL identici.
  if (state.partita) {
    state.partita = "";
    if (!opts.fromUrl) syncUrl({ replace: true });
  }
}

// ------------------------------------------------------- ingrandimento logo
// Un logo da 46px nella scheda e' troppo piccolo per riconoscere lo stemma:
// qui lo si mostra alla sua risoluzione reale, senza ingrandirlo oltre.

function openLogo(nome, src) {
  const box = $("#logo-lightbox");
  if (!box || !src) return;
  const img = $("#lightbox-img");
  const nota = $("#lightbox-note");
  nota.textContent = "";
  img.style.maxWidth = "";
  img.style.maxHeight = "";
  img.onload = () => {
    const { naturalWidth: w, naturalHeight: h } = img;
    // Mai oltre la risoluzione del file (ingrandire un 50px lo rende solo
    // sgranato), ma nemmeno oltre lo schermo: min() tiene entrambi i limiti.
    img.style.maxWidth = `min(${w}px, 88vw)`;
    img.style.maxHeight = `min(${h}px, 74vh)`;
    const minore = Math.min(w, h);
    nota.textContent = minore < 200 ? `originale ${w}×${h} px, non ingrandito` : "";
  };
  img.src = src;
  img.alt = nome ? `Logo ${nome}` : "Logo squadra";
  $("#lightbox-name").textContent = nome || "";
  const link = $("#lightbox-link");
  link.href = src;
  box.hidden = false;
  document.body.classList.add("lightbox-open");
  box.querySelector(".lightbox-close").focus();
}

function closeLogo() {
  const box = $("#logo-lightbox");
  if (!box || box.hidden) return;
  box.hidden = true;
  document.body.classList.remove("lightbox-open");
  $("#lightbox-img").removeAttribute("src");
  // Il focus torna al logo da cui si e' partiti, se e' ancora nella pagina.
  const logo = document.querySelector(".modal-card .logo-zoom");
  if (logo) logo.focus();
}

// ---------------------------------------------------- pannello Campionato
// Il campionato non e' piu' una vista che sostituisce la lista: la lista resta
// sempre cronologica e il campionato si apre in un pannello, come la classifica.

function competitionForTeam(slug) {
  if (!slug) return null;
  const match = teamMatcher(slug);
  return state.competitions.find((c) => (c.matches || []).some(match)) || null;
}

function panelCompetition() {
  return state.competitions.find((c) => c.id === state.panel) || null;
}

// Le giornate del campionato in ordine, ognuna con le sue partite. Le gare
// senza numero di giornata restano fuori dal carosello ma non si perdono:
// finiscono in coda, in un gruppo a parte.
function roundsOf(comp) {
  const byRound = new Map();
  const senza = [];
  // comp.matches non passa da allMatches(): _comp va agganciato qui, altrimenti
  // la scheda non sa da quale campionato arriva la partita.
  for (const m of (comp.matches || []).map((m) => ({ ...m, _comp: comp }))) {
    const n = Number(m.giornata);
    if (!m.giornata || !Number.isFinite(n)) {
      senza.push(m);
      continue;
    }
    if (!byRound.has(n)) byRound.set(n, []);
    byRound.get(n).push(m);
  }
  const rounds = [...byRound.keys()]
    .sort((a, b) => a - b)
    .map((n) => ({
      n,
      matches: byRound.get(n).sort((a, b) => (a.data || "").localeCompare(b.data || "")),
    }));
  return { rounds, senza };
}

// All'apertura conviene la giornata della prossima partita da giocare: e' quella
// che interessa a chi apre la pagina. Non basta "la prima giornata con una gara
// senza risultato", perche' un rinvio in una giornata vecchia la farebbe
// sembrare la piu' attuale. Se il campionato e' finito, si apre l'ultima.
function defaultRound(rounds) {
  const soglia = Date.now() - 6 * 3600 * 1000;
  let migliore = null;
  for (const r of rounds) {
    for (const m of r.matches) {
      if (m.risultato) continue;
      const d = parseDate(m.data);
      if (!d || d.getTime() < soglia) continue;
      if (!migliore || d < migliore.data) migliore = { n: r.n, data: d };
    }
  }
  if (migliore) return migliore.n;
  const ultima = rounds[rounds.length - 1];
  return ultima ? ultima.n : null;
}

function renderChampionship() {
  const box = $("#campionato");
  const comp = panelCompetition() || competitionForTeam(state.team);
  if (!box || !comp) return;

  const { rounds, senza } = roundsOf(comp);
  if (!rounds.length && !senza.length) {
    box.innerHTML = `<p class="empty">Nessuna partita in questo campionato.</p>`;
    return;
  }

  if (state.round === null && rounds.length) state.round = defaultRound(rounds);
  const pos = Math.max(0, rounds.findIndex((r) => r.n === state.round));

  if (!rounds.length) {
    // Campionato senza giornate numerate: niente carosello, solo le partite.
    state.panelRows = senza.slice().sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    box.innerHTML = `<div id="round-matches" class="round-matches"></div>`;
    renderRoundList($("#round-matches"), state.panelRows);
    return;
  }

  // Ogni giornata e' una slide: la striscia si trascina di lato e le card
  // seguono il dito, invece di saltare alla giornata dopo.
  state.roundRows = new Map(
    rounds.map((r) => [r.n, r.matches.slice().sort((a, b) => (a.data || "").localeCompare(b.data || ""))])
  );

  const slides = rounds
    .map(
      (r) => `<div class="round-slide" data-round="${r.n}" role="group"
                   aria-label="Giornata ${escapeHtml(String(r.n))}">
                <div class="round-matches"></div>
              </div>`
    )
    .join("");

  box.innerHTML = `
    <div class="round-nav">
      <button class="arrow-btn" id="round-prev" aria-label="Giornata precedente" ${
        pos <= 0 ? "disabled" : ""
      }>&lsaquo;</button>
      <div class="round-pill" id="round-pill" aria-live="polite">Giornata ${escapeHtml(
        String(rounds[pos].n)
      )}</div>
      <button class="arrow-btn" id="round-next" aria-label="Giornata successiva" ${
        pos >= rounds.length - 1 ? "disabled" : ""
      }>&rsaquo;</button>
    </div>
    <p class="swipe-hint">Scorri per cambiare giornata</p>
    <div class="dots" aria-hidden="true">${rounds
      .map((r, i) => `<span class="dot ${i === pos ? "active" : ""}"></span>`)
      .join("")}</div>
    <div class="round-viewport" id="round-viewport" tabindex="0"
         aria-label="Giornate del campionato">
      <div class="round-track" id="round-track"
           style="transform: translateX(${-pos * 100}%)">${slides}</div>
    </div>`;

  const track = $("#round-track");
  const viewport = $("#round-viewport");
  const els = [...track.children];

  els.forEach((slide) => {
    const rows = state.roundRows.get(Number(slide.dataset.round)) || [];
    renderRoundList(slide.querySelector(".round-matches"), rows);
  });

  // Altezza = quella della giornata visibile, altrimenti la striscia
  // prenderebbe l'altezza della giornata piu' lunga e lascerebbe un buco.
  const adattaAltezza = (indice) => {
    if (!viewport || !els[indice]) return;
    viewport.style.height = `${els[indice].offsetHeight}px`;
  };
  adattaAltezza(pos);
  window.addEventListener("resize", () => adattaAltezza(indiceCorrente()), { passive: true });

  const indiceCorrente = () => Math.max(0, els.findIndex((e) => Number(e.dataset.round) === state.round));

  const vaiA = (indice, anima = true) => {
    const i = Math.max(0, Math.min(els.length - 1, indice));
    const n = Number(els[i].dataset.round);
    state.round = n;
    track.style.transition = anima ? "transform .34s cubic-bezier(.22,.61,.36,1)" : "none";
    track.style.transform = `translateX(${-i * 100}%)`;
    adattaAltezza(i);
    const pill = $("#round-pill");
    if (pill) pill.textContent = `Giornata ${n}`;
    box.querySelectorAll(".dot").forEach((d, k) => d.classList.toggle("active", k === i));
    const prev = $("#round-prev");
    const next = $("#round-next");
    if (prev) prev.disabled = i <= 0;
    if (next) next.disabled = i >= els.length - 1;
  };

  $("#round-prev")?.addEventListener("click", () => vaiA(indiceCorrente() - 1));
  $("#round-next")?.addEventListener("click", () => vaiA(indiceCorrente() + 1));

  setupRoundSwipe({ viewport, track, els, indiceCorrente, vaiA, adattaAltezza });
}

// Riempe un contenitore con le card della giornata; l'indice resta quello
// della riga nella giornata, per la scheda dettagli.
function renderRoundList(list, rows) {
  if (!list) return;
  list.innerHTML = rows.length
    ? rows.map((m, i) => roundMatchCard(m, i)).join("")
    : `<p class="empty">Nessuna partita in questa giornata.</p>`;
  list.querySelectorAll(".round-match").forEach((el) =>
    el.addEventListener("click", () => openMatchModal(rows[Number(el.dataset.idx)]))
  );
}
// Trascinamento della striscia delle giornate: le card seguono il dito (o il
// mouse) e, al rilascio, la giornata si aggancia a quella piu' vicina. Se il
// gesto e' piu' verticale che orizzontale si lascia scorrere la pagina.
function setupRoundSwipe({ viewport, track, els, indiceCorrente, vaiA }) {
  if (!viewport || !track || !els.length) return;

  let partenza = null;
  let indiceBase = 0;
  let larghezza = 0;

  const applica = (dx, anima) => {
    track.style.transition = anima ? "transform .34s cubic-bezier(.22,.61,.36,1)" : "none";
    track.style.transform = `translateX(calc(${-indiceBase * 100}% + ${dx}px))`;
  };

  const inizio = (x, y) => {
    indiceBase = indiceCorrente();
    larghezza = viewport.clientWidth || 1;
    partenza = { x, y, asse: null };
    track.style.transition = "none";
  };

  const muovi = (x, y) => {
    if (!partenza) return;
    const dx = x - partenza.x;
    const dy = y - partenza.y;
    if (!partenza.asse) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      partenza.asse = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (partenza.asse !== "x") return;
    // Resistenza ai bordi: agli estremi la striscia si muove meno.
    const aiBordo =
      (indiceBase === 0 && dx > 0) || (indiceBase === els.length - 1 && dx < 0);
    applica(aiBordo ? dx * 0.28 : dx, false);
  };

  const fine = (x, y) => {
    if (!partenza) return;
    const dx = x - partenza.x;
    const asse = partenza.asse;
    partenza = null;
    if (asse !== "x") return;
    // Un quinto di schermo, o un colpo deciso, basta per cambiare giornata.
    const soglia = Math.max(48, larghezza * 0.2);
    const verso = dx < 0 ? 1 : -1;
    if (Math.abs(dx) > soglia) vaiA(indiceBase + verso);
    else vaiA(indiceBase);
  };

  viewport.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    inizio(t.clientX, t.clientY);
  }, { passive: true });

  viewport.addEventListener("touchmove", (e) => {
    const t = e.touches[0];
    muovi(t.clientX, t.clientY);
    // Blocca lo scroll della pagina solo quando il gesto e' orizzontale.
    if (partenza && partenza.asse === "x" && e.cancelable) e.preventDefault();
  }, { passive: false });

  viewport.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0];
    fine(t.clientX, t.clientY);
  }, { passive: true });

  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    inizio(e.clientX, e.clientY);
  });
  viewport.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    muovi(e.clientX, e.clientY);
  });
  viewport.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch") return;
    fine(e.clientX, e.clientY);
  });
  viewport.addEventListener("pointercancel", () => {
    partenza = null;
    track.style.transition = "transform .34s cubic-bezier(.22,.61,.36,1)";
    track.style.transform = `translateX(${-indiceCorrente() * 100}%)`;
  });
}

// Non c'e' piu' un pannello da aprire: la giornata e' sempre visibile.
// Resta questa funzione per scegliere il campionato giusto all'apertura.
function togglePanel(open) {
  if (!state.panel) {
    const comp = competitionForTeam(state.team) || state.competitions[0];
    state.panel = comp ? comp.id : "";
    state.round = null;
  }
  if (open !== false) renderChampionship();
  syncUrl();
}

// Testata della pagina squadra: titolo, campionato e stagione come scritte
// statiche nei riquadri (niente menu a tendina).
// Il titolo della pagina e' sempre "Classifica": la squadra si riconosce dal
// logo del club e dalla riga evidenziata in tabella. Sotto stanno campionato
// e stagione.
function renderTeamHead() {
  const titolo = $("#team-title");
  if (titolo) titolo.textContent = "Classifica";
  const comp = $("#team-comp");
  if (comp) comp.textContent = titolaNome(teamCompetition(state.team) || "");
  const stag = $("#team-season");
  if (stag) stag.textContent = state.data?.stagione || "—";
}

function renderStandings() {
  const box = $("#standings");
  if (!box) return;
  // Il campionato della squadra aperta; senza squadra, quello scelto o il primo.
  const comp = competitionForTeam(state.team) || panelCompetition() || state.competitions[0] || null;
  if (!comp) {
    box.innerHTML = `<p class="empty">Nessuna classifica disponibile.</p>`;
    return;
  }
  state.panel = comp.id;

  const rows = comp.standings || [];
  const sub = $("#standings-sub");
  if (sub) sub.textContent = giornataLabel(comp, rows);

  if (!rows.length) {
    box.innerHTML = `<p class="empty">Nessuna classifica disponibile al momento.</p>`;
    return;
  }

  // Sigle compatte come nel riferimento: PG, V, P, Punti. Il resto (set e
  // punti fatti/subiti) resta nella scheda della singola partita.
  const head = `<div class="table-head" role="row">
      <span>Pos</span><span>Squadra</span>
      <span>PG</span><span>V</span><span>P</span><span>Punti</span>
    </div>`;

  const body = rows
    .map((s, i) => {
      const ours = isHighlighted(s.squadra, comp);
      const logo = logoUrl(logoInComp(comp, s.squadra));
      return `<div class="team-row ${ours ? "highlight" : ""}" role="row">
        <span class="pos">${i + 1}</span>
        <span class="team-cell">
          ${logo ? `<img class="row-logo" src="${escapeAttr(logo)}" alt="" width="22" height="22" loading="lazy" onerror="this.remove()" />` : ""}
          <span class="row-name">${escapeHtml(titolaNome(s.squadra))}</span>
          ${ours ? `<span class="row-badge" aria-label="La nostra squadra">★</span>` : ""}
        </span>
        <span class="num">${s.pg}</span>
        <span class="num">${s.pv}</span>
        <span class="num">${s.pp}</span>
        <span class="num punti">${s.punti}</span>
      </div>`;
    })
    .join("");

  box.innerHTML = head + body;
}

// La riga da evidenziare in classifica. Con una squadra aperta conta solo
// quella: in Promozionale giocano Cercola e Portici, e senza questo controllo
// si accenderebbero entrambe le righe.
function isHighlighted(nome, comp) {
  if (state.team) {
    const cfg = teamConfig(state.team);
    if (cfg) {
      const cercato = impronta(nome);
      if (!(cfg.nomi || []).map(impronta).includes(cercato)) return false;
      const titolo = impronta(comp?.titolo || "");
      return !cfg.campionato || titolo.includes(impronta(cfg.campionato));
    }
  }
  return isOurs(nome);
}

// Logo di una squadra qualsiasi del campionato (non solo delle nostre): si
// guardano le partite del girone e si prende il lato in cui compare.
function logoInComp(comp, nome) {
  const cercato = impronta(nome);
  for (const m of comp.matches || []) {
    if (impronta(m.casa) === cercato && m.logo_casa) return m.logo_casa;
    if (impronta(m.trasferta) === cercato && m.logo_trasferta) return m.logo_trasferta;
  }
  return "";
}

// "Giornata 6 · aggiornata dopo l'ultimo turno", come nel riferimento. Se il
// campionato non ha giornate numerate si ripiega sul numero di partite.
function giornataLabel(comp, rows) {
  const { rounds } = roundsOf(comp);
  if (!rounds.length) return `${rows.length} squadre`;
  // L'ultima giornata con almeno un risultato e' quella "giocata".
  let ultima = null;
  for (const r of rounds) {
    if (r.matches.some((m) => m.risultato)) ultima = r.n;
  }
  if (ultima === null) return `Giornata 1 · in attesa dei primi risultati`;
  return `Giornata ${ultima} · aggiornata dopo l'ultimo turno`;
}

function renderHeader() {
  $("#societa").textContent = state.data.societa || "Calendario";
  $("#stagione").textContent = state.data.stagione || "—";
  // `generato_il` e' in UTC con il fuso (+00:00): va passato intero, altrimenti
  // il browser lo legge come ora locale e in Italia il dato sembra vecchio di
  // un'ora appena scritto.
  const gen = parseDate(state.data.generato_il || "");
  $("#updated").innerHTML = updatedHtml(gen);
  if (gen) {
    $("#updated").title = `Ultimo aggiornamento automatico: ${fmtDay(gen)} ${fmtTime(gen)}`;
  }
  document.title = `${state.data.societa || "Calendario"} — Calendario e Classifiche`;
}

// Riga di stato: un bollino per fonte, verde se i dati sono letti dal vivo,
// rosso se si sta usando lo snapshot salvato. Le fonti che non hanno
// competizioni in questo calendario non compaiono.
function updatedHtml(gen) {
  const fonti = new Set(state.competitions.map((c) => (c.fonte || "manuale").toLowerCase()));
  const voci = [];
  for (const [fonte, nome] of [["fipav", "FIPAV"], ["asi", "ASI"]]) {
    if (!fonti.has(fonte)) continue;
    const live = !!state.liveFonti[fonte];
    voci.push(
      `<span class="fonte ${live ? "is-live" : "is-offline"}">${nome} ${live ? "in diretta" : "da archivio"}</span>`
    );
  }
  if (!voci.length) return gen ? `Dati aggiornati ${fmtRelative(gen)}` : "Aggiornamento automatico in corso";
  const quando = gen ? ` · aggiornati ${fmtRelative(gen)}` : "";
  return `${voci.join(" ")}${quando}`;
}

// Tempo relativo in italiano, per rendere evidente quanto sono freschi i dati.
function fmtRelative(d) {
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return "adesso";
  if (min === 1) return "1 minuto fa";
  if (min < 60) return `${min} minuti fa`;
  const ore = Math.round(min / 60);
  if (ore === 1) return "1 ora fa";
  if (ore < 24) return `${ore} ore fa`;
  const gg = Math.round(ore / 24);
  return gg === 1 ? "ieri" : `${gg} giorni fa`;
}

// Sostituisce le competizioni FIPAV con quelle lette dal vivo, tenendo
// invariate le competizioni non-FIPAV (es. ASI da data/manual.json).
function mergeLive(liveComps) {
  // I loghi non sono nella pagina mobile: si recuperano dallo snapshot
  // abbinando la partita per campionato + giornata + squadre.
  const loghiSnapshot = new Map();
  for (const c of state.competitions) {
    for (const m of c.matches || []) {
      const key = `${c.campionato_id}|${m.giornata}|${m.casa}|${m.trasferta}`;
      if (m.logo_casa || m.logo_trasferta) loghiSnapshot.set(key, m);
    }
  }
  const nonFipav = state.competitions.filter((c) => (c.fonte || "").toLowerCase() !== "fipav");
  const fipav = liveComps.map((comp) => ({
    id: comp.campionato_id ? `fipav-${comp.campionato_id}` : `fipav-${comp.titolo}`,
    titolo: comp.titolo,
    fonte: "fipav",
    categoria: "FIPAV",
    campionato_id: comp.campionato_id,
    matches: comp.matches.map((m) => {
      const old = loghiSnapshot.get(`${comp.campionato_id}|${m.giornata}|${m.casa}|${m.trasferta}`);
      return {
        ...m,
        fonte: "fipav",
        campionato_id: comp.campionato_id,
        campionato: comp.titolo,
        girone: comp.titolo,
        logo_casa: m.logo_casa || (old ? old.logo_casa : ""),
        logo_trasferta: m.logo_trasferta || (old ? old.logo_trasferta : ""),
        indirizzo: m.indirizzo || (old ? old.indirizzo : ""),
        mappa: m.mappa || (old ? old.mappa : ""),
      };
    }),
    standings: comp.standings || [],
  }));
  state.competitions = fipav.concat(nonFipav);
}

// Sostituisce le competizioni ASI con quelle lette dal vivo. I loghi dello
// snapshot vincono su quelli dell'API: sono file locali (assets/loghi) che il
// sito serve da solo, piu' leggeri e indipendenti dal portale. L'URL remoto
// resta solo come riserva per una squadra nuova, che non ha ancora il file.
function mergeLiveAsi(liveComps) {
  const loghi = new Map();
  for (const c of state.competitions) {
    if ((c.fonte || "").toLowerCase() !== "asi") continue;
    for (const m of c.matches || []) {
      if (m.logo_casa || m.logo_trasferta) {
        loghi.set(`${m.casa}|${m.trasferta}`, m);
      }
    }
  }
  const altri = state.competitions.filter((c) => (c.fonte || "").toLowerCase() !== "asi");
  const asi = liveComps.map((comp) => ({
    id: comp.id,
    titolo: comp.titolo,
    fonte: "asi",
    categoria: "ASI",
    comitato: (state.competitions.find((c) => c.id === comp.id) || {}).comitato || "",
    matches: comp.matches.map((m) => {
      const old = loghi.get(`${m.casa}|${m.trasferta}`);
      return {
        ...m,
        fonte: "asi",
        campionato_id: comp.id,
        campionato: comp.titolo,
        girone: comp.titolo,
        logo_casa: (old && old.logo_casa) || m.logo_casa || "",
        logo_trasferta: (old && old.logo_trasferta) || m.logo_trasferta || "",
      };
    }),
    standings: comp.standings || [],
  }));
  state.competitions = altri.concat(asi);
}

/* ---------------------------------------------------------------------------
   Landing: una card per squadra.
   I dati vengono dalle stesse funzioni della vista calendario (ourTeams,
   teamMatcher, classifiche), quindi le card non possono divergere da quello
   che si vede aprendo la squadra.
   --------------------------------------------------------------------------- */

// I temi si assegnano in ordine di apparizione e si ripetono: aggiungere una
// squadra non richiede di toccare il codice, e il colore resta stabile finche'
// l'ordine delle squadre in squadre.json non cambia.
const TEMI = ["theme-1", "theme-2", "theme-3", "theme-4"];

function teamLogo(slug) {
  const match = teamMatcher(slug);
  for (const m of allMatches()) {
    if (!match(m)) continue;
    const cfg = teamConfig(slug);
    const nomi = (cfg?.nomi || []).map(impronta);
    const casa = impronta(m.casa);
    const trasferta = impronta(m.trasferta);
    // Si prende il logo del lato in cui gioca la nostra squadra: quello
    // avversario sarebbe la maglia sbagliata.
    if (nomi.includes(casa) && m.logo_casa) return m.logo_casa;
    if (nomi.includes(trasferta) && m.logo_trasferta) return m.logo_trasferta;
    if (m.logo_casa) return m.logo_casa;
  }
  return "";
}

// Posizione in classifica della squadra. Con due squadre dello stesso club
// nello stesso girone (Promozionale) si cerca il nome esatto: "astro" da solo
// prenderebbe la prima che capita.
function teamRank(slug) {
  const cfg = teamConfig(slug);
  const nomi = (cfg?.nomi || []).map(impronta);
  const match = teamMatcher(slug);
  const comps = state.competitions.filter((c) => c.matches.some(match));
  for (const c of comps) {
    const rows = c.standings || [];
    const i = rows.findIndex((s) => nomi.includes(impronta(s.squadra)));
    if (i >= 0) return { pos: i + 1, tot: rows.length, punti: rows[i].punti };
  }
  return null;
}

// Prossima partita non ancora giocata, dalla piu' vicina nel tempo.
function teamNextMatch(slug) {
  const match = teamMatcher(slug);
  const now = new Date();
  const future = allMatches()
    .filter(match)
    .filter((m) => !m.annullata)
    .map((m) => ({ m, d: parseDate(m.data) }))
    .filter(({ d }) => d && d >= now)
    .sort((a, b) => a.d - b.d);
  return future.length ? future[0] : null;
}

// Icona del campo: casa per le partite in casa, aereo per le trasferte.
// Sostituisce "vs"/"@" che erano ambigui da leggere a colpo d'occhio.
// La stessa coppia serve alla card della home (26px) e alle righe del
// calendario (14px): cambia solo la misura, non il disegno.
function venueIcon(inCasa, size = 26, cls = "venue-icon") {
  const dim = `width="${size}" height="${size}"`;
  if (inCasa) {
    return `<svg class="${cls}" ${dim} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/><path d="M9.5 20v-6h5v6"/></svg>`;
  }
  return `<svg class="${cls}" ${dim} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true"><path d="M10.5 13.5 3 11V8.5l7.5 1V5a1.5 1.5 0 0 1 3 0v4.5l7.5-1V11l-7.5 2.5V18l2.5 1.5V21L12 20l-4 1v-1.5L10.5 18z"/></svg>`;
}

// Le partite vengono rilette dal vivo dopo il primo disegno e l'ordine
// cambia: un indice salvato nel DOM non e' piu' affidabile. Si usa una chiave
// fatta di data, squadre e campionato, che resta valida dopo il merge.
// La chiave e l'id stanno in comune.js perche' li usa anche il controllo
// automatico, che confronta gli id con le pagine generate da anteprime.py.
const matchKey = (m) => chiaveMatch(m, m._comp);
const matchId = (m) => idMatch(m, m._comp);

// La prossima partita e' un bersaglio di click a se': sta dentro la card (che
// porta al calendario) ma aprira' la scheda di quella singola partita.
function nextMatchHtml(next, slug) {
  if (!next) {
    return `<div class="next-match is-empty">
      <div class="match-info">
        <div class="match-tag">Prossima partita</div>
        <div class="match-details">Nessuna in calendario</div>
      </div>
    </div>`;
  }
  const { m, d } = next;
  const inCasa = playingHome(m);
  const avversario = inCasa ? m.trasferta : m.casa;
  const sede = m.palestra || m.impianto || "";
  return `<div class="next-match" role="button" tabindex="0"
    data-match-key="${escapeAttr(matchKey(m))}" data-slug="${escapeAttr(slug)}"
    aria-label="Dettagli della prossima partita: ${escapeAttr(titolaNome(avversario))}">
    <span class="venue-icon-wrap" aria-hidden="true">${venueIcon(inCasa)}</span>
    <div class="match-info">
      <div class="match-tag">Prossima partita</div>
      <div class="match-details">${escapeHtml(titolaNome(avversario))}</div>
      <div class="match-venue">${escapeHtml(fmtShortDay(d))} · ${fmtTime(d)}${sede ? ` · ${escapeHtml(titolaNome(sede))}` : ""}</div>
    </div>
  </div>`;
}

// Nella card il titolo del campionato va accorciato: e' lungo e su mobile
// occupa due righe. Si tiene la parte prima del trattino e il girone, che e'
// l'informazione che distingue due campionati omonimi.
function shortComp(titolo) {
  const t = (titolo || "").replace(/\s*-\s*/g, " - ");
  const girone = t.match(/girone\s+([a-z0-9]+)/i);
  const base = t.split(/\s+-\s+/)[0].replace(/\s+/g, " ").trim();
  if (!girone) return base;
  const g = girone[1];
  const etichetta = g.length > 1 ? g.charAt(0).toUpperCase() + g.slice(1).toLowerCase() : g.toUpperCase();
  return `${base} · Girone ${etichetta}`;
}

function teamCardHtml(t, i) {
  const tema = TEMI[i % TEMI.length];
  const rank = teamRank(t.slug);
  const next = teamNextMatch(t.slug);
  const logo = teamLogo(t.slug);
  // "3a posizione" si legge meglio del solo "3a"; il totale resta piccolo
  // accanto, perche' 3a su 8 non e' come 3a su 20.
  const rankHtml = rank
    ? `<div class="rank-value">${rank.pos}<sup>a</sup> posizione</div>
       <div class="rank-total">su ${rank.tot} squadre</div>`
    : `<div class="rank-empty">—</div>`;
  // La card intera porta al calendario. Il link e' vuoto e copre la card con
  // ::after: cosi' il click vale su tutta la superficie ma resta un solo
  // elemento da tastiera, e la prossima partita puo' stare sopra di lui.
  return `<article class="team-card ${tema}" data-slug="${escapeAttr(t.slug)}" style="--i:${i}">
    <a class="card-link" href="?squadra=${escapeAttr(t.slug)}&vista=calendario" data-action="calendario" data-slug="${escapeAttr(t.slug)}">
      <span class="sr-only">Calendario di ${escapeHtml(titolaNome(t.nome))}</span>
    </a>
    <div class="team-head">
      ${logo ? `<img class="team-logo" src="${escapeAttr(logo)}" alt="" width="46" height="46" loading="lazy" />` : ""}
      <div class="team-titles">
        <h3 class="team-name">${escapeHtml(titolaNome(t.nome))}</h3>
        <p class="team-comp">${escapeHtml(titolaNome(shortComp(t.comp)))}</p>
      </div>
    </div>
    <div class="team-middle">
      <div class="rank-block">
        <div class="rank-label">Classifica</div>
        ${rankHtml}
      </div>
      <div class="v-sep" aria-hidden="true"></div>
      <div class="team-actions">
        <a class="action-item" href="?squadra=${escapeAttr(t.slug)}" data-action="classifica" data-slug="${escapeAttr(t.slug)}" aria-label="Classifica di ${escapeAttr(titolaNome(t.nome))}">
          <span class="action-box" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v4a5 5 0 0 1-10 0z"/><path d="M17 5h2.5a2.5 2.5 0 0 1 0 5H17"/><path d="M7 5H4.5a2.5 2.5 0 0 0 0 5H7"/></svg>
          </span>
          Classifica
        </a>
      </div>
    </div>
    ${nextMatchHtml(next, t.slug)}
  </article>`;
}

function renderLanding() {
  const box = $("#landing-grid");
  if (!box) return;
  const teams = ourTeams();
  if (!teams.length) {
    box.innerHTML = `<p class="empty">Nessuna squadra in calendario.</p>`;
    return;
  }
  box.innerHTML = teams.map((t, i) => teamCardHtml(t, i)).join("");

  box.querySelectorAll("[data-action]").forEach((el) =>
    el.addEventListener("click", (e) => {
      // Il link del titolo copre la card: senza questo il click farebbe il
      // giro completo e ricaricherebbe la pagina.
      e.preventDefault();
      e.stopPropagation();
      const slug = el.dataset.slug;
      // La card porta al calendario, il tasto Classifica alla classifica.
      const vista = el.dataset.action === "calendario" ? "calendario" : "classifica";
      showCalendar(slug, vista);
      syncUrl();
    })
  );

  // La prossima partita apre la scheda di quella singola partita. Il click non
  // deve arrivare alla card sotto, che invece porta al calendario.
  box.querySelectorAll("[data-match-key]").forEach((el) => {
    const apri = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const m = allMatches().find((x) => matchKey(x) === el.dataset.matchKey);
      if (m) openMatchModal(m);
    };
    el.addEventListener("click", apri);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") apri(e);
    });
  });
}

// La landing e la vista calendario sono la stessa pagina: si scambiano, cosi'
// il tasto Indietro funziona e i link restano condivisibili.
function showLanding(opts = {}) {
  mostraVistaCalendario(false, { fromUrl: true });
  $("#landing")?.removeAttribute("hidden");
  $("#calendar-view")?.setAttribute("hidden", "");
  $("#back-to-landing")?.setAttribute("hidden", "");
  document.body.classList.add("on-landing");
  if (!opts.fromUrl) syncUrl();
}

// Apre la scheda di una squadra. `vista` sceglie cosa si vede: "classifica"
// (classifica + giornata in corso) oppure "calendario" (solo le partite).
function showCalendar(slug, vista = "classifica") {
  $("#landing")?.setAttribute("hidden", "");
  $("#calendar-view")?.removeAttribute("hidden");
  $("#back-to-landing")?.removeAttribute("hidden");
  document.body.classList.remove("on-landing");
  // state.panel resta quello scelto (o quello della squadra): azzerarlo qui
  // farebbe cadere un link ?campionato= sulla prima competizione.
  // fromUrl su entrambe: un click deve lasciare UNA voce di cronologia, non due
  // (la prima senza vista, la seconda con). Si scrive l'indirizzo una volta qui.
  applyView("ours", slug || "", { fromUrl: true });
  mostraVistaCalendario(vista === "calendario", { fromUrl: true });
  syncUrl();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function init() {
  try {
    // La CDN di GitHub Pages tiene schedule.json in cache fino a 10 minuti.
    // Un parametro unico per caricamento la aggira: cosi' i risultati appena
    // salvati si vedono subito, senza aspettare la scadenza.
    const res = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
  } catch (err) {
    $("#calendar").innerHTML = `<p class="empty">Impossibile caricare i dati (${escapeHtml(err.message)}).</p>`;
    return;
  }
  state.competitions = state.data.competitions || [];

  // Configurazione delle squadre (nomi e slug per i link diretti). Se il file
  // manca o e' rotto il sito funziona lo stesso: si ricade sui nomi "astro".
  try {
    const resSq = await fetch(`${SQUADRE_URL}?v=${Date.now()}`, { cache: "no-store" });
    if (resSq.ok) {
      const cfg = await resSq.json();
      state.squadre = Array.isArray(cfg.squadre) ? cfg.squadre : [];
    }
  } catch {
    state.squadre = [];
  }

  // Elenco delle partite con l'anteprima statica. Se il file manca o e'
  // rotto si condivide il link diretto: nessun errore, solo un'anteprima
  // generica.
  try {
    const resAnt = await fetch(`${ANTEPRIME_URL}?v=${Date.now()}`, { cache: "no-store" });
    if (resAnt.ok) {
      const elenco = await resAnt.json();
      state.anteprime = new Set(Array.isArray(elenco.partite) ? elenco.partite : []);
    }
  } catch {
    state.anteprime = new Set();
  }

  // I filtri possono arrivare dall'indirizzo (?squadra=..., ?vista=...).

  renderHeader();
  renderTeamHead();
  renderStandings();
  renderChampionship();
  renderLanding();

  // Un link con ?squadra= o ?campionato= deve continuare a funzionare: apre
  // direttamente il calendario invece della landing. Solo la radice mostra
  // le card.
  $("#back-to-landing")?.addEventListener("click", () => {
    state.team = "";
    state.panel = "";
    state.round = null;
    state.calendario = false;
    // Il calendario resta filtrato dietro le card: si riporta a "tutte le
    // nostre" e si richiude la classifica, cosi' riaprendo una squadra non si
    // trova il filtro della precedente.
    showLanding();
  });

  // "Tutte le partite": passa alla vista Calendario, che nasconde classifica
  // e giornata in corso e lascia solo le partite.
  $("#all-matches")?.addEventListener("click", () => {
    mostraVistaCalendario(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // "Classifica": dalla vista Calendario si torna a classifica e giornata.
  $("#vai-classifica")?.addEventListener("click", () => {
    mostraVistaCalendario(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Pillole di filtro della vista Calendario.
  document.querySelectorAll(".pill[data-filtro]").forEach((b) =>
    b.addEventListener("click", () => {
      state.filtro = b.dataset.filtro;
      renderCalendario();
      syncUrl();
    })
  );

  // Tastiera nella vista Calendario: Invio o spazio aprono la scheda.
  $("#calendar")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const riga = e.target.closest(".fixture-row");
    if (!riga) return;
    e.preventDefault();
    openMatchModal(state.calRows[Number(riga.dataset.idx)]);
  });

  // La vista va letta prima di aprire la scheda: showCalendar la azzera.
  // Arriva dalla voce di cronologia (ricaricamento, avanti/indietro) oppure
  // dall'indirizzo (link appena aperto). La voce ha la precedenza: l'indirizzo
  // ora porta solo la squadra, quindi da solo non direbbe se si era nel
  // calendario o nella classifica.
  const salvato = window.history.state && typeof window.history.state === "object" ? window.history.state : null;
  const daUrl = salvato ? applicaVista(salvato) : applyUrlState();
  const vuoleCalendario = state.calendario;
  if (daUrl) showCalendar(state.team, vuoleCalendario ? "calendario" : "classifica");
  else showLanding({ fromUrl: true });
  // La vista richiesta dall'indirizzo si applica dopo il primo disegno: cosi'
  // la classifica e la giornata sono gia' pronte se si torna indietro.
  if (vuoleCalendario) mostraVistaCalendario(true, { fromUrl: true });
  if (daUrl) syncUrl({ replace: true });
  // Un link con ?partita= apre subito la scheda di quella partita. Si cerca
  // dopo il primo disegno: prima le partite non sarebbero ancora in memoria.
  // Un id vecchio o sbagliato non deve rompere niente: se non si trova, si
  // resta sulla pagina normale.
  if (state.partita) apriPartitaDaUrl();
  window.addEventListener("popstate", (evento) => {
    state.team = "";
    state.panel = "";
    state.calendario = false;
    // La vista sta nella voce di cronologia, non nell'indirizzo: senza
    // leggerla, "indietro" dalla classifica al calendario non cambierebbe
    // niente (l'indirizzo e' lo stesso). Se la voce non ha uno stato nostro
    // (link esterno, ricaricamento) si torna a leggere l'indirizzo.
    const salvato = evento.state && typeof evento.state === "object" ? evento.state : null;
    const conFiltri = salvato ? applicaVista(salvato) : applyUrlState();
    const vuoleCal = state.calendario;
    // Indietro fino all'URL nudo riporta alle card.
    if (conFiltri) showCalendar(state.team, vuoleCal ? "calendario" : "classifica");
    else showLanding({ fromUrl: true });
    mostraVistaCalendario(vuoleCal, { fromUrl: true });
    // "Indietro" dalla scheda aperta la richiude; "avanti" la riapre.
    if (state.partita) apriPartitaDaUrl();
    else closeModal({ fromUrl: true });
    syncUrl({ replace: true });
  });

  // Scheda dettagli: chiusura con click fuori, tasto Chiudi o Esc.
  const modal = $("#match-modal");
  modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));

  // Click (o Invio) su un logo della scheda: lo si apre grande.
  modal.addEventListener("click", (e) => {
    const logo = e.target.closest(".logo-zoom");
    if (logo) openLogo(logo.dataset.nome, logo.dataset.logo);
  });
  modal.addEventListener("keydown", (e) => {
    const logo = e.target.closest(".logo-zoom");
    if (logo && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openLogo(logo.dataset.nome, logo.dataset.logo);
    }
  });
  // Un logo che non carica non deve lasciare un riquadro vuoto.
  modal.addEventListener(
    "error",
    (e) => {
      if (e.target.classList && e.target.classList.contains("logo-zoom")) e.target.remove();
    },
    true
  );

  const lightbox = $("#logo-lightbox");
  lightbox.querySelectorAll("[data-lightbox-close]").forEach((el) =>
    el.addEventListener("click", closeLogo)
  );

  // Esc chiude prima l'immagine, poi la scheda: evita di perdere la partita.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!lightbox.hidden) closeLogo();
    else closeModal();
  });
  // Invio o spazio aprono il dettaglio, sia nella lista sia nelle giornate.
  for (const contenitore of ["#campionato"]) {
    $(contenitore).addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".round-match");
      if (!card) return;
      e.preventDefault();
      // Ogni slide ha le sue righe: si risale alla giornata che la contiene.
      const slide = card.closest(".round-slide");
      const righe = slide
        ? state.roundRows.get(Number(slide.dataset.round)) || []
        : state.panelRows;
      openMatchModal(righe[Number(card.dataset.idx)]);
    });
  }

  // Prova a leggere i dati freschi da FIPAV nel browser. Da PC si legge la
  // pagina desktop; da telefono FIPAV reindirizza (302) e il browser non puo'
  // cambiare User-Agent, quindi si ripiega sulla versione /mobile/, che ha
  // CORS aperto. Se anche questa fallisce, resta lo snapshot.
  const fontiPresenti = new Set(
    state.competitions.map((c) => (c.fonte || "").toLowerCase())
  );
  let cambiato = false;

  if (fontiPresenti.has("fipav") && state.data.live && state.data.live.base_url) {
    const cids = state.competitions
      .filter((c) => (c.fonte || "").toLowerCase() === "fipav" && c.campionato_id)
      .map((c) => ({ campionato_id: c.campionato_id, titolo: c.titolo }));
    let liveComps = [];
    try {
      liveComps = await fetchLiveFipav(state.data.live);
    } catch {
      liveComps = [];
    }
    if (!liveComps.length) {
      try {
        liveComps = await fetchLiveFipavMobile(state.data.live, cids);
      } catch (err) {
        state.liveError = err;
      }
    }
    if (liveComps.length) {
      mergeLive(liveComps);
      state.liveFonti.fipav = true;
      state.live = true;
      cambiato = true;
    } else {
      state.liveFonti.fipav = false;
    }
  }

  if (fontiPresenti.has("asi")) {
    const liveAsi = await fetchLiveAsi(state.data.asi || {});
    if (liveAsi && liveAsi.length) {
      mergeLiveAsi(liveAsi);
      state.liveFonti.asi = true;
      state.live = true;
      cambiato = true;
    } else {
      state.liveFonti.asi = false;
    }
  }

  if (cambiato || Object.keys(state.liveFonti).length) {
    renderHeader();
    renderTeamHead();
    renderStandings();
    renderChampionship();
    renderCalendario();
  }
}

init();
