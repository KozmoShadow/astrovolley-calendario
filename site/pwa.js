// Registra il service worker (sw.js) e propone di installare il sito sulla
// schermata Home.
//
// Il percorso si ricava da questo stesso file, non dalla pagina: la riga
// <script src="pwa.js"> funziona identica dalla home, da /dirigenza/ e da
// /prenota/, e lo scope resta la radice del sito.

(() => {
  const qui = document.currentScript && document.currentScript.src;
  const radice = new URL(".", qui || location.href);

  // ------------------------------------------------------------ service worker
  if ("serviceWorker" in navigator) {
    const registra = () => {
      navigator.serviceWorker
        .register(new URL("sw.js", radice), { scope: radice.pathname })
        .catch(() => {
          // Senza service worker il sito funziona lo stesso: si perde solo la
          // copia offline. Nessun avviso all'utente.
        });
    };

    if (document.readyState === "complete") registra();
    else window.addEventListener("load", registra, { once: true });
  }

  // -------------------------------------------------------- invito a installare
  // Cercare «Installa app» nel menu del browser è una cosa che pochi fanno:
  // qui l'invito arriva da solo, una volta sola, e si può chiudere.
  const CHIAVE = "astrovolley-installa-nascosto";
  const RITARDO = 2500;

  let evento = null; // beforeinstallprompt, quando il browser lo concede
  let pannello = null;

  const installata = () =>
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  const nascosto = () => {
    try {
      return localStorage.getItem(CHIAVE) === "1";
    } catch {
      return false;
    }
  };

  const dimentica = () => {
    try {
      localStorage.setItem(CHIAVE, "1");
    } catch {
      // navigazione privata: l'invito ricomparirà, pazienza
    }
    if (pannello) pannello.remove();
    pannello = null;
  };

  const suTelefono = () =>
    window.matchMedia("(pointer: coarse)").matches ||
    window.matchMedia("(max-width: 820px)").matches;

  const eIOS = () =>
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const stile = () => {
    if (document.getElementById("av-installa-stile")) return;
    const css = document.createElement("style");
    css.id = "av-installa-stile";
    css.textContent = `
      .av-installa {
        position: fixed;
        left: 50%;
        bottom: calc(16px + env(safe-area-inset-bottom, 0px));
        transform: translateX(-50%);
        z-index: 60;
        box-sizing: border-box;
        width: min(380px, calc(100vw - 24px));
        display: grid;
        grid-template-columns: 40px 1fr;
        gap: 10px 12px;
        align-items: center;
        padding: 14px 14px 12px;
        border: 1px solid rgba(217, 179, 238, .22);
        border-radius: var(--radius, 10px);
        background: var(--surface, #1f1129);
        color: var(--text, #fbf9fc);
        box-shadow: var(--shadow, 0 18px 40px rgba(0, 0, 0, .45));
        font-family: inherit;
        font-size: 15px;
        text-align: left;
        animation: av-installa-entra 260ms var(--ease-out, ease-out);
      }
      @keyframes av-installa-entra {
        from { opacity: 0; transform: translate(-50%, 12px); }
        to   { opacity: 1; transform: translate(-50%, 0); }
      }
      .av-installa-logo {
        width: 40px; height: 40px; border-radius: 50%;
      }
      .av-installa-testo strong {
        display: block; font-size: .95rem; line-height: 1.25; padding-right: 26px;
      }
      .av-installa-testo span {
        display: block; margin-top: 2px;
        font-size: .78rem; line-height: 1.35; color: var(--muted, #d6c2e4);
      }
      .av-installa-fai {
        grid-column: 1 / -1;
        padding: 11px 16px;
        border: 0; border-radius: 8px;
        background: var(--accent, #9801cc);
        color: var(--on-accent, #fbf9fc);
        font: inherit; font-weight: 600;
        cursor: pointer;
      }
      .av-installa-fai:active { filter: brightness(.92); }
      .av-installa-fai:focus-visible { outline: 2px solid var(--accent-soft, #d9b3ee); outline-offset: 2px; }
      .av-installa-chiudi {
        position: absolute; top: 2px; right: 2px;
        width: 34px; height: 34px;
        display: grid; place-items: center;
        border: 0; border-radius: 50%;
        background: transparent; color: var(--muted, #d6c2e4);
        font: inherit; font-size: 1.1rem; line-height: 1;
        cursor: pointer;
      }
      .av-installa-chiudi:focus-visible { outline: 2px solid var(--accent-soft, #d9b3ee); }
      @media (prefers-reduced-motion: reduce) {
        .av-installa { animation: none; }
      }
    `;
    document.head.appendChild(css);
  };

  const istruzioni = () =>
    eIOS()
      ? "1. Tocca Condividi in fondo a Safari. 2. Scegli «Aggiungi a Home»."
      : "Apri il menu del browser e scegli «Installa app» o «Aggiungi a Home».";

  const mostra = () => {
    if (pannello || installata() || nascosto() || !suTelefono()) return;
    stile();

    pannello = document.createElement("div");
    pannello.className = "av-installa";
    pannello.setAttribute("role", "complementary");
    pannello.setAttribute("aria-label", "Installa il calendario");

    const logo = document.createElement("img");
    logo.className = "av-installa-logo";
    logo.src = new URL("assets/logo-tondo.png", radice).href;
    logo.alt = "";
    logo.width = 40;
    logo.height = 40;

    const testo = document.createElement("div");
    testo.className = "av-installa-testo";
    const titolo = document.createElement("strong");
    titolo.textContent = "Aggiungi alla Home";
    const spiega = document.createElement("span");
    spiega.textContent = "Si apre come un'app e funziona anche senza rete.";
    testo.append(titolo, spiega);

    const fai = document.createElement("button");
    fai.className = "av-installa-fai";
    fai.type = "button";
    fai.textContent = "Installa";

    let inIstruzioni = false;
    fai.addEventListener("click", async () => {
      if (inIstruzioni) {
        dimentica();
        return;
      }
      if (evento) {
        evento.prompt();
        await evento.userChoice;
        evento = null;
        dimentica();
        return;
      }
      // Nessun invito automatico (iOS, Firefox): si spiegano i due tocchi.
      inIstruzioni = true;
      spiega.textContent = istruzioni();
      fai.textContent = "Ho capito";
    });

    const chiudi = document.createElement("button");
    chiudi.className = "av-installa-chiudi";
    chiudi.type = "button";
    chiudi.setAttribute("aria-label", "Chiudi");
    chiudi.textContent = "×";
    chiudi.addEventListener("click", dimentica);

    pannello.append(logo, testo, fai, chiudi);
    document.body.appendChild(pannello);
  };

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    evento = e;
    mostra();
  });

  window.addEventListener("appinstalled", dimentica);

  if (document.readyState === "complete") setTimeout(mostra, RITARDO);
  else window.addEventListener("load", () => setTimeout(mostra, RITARDO), { once: true });
})();
