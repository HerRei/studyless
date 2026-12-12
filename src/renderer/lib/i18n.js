// Interface language (German source, English dictionary). Per device like theme/accent, kept out of the synced data.
// The UI is written in German; for English the rendered text nodes and a few attributes are translated in place
// (originals are remembered, so switching back and forth is lossless and needs no reload).
import { EN as BASE_EN, PATTERNS as BASE_PATTERNS } from './i18n-en.js';

/** Strings introduced by the 3.0 shell, palette, session and appearance settings. */
const SHELL_EN = {
  'Check-in offen': 'Check-in open', 'Wie war dein Tag?': 'How was your day?',
  'Planen': 'Plan', 'Ich': 'Me', 'Lernzeit': 'Study time', 'Check-in': 'Check-in', 'Modus': 'Mode',
  'Suchen oder Befehl eingeben': 'Search or type a command', 'Suchen oder Befehl eingeben …': 'Search or type a command …',
  'Aktionen': 'Actions', 'Gehe zu': 'Go to', 'Karten': 'Cards', 'wählen': 'select', 'ausführen': 'run', 'Assistent fragen': 'Ask the assistant',
  'Pomodoro starten': 'Start Pomodoro', 'Freien Timer starten': 'Start free timer', 'Lernblock planen': 'Plan a study block',
  'Assistent öffnen': 'Open assistant', 'Probeklausur': 'Mock exam', 'Fokusmodus': 'Focus mode',
  'Stil: Graphit': 'Style: Graphit', 'Stil: Aurora': 'Style: Aurora', 'Stil: Bento': 'Style: Bento',
  'Modus: Hell': 'Mode: Light', 'Modus: Dunkel': 'Mode: Dark', 'Modus: System': 'Mode: System',
  'Neue Karte': 'New card', 'Neues Deck': 'New deck', 'Karten importieren': 'Import cards', 'Synchronisieren': 'Sync',
  'Noch nicht verfügbar': 'Not available yet', 'Zu Heute': 'To Today', 'Lokal gespeichert': 'Saved locally',
  'Sitzung beendet.': 'Session finished.', 'Bewertet': 'Rated', 'Richtig': 'Correct', 'Zeit': 'Time', 'Nächste Fälligkeit': 'Next due',
  'Weiter lernen': 'Keep studying', 'Zurück zu Heute': 'Back to Today', 'Nichts fällig.': 'Nothing due.',
  'Haarlinien, dicht': 'Hairlines, dense', 'Glas über Licht': 'Glass over light', 'Kacheln, grosse Zahlen': 'Tiles, big numbers',
  'Aurora-Intensität': 'Aurora intensity', 'Aurora-Tempo': 'Aurora speed', 'Pro Gerät.': 'Per device.',
  'Eigene Farbe': 'Custom colour', 'Eigene Akzentfarbe': 'Custom accent colour', 'Übernehmen': 'Apply',
  'Assistent ein- oder ausblenden': 'Toggle assistant', 'Assistent schliessen': 'Close assistant', 'Weitere Bereiche': 'More sections',
  'Konnte nicht geladen werden': 'Could not be loaded', 'Erneut versuchen': 'Try again', 'Wird geladen': 'Loading',
  'Loslassen zum Importieren': 'Drop to import', 'Nur .apkg, .txt, .csv und .tsv.': 'Only .apkg, .txt, .csv and .tsv.',
  'Frage': 'Question', 'Antwort': 'Answer', 'Antwort verdecken': 'Hide answer', 'Ohne Prüfung': 'No exam',
  'bewerten': 'rate', 'rückgängig': 'undo', 'bearbeiten': 'edit', 'zeigen': 'show', 'verdecken': 'hide',
};
/** Optional per-strand dictionaries (wave 2). A missing file is not an error. */
export const EXTRA_MODULES = ['screens', 'planning', 'occlusion', 'quiz', 'focus', 'gaps'];
export const EN = { ...BASE_EN, ...SHELL_EN };
export const PATTERNS = [...BASE_PATTERNS];
let extrasLoaded = null;
/** Loads lib/i18n-en-<name>.js modules (export default {…}, optional export const patterns = [[RegExp, replacement]]). */
export function loadExtraDictionaries() {
  if (!extrasLoaded) {
    extrasLoaded = Promise.all(EXTRA_MODULES.map((n) => import(`./i18n-en-${n}.js`).then((m) => {
      Object.assign(EN, m.default || {});
      if (Array.isArray(m.patterns)) PATTERNS.push(...m.patterns);
      return true;
    }).catch(() => false))).then((r) => { cache.clear(); return r; });
  }
  return extrasLoaded;
}

