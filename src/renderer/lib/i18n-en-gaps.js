// English strings the other dictionaries miss: found by opening every screen, style and dialog in English and listing
// the text that stayed German. Loaded by lib/i18n.js once English is active.
const WD = { Mo: 'Mon', Di: 'Tue', Mi: 'Wed', Do: 'Thu', Fr: 'Fri', Sa: 'Sat', So: 'Sun' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pl = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
/** German "18.12." to "Dec 18"; null when it is not a date. */
const dm = (d, m) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${MON[+m - 1]} ${+d}` : null);

export default {
  // Heute
  'Heute lernen': 'Study today', 'neu': 'new', 'Noch keine Session': 'No session yet',
  'Behalten': 'Retention', 'letzte 30 Tage': 'last 30 days', 'Keine Termine mehr.': 'No more events.', 'Aktivität': 'Activity',
  // Decks, Kalender, Aufgaben, Statistik
  'Alle auf/zu': 'Expand/collapse all', 'Alle lernen': 'Study all', 'Decks filtern': 'Filter decks',
  'iCloud-Abgleich': 'iCloud sync', 'Zeitstrahl': 'Timeline', 'Neue Aufgabe': 'New task', 'Stand heute, mit Plan': 'Today, with plan',
  'Ohne weitere Wiederholung': 'Without further review',
  // Einstellungen → Darstellung
  'Pro Gerät. Jeder Stil hell und dunkel.': 'Per device. Every style in light and dark.',
  'System folgt dem Gerät.': 'System follows the device.', 'System folgt macOS.': 'System follows macOS.', 'System folgt Windows.': 'System follows Windows.',
  'Primärakzent': 'Primary accent', 'Auswahl, Fortschritt, Fokus.': 'Selection, progress, focus.',
  'Sekundärakzent': 'Secondary accent', 'Verläufe, Aurora-Licht, Pausen.': 'Gradients, aurora light, breaks.',
  'Automatisch: Nachbarton des Primärakzents': 'Automatic: a shade next to the primary accent',
  'Sekunden pro Zyklus.': 'Seconds per cycle.', 'Weiss': 'White',
  // Dialogs and the command palette
  'Math: $…$ inline, $$…$$ abgesetzt. HTML: <b>, <i>, <sub>, <sup>, <br>': 'Math: $…$ inline, $$…$$ on its own line. HTML: <b>, <i>, <sub>, <sup>, <br>',
  'z. B. Wahrscheinlichkeit Grundbegriffe': 'e.g. Probability basics',
  'Befehlspalette': 'Command palette', 'Befehl': 'Command', 'Pomodoro 25 Min. starten': 'Start a 25 min Pomodoro',
  // Decks: word before the count on the starred-cards button of a group
  'Markierte': 'Flagged',
};

export const patterns = [
  [/^(\d+) wiederholen, (\d+) neu$/, '$1 to review, $2 new'],
  [/^(\d+) Wiederholung(?:en)?, (\d+) neu$/, (m, r, n) => `${pl(r, 'review', 'reviews')}, ${n} new`],
  [/^(\d+) von (\d+) Tagen aktiv$/, '$1 of $2 days active'],
  [/^Stand heute (\d+) %, mit Plan (\d+) %$/, 'Today $1 %, with plan $2 %'],
  [/^mit Plan (\d+) %$/, 'with plan $1 %'],
  [/^, Plan (\d+) %$/, ', plan $1 %'],
  [/^(\d+) % bereit, (Mo|Di|Mi|Do|Fr|Sa|So) (\d{1,2})\.(\d{1,2})\.$/, (m, p, w, d, mo) => { const s = dm(d, mo); return s ? `${p} % ready, ${WD[w]} ${s}` : m; }],
  // "<exam title>, Fr 18.12." and the same with a trailing comma, where the title is the user's own text.
  [/^(.*, )?(Mo|Di|Mi|Do|Fr|Sa|So) (\d{1,2})\.(\d{1,2})\.(,?)$/, (m, pre, w, d, mo, tail) => { const s = dm(d, mo); return s ? `${pre || ''}${WD[w]} ${s}${tail}` : m; }],
  [/^(.+), (\d+) Decks?, (\d+) Karten?$/, (m, t, d, k) => `${t}, ${pl(d, 'deck', 'decks')}, ${pl(k, 'card', 'cards')}`],
  [/^(\d+) Karten?, (\d+) Wiederholung(?:en)?$/, (m, k, r) => `${pl(k, 'card', 'cards')}, ${pl(r, 'review', 'reviews')}`],
  [/^Markierte? (\d+)$/, 'Flagged $1'],
  [/^Abrufbarkeit am (\d{1,2})\.(\d{1,2})\. je Deck, Stand heute$/, (m, d, mo) => { const s = dm(d, mo); return s ? `Recall on ${s} per deck, as of today` : m; }],
  [/^Karten-Pensum (.+), Polster (.+), frei im Kalender (.+)$/, 'Card workload $1, buffer $2, free in the calendar $3'],
];
