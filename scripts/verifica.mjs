// Controlli che non richiedono browser ne' dipendenze: si lanciano con
//
//     node scripts/verifica.mjs
//
// Servono a fermare la classe di errore piu' insidiosa di questo sito: le
// chiavi delle partite. Se due implementazioni della stessa normalizzazione
// divergono, la pagina non da' errore, semplicemente smette di trovare i dati.
// E' gia' successo: le chiavi delle palestre venivano scritte senza togliere gli
// accenti e lette togliendoli, e 30 partite perdevano la palestra in silenzio.

import { impronta, chiavePartita, titolaNome, idMatch } from "../site/comune.js";
import { PALESTRE } from "../site/prenota/palestre.js";
import {
  settimanaDi, meseDellaSettimana, giorniSettimana, titoloSettimana,
  messaggioSettimana, linkWhatsApp,
} from "../site/dirigenza/settimane.js";

let falliti = 0;

function verifica(nome, esito, dettaglio = "") {
  if (esito) {
    console.log(`ok   ${nome}`);
  } else {
    falliti++;
    console.log(`FAIL ${nome}${dettaglio ? "\n     " + dettaglio : ""}`);
  }
}

// ---------------------------------------------------------------- normalizzazione

const CASI = [
  ["ASD PARCO CITTÀ", "asd parco citta"],
  ["  ASD   ASTROVOLLEY  ", "asd astrovolley"],
  ["L'IMPRONTA ANDROMEDA", "l'impronta andromeda"],
  ["Perché È Così", "perche e cosi"],
  ["Ünder 19", "under 19"],
  ["", ""],
  [null, ""],
];

const sbagliati = CASI.filter(([ingresso, atteso]) => impronta(ingresso) !== atteso);
verifica(
  "impronta() toglie accenti, spazi doppi e maiuscole",
  sbagliati.length === 0,
  sbagliati.map(([i, a]) => `${JSON.stringify(i)} -> ${JSON.stringify(impronta(i))}, atteso ${JSON.stringify(a)}`).join("\n     ")
);

