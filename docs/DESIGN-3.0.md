# Studyless 3.0 – Design-System

Arbeitsgrundlage für alle Stränge ab Welle 2. 

## 1. Grundregeln

- Komponenten-CSS kennt **nur Tokens**. Literale Farben (Hex, `rgba()`, `oklch()`) stehen ausschliesslich in `src/renderer/tokens.css`.
  Prüfen: `grep -nE '#[0-9a-fA-F]{3,8}\b|rgba?\(' src/renderer/styles.css src/renderer/features.css src/renderer/styles/*.css` → leer.
- Farbe für Kursfarben (Prüfungen/Decks) kommt als `--c` aus den Daten und ist erlaubt (`style: { '--c': exam.color }`).
- Eine Akzentfarbe pro Screen; **eine** primäre Aktion pro Screen (`.btn.primary`).
- Abstände nur 4/8/12/16/24/32/48 (`--s-1` … `--s-7`), höchstens fünf Schriftgrössen pro Screen.
- Zahlen mit `tabular-nums`; in Graphit in Geist Mono (`--font-num`).
- Schatten nur bei schwebenden Elementen (Menü, Dialog, Toast, Palette, Bento-Navigationspille).
- Keine erklärende Prosa, keine Emoji, Labels kurz, Schweizer Orthografie («ss»). Neue Texte zusätzlich in `lib/i18n-en-<strang>.js`.
- Kontrast ≥ 4.5:1 auch für 11-px-Labels: `node scripts/contrast-check.mjs` (prüft alle Text-Tokens, alle Akzent-Presets, Hero-Kachel).
- `prefers-reduced-motion`: alle Animationen ≈ 0 ms, Aurora-Blobs stehen, View Transitions aus.

## 2. Stile und Modi

`<html data-style="graphit|aurora|bento" data-theme="light|dark" data-accent="<preset>|custom">`.
Die Selektoren in `tokens.css` sind reine Attribut-Selektoren: Jedes Element mit `data-style` + `data-theme` bekommt einen vollständigen Token-Satz (so funktionieren die Vorschauen in Einstellungen → Darstellung).
Pro Gerät in `localStorage`: `studyless.style`, `studyless.accent`, `studyless.aurora` (`{intensity, speed}`), `studyless.styleSeen`. Der Modus (`settings.theme`) ist synchronisiert.

| | Graphit | Aurora 2.0 | Bento |
|---|---|---|---|
| Idee | Haarlinien, dicht, dunkel-first | Glas über treibendem Licht | Kacheln, grosse Zahlen, hell-first |
| Radien `--r-1…4` | 4 / 6 / 8 / 12 | 10 / 14 / 20 / 24 | 12 / 18 / 26 / 32 |
| Button / Feld / Nav | 6 / 6 / 6 | Pille / 10 / 10 | Pille / 12 / Pille |
| Schrift | Geist, Zahlen Geist Mono | Geist | Instrument Sans |
| `--fs-base` / H1 / Kennzahl | 13 / 24 / 26 px | 14 / 40 / 48 px | 14 / 30 / 52 px (Hero 120) |
| Nav-Zeile / Listenzeile | 30 / 44 px | 34 / 44–48 px | 34 (Pille) / 44 px |
| Bedienelement `--h-ctl` / `-sm` | 32 / 28 px | 36 / 30 px | 40 / 32 px |
| Seite `--pad-page` / `--w-page` | 28 40 48 / 1040 | 40 48 48 / 960 | 24 28 48 / 1180 |
| Shell | Titelleiste 44 px + Sidebar 228 px | transparente Titelleiste 44 px, Sidebar-Glas 220 px + Inhalts-Glas, 16 px Rand | Titelzeile 72 px: Logo · Navigationspille · Suche |
| Flächen im Inhalt | Linien, umrandete Boxen 8 px, transparent | nur Linien (Abschnitt = Linie oben), kein Glas | echte Kacheln `--tile`, Radius 26, ohne Rand |
| Kennzahlen | Leiste zwischen zwei Linien | Leiste, grosse Zahlen | je Zahl eine Kachel |
| Primärbutton | Akzent, Text `--on-accent` | Verlauf aus `--aurora-1/2` (L 0.5), Text weiss | Akzent, Pille |
| Mobil | untere Leiste (4 + Mehr) | Glas-Leiste | schwebende Tab-Pille unten |

