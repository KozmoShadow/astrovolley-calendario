// Settimane lunedi-domenica e testo da mandare su WhatsApp per chiedere ai
// refertisti la conferma.
//
// La settimana e' quella vera del calendario: lunedi-domenica, senza tagliarla
// al mese. Sta nel mese in cui cade la maggior parte delle sue partite, e li' si
// mostra per intero, anche quando sconfina in quello dopo. Cosi' una settimana a
// cavallo resta una settimana sola: un blocco, un messaggio. Tagliarla al mese
// produrrebbe due blocchi e due messaggi per la stessa settimana, che e'
// esattamente quello che non serve a chi scrive ai refertisti la domenica sera.
// E scegliendo il mese dalle partite, una partita non cambia mai mese: il 2
// gennaio resta in dicembre solo se li' si gioca di piu', altrimenti sta dove
// sta.
//
// Il testo e' raggruppato per persona, non per partita: chi deve confermare
// guarda le sue, non tutte. In fondo finiscono quelle senza refertista, che sono
// la parte da coprire.

import { parseDate, fmtShortDay, fmtTime, titolaNome, impronta, MESI } from "../comune.js";

// Giorno della settimana con lunedi = 0, come lo si conta parlando.
const lunedi = (d) => (d.getDay() + 6) % 7;

const meseBreve = (m) => MESI[m].slice(0, 3);

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Settimana di una data: lunedi' e domenica, senza tagli al mese. */
export function settimanaDi(data) {
  const d = parseDate(data);
  if (!d) return null;
  const inizio = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  inizio.setDate(inizio.getDate() - lunedi(d));
  const fine = new Date(inizio);
  fine.setDate(fine.getDate() + 6);
  return { inizio, fine };
}

/** Chiave stabile (il lunedi'), per raggruppare senza confrontare oggetti. */
export const chiaveSettimana = (s) => (s ? iso(s.inizio) : "");

/**
 * Mese a cui appartiene la settimana: quello in cui cade la maggior parte delle
 * sue partite, a parita' quello della prima. Prendendo il mese dalle partite e
 * non dal calendario, una partita resta nel mese in cui la si cerca.
 */
export function meseDellaSettimana(partite) {
  const conteggi = new Map();
  for (const p of partite || []) {
    const k = String(p.data || "").slice(0, 7);
    if (k) conteggi.set(k, (conteggi.get(k) || 0) + 1);
  }
  let mese = (partite && partite.length ? String(partite[0].data).slice(0, 7) : "");
  let massimo = 0;
  for (const [k, n] of conteggi) {
    if (n > massimo) {
      massimo = n;
      mese = k;
    }
  }
  return mese;
}

/**
 * "8–14 dicembre", oppure "28 dic – 3 gen" quando la settimana scavalca il mese.
 * L'anno compare solo se cambia davvero.
 */
export function giorniSettimana(s) {
  const a = s.inizio;
  const b = s.fine;
  if (a.getFullYear() !== b.getFullYear()) {
    return `${a.getDate()} ${meseBreve(a.getMonth())} ${a.getFullYear()} – ${b.getDate()} ${meseBreve(b.getMonth())} ${b.getFullYear()}`;
  }
  if (a.getMonth() !== b.getMonth()) {
    return `${a.getDate()} ${meseBreve(a.getMonth())} – ${b.getDate()} ${meseBreve(b.getMonth())}`;
  }
  return `${a.getDate()}–${b.getDate()} ${MESI[a.getMonth()]}`;
}

/** "Settimana 2 · 8–14 dicembre" */
export const titoloSettimana = (s, numero) => `Settimana ${numero} · ${giorniSettimana(s)}`;

/** "mer 3 dic · 19:30 · Palasport Palavellero" */
function rigaQuando(partita) {
  const d = parseDate(partita.data);
  const quando = d ? `${fmtShortDay(d)} · ${fmtTime(d)}` : String(partita.data || "");
  const luogo = partita.palestra ? ` · ${titolaNome(partita.palestra)}` : "";
  return quando + luogo;
}

const rigaSquadre = (partita) =>
  `${titolaNome(partita.casa)} – ${titolaNome(partita.trasferta)}`;

/**
 * Testo del messaggio: una sezione per refertista, con le sue partite, il suo
 * @nome sotto, e in fondo quelle ancora scoperte.
 *
 * `opzioni.numero` e' il numero della settimana dentro il mese: se manca,
 * l'intestazione e' il solo intervallo di giorni.
 */
export function messaggioSettimana(partite, opzioni = {}) {
  const elenco = (partite || []).filter((p) => p && p.data);
  const settimana = opzioni.settimana || (elenco.length ? settimanaDi(elenco[0].data) : null);

  const perNome = new Map();
  const scoperte = [];
  for (const p of elenco) {
    const nomi = (p.refertisti || []).filter(Boolean);
    if (!nomi.length) {
      scoperte.push(p);
      continue;
    }
    for (const nome of nomi) {
      const k = impronta(nome);
      if (!perNome.has(k)) perNome.set(k, { nome: titolaNome(nome), partite: [] });
      perNome.get(k).partite.push(p);
    }
  }

  const righe = [];
  if (settimana) {
    const titolo = opzioni.numero
      ? titoloSettimana(settimana, opzioni.numero)
      : giorniSettimana(settimana);
    righe.push(`*${titolo}*`, "");
  }

  const persone = [...perNome.values()].sort((a, b) => a.nome.localeCompare(b.nome, "it"));

  for (const persona of persone) {
    const n = persona.partite.length;
    righe.push(`*${persona.nome}*${n > 1 ? ` · ${n} partite` : ""}`);
    persona.partite.forEach((p, i) => {
      righe.push(`${i + 1}. ${rigaQuando(p)}`);
      righe.push(`   ${rigaSquadre(p)}`);
    });
    righe.push(`@${persona.nome}`, "");
  }

  if (scoperte.length) {
    righe.push(`*Da coprire*`);
    for (const p of scoperte) {
      righe.push(`• ${rigaQuando(p)}`);
      righe.push(`   ${rigaSquadre(p)}`);
    }
    righe.push("");
  }

  return righe.join("\n").trim();
}

/**
 * Link che apre WhatsApp con il testo gia' dentro.
 *
 * wa.me funziona sia da telefono (app) sia da computer (WhatsApp Web): il
 * messaggio arriva scritto e basta scegliere il gruppo.
 */
export function linkWhatsApp(testo) {
  return `https://wa.me/?text=${encodeURIComponent(testo)}`;
}
