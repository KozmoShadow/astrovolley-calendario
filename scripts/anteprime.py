"""Genera l'anteprima condivisibile di ogni partita: una pagina e un'immagine.

Quando si condivide una partita, il link deve mostrare su WhatsApp i due loghi,
la data e l'ora. I crawler dei social non eseguono JavaScript e leggono solo
l'HTML che trovano a quell'indirizzo: su un hosting statico l'unico modo e'
avere un file per partita. Qui si generano

    site/partite/<id>/index.html        i tag og: della partita + rimando al sito
    site/partite/<id>/anteprima-<h>.jpg la card 1200x630
    site/data/anteprime.json            l'elenco degli id che hanno l'anteprima

L'id e' lo stesso che calcola matchId() in site/app.js: se i due calcoli
divergono, il link condiviso apre una pagina che rimanda a una partita
inesistente. Il controllo sta in scripts/verifica.mjs.

    python3 scripts/anteprime.py
"""
import datetime
import hashlib
import html
import json
import re
import unicodedata
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

RADICE = Path(__file__).resolve().parent.parent
SITE = RADICE / "site"
FONTI = RADICE / "scripts" / "fonti"
USCITA = SITE / "partite"
ELENCO = SITE / "data" / "anteprime.json"

# Indirizzo pubblico del sito: deve essere assoluto, i crawler non risolvono i
# percorsi relativi. Se cambia il dominio, va cambiato qui, nei tag og: delle
# tre pagine e in BASE_PUBBLICA dentro scripts/verifica.mjs.
BASE_PUBBLICA = "https://kozmoshadow.github.io/astrovolley-calendario/"

# Cambiare questo numero quando cambia la grafica della card: le immagini
# prendono un nome nuovo e vengono rigenerate tutte.
VERSIONE_IMMAGINE = "1"

LARG, ALTEZZA = 1200, 630
SFONDO = (24, 12, 34)
TESTO = (251, 249, 252)
TESTO_MUTO = (214, 194, 228)
VIOLA = (176, 102, 218)
VIOLA_SPENTO = (150, 120, 170)
FILO = (58, 58, 68)

GIORNI = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"]
MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"]


# ------------------------------------------------------------------ nomi