Erster Wechsel zu einem Stil setzt dessen Modus (Graphit/Aurora dunkel, Bento hell), ausser der Modus steht auf «System».

### Was ist wo eine Kachel?

| Inhalt | Graphit | Aurora | Bento |
|---|---|---|---|
| `tile()` / `.tile`, `.card`, `.widget` | 1-px-Box `--tile-line`, transparent, Radius 8 | Abschnitt mit Linie oben, kein Hintergrund | weisse/dunkle Kachel, Radius 26, Padding 24 |
| `tile({hero:true})` | normale Box | normaler Abschnitt | Hero: hell = `#111`, dunkel = Akzent; Zahl 120 px |
| `statStrip()` | Linie oben/unten, Zellen mit Linie links, Padding 16/18 | dasselbe, Zahl 48 px, Zellen 22/28 | 4 Einzelkacheln, Lücke 14 |
| `.panel` (Tabellen) | Linie oben/unten, ohne Seiten | Linie oben | Kachel |
| Listenzeile | 44 px, Linie unten | 48 px, Linie oben | 44 px, Linie `--line-soft` |
| Raster `.tile-grid` | 4 Spalten, Lücke 32/40 | 4 Spalten, Lücke 32/40 | 4 × min. 190 px, Lücke 14 |

## 3. Tokens (`tokens.css`)

