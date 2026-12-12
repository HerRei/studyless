// Daily check-in: questions, validation, score and aggregates. Pure functions, no DOM.
// One entry per calendar day: { date, mood, energy, tension, sleepHours, sleepQuality, factors, note }.
// Since 3.0 the UI neither shows nor records factors; the field stays in the schema and old values are carried along on every save.

export const SCALES = {
  mood: { label: 'Stimmung', question: 'Wie ist deine Stimmung?', words: ['Sehr tief', 'Tief', 'Mittel', 'Gut', 'Sehr gut'] },
  energy: { label: 'Energie', question: 'Wie viel Energie hast du?', words: ['Erschöpft', 'Müde', 'Mittel', 'Wach', 'Voller Energie'] },
  tension: { label: 'Anspannung', question: 'Wie angespannt bist du?', words: ['Ganz ruhig', 'Ruhig', 'Mittel', 'Angespannt', 'Sehr angespannt'] },
  sleepQuality: { label: 'Schlafqualität', question: 'Wie hast du geschlafen?', words: ['Sehr unruhig', 'Unruhig', 'Mittel', 'Gut', 'Erholsam'] },
};

/** Share of each part in the daily score. Missing sleep quality drops out and the rest is rescaled. */
export const WEIGHTS = { mood: 0.4, energy: 0.25, calm: 0.2, sleep: 0.15 };

const DAY = 86400000;
const utc = (iso) => Date.parse(`${iso}T00:00:00Z`);
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromUtc(utc(iso) + n * DAY);
export const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
/** 0 = Monday … 6 = Sunday */
export const weekdayOf = (iso) => (new Date(utc(iso)).getUTCDay() + 6) % 7;
export const weekStart = (iso) => addDays(iso, -weekdayOf(iso));
export const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
export function addMonths(iso, n) {
  const d = new Date(utc(monthStart(iso)));
  d.setUTCMonth(d.getUTCMonth() + n);
  return fromUtc(d.getTime());
}
export const monthEnd = (iso) => addDays(addMonths(iso, 1), -1);
/** Local calendar date of a timestamp. */
export function localIso(ms = Date.now()) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const parseFactors = (text) => [...new Set(String(text || '').split('\n').map((s) => s.trim()).filter(Boolean))];
export const joinFactors = (list) => parseFactors((list || []).join('\n')).join('\n');

/**
 * Fields to hand to store.saveCheckin: the answers plus the factors the entry already has, so saving never clears old factor data.
 * @param {object|null} existing entry of that day (or null)
 * @param {{mood:number, energy:number, tension:number, sleepHours?:number|null, sleepQuality?:number|null, note?:string}} answers
 */
export function checkinFields(existing, answers) {
  return { ...answers, factors: existing?.factors ?? '' };
}

const scaleValue = (v, name) => {
  if (!Number.isInteger(v) || v < 1 || v > 5) throw new Error(`${name}: Wert von 1 bis 5 erwartet`);
  return v;
};

/** Validate and normalise a check-in before it reaches the operation log. Throws a readable Error. */
export function normCheckin(input) {
  const date = String(input?.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(utc(date)) || fromUtc(utc(date)) !== date) throw new Error('Ungültiges Datum');
  const hours = input.sleepHours ?? null;
  if (hours !== null && !(typeof hours === 'number' && hours >= 0 && hours <= 24)) throw new Error('Schlafdauer: 0 bis 24 Stunden erwartet');
  const quality = input.sleepQuality ?? null;
  const factors = joinFactors(Array.isArray(input.factors) ? input.factors : parseFactors(input.factors).slice(0, 40)).slice(0, 2000);
  return {
    date,
    mood: scaleValue(input.mood, 'Stimmung'),
    energy: scaleValue(input.energy, 'Energie'),
    tension: scaleValue(input.tension, 'Anspannung'),
    sleepHours: hours === null ? null : Math.round(hours * 4) / 4,
    sleepQuality: quality === null ? null : scaleValue(quality, 'Schlafqualität'),
    factors,
    note: String(input.note || '').trim().slice(0, 4000),
  };
}

const complete = (c) => c && [c.mood, c.energy, c.tension].every((v) => Number.isInteger(v) && v >= 1 && v <= 5);
const newer = (a, b) => (b.createdAt || 0) - (a.createdAt || 0) || String(b.id).localeCompare(String(a.id));

/** One entry per date. Two devices can both create one offline; the newer entry wins. */
export function byDate(checkins) {
  const map = new Map();
  for (const c of [...(checkins || [])].filter(complete).sort(newer)) if (!map.has(c.date)) map.set(c.date, c);
  return map;
}
export const entryForDate = (checkins, date) => byDate(checkins).get(date) || null;

/** Daily score 0–100: mood, energy, calm (inverted tension) and sleep quality, weighted. */
export function score(entry) {
  if (!complete(entry)) return null;
  const unit = (v) => (v - 1) / 4;
  const parts = [[WEIGHTS.mood, unit(entry.mood)], [WEIGHTS.energy, unit(entry.energy)], [WEIGHTS.calm, 1 - unit(entry.tension)]];
  if (Number.isInteger(entry.sleepQuality)) parts.push([WEIGHTS.sleep, unit(entry.sleepQuality)]);
  const total = parts.reduce((s, [w]) => s + w, 0);
  return Math.round((parts.reduce((s, [w, v]) => s + w * v, 0) / total) * 100);
}

export const mean = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);

/** Average score and entry count of a date range (inclusive). */
export function period(map, from, to) {
  const entries = [...map.values()].filter((c) => c.date >= from && c.date <= to);
  const avg = mean(entries.map(score));
  return { from, to, entries, n: entries.length, days: diffDays(from, to) + 1, score: avg === null ? null : Math.round(avg) };
}

/** Consecutive periods ending with the one that contains `today`, oldest first. unit: 'day' | 'week' | 'month'. */
export function series(map, unit, count, today) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    if (unit === 'day') { const d = addDays(today, -i); out.push(period(map, d, d)); }
    else if (unit === 'week') { const s = addDays(weekStart(today), -7 * i); out.push(period(map, s, addDays(s, 6))); }
    else { const s = addMonths(today, -i); out.push(period(map, s, monthEnd(s))); }
  }
  return out;
}

/** Days in a row with a check-in. If today is still open the streak runs up to yesterday. */
export function streak(map, today) {
  let day = map.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (map.has(day)) { n += 1; day = addDays(day, -1); }
  return n;
}

/** Mean of each answer over a set of entries (sleep only where it was recorded). */
export function averages(entries) {
  const pick = (key) => mean(entries.map((c) => c[key]).filter((v) => typeof v === 'number'));
  return { mood: pick('mood'), energy: pick('energy'), tension: pick('tension'), sleepQuality: pick('sleepQuality'), sleepHours: pick('sleepHours') };
}

/** Word for a score, used next to the number. */
export function scoreWord(value) {
  if (value === null || value === undefined) return '';
  if (value >= 80) return 'Sehr gut';
  if (value >= 62) return 'Gut';
  if (value >= 45) return 'Mittel';
  if (value >= 28) return 'Tief';
  return 'Sehr tief';
}

/** The check-in only shows in profiles that already use it; a new profile never sees it. */
export const checkinEnabled = (data) => (data?.checkins?.length || 0) > 0 || (data?.tombstones?.checkins?.length || 0) > 0;
