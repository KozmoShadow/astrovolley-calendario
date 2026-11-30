// Da quale ente arriva una partita prenotabile: FIPAV, ASI, o il referto di
// un'altra societa'.
//
// Il foglio dei turni non porta la fonte: ha solo data, squadre e nomi. La si
// ricava incrociando le sue righe con il calendario ufficiale
// (data/schedule.json piu' data/partite-altra-societa.json).
//
// L'incrocio segue gli stessi tre livelli di riallineaTurni() in dirigenza.js,
// dal piu' certo al meno:
//
//   1. data + ora + casa + trasferta;
//   2. data + ora + casa (trasferta scritta in altro modo), se la coppia e'
//      unica;
//   3. giorno + casa + trasferta (ora diversa), se la chiave e' unica.
//
// Il terzo serve davvero: il foglio a volte riporta un orario diverso da quello
// federale. Il ripiego e' sicuro perche' una squadra non gioca due volte lo
// stesso giorno contro lo stesso avversario.
//
// Quando nessun livello aggancia, la fonte resta vuota e la scheda non mostra
// il badge. Meglio nessun badge che un badge sbagliato.

import { impronta } from "../comune.js";

const SCHEDULE_URL = "../data/schedule.json";
const ALTRA_URL = "../data/partite-altra-societa.json";

// Le partite dell'altra societa' sono campionati FIPAV a tutti gli effetti
// (arrivano dall'importer federale, con il loro SId): il badge dice FIPAV, come
// gia' fa l'area dirigenza.

const soloGiorno = (data) => impronta(String(data || "").split(" ")[0]);

const chiaveEsatta = (data, casa, trasferta) =>
  `${impronta(data)}|${impronta(casa)}|${impronta(trasferta)}`;

const chiaveDataCasa = (data, casa) => `${impronta(data)}|${impronta(casa)}`;

const chiaveGiorno = (data, casa, trasferta) =>
  `${soloGiorno(data)}|${impronta(casa)}|${impronta(trasferta)}`;

/**
 * Costruisce l'indice delle fonti.
 *
 * `schedule` e' l'oggetto di schedule.json, `altra` quello di
 * partite-altra-societa.json. Restituisce una funzione che, dati data e
 * squadre di una riga del foglio, dice la fonte.
 */
export function creaIndiceFonti(schedule, altra) {
  const esatte = new Map();
  const perDataCasa = new Map();
  const perGiorno = new Map();

  const accumula = (mappa, chiave, voce) => {
    const lista = mappa.get(chiave);
    if (lista) lista.push(voce);
    else mappa.set(chiave, [voce]);
  };

  const aggiungi = (m, fonte, competizione) => {
    if (!m || !m.data) return;
    const voce = { fonte, campionato: m.campionato || (competizione && competizione.titolo) || "" };
    // La prima vince: schedule.json viene prima dell'altra societa', e i
    // doppioni fra i due file non devono sovrascriversi a vicenda.
    const ke = chiaveEsatta(m.data, m.casa, m.trasferta);
    if (!esatte.has(ke)) esatte.set(ke, voce);
    accumula(perDataCasa, chiaveDataCasa(m.data, m.casa), voce);
    accumula(perGiorno, chiaveGiorno(m.data, m.casa, m.trasferta), voce);
  };

  for (const c of (schedule && schedule.competitions) || []) {
    const fonte = impronta(c.fonte) || impronta(c.id) || "";
    for (const m of c.matches || []) aggiungi(m, fonte, c);
  }

  for (const m of (altra && altra.partite) || []) aggiungi(m, "altra", null);

  // Una corrispondenza vale solo se e' l'unica: con due candidate non si puo'
  // dire quale sia, e un badge a caso e' peggio di nessun badge.
  const unica = (lista) => (lista && lista.length === 1 ? lista[0] : null);

  return (data, casa, trasferta) => {
    if (!data) return null;
    return (
      esatte.get(chiaveEsatta(data, casa, trasferta)) ||
      unica(perDataCasa.get(chiaveDataCasa(data, casa))) ||
      unica(perGiorno.get(chiaveGiorno(data, casa, trasferta))) ||
      null
    );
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