**Fläche**: `--bg` App-Grund · `--sidebar` Sidebar · `--titlebar` Titelleiste · `--surface` schwebende Fläche (Dialog, Menü, Palette) · `--surface-2` leichte Füllung · `--surface-3` Spur von Segment/Tabs · `--field` Eingabefeld · `--tile` Kachel · `--tile-line` Kachelrand (Graphit/Aurora) · `--tile-shadow` · `--hero` / `--hero-ink` / `--hero-muted` Hero-Kachel · `--glass`, `--glass-side`, `--glass-line`, `--glass-blur`, `--glass-shadow` (Aurora; Bento für Pille).
**Linien**: `--line` (Standard) · `--line-soft` · `--line-row` (Listen) · `--chrome-line` (Shell) · `--btn-border` · `--field-border` · `--track` (Fortschritt).
**Text** (alle ≥ 4.5:1 auf `--bg`, `--sidebar`, `--surface`, `--tile`): `--ink` · `--ink-2` · `--muted` · `--faint` (11-px-Labels) · `--ink-strong` (aktive Navigation).
**Akzent**: `--accent` (Fläche) · `--accent-text` (Akzent als Text) · `--on-accent` (Text auf Akzent) · `--accent-soft` / `--accent-soft-2` · `--accent-line` · `--primary-bg` / `--primary-ink` / `--primary-hover` / `--primary-shadow` · `--aurora-1/2/3` (Hue +120°, +50°, 0° des Akzents in oklch).
Presets `emerald` (Default, #0B7A52 / #34D399), teal, cyan, sky, blue, indigo, violet, magenta, rose, red, orange, amber, lime, graphite; eigene Farbe über `oklch(from …)` mit Helligkeit 0.36–0.5 (hell) bzw. 0.76–0.88 (dunkel).
**Status**: `--danger`, `--danger-soft`, `--warn`, `--warn-soft`, `--good`.
**Interaktion**: `--hover`, `--hover-strong`, `--nav-active` (+ `--nav-active-ink` in Bento), `--ring`, `--focus-ring` (2 px Grund + 2 px Akzent).
**Schatten**: `--shadow-pop` (Menü, Popover) · `--shadow-dlg` (Dialog, Palette) · `--shadow-float` (Toast, Ziehen).
**Form**: `--r-1…4`, `--r-pill`, `--r-btn`, `--r-field`, `--r-nav`, `--r-tile` · `--s-1…7` · `--h-titlebar`, `--h-row`, `--h-nav`, `--h-ctl`, `--h-ctl-sm`, `--w-sidebar`, `--w-assist` · `--pad-page`, `--pad-x`, `--w-page`, `--tile-pad`.
**Schrift**: `--font`, `--font-num`, `--font-display`, `--mono` (Geist Mono), `--serif` (Newsreader, Kartentext) · `--fs-xs` 11 · `--fs-sm` 12/13 · `--fs-base` · `--fs-md` · `--fs-h1` · `--fs-stat` · `--fs-hero` · `--fw-h1`, `--fw-stat`, `--ls-h1`.
**Grade-Rampe** (Sitzung): `--g1…g5-bg/-line/-ink`: 1–3 neutral, 4 «Gut» Akzent-weich, 5 «Perfekt» Akzent voll.
**Konstanten**: `--c-white`, `--c-black`, `--c-shade`, `--hue-gradient`, `--hue-conic` (Farbwähler).
**Alt-Namen** (für bestehende Screens, nicht neu verwenden): `--accent-ink`, `--accent-grad`, `--accent-2`, `--coral*`, `--emerald`, `--amber`, `--spring*`, `--shadow-card`, `--shadow-lift`, `--on-ink`, `--mix-*`, `--tint`.

## 4. Komponenten

### CSS-Klassen (`styles.css`)

| Klasse | Zweck |
|---|---|
| `.page` (+ `.page-head`, `.eyebrow`, `.h1`, `.head-actions`) | Seitenrahmen; `.eyebrow` = Datum/Kontext in `--font-num` |
| `.btn` · `.primary` · `.ghost` · `.soft` · `.danger` · `.danger-solid` · `.sm` · `.lg` | Buttons; Druck `scale(.97)`, Rückfederung `--ease-snappy` |
| `.icon-btn` (`.lg`, `[aria-pressed=true]`) | Symbolknopf |
| `.input`, `.select-btn`, `.field` (`.field-label`, `.field-hint`) | Felder |
| `.seg` / `.seg-btn` (gleitender Indikator), `.tabs` / `.tab` | Segmente |
| `.menu`, `.menu-item`, `.menu-sep` | Menüs/Selects |
| `.dialog` (`.dlg-head/-title/-sub/-body/-foot`), `.backdrop` | Dialog |
| `.toast` (`.warn`) | Toast |
| `.tile`, `.tile-grid`, `.tile-label`, `.tile-value`, `.tile-foot`, `.tile.hero`, `[data-span]`, `[data-rows]` | Kachel |
| `.stat-strip`, `.stat`, `.stat-label`, `.stat-value`, `.stat-hint`, `.stat.accent` | Kennzahlen-Leiste |
| `.list`, `.list-row` (`.lr-title`, `.lr-sub`, `.lr-meta`, `.lr-trail`) | Listenzeilen 44 px |
| `.panel`, `.panel-head`, `.tbl-head`, `.tbl-row` (`--cols`) | Tabellen |
| `.progress` (`--v` 0–1, `--c`), `.bar` (alt) | Fortschritt |
| `.empty`, `.state.error`, `.skel` | Leer-, Fehler-, Ladezustand |
| `.kbd`, `.pill`, `.tag`, `.dot` (`--c`), `.chip`, `.switch`, `.check` | Kleinteile |
| `.subnav` | Segment über einer Ansicht (Kalender ↔ Wochenplan) |

### Helfer (`views/ui.js`)

```js
button({ label, kind = 'secondary' | 'primary' | 'ghost' | 'danger', size = 'md' | 'sm' | 'lg', iconName, keys, onClick, title, disabled, type }) -> HTMLButtonElement
statStrip([{ label, value, unit?, hint?, accent?, onClick?, count? }]) -> HTMLElement   // count: Ganzzahl, zählt hoch
tile({ label?, value?, unit?, body?, foot?, actions?, span? 1–4, rows? 1–2, hero?, onClick?, cls? }) -> HTMLElement
listRow({ lead?, title, sub?, meta?, trail?, onClick?, cls? }) -> HTMLElement
progress(value 0–1, { color?, neutral?, label? }) -> HTMLElement
kbd('mod+k' | 'Esc' | ['mod', 'shift', 'p']) -> HTMLElement   // Ctrl K / ⌘K, Alt/⌥, Shift/⇧, enter ↵
skeleton({ lines = 4, heading = true }) -> HTMLElement
errorState({ title?, text?, onRetry? }) -> HTMLElement
emptyState({ iconName, title, text?, actions? }) -> HTMLElement
pageHead({ eyebrow, title, actions })                       // iconName wird nicht mehr gezeigt
openDialog({ title, subtitle?, body, footer?, width?, onClose?, bare?, sticky?, focus? }) -> { el, body, footer, close, setBody, setFooter, setTitle }
confirmDialog({ title, message, confirmLabel?, danger?, cancelLabel? }) -> Promise<boolean>
toast(message, { action?: { label, onClick }, duration?, kind?: 'warn' }) -> remove()
select({ options, value, placeholder?, onChange, invalid?, ariaLabel? }) -> { el, value, setOptions, setInvalid }
segmented(options, value, onChange) · openMenu(anchor, items) · field(label, control, { hint? }) · icon(name, size) · dot(color)
nav.go(route, params) · nav.startSession(opts) · nav.openImport() · nav.openSearch() · nav.openAssistant(prefill?) · nav.toggleAssistant(force?) · nav.current()
```

Beispiel Heute in allen Stilen:

```js
const strip = statStrip([{ label: 'Fällig', value: 64, unit: 'Karten', count: 64 }, { label: 'Neu', value: 20, unit: 'Karten' }, { label: 'Lernzeit heute', value: '1:40', unit: 'h' }, { label: 'Serie', value: 12, unit: 'Tage' }]);
const grid = h('div', { class: 'tile-grid' },
  tile({ hero: true, span: 2, rows: 2, label: 'Montag, 16. November', value: 64, unit: 'Karten fällig', foot: button({ label: 'Lernen starten', kind: 'primary', keys: 'enter' }) }),
  tile({ label: 'Statistik K1', value: '9', unit: 'Tage', body: progress(0.72) }));
```

## 5. Bewegung (`lib/motion.js`)

Drei numerisch simulierte Federn (Masse 1, Sprung 0 → 1, semi-implizites Euler mit 1 ms, Dauer = Zeit bis dauerhaft innerhalb ±0.2 %), als CSS `linear()` mit 41 Stützstellen beim Start auf `:root` gesetzt (`tokens.css` enthält cubic-bezier-Ersatz):

| Token | k | c | ζ | Dauer | Überschwingen | Einsatz |
|---|---|---|---|---|---|---|
| `--ease-snappy` / `--dur-snappy` | 520 | 38 | 0.83 | ≈ 394 ms | ≈ 0.75 % | Buttons, Bewertung, Menü/Popover, Dialog, Toast, Kartenwechsel, Indikatoren |
| `--ease-settle` / `--dur-settle` | 320 | 36 | 1.01 | ≈ 515 ms | 0 | Seitenwechsel, Aufdecken, Panels, Fortschritt |
| `--ease-celebrate` / `--dur-celebrate` | 320 | 18 | 0.50 | ≈ 745 ms | ≈ 16 % | seltene positive Momente (sparsam) |
| `--ease-out` / `--dur-fast` | – | – | – | 120 ms | – | Farbe, Hover, Ausblenden |

```js
simulateSpring({ stiffness, damping, mass, precision, samples }) -> { easing, duration, overshoot, points }
springTo(el, keyframes, 'snappy' | 'settle' | 'celebrate' | { easing, duration }, extra?) -> Animation | null
transition(fn, { name = 'page', fallbackEl? }) -> Promise<void>   // View Transitions API; .content hat view-transition-name: page
sharedElement(el, name | null) -> el                                // setzt view-transition-name; Name pro Seite eindeutig
staggerIn(container, selector?, { step, max, y }) · countUp(container) // [data-count]
slidingIndicator(host, cls) -> move(target, { instant }) · flip(elements) -> play()
```

Gemeinsames Element morphen (Welle 2): vor `nav.go()` am Quellelement `sharedElement(el, 'deck-' + id)` setzen, im Ziel nach dem Rendern dasselbe – `go()` läuft bereits über `transition()`.
Seitenwechsel: `go()` ist dadurch asynchron (DOM wird im nächsten Frame ersetzt). Kein `querySelector` direkt nach `nav.go()`.
CSS: `::view-transition-new(page)` = `viewIn` mit `--ease-settle`; `<html data-transition="page|fullscreen">` während des Wechsels.

## 6. Shell, Navigation, Routen

- Navigation: Heute · Lernen (Decks, Lernzeit) · Planen (Kalender, Prüfungen, Aufgaben) · Ich (Check-in, Statistik); Fuss: Einstellungen, Sync-Status · Semester. Bento-Pille: Heute, Decks, Lernzeit, Kalender, Prüfungen, Statistik (unter 1100 px nur Symbole, aktives mit Label).
- Mobil (≤ 768 px): Heute, Decks, Lernzeit, Kalender + «Mehr» (übrige, Einstellungen, Assistent, Import, Sync). Ziele ≥ 44 px, Safe-Area-Insets.
- `weekplan` bleibt Route, markiert «Kalender»; über beiden Ansichten liegt `.subnav` (Kalender | Wochenplan).
- Assistent: Seitenpanel rechts (400 px, `Ctrl/⌘ J`, Titelleisten-Knopf), rendert `views/assistant.js`; mobil die Route `assistant`.
- Tastenkürzel: `Ctrl/⌘ K` Palette, `J` Assistent, `I` Import, `N` neue Karte, `1–9` Heute, Decks, Lernzeit, Kalender, Prüfungen, Aufgaben, Check-in, Statistik, Einstellungen.
- Vollbild ohne Shell: `session`, `focus`, `quiz` (`#app.is-full`). Lazy-Routen `quiz`, `focus`: `export function render(container, params)`, optional `destroy()` und `onKey(e) -> boolean`; fehlt das Modul, erscheint ein Leerzustand (Esc → Heute). Alternativ wird ein `mount(params) -> {el}` akzeptiert.
- Fensterknöpfe: Titelleiste reserviert Windows 150 px rechts, macOS 80 px links; Overlay-Farbe aus `--titlebar-overlay` / `--titlebar-symbol` (Aurora transparent), Höhe 44 px.

## 7. Befehlspalette (`views/search.js`)

```js
import { registerCommands } from './search.js';
const off = registerCommands(() => [{ id: 'quiz.start', label: 'Probeklausur starten', sub: '· Statistik K1', icon: 'quiz', keys: 'mod+shift+p', keywords: 'quiz test', section: 'Aktionen', run: () => nav.go('quiz') }]);
```

Die Funktion wird bei jedem Öffnen aufgerufen. Eingebaut: Pomodoro/Timer (Zahl im Text = Minuten, übrige Wörter wählen die Prüfung: «timer 25 statistik»), Lernblock planen, Lernen starten, neue Karte/Deck, Import, Assistent, Probeklausur, Fokusmodus, Check-in, Abendritual, Sync, Stil- und Modus-Wechsel, Gehe-zu; dazu Suche über Decks, Prüfungen, Karten. ↑↓ wählen, ↵ ausführen, Tab übergibt den Text an den Assistenten, Esc schliesst.

## 8. Lernsitzung

Karte zentriert (max. 760 px), Kartentext in Newsreader. Kartenwechsel `cardIn` (24 px, `--ease-snappy`), Aufdecken `backIn` + Trennlinie `lineIn` (`--ease-settle`). Bewertung: 1–3 neutral, 4 «Gut» Akzent-weich, 5 «Perfekt» Akzent; Taste 1–5 drückt den Knopf sichtbar. Mobil sitzen Aufdecken/Bewertung unten (sticky, Safe-Area). Ende: «Sitzung beendet.» mit Kennzahlen-Leiste, kein Lob.
Image Occlusion: `card.kind === 'occlusion'` → `import('./occlusion.js')` → `renderOcclusion(card, { revealed }) -> HTMLElement` in `.occlusion-host`; fehlt das Modul, wird die Karte normal gezeigt.

## 9. Haken für Welle 2

- Stylesheets (leer, verlinkt in `index.html` und `web/index.html`): `styles/screens.css`, `planning.css`, `occlusion.css`, `quiz.css`, `focus.css`.
- Übersetzungen: `lib/i18n-en-<screens|planning|occlusion|quiz|focus>.js` mit `export default { 'Deutsch': 'English' }` und optional `export const patterns = [[RegExp, replacement]]`; werden geladen, sobald Englisch aktiv ist.
- CSP: `img-src 'self' data: blob:`, `media-src 'self' data: blob:`, `worker-src 'self' blob:`; WebAudio braucht keine Freigabe.

## 10. Do / Don't

| Do | Don't |
|---|---|
| `var(--accent-text)` für Akzent als Text, `var(--on-accent)` auf Akzent | `color: #fff` auf Akzent (dunkle Modi haben dunklen Text) |
| `tile()` / `statStrip()` – die Stile entscheiden über Kachel oder Linie | eigene Karten mit Hintergrund und Schatten im Inhalt |
| Kursfarben nur als `.dot` oder dünner Balken | farbige Flächen, Verläufe, Glow |
| Zahlen `--font-num` + `tabular-nums` | Zahlen in Fliesstext-Gewicht 700+ |
| Bewegung über `--ease-*`/`--dur-*` oder `springTo()` | eigene cubic-bezier mit Überschwingen, Partikel |
| Texte: «Nichts fällig.» | «Super! Du hast heute schon alles geschafft!» |
| `kbd('mod+k')` | «Ctrl+K» hart codiert |

## 11. Update 3.1 – Design-Refresh

Alle neuen Regeln stehen in `src/renderer/styles/refresh.css` (zuletzt geladen) und in den Abschnitten 8–10 von `styles/focus.css`.

- **Zwei Akzente, beide frei wählbar** (pro Gerät, `lib/accent.js`): Primär `studyless.accent`, Sekundär `studyless.accent2` (`auto` | Preset | `#RRGGBB`). `auto` = Nachbarton des Primärakzents mit *derselben* Chroma (Weiss/Grau bleibt neutral). Tokens `--accent2`, `--accent2-text`, `--accent2-soft`; Preset «Weiss» neu. Die Aurora-Farben `--aurora-1/2/3` kommen nur noch aus Primär, Sekundär und deren Mischung (Chroma ≤ eigene Chroma × 1.25), keine Farbtonrotation mehr. Pausen (Lernzeit, Fokus) nutzen `--accent2` statt Grün.
- **Buttons:** flach, eine Farbe, Haarlinien-Highlight `--primary-edge`, kein Verlauf, kein Glow. `button({ size: 'lg', kind: 'primary' })` bekommt automatisch einen Pfeil (`.btn-arrow`), der beim Hover nach rechts federt; die Tastenhinweise sind kleine getönte Chips. Aurora-Primärbutton: helle Pille (dunkel) bzw. dunkle Pille (hell), das Licht trägt die Farbe.
- **Graphit:** echte Panels (`--tile` #0E0E11, Haarlinie, Top-Highlight), Mono-Versal-Labels, Akzent-Strich am aktiven Navigationspunkt, feines Messraster oben auf jeder Seite (`--gx-grid`). Heute = Instrumententafel: grosse Mono-Zahl, Lastanzeige aus 96 Segmenten nach Prüfungsanteil, Kennwerte rechts, Primäraktion in der Kachel; darunter Prüfungen (Countdown, Bereitschaft) und Decks, Kalender + 14-Tage-Rhythmus.
- **Prüfungen (alle Stile):** nichts mehr automatisch aufgeklappt. Oben ein Zeitstrahl (heute → letzte Prüfung, Monate, Wochen, Marker zweispurig), darunter die Liste. Aufklappen zeigt kompakte Kennzahlen, Decks, Aktionen; das **Zeitpolster nur über den Knopf «Zeitpolster»** (pro Prüfung gemerkt, solange die App läuft).
- **Fokusmodus:** Graphit = Reaktor-Zifferblatt (120 Ticks als Komet mit hellem Kopf und Pop beim Weiterschalten, Satellit umkreist einmal pro Minute, Runden als Bögen, Pausen in `--accent2`, pausiert blinkt die Zeit). Bento = Minutenkacheln (eine Kachel pro Minute der Phase, gerade Blöcke 5×5/10×5, laufende Minute füllt sich, fertige federt). Aurora = Lichtring um den Orb, der mit der Phase wächst (Primär → Sekundär), Pausen tauschen die beiden Akzente.
- **Bento:** Einstellungen als Zahnrad-Reiter in der Navigationspille; Hero zeigt die Last pro Prüfung als gestapelten Balken.