// Le tre copie della regola devono restare allineate: JS (sito), Python
// (scripts/genera_palestre.py) e Apps Script (foglio/prenotazioni.gs). Qui si
// controlla che i sorgenti contengano ancora la stessa catena di operazioni.
const fs = await import("node:fs/promises");
const python = await fs.readFile(new URL("../scripts/genera_palestre.py", import.meta.url), "utf8");
const gs = await fs.readFile(new URL("../foglio/prenotazioni.gs", import.meta.url), "utf8");
verifica(
  "Python e Apps Script normalizzano gli accenti come il sito",
  /unicodedata\.normalize\("NFD"/.test(python) && /category\(c\) != "Mn"/.test(python)
    && /normalize\("NFD"\)/.test(gs) && /u0300-\\u036f/.test(gs),
  "una delle copie ha perso la rimozione degli accenti"
);

// ---------------------------------------------------------------- chiavi palestre

const irraggiungibili = Object.keys(PALESTRE).filter((k) => {
  const [data, casa, trasferta] = k.split("|");
  return !PALESTRE[chiavePartita(data, casa, trasferta)];
});
verifica(
  `ogni chiave di palestre.js e' raggiungibile da chiavePartita() (${Object.keys(PALESTRE).length} chiavi)`,
  irraggiungibili.length === 0,
  irraggiungibili.slice(0, 5).map((k) => `${k} -> cercata come ${chiavePartita(...k.split("|"))}`).join("\n     ")
);

// Una palestra non deve restare appesa a una chiave che nessuno cerca: se
// succede, il generatore e il sito non concordano.
const chiaviGrezze = Object.keys(PALESTRE).filter((k) => k !== chiavePartita(...k.split("|")));
verifica(
  "palestre.js contiene solo chiavi gia' normalizzate",
  chiaviGrezze.length === 0,
  chiaviGrezze.slice(0, 5).join(", ")
);

// ---------------------------------------------------------------- nomi a schermo

const NOMI = [
  ["ASD ASTROVOLLEY", "ASD Astrovolley"],
  ["FLAT SPORT", "Flat Sport"],
  ["MINERVA MEDICA FLYER", "Minerva Medica Flyer"],
  ["L'IMPRONTA ANDROMEDA", "L'Impronta Andromeda"],
  ["UNDER 19 FEMMNILE- ECCELLENZA 2 - GIRONE B", "Under 19 Femminile - Eccellenza 2 - Girone B"],
];
const nomiSbagliati = NOMI.filter(([ingresso, atteso]) => titolaNome(ingresso) !== atteso);
verifica(
  "titolaNome() rende leggibili i nomi scritti in maiuscolo",
  nomiSbagliati.length === 0,
  nomiSbagliati.map(([i, a]) => `${JSON.stringify(i)} -> ${JSON.stringify(titolaNome(i))}, atteso ${JSON.stringify(a)}`).join("\n     ")
);

// ---------------------------------------------------------------- settimane

// La settimana e' lunedi-domenica e non si taglia al mese: quella a cavallo
// resta una sola, altrimenti il messaggio ai refertisti si spezza in due.
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const SETTIMANE = [
  ["2027-01-09 18:00", "2027-01-04", "2027-01-10"],
  ["2027-01-04 19:00", "2027-01-04", "2027-01-10"],
  ["2027-01-10 18:00", "2027-01-04", "2027-01-10"],
  ["2026-12-30 19:30", "2026-12-28", "2027-01-03"],
  ["2027-01-02 18:00", "2026-12-28", "2027-01-03"],
  ["2027-04-02 21:30", "2027-03-29", "2027-04-04"],
];
const settimaneSbagliate = SETTIMANE.filter(([data, lunedi, domenica]) => {
  const s = settimanaDi(data);
  return !s || iso(s.inizio) !== lunedi || iso(s.fine) !== domenica;
});
verifica(
  "settimanaDi() va da lunedi a domenica senza tagliarla al mese",
  settimaneSbagliate.length === 0,
  settimaneSbagliate
    .map(([data, lunedi, domenica]) => {
      const s = settimanaDi(data);
      return s
        ? `${data}: letto ${iso(s.inizio)}-${iso(s.fine)}, atteso ${lunedi}-${domenica}`
        : `${data}: non letta`;
    })
    .join("\n     ")
);

// La settimana a cavallo sta nel mese dove si gioca di piu': cosi' una partita
// non emigra nel mese accanto e la settimana resta una sola.
const CAVALLO = [
  [[{ data: "2027-04-02 21:30" }], "2027-04"],
  [[{ data: "2026-12-30 19:30" }], "2026-12"],
  [[{ data: "2026-12-30 19:30" }, { data: "2027-01-02 18:00" }], "2026-12"],
  [
    [{ data: "2026-12-29 19:30" }, { data: "2027-01-02 18:00" }, { data: "2027-01-03 18:00" }],
    "2027-01",
  ],
];
const cavalloSbagliati = CAVALLO.filter(([partite, atteso]) => meseDellaSettimana(partite) !== atteso);
verifica(
  "la settimana a cavallo sta nel mese con piu' partite",
  cavalloSbagliati.length === 0,
  cavalloSbagliati
    .map(
      ([partite, atteso]) =>
        `${partite.map((p) => p.data).join(" + ")}: letto ${meseDellaSettimana(partite)}, atteso ${atteso}`
    )
    .join("\n     ")
);

const GIORNI = [
  ["2027-01-09 18:00", "4–10 gennaio"],
  ["2027-04-02 21:30", "29 mar – 4 apr"],
  ["2026-12-30 19:30", "28 dic 2026 – 3 gen 2027"],
];
const giorniSbagliati = GIORNI.filter(([data, atteso]) => giorniSettimana(settimanaDi(data)) !== atteso);
verifica(
  "giorniSettimana() scrive l'intervallo, anche a cavallo di mese e anno",
  giorniSbagliati.length === 0,
  giorniSbagliati
    .map(([data, atteso]) => `${data}: letto ${giorniSettimana(settimanaDi(data))}, atteso ${atteso}`)
    .join("\n     ")
);

verifica(
  "titoloSettimana() mette il numero davanti all'intervallo",
  titoloSettimana(settimanaDi("2027-01-09 18:00"), 2) === "Settimana 2 · 4–10 gennaio",
  titoloSettimana(settimanaDi("2027-01-09 18:00"), 2)
);

const PARTITE = [
  { data: "2027-01-08 19:00", casa: "ASD Astrovolley", trasferta: "Flat Sport", palestra: "Palasport Palavellero", refertisti: ["Francesco Ferro"] },
  { data: "2027-01-09 18:00", casa: "ASD Astrovolley", trasferta: "L'Impronta Andromeda", palestra: "Liceo Scientifico", refertisti: ["Francesco Ferro", "Antonio Liguoro"] },
  { data: "2027-01-10 18:00", casa: "ASD Astrovolley", trasferta: "Volley Meta", palestra: "IC Custra", refertisti: [] },
];
const messaggio = messaggioSettimana(PARTITE);

verifica(
  "messaggioSettimana() raggruppa per refertista, non per partita",
  messaggio.includes("*Francesco Ferro* · 2 partite") &&
    messaggio.includes("*Antonio Liguoro*") &&
    messaggio.indexOf("*Antonio Liguoro*") < messaggio.indexOf("*Francesco Ferro*"),
  messaggio
);

verifica(
  "messaggioSettimana() mette il @nome sotto le partite di quella persona",
  /@Antonio Liguoro\n\n\*Francesco Ferro\*/.test(messaggio),
  messaggio
);

verifica(
  "messaggioSettimana() elenca le partite scoperte a parte",
  messaggio.includes("*Da coprire*") &&
    messaggio.lastIndexOf("Volley Meta") > messaggio.indexOf("*Da coprire*"),
  messaggio
);

verifica(
  "messaggioSettimana() scrive data, ora e palestra",
  messaggio.includes("ven 08 gen · 19:00 · Palasport Palavellero") &&
    messaggio.includes("sab 09 gen · 18:00 · Liceo Scientifico"),
  messaggio
);

verifica(
  "messaggioSettimana() intitola con numero e giorni quando il numero c'e'",
  messaggioSettimana(PARTITE, { numero: 2 }).startsWith("*Settimana 2 · 4–10 gennaio*"),
  messaggioSettimana(PARTITE, { numero: 2 }).split("\n")[0]
);

verifica(
  "linkWhatsApp() codifica il testo nel parametro text",
  linkWhatsApp("ciao a tutti").startsWith("https://wa.me/?text=") &&
    linkWhatsApp("a b&c").endsWith(encodeURIComponent("a b&c")),
  linkWhatsApp("a b&c")
);

// ---------------------------------------------------------------- PWA
// Il service worker cita i file da mettere in cache uno per uno: se un nome
// cambia e la lista no, il sito resta installabile ma senza quella parte
// offline, e nessuno se ne accorge finche' non manca la rete.

const site = new URL("../site/", import.meta.url);
const leggi = (percorso) => fs.readFile(new URL(percorso, site), "utf8");
const esiste = async (percorso) => {
  try {
    await fs.access(new URL(percorso, site));
    return true;
  } catch {
    return false;
  }
};

const manifest = JSON.parse(await leggi("manifest.json"));
verifica(
  "manifest.json ha i campi che servono per installare l'app",
  ["name", "short_name", "start_url", "scope", "display", "theme_color", "icons"].every(
    (campo) => manifest[campo] !== undefined
  ),
  JSON.stringify(Object.keys(manifest))
);

const icone = manifest.icons || [];
const misure = icone.map((icona) => icona.sizes);
verifica(
  "manifest.json dichiara le icone 192, 512 e una maskable",
  misure.includes("192x192") &&
    misure.includes("512x512") &&
    icone.some((icona) => (icona.purpose || "").includes("maskable")),
  misure.join(", ")
);

const iconeMancanti = [];
for (const icona of icone) {
  if (!(await esiste(icona.src))) iconeMancanti.push(icona.src);
}
verifica(
  "le icone del manifest esistono davvero",
  iconeMancanti.length === 0,
  iconeMancanti.join(", ")
);

const sw = await leggi("sw.js");
verifica(
  "sw.js numera le cache con VERSIONE",
  /const VERSIONE = "/.test(sw) && /guscio-\$\{VERSIONE\}/.test(sw) && /dati-\$\{VERSIONE\}/.test(sw),
  "senza versione le cache vecchie non vengono mai buttate"
);

const bloccoGuscio = sw.match(/const FILE_GUSCIO = \[([\s\S]*?)\];/);
const fileGuscio = bloccoGuscio
  ? [...bloccoGuscio[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  : [];
verifica("sw.js ha la lista FILE_GUSCIO", fileGuscio.length >= 10, `${fileGuscio.length} file`);

const guscioMancanti = [];
for (const voce of fileGuscio) {
  let relativo = voce.replace(/^\.\//, "");
  if (relativo === "" || relativo.endsWith("/")) relativo += "index.html";
  if (!(await esiste(relativo))) guscioMancanti.push(voce);
}
verifica(
  "ogni file di FILE_GUSCIO esiste nel sito",
  guscioMancanti.length === 0,
  guscioMancanti.join(", ")
);

verifica(
  "la pagina offline esiste ed e' quella citata dal service worker",
  /const PAGINA_OFFLINE = "\.\/offline\.html"/.test(sw) && (await esiste("offline.html")),
  "offline.html"
);

const pagine = ["index.html", "dirigenza/index.html", "prenota/index.html"];
const senzaPwa = [];
for (const pagina of pagine) {
  const html = await leggi(pagina);
  if (!/rel="manifest"/.test(html) || !/<script src="[^"]*pwa\.js" defer><\/script>/.test(html)) {
    senzaPwa.push(pagina);
  }
}
verifica(
  "le tre pagine collegano manifest e pwa.js",
  senzaPwa.length === 0,
  senzaPwa.join(", ")
);

const pwa = await leggi("pwa.js");
verifica(
  "pwa.js registra sw.js partendo dal proprio percorso",
  /document\.currentScript/.test(pwa) && /register\(new URL\("sw\.js", radice\)/.test(pwa),
  "registrare con un percorso relativo alla pagina sbaglierebbe lo scope"
);

// -------------------------------------------------- anteprima dei link
// WhatsApp e gli altri crawler non risolvono i percorsi relativi: un og:image
// scritto come "assets/..." non mostra nessuna anteprima, e chi riceve la
// partita vede solo l'indirizzo nudo. Qui si controlla che i campi ci siano,
// che gli indirizzi siano assoluti e che l'immagine esista davvero.
const BASE_PUBBLICA = "https://kozmoshadow.github.io/astrovolley-calendario/";
const senzaAnteprima = [];
const immaginiMancanti = [];
for (const pagina of pagine) {
  const html = await leggi(pagina);
  const campo = (nome) => {
    const trovato = html.match(new RegExp(`property="og:${nome}" content="([^"]*)"`));
    return trovato ? trovato[1] : "";
  };
  const url = campo("url");
  const immagine = campo("image");
  if (
    !campo("title") ||
    !campo("description") ||
    !url.startsWith("https://") ||
    !immagine.startsWith("https://")
  ) {
    senzaAnteprima.push(pagina);
  } else if (!(await esiste(immagine.replace(BASE_PUBBLICA, "")))) {
    immaginiMancanti.push(immagine);
  }
}
verifica(
  "le tre pagine hanno i tag Open Graph, con indirizzi assoluti",
  senzaAnteprima.length === 0,
  senzaAnteprima.join(", ")
);
verifica(
  "l'immagine di anteprima dei link esiste nel sito",
  immaginiMancanti.length === 0,
  immaginiMancanti.join(", ")
);
verifica(
  "manifest.json chiede di riusare la finestra gia' aperta per i link",
  (manifest.launch_handler?.client_mode || []).includes("navigate-existing"),
  JSON.stringify(manifest.launch_handler)
);

// ------------------------------------------- anteprime delle partite
// Una pagina e un'immagine per partita servono a WhatsApp per mostrare la
// card con i loghi: i crawler non eseguono JavaScript, quindi l'immagine deve
// esistere come file. Gli id si ricalcolano qui con la stessa funzione del
// sito (idMatch) e si confrontano con le cartelle generate da
// scripts/anteprime.py: se le due implementazioni divergono, il link
// condiviso apre una pagina che rimanda a una partita inesistente, e nessuno
// se ne accorge finche' qualcuno non clicca.

const dati = JSON.parse(await leggi("data/schedule.json"));
const configSquadre = JSON.parse(await leggi("data/squadre.json"));
const elencoAnteprime = (await esiste("data/anteprime.json"))
  ? JSON.parse(await leggi("data/anteprime.json"))
  : { partite: [] };

function partitaDelClub(m, comp, squadra) {
  const nomi = (squadra.nomi || []).map(impronta);
  if (!nomi.includes(impronta(m.casa)) && !nomi.includes(impronta(m.trasferta))) return false;
  if (!squadra.campionato) return true;
  return impronta(comp.titolo || "").includes(impronta(squadra.campionato));
}

const nostre = [];
for (const comp of dati.competitions || []) {
  for (const m of comp.matches || []) {
    if ((configSquadre.squadre || []).some((s) => partitaDelClub(m, comp, s))) nostre.push([m, comp]);
  }
}

const idCalcolati = nostre.map(([m, comp]) => idMatch(m, comp));
const idDoppi = idCalcolati.filter((id, i) => idCalcolati.indexOf(id) !== i);
verifica(
  "nessuna partita ha un id doppio (il link aprirebbe quella sbagliata)",
  idDoppi.length === 0,
  idDoppi.join(", ")
);

const anteprimeMancanti = [];
const pagineRotte = [];
for (const [m, comp] of nostre) {
  const id = idMatch(m, comp);
  const html = (await esiste(`partite/${id}/index.html`)) ? await leggi(`partite/${id}/index.html`) : "";
  if (!html) {
    anteprimeMancanti.push(`${id} ${m.casa}-${m.trasferta}`);
    continue;
  }
  const campo = (nome) => {
    const trovato = html.match(new RegExp(`property="og:${nome}" content="([^"]*)"`));
    return trovato ? trovato[1] : "";
  };
  const immagine = campo("image");
  const relativa = immagine.replace(BASE_PUBBLICA, "");
  if (
    !campo("title") ||
    !immagine.startsWith("https://") ||
    !html.includes(`partita=${id}`) ||
    !(await esiste(relativa))
  ) {
    pagineRotte.push(`${id}: ${immagine || "og:image assente"}`);
  }
}
verifica(
  "ogni partita del club ha la sua pagina di anteprima",
  anteprimeMancanti.length === 0,
  `${anteprimeMancanti.length} mancanti: ${anteprimeMancanti.slice(0, 5).join(", ")}`
);
verifica(
  "le pagine di anteprima hanno tag validi e immagine presente",
  pagineRotte.length === 0,
  pagineRotte.slice(0, 5).join(", ")
);

const elencate = new Set(elencoAnteprime.partite || []);
const nonElencate = idCalcolati.filter((id) => !elencate.has(id));
const inPiu = [...elencate].filter((id) => !idCalcolati.includes(id));
verifica(
  "data/anteprime.json elenca esattamente le partite con l'anteprima",
  nonElencate.length === 0 && inPiu.length === 0,
  `assenti ${nonElencate.length}, in piu' ${inPiu.length}`
);

const app = await leggi("app.js");
verifica(
  "il link condiviso usa la pagina di anteprima quando esiste",
  /partite\/\$\{id\}\//.test(app) && /state\.anteprime\.has\(id\)/.test(app),
  "senza questo il link resta ?partita= e l'anteprima non compare"
);
// L'indirizzo deve restare corto: squadra e partita, nient'altro. Vista,
// filtro e pannello viaggiano nello stato della voce di cronologia. Se
// qualcuno li rimette nell'indirizzo il sito continua a funzionare, ma il
// link torna lungo: e' una regressione che nessun altro controllo vede.
verifica(
  "l'indirizzo porta solo squadra e partita",
  !/params\.set\("(vista|campionato|filtro)"/.test(app) &&
    /window\.history\.state/.test(app),
  "vista e campionato devono stare in history.state, non nella query"
);

// --------------------------------------------------------- statistiche
// GoatCounter: senza cookie, senza IP salvati, quindi senza banner. Sta nelle
// tre pagine vere e non nelle pagine di anteprima, che scarica anche il
// crawler di WhatsApp (conterebbe bot). Due errori sono facili da fare e
// invisibili: dimenticarlo su una pagina, o rimetterlo dove non va.
const PAGINE_CONTATE = ["index.html", "dirigenza/index.html", "prenota/index.html"];
const senzaContatore = [];
for (const pagina of PAGINE_CONTATE) {
  const html = await leggi(pagina);
  if (!html.includes("data-goatcounter=\"https://kozmoshadow.goatcounter.com/count\"")) {
    senzaContatore.push(pagina);
  }
}
verifica(
  "le tre pagine hanno il contatore delle visite",
  senzaContatore.length === 0,
  senzaContatore.join(", ")
);

const anteprimeContate = [];
for (const [m, comp] of nostre) {
  const id = idMatch(m, comp);
  if (!(await esiste(`partite/${id}/index.html`))) continue;
  const html = await leggi(`partite/${id}/index.html`);
  if (html.includes("goatcounter")) anteprimeContate.push(id);
}
verifica(
  "le pagine di anteprima non hanno il contatore (niente bot nei numeri)",
  anteprimeContate.length === 0,
  anteprimeContate.slice(0, 5).join(", ")
);

console.log(falliti ? `\n${falliti} controlli falliti` : "\ntutti i controlli superati");
process.exit(falliti ? 1 : 0);
