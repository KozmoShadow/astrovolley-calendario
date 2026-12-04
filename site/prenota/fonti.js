// A quale partita del calendario corrisponde una riga del foglio dei turni.
//
// Serve a tre cose: la data da mostrare (il foglio non si aggiorna quando una
// gara viene rinviata), la palestra e il badge FIPAV/ASI. Il foglio dei turni
// non porta niente di tutto questo: ha solo data, squadre e nomi, e lo si
// ricava incrociandolo con il calendario ufficiale (data/schedule.json piu'
// data/partite-altra-societa.json).
//
// L'incrocio segue quattro livelli, dal piu' certo al meno:
//
//   1. data + ora + casa + trasferta;
//   2. data + ora + casa (trasferta scritta in altro modo), se la coppia e'
//      unica;
//   3. giorno + casa + trasferta (ora diversa), se la chiave e' unica;
//   4. casa + trasferta, scegliendo la partita piu' vicina entro
//      FINESTRA_GIORNI.
//
// Il terzo serve davvero: il foglio a volte riporta un orario diverso da quello
// federale. Il quarto serve al rinvio: il foglio e' una fotografia, il
// calendario no, e una gara spostata di qualche giorno resta nel foglio con la
// data vecchia.
//
// Quando le candidate sono due (le nostre due squadre contro lo stesso
// avversario lo stesso giorno) vince la piu' vicina all'orario del foglio, che
// e' quella che il foglio stava descrivendo. Solo con due candidate a pari
// distanza si risponde "dubbia": li' non c'e' modo di scegliere.

import { impronta } from "../comune.js";

const SCHEDULE_URL = "../data/schedule.json";
const ALTRA_URL = "../data/partite-altra-societa.json";

// Le partite dell'altra societa' sono campionati FIPAV a tutti gli effetti
// (arrivano dall'importer federale, con il loro SId): il badge dice FIPAV, come
// gia' fa l'area dirigenza.

// Una partita rinviata di poco resta nella stessa coppia casa/trasferta: e' il
// solo modo per ritrovarla senza sapere la data nuova. Oltre questa finestra
// non si cerca piu': a quel punto il turno va rifatto a mano.
const FINESTRA_GIORNI = 28;
const GIORNO_MS = 24 * 60 * 60 * 1000;

const soloGiorno = (data) => impronta(String(data || "").split(" ")[0]);

const chiaveEsatta = (data, casa, trasferta) =>
  `${impronta(data)}|${impronta(casa)}|${impronta(trasferta)}`;

const chiaveDataCasa = (data, casa) => `${impronta(data)}|${impronta(casa)}`;

const chiaveGiorno = (data, casa, trasferta) =>
  `${soloGiorno(data)}|${impronta(casa)}|${impronta(trasferta)}`;

const chiaveSquadre = (casa, trasferta) => `${impronta(casa)}|${impronta(trasferta)}`;

function msData(data) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(data || ""));
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}

const distanzaGiorni = (a, b) => Math.abs(msData(a) - msData(b)) / GIORNO_MS;

/**
 * La piu' vicina alla data del foglio, ma solo se non c'e' un pari merito.
 *
 * Due gare lo stesso giorno contro lo stesso avversario (le nostre due squadre)
 * hanno orari diversi: la piu' vicina all'orario del foglio e' quella che il
 * foglio stava descrivendo. Con due candidate a pari distanza non si sceglie.
 */
function piuVicina(lista, data) {
  const ordinate = lista
    .map((v) => ({ v, d: Math.abs(msData(v.data) - msData(data)) }))
    .sort((a, b) => a.d - b.d);
  if (ordinate.length > 1 && ordinate[0].d === ordinate[1].d) return null;
  return ordinate[0].v;
}

/**
 * Costruisce l'indice del calendario.
 *
 * `schedule` e' l'oggetto di schedule.json, `altra` quello di
 * partite-altra-societa.json. Restituisce una funzione che, dati data e
 * squadre di una riga del foglio, dice a quale partita ufficiale corrisponde.
 *
 * La risposta e' `{ stato, data, casa, trasferta, annullata, fonte, campionato }`,
 * con `stato` uguale a:
 *   - "esatta":  la riga del foglio combacia (o combacia la coppia data/casa);
 *   - "spostata": la partita e' quella, ma giorno o ora sono cambiati;
 *   - "dubbia":   due partite a pari distanza, non si puo' scegliere;
 *   - "nonCasa":  il calendario ha le stesse squadre ma a parti invertite, quindi
 *                 e' una trasferta e non un turno da refertista.
 * `null` quando la riga non corrisponde a nessuna partita del calendario.
 *
 * `annullata` e' la partita annullata (`stato: "cancelled"` nel calendario).
 */