def impronta(valore) -> str:
    """Forma canonica di un nome: minuscolo, senza accenti, spazi compattati.

    Deve restare identica a impronta() in site/comune.js e in
    scripts/genera_palestre.py: serve a riconoscere le nostre squadre dentro i
    calendari, dove lo stesso nome compare scritto in modi diversi.
    """
    s = unicodedata.normalize("NFD", str(valore or "").lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return " ".join(s.split())


ACRONIMI = {"ASD", "SSD", "AS", "US", "GS", "PD", "IC", "APD", "SMS", "A", "B", "C", "D"}
MINUSCOLE = {
    "di", "del", "della", "dei", "degli", "delle", "da", "dal", "in", "con", "su",
    "per", "e", "ed", "il", "lo", "la", "i", "gli", "le", "un", "una", "al",
    "alla", "dello", "dell",
}


def titola_nome(valore) -> str:
    """Porta un nome scritto in maiuscolo alla forma leggibile a schermo.

    Riduzione di titolaNome() in site/comune.js: acronimi maiuscoli,
    preposizioni minuscole, prima lettera maiuscola anche dopo apostrofo.
    """
    testo = str(valore or "").strip()
    if not testo:
        return ""
    fuori = []
    for i, pezzo in enumerate(testo.split(" ")):
        puro = pezzo.strip("().,\"'’")
        if puro and puro.upper() in ACRONIMI:
            fuori.append(pezzo.upper())
        elif i and puro.lower() in MINUSCOLE:
            fuori.append(pezzo.lower())
        elif "'" in pezzo:
            fuori.append(_maiuscola_dopo_apostrofo(pezzo))
        else:
            fuori.append(pezzo.lower().capitalize())
    testo = " ".join(fuori)
    # Stessi refusi corretti da correggiRefusi() in site/comune.js: il trattino
    # attaccato alla parola prima e il "Femmnile" dei nomi federali.
    testo = re.sub(r"\s*-\s*", " - ", testo)
    return testo.replace("Femmnile", "Femminile").replace("femmnile", "femminile")


def _maiuscola_dopo_apostrofo(pezzo: str) -> str:
    testa, _, coda = pezzo.partition("'")
    coda = coda.lower()
    return testa.lower().capitalize() + "'" + (coda[:1].upper() + coda[1:] if coda else "")


# ------------------------------------------------------------- partite

def chiave_partita(partita, competizione) -> str:
    """Stessa chiave di matchKey() in site/app.js."""
    return "|".join([
        str(partita.get("data") or ""),
        str(partita.get("casa") or ""),
        str(partita.get("trasferta") or ""),
        str(competizione.get("id") or partita.get("campionato") or ""),
    ])


def id_partita(partita, competizione) -> str:
    """FNV-1a a 32 bit in base36, come matchId() in site/app.js."""
    h = 0x811C9DC5
    for byte in chiave_partita(partita, competizione).encode("utf-8"):
        h ^= byte
        h = (h * 0x01000193) & 0xFFFFFFFF
    cifre, n = "", h
    while True:
        cifre = "0123456789abcdefghijklmnopqrstuvwxyz"[n % 36] + cifre
        n //= 36
        if not n:
            return cifre


def appartiene(partita, competizione, squadra) -> bool:
    """Stessa regola di matchBelongsToTeam() in site/app.js."""
    nomi = [impronta(n) for n in squadra.get("nomi") or []]
    if impronta(partita.get("casa")) not in nomi and impronta(partita.get("trasferta")) not in nomi:
        return False
    campionato = squadra.get("campionato")
    if not campionato:
        return True
    return impronta(campionato) in impronta(competizione.get("titolo") or "")


def partite_del_club(dati, squadre):
    """Le partite che riguardano una delle nostre squadre.

    Restituisce anche la competizione e lo slug della squadra: la pagina di
    anteprima rimanda al calendario di quella squadra, cosi' chi apre il link
    trova la partita nel suo contesto invece che sulla pagina iniziale.
    """
    for competizione in dati.get("competitions") or []:
        for partita in competizione.get("matches") or []:
            for squadra in squadre:
                if appartiene(partita, competizione, squadra):
                    yield partita, competizione, squadra.get("slug") or ""
                    break


# ------------------------------------------------------------ immagine

def _font(nome: str, dimensione: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTI / f"{nome}.ttf"), dimensione)


def _sfondo() -> Image.Image:
    base = Image.new("RGB", (LARG, ALTEZZA), SFONDO)
    velo = Image.new("RGB", (LARG, ALTEZZA), SFONDO)
    disegno = ImageDraw.Draw(velo)
    disegno.ellipse((-320, -260, 560, 520), fill=(88, 12, 120))
    disegno.ellipse((820, 380, 1420, 980), fill=(58, 18, 78))
    return Image.blend(base, velo.filter(ImageFilter.GaussianBlur(120)), 0.85)


def _accorcia(disegno, testo, font, larghezza):
    if disegno.textlength(testo, font=font) <= larghezza:
        return testo
    while testo and disegno.textlength(testo + "…", font=font) > larghezza:
        testo = testo[:-1]
    return testo.rstrip() + "…"


def _centrato(disegno, testo, y, font, colore):
    larghezza = disegno.textlength(testo, font=font)
    disegno.text(((LARG - larghezza) / 2, y), testo, font=font, fill=colore)