export const LANGS = [{ id: 'de', label: 'Deutsch' }, { id: 'en', label: 'English' }];
const KEY = 'studyless.lang';
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP = 'script, style, textarea, input, [contenteditable], .cardtext, .no-i18n, .katex';
// Fields keep what the user typed, but their placeholder and label are UI text.
const ATTR_SKIP = '[contenteditable], .cardtext, .no-i18n, .katex';

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let lang = read() === 'en' ? 'en' : 'de';
export const getLang = () => lang;

const cache = new Map();
/** English text for a German UI string, or null when there is none. Keeps surrounding whitespace. */
export function translate(text) {
  const core = String(text).trim();
  if (!core) return null;
  let out = cache.get(core);
  if (out === undefined) {
    out = Object.hasOwn(EN, core) ? EN[core] : null;
    if (out === null) {
      for (const [re, rep] of PATTERNS) {
        if (re.test(core)) { out = core.replace(re, rep); break; }
      }
    }
    if (out === core) out = null;
    cache.set(core, out ?? null);
  }
  if (out == null) return null;
  const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0];
  return lead + out + trail;
}
/** t('Heute') → 'Today' in English, unchanged in German. For text built outside the DOM. */
export const t = (de) => (lang === 'en' ? (translate(de) ?? de) : de);

const orig = new WeakMap();      // text node -> German
const origAttr = new WeakMap();  // element -> { attr: German }
let applying = false;
let observer = null;

const skipped = (el) => !el || !!el.closest?.(SKIP);

function fixText(node) {
  if (skipped(node.parentElement)) return;
  const stored = orig.get(node);
  const de = stored !== undefined && node.nodeValue === stored.en ? stored.de : node.nodeValue;
  if (lang === 'en') {
    const en = translate(de);
    if (en !== null) { orig.set(node, { de, en }); if (node.nodeValue !== en) node.nodeValue = en; }
    else orig.delete(node);
  } else if (stored && node.nodeValue === stored.en) { node.nodeValue = stored.de; orig.delete(node); }
}
function fixAttrs(el) {
  if (!el?.closest || el.closest(ATTR_SKIP)) return;
  let map = origAttr.get(el);
  for (const a of ATTRS) {
    if (!el.hasAttribute?.(a)) continue;
    const cur = el.getAttribute(a);
    const st = map?.[a];
    const de = st && cur === st.en ? st.de : cur;
    if (lang === 'en') {
      const en = translate(de);
      if (en !== null) { map = map || {}; map[a] = { de, en }; origAttr.set(el, map); if (cur !== en) el.setAttribute(a, en); }
      else if (map) delete map[a];
    } else if (st && cur === st.en) { el.setAttribute(a, st.de); delete map[a]; }
  }
}
function walk(root) {
  if (root.nodeType === 3) { fixText(root); return; }
  if (root.nodeType !== 1) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = root;
  do {
    if (n.nodeType === 3) fixText(n); else fixAttrs(n);
    n = tw.nextNode();
  } while (n);
}
function run(fn) { applying = true; try { fn(); } finally { applying = false; observer?.takeRecords(); } } // own writes are not re-processed

function onMutations(list) {
  if (applying) return;
  run(() => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') fixText(m.target);
      else if (m.type === 'attributes') fixAttrs(m.target);
    }
  });
}

export function applyLanguage() {
  document.documentElement.lang = lang;
  if (document.body) run(() => walk(document.body));
  document.title = 'Studyless';
}

/** Start translating the live DOM. Safe to call once at boot. */
export function installI18n() {
  applyLanguage();
  if (lang === 'en') loadExtraDictionaries().then(() => applyLanguage());
  if (observer) return;
  observer = new MutationObserver(onMutations);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

export function setLang(next) {
  if (next !== 'de' && next !== 'en') return;
  lang = next;
  try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
  cache.clear();
  applyLanguage();
  if (next === 'en') loadExtraDictionaries().then(() => applyLanguage());
  window.dispatchEvent(new Event('studyless-language'));
}