export function creaIndiceFonti(schedule, altra) {
  const esatte = new Map();
  const perDataCasa = new Map();
  const perGiorno = new Map();
  const perSquadre = new Map();
  const perSquadreInvertite = new Map();

  const accumula = (mappa, chiave, voce) => {
    const lista = mappa.get(chiave);
    if (lista) lista.push(voce);
    else mappa.set(chiave, [voce]);
  };

  const aggiungi = (m, fonte, competizione) => {
    if (!m || !m.data) return;
    const voce = {
      data: m.data,
      casa: m.casa,
      trasferta: m.trasferta,
      annullata: m.stato === "cancelled",
      fonte,
      campionato: m.campionato || (competizione && competizione.titolo) || "",
    };
    // La prima vince: schedule.json viene prima dell'altra societa', e i
    // doppioni fra i due file non devono sovrascriversi a vicenda.
    const ke = chiaveEsatta(m.data, m.casa, m.trasferta);
    if (!esatte.has(ke)) esatte.set(ke, voce);
    accumula(perDataCasa, chiaveDataCasa(m.data, m.casa), voce);
    accumula(perGiorno, chiaveGiorno(m.data, m.casa, m.trasferta), voce);
    accumula(perSquadre, chiaveSquadre(m.casa, m.trasferta), voce);
    accumula(perSquadreInvertite, chiaveSquadre(m.trasferta, m.casa), voce);
  };

  for (const c of (schedule && schedule.competitions) || []) {
    const fonte = impronta(c.fonte) || impronta(c.id) || "";
    for (const m of c.matches || []) aggiungi(m, fonte, c);
  }

  for (const m of (altra && altra.partite) || []) aggiungi(m, "altra", null);

  // Una corrispondenza vale solo se e' l'unica: con due candidate non si puo'
  // dire quale sia, e un dato a caso e' peggio di nessun dato.
  const unica = (lista) => (lista && lista.length === 1 ? lista[0] : null);

  return (data, casa, trasferta) => {
    if (!data) return null;

    const esatta = esatte.get(chiaveEsatta(data, casa, trasferta));
    if (esatta) return { ...esatta, stato: "esatta" };

    const stessaData = unica(perDataCasa.get(chiaveDataCasa(data, casa)));
    if (stessaData) return { ...stessaData, stato: "esatta" };

    const stessoGiorno = unica(perGiorno.get(chiaveGiorno(data, casa, trasferta)));
    if (stessoGiorno) return { ...stessoGiorno, stato: "spostata" };

    const candidate = (perSquadre.get(chiaveSquadre(casa, trasferta)) || []).filter(
      (v) => distanzaGiorni(v.data, data) <= FINESTRA_GIORNI
    );
    if (candidate.length) {
      const scelta = piuVicina(candidate, data);
      if (scelta) return { ...scelta, stato: "spostata" };
      return {
        stato: "dubbia",
        data: "",
        casa: "",
        trasferta: "",
        annullata: false,
        fonte: "",
        campionato: "",
        alternative: candidate.map((v) => v.data).sort(),
      };
    }

    // Il foglio la mette in casa, il calendario no: e' una trasferta, e in
    // trasferta il referto non lo curiamo. Non e' un turno da mostrare.
    const invertite = (perSquadreInvertite.get(chiaveSquadre(casa, trasferta)) || []).filter(
      (v) => distanzaGiorni(v.data, data) <= FINESTRA_GIORNI
    );
    if (invertite.length) {
      return {
        stato: "nonCasa",
        data: "",
        casa: "",
        trasferta: "",
        annullata: false,
        fonte: "",
        campionato: "",
      };
    }
    return null;
  };
}

/**
 * Carica i due file e restituisce la funzione di ricerca.
 *
 * Non solleva mai: se i file mancano o sono rotti la pagina deve continuare a
 * funzionare senza badge. Il chiamante riceve una funzione che risponde sempre
 * null.
 */
export async function caricaFonti() {
  const leggi = (url) =>
    fetch(`${url}?v=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

  const [schedule, altra] = await Promise.all([leggi(SCHEDULE_URL), leggi(ALTRA_URL)]);
  if (!schedule && !altra) return () => null;
  return creaIndiceFonti(schedule, altra);
}

/** Etichetta da mostrare nel badge, o "" se la fonte non si conosce. */
export function etichettaFonte(voce) {
  const c = classeFonte(voce);
  return c === "fipav" ? "FIPAV" : c === "asi" ? "ASI" : c === "manuale" ? "Manuale" : "";
}

/** Classe CSS del badge, coerente con i colori usati altrove nel sito. */
export function classeFonte(voce) {
  const f = impronta(voce && voce.fonte);
  if (!f) return "";
  // Gli id dei campionati FIPAV sono "fipav-12345": senza il campo `fonte`
  // restano comunque riconoscibili.
  if (f.startsWith("fipav") || f === "altra") return "fipav";
  if (f.startsWith("asi")) return "asi";
  return "manuale";
}