def _logo(percorso: Path, lato: int) -> Image.Image:
    """Logo dentro un cerchio bianco, come nelle card del sito."""
    tela = Image.new("RGBA", (lato, lato), (0, 0, 0, 0))
    maschera = Image.new("L", (lato * 4, lato * 4), 0)
    ImageDraw.Draw(maschera).ellipse((0, 0, lato * 4 - 1, lato * 4 - 1), fill=255)
    maschera = maschera.resize((lato, lato), Image.LANCZOS)

    if percorso and percorso.exists():
        dentro = Image.open(percorso).convert("RGBA")
        # Molti loghi hanno un bordo bianco generoso: senza ritaglio il marchio
        # resta minuscolo al centro del cerchio.
        bianco = Image.new("RGBA", dentro.size, (255, 255, 255, 255))
        utile = ImageChops.difference(dentro, bianco).convert("L")
        riquadro = utile.point(lambda v: 255 if v > 12 else 0).getbbox()
        if riquadro:
            dentro = dentro.crop(riquadro)
        dentro.thumbnail((int(lato * 0.72), int(lato * 0.72)), Image.LANCZOS)
        base = Image.new("RGBA", (lato, lato), (255, 255, 255, 255))
        base.paste(dentro, ((lato - dentro.width) // 2, (lato - dentro.height) // 2), dentro)
    else:
        # Senza logo resta il cerchio bianco vuoto, come nelle card del sito.
        base = Image.new("RGBA", (lato, lato), (255, 255, 255, 255))

    tela.paste(base, (0, 0), maschera)
    return tela


def _data(partita) -> datetime.datetime | None:
    try:
        return datetime.datetime.strptime(partita.get("data") or "", "%Y-%m-%d %H:%M")
    except ValueError:
        return None


def comporre(partita, competizione, uscita: Path) -> None:
    img = _sfondo()
    disegno = ImageDraw.Draw(img)
    quando = _data(partita)

    _centrato(disegno, _accorcia(disegno, titola_nome(competizione.get("titolo")),
                                 _font("inter-600", 24), 1040),
              46, _font("inter-600", 24), TESTO_MUTO)

    lato, cima = 190, 168
    for centro_x, campo in ((250, "logo_casa"), (950, "logo_trasferta")):
        percorso = SITE / (partita.get(campo) or "")
        tondo = _logo(percorso, lato)
        img.paste(tondo, (centro_x - lato // 2, cima), tondo)

        font = _font("jakarta-700", 30)
        righe, riga = [], ""
        for parola in titola_nome(partita.get("casa" if campo == "logo_casa" else "trasferta")).split():
            prova = (riga + " " + parola).strip()
            if disegno.textlength(prova, font=font) <= 320:
                riga = prova
            else:
                righe.append(riga)
                riga = parola
        if riga:
            righe.append(riga)
        for i, testo in enumerate(righe[:2]):
            testo = _accorcia(disegno, testo, font, 320)
            larghezza = disegno.textlength(testo, font=font)
            disegno.text((centro_x - larghezza / 2, cima + lato + 22 + i * 38), testo, font=font, fill=TESTO)

    risultato = str(partita.get("risultato") or "").strip()
    if quando:
        giorno = f"{GIORNI[quando.weekday()]} {quando.day} {MESI[quando.month - 1]}"
        # Con il risultato il numero grande e' il punteggio: l'ora si sposta
        # accanto alla data, altrimenti andrebbe persa.
        _centrato(disegno, f"{giorno} · {quando:%H:%M}" if risultato else giorno,
                  250, _font("inter-500", 28), VIOLA)

    if risultato:
        _centrato(disegno, risultato.replace("-", "–"), 292, _font("jakarta-800", 84), TESTO)
    elif quando:
        _centrato(disegno, quando.strftime("%H:%M"), 292, _font("jakarta-800", 84), TESTO)

    font_palestra = _font("inter-400", 23)
    _centrato(disegno, _accorcia(disegno, titola_nome(partita.get("palestra")), font_palestra, 400),
              400, font_palestra, TESTO_MUTO)

    disegno.line((90, 560, LARG - 90, 560), fill=FILO, width=2)
    _centrato(disegno, "ASD ASTROVOLLEY  ·  calendario delle partite", 578,
              _font("inter-500", 22), VIOLA_SPENTO)

    uscita.parent.mkdir(parents=True, exist_ok=True)
    img.save(uscita, quality=88, optimize=True)


# ---------------------------------------------------------------- pagina

def descrizione(partita, competizione) -> str:
    quando = _data(partita)
    pezzi = [
        f"{GIORNI[quando.weekday()]} {quando.day} {MESI[quando.month - 1]} · {quando:%H:%M}" if quando else "",
        titola_nome(partita.get("palestra")),
        titola_nome(competizione.get("titolo")),
    ]
    return " · ".join(p for p in pezzi if p)


def pagina(partita, competizione, id_p, nome_immagine, slug) -> str:
    casa = titola_nome(partita.get("casa"))
    trasferta = titola_nome(partita.get("trasferta"))
    titolo = f"{casa} – {trasferta}"
    indirizzo = f"{BASE_PUBBLICA}partite/{id_p}/"
    # La squadra resta nell'indirizzo: chi apre la partita la vede dentro il
    # suo calendario, non sulla pagina iniziale.
    ritorno = f"../../?squadra={slug}&partita={id_p}" if slug else f"../../?partita={id_p}"
    return f"""<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(titolo)} — ASD Astrovolley</title>
  <meta name="description" content="{html.escape(descrizione(partita, competizione))}" />
  <!-- Questa pagina serve all'anteprima del link: i crawler di WhatsApp e dei
       social non eseguono JavaScript e leggono solo i tag qui sotto. Chi la
       apre viene portato subito alla scheda partita dentro il sito.
       Generata da scripts/anteprime.py: non si modifica a mano. -->
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="ASD Astrovolley" />
  <meta property="og:locale" content="it_IT" />
  <meta property="og:title" content="{html.escape(titolo)}" />
  <meta property="og:description" content="{html.escape(descrizione(partita, competizione))}" />
  <meta property="og:url" content="{indirizzo}" />
  <meta property="og:image" content="{indirizzo}{nome_immagine}" />
  <meta property="og:image:type" content="image/jpeg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="{html.escape(f'{casa} contro {trasferta}')}" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="canonical" href="{BASE_PUBBLICA}?{'squadra=' + slug + '&amp;' if slug else ''}partita={id_p}" />
  <meta http-equiv="refresh" content="0; url={ritorno}" />
  <script>location.replace({json.dumps(ritorno)});</script>
</head>
<body>
  <p><a href="{ritorno}">Apri la partita</a></p>
</body>
</html>
"""


# ------------------------------------------------------------------ main

def nome_immagine(partita, competizione) -> str:
    """Nome dell'immagine legato al contenuto: se la partita cambia, cambia.

    Serve a non servire dalla cache del browser una card con la vecchia data.
    """
    pezzi = [
        VERSIONE_IMMAGINE,
        str(partita.get("data") or ""),
        str(partita.get("casa") or ""),
        str(partita.get("trasferta") or ""),
        str(partita.get("palestra") or ""),
        str(partita.get("risultato") or ""),
        str(partita.get("logo_casa") or ""),
        str(partita.get("logo_trasferta") or ""),
        str(competizione.get("titolo") or ""),
    ]
    return f"anteprima-{hashlib.sha256('|'.join(pezzi).encode()).hexdigest()[:8]}.jpg"


def main() -> None:
    dati = json.loads((SITE / "data" / "schedule.json").read_text())
    squadre = json.loads((SITE / "data" / "squadre.json").read_text()).get("squadre") or []

    visti = {}
    generate = []
    for partita, competizione, slug in partite_del_club(dati, squadre):
        id_p = id_partita(partita, competizione)
        if id_p in visti:
            raise SystemExit(
                f"due partite con lo stesso id {id_p}: "
                f"{visti[id_p]} e {chiave_partita(partita, competizione)}"
            )
        visti[id_p] = chiave_partita(partita, competizione)

        cartella = USCITA / id_p
        cartella.mkdir(parents=True, exist_ok=True)
        immagine = nome_immagine(partita, competizione)
        comporre(partita, competizione, cartella / immagine)
        (cartella / "index.html").write_text(pagina(partita, competizione, id_p, immagine, slug))

        # Le immagini con un'altra impronta sono versioni vecchie della stessa
        # partita: la pagina ora punta a quella nuova.
        for vecchia in cartella.glob("anteprima-*.jpg"):
            if vecchia.name != immagine:
                vecchia.unlink()

        generate.append(id_p)

    ELENCO.write_text(json.dumps({
        "generato_il": dati.get("generato_il"),
        "partite": sorted(generate),
    }, ensure_ascii=False, indent=2) + "\n")

    peso = sum(f.stat().st_size for f in USCITA.rglob("*") if f.is_file())
    print(f"{len(generate)} anteprime in {USCITA.relative_to(RADICE)} ({peso / 1024 / 1024:.1f} MB)")


if __name__ == "__main__":
    main()
