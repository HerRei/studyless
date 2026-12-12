// "Kalender" — week / month / agenda views over all calendars (iCloud and local), exams and Wochenplan.
import { swatchPicker } from './colorpicker.js';
import { h } from '../lib/render.js';
import * as store from '../lib/store.js';
import { icon, dot, nav, openDialog, field, toast, pageHead, segmented, select, confirmDialog } from './ui.js';
import {
  DAY_MS, WEEKDAYS, WEEKDAYS_LONG, MONTHS, PALETTE, ymd, hm, startOfDay, addDays, startOfWeek, sameDay, parseYmd,
  localIso, eventRange, calendarsOf, primaryCalendar, eventsBetween, blocksOn, minutes, layoutDay, fmtRange,
} from '../lib/calendar.js';

let mode = 'week';
let anchor = startOfDay(new Date());
const HOUR_PX = 48;
const PREF = 'studyless.agenda.blocks';
const readPref = () => { try { return localStorage.getItem(PREF) === '1'; } catch { return false; } };
const writePref = (v) => { try { localStorage.setItem(PREF, v ? '1' : '0'); } catch { /* storage unavailable */ } };
const narrow = () => window.innerWidth < 760;

/** After a change in an iCloud-linked calendar: push soon so the server can write it to Apple. */
function syncSoon() { nav.syncSoon?.(); }

// ---------------------------------------------------------------- dialogs
export function openEventDialog(eventId = null, preset = {}) {
  const data = store.getData();
  const ev = eventId ? data.events.find((e) => e.id === eventId) : null;
  if (ev?.recurring) {
    const r = eventRange(ev);
    const dlg = openDialog({ title: ev.title || 'Termin', subtitle: 'Teil einer Serie aus Apple Kalender',
      body: h('div', { class: 'ev-readonly' },
        h('div', { class: 'ev-ro-row' }, icon('clock', 15), h('span', null, `${WEEKDAYS_LONG[r.start.getDay()]}, ${r.start.toLocaleDateString('de-CH')}, ${ev.allDay ? 'Ganztägig' : `${hm(r.start)}–${hm(r.end)}`}`)),
        ev.location ? h('div', { class: 'ev-ro-row' }, icon('target', 15), h('span', null, ev.location)) : null,
        ev.notes ? h('div', { class: 'ev-ro-notes selectable' }, ev.notes) : null,
        h('p', { class: 'small', style: 'margin:14px 0 0;color:var(--muted)' }, 'Wiederkehrende Termine werden in Apple Kalender bearbeitet; Änderungen erscheinen hier nach dem nächsten Abgleich.')),
      footer: [h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onClick: () => dlg.close() }, 'Schliessen')] });
    return dlg;
  }
  let cals = calendarsOf(data);
  const r = ev ? eventRange(ev) : null;
  const startDefault = preset.start || (() => { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d; })();
  const endDefault = preset.end || new Date(startDefault.getTime() + 3600_000);
  let allDay = ev ? !!ev.allDay : !!preset.allDay;
  const title = h('input', { class: 'input', type: 'text', maxlength: '240', value: ev?.title || '', placeholder: 'Titel', 'aria-label': 'Titel' });
  const sDate = h('input', { class: 'input', type: 'date', value: ymd(r ? r.start : startDefault), 'aria-label': 'Startdatum' });
  const sTime = h('input', { class: 'input', type: 'time', value: hm(r ? r.start : startDefault), 'aria-label': 'Startzeit' });
  const eDate = h('input', { class: 'input', type: 'date', value: ymd(r ? (allDay ? addDays(r.end, -1) : r.end) : endDefault), 'aria-label': 'Enddatum' });
  const eTime = h('input', { class: 'input', type: 'time', value: hm(r ? r.end : endDefault), 'aria-label': 'Endzeit' });
  const loc = h('input', { class: 'input', type: 'text', maxlength: '500', value: ev?.location || '', placeholder: 'Ort', 'aria-label': 'Ort' });
  const notes = h('textarea', { class: 'input', rows: 3, maxlength: '4000', placeholder: 'Notizen', 'aria-label': 'Notizen' }); notes.value = ev?.notes || '';
  const calOptions = () => cals.map((c) => ({ value: c.id, label: c.name, color: c.color, hint: c.icloudUrl ? 'iCloud' : '' }));
  let calendarId = ev?.calendarId || preset.calendarId || primaryCalendar(data)?.id || '';
  const calSel = select({ options: calOptions(), value: calendarId, placeholder: 'Kalender', ariaLabel: 'Kalender', onChange: (v) => { calendarId = v; } });
  const allDaySwitch = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(allDay), 'aria-label': 'Ganztägig', onClick: () => { allDay = !allDay; allDaySwitch.setAttribute('aria-checked', String(allDay)); paintTimes(); } });
  const paintTimes = () => { sTime.hidden = allDay; eTime.hidden = allDay; };
  paintTimes();
  sDate.addEventListener('change', () => { if (eDate.value < sDate.value) eDate.value = sDate.value; });
  sTime.addEventListener('change', () => { if (sDate.value === eDate.value && eTime.value <= sTime.value) { const [hh, mm] = sTime.value.split(':').map(Number); const d = new Date(2000, 0, 1, hh + 1, mm); eTime.value = hm(d); } });
  const err = h('div', { class: 'field-hint', style: 'color:var(--danger);min-height:16px' });

  const save = () => {
    if (!title.value.trim()) { title.classList.add('invalid'); title.focus(); return; }
    let fields;
    if (allDay) {
      const s = parseYmd(sDate.value), e = addDays(parseYmd(eDate.value || sDate.value), 1);
      if (e <= s) { err.textContent = 'Das Ende liegt vor dem Beginn.'; return; }
      fields = { start: ymd(s), end: ymd(e), allDay: true };
    } else {
      const [sh, sm] = sTime.value.split(':').map(Number), [eh, em] = eTime.value.split(':').map(Number);
      const s = parseYmd(sDate.value); s.setHours(sh, sm);
      const e = parseYmd(eDate.value || sDate.value); e.setHours(eh, em);
      if (e <= s) { err.textContent = 'Das Ende muss nach dem Beginn liegen.'; return; }
      fields = { start: localIso(s), end: localIso(e), allDay: false };
    }
    if (!calendarId) { const c = store.addCalendar({ name: 'Persönlich', color: PALETTE[0], primary: true }); calendarId = c.id; }
    Object.assign(fields, { title: title.value.trim(), location: loc.value.trim(), notes: notes.value.trim(), calendarId });
    if (ev) store.updateEvent(ev.id, fields); else store.addEvent(fields);
    const cal = store.getData().calendars.find((c) => c.id === calendarId);
    if (cal?.icloudUrl) syncSoon();
    dlg.close();
    toast(ev ? 'Termin gespeichert' : 'Termin erstellt');
  };
  const dlg = openDialog({
    title: ev ? 'Termin bearbeiten' : 'Neuer Termin', width: 560,
    body: h('div', { class: 'form-grid ev-form' },
      h('div', { class: 'full' }, field('Titel', title)),
      h('div', { class: 'full ev-when' },
        h('div', { class: 'ev-when-row' }, h('span', { class: 'field-label' }, 'Beginn'), sDate, sTime),
        h('div', { class: 'ev-when-row' }, h('span', { class: 'field-label' }, 'Ende'), eDate, eTime),
        h('label', { class: 'switch-row', style: 'margin-top:4px' }, h('span', null, 'Ganztägig'), allDaySwitch)),
      field('Kalender', calSel.el), field('Ort', loc),
      h('div', { class: 'full' }, field('Notizen', notes)), h('div', { class: 'full' }, err)),
    footer: [
      ev ? h('button', { class: 'btn danger', onClick: async () => {
        if (!await confirmDialog({ title: 'Termin löschen?', message: `„${ev.title}“ wird gelöscht${cals.find((c) => c.id === ev.calendarId)?.icloudUrl ? ' – auch in Apple Kalender' : ''}.`, confirmLabel: 'Löschen', danger: true })) return;
        const linked = cals.find((c) => c.id === ev.calendarId)?.icloudUrl;
        store.deleteEvent(ev.id); if (linked) syncSoon(); dlg.close(); toast('Termin gelöscht');
      } }, 'Löschen') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onClick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', onClick: save }, ev ? 'Speichern' : 'Erstellen'),
    ],
    focus: 'input',
  });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  return dlg;
}

export function openCalendarDialog(calId = null) {
  const data = store.getData();
  const cal = calId ? data.calendars.find((c) => c.id === calId) : null;
  let color = cal?.color || PALETTE[(data.calendars || []).length % PALETTE.length];
  const name = h('input', { class: 'input', type: 'text', maxlength: '120', value: cal?.name || '', placeholder: 'z. B. Uni, Arbeit, Sport', 'aria-label': 'Name' });
  const swatches = swatchPicker({ palette: PALETTE, value: color, onChange: (c) => { color = c; } }).el;
  const paint = () => {};
  paint();
  let primary = cal ? !!cal.primary : !(data.calendars || []).length;
  const primarySwitch = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(primary), 'aria-label': 'Primärer Kalender', disabled: primary, onClick: () => { primary = !primary; primarySwitch.setAttribute('aria-checked', String(primary)); } });
  const dlg = openDialog({
    title: cal ? 'Kalender bearbeiten' : 'Neuer Kalender', subtitle: cal?.icloudUrl ? 'Mit Apple iCloud verbunden' : '', width: 460,
    body: h('div', { class: 'form-grid' }, h('div', { class: 'full' }, field('Name', name)), h('div', { class: 'full' }, field('Farbe', swatches)), h('div', { class: 'full switch-row' }, h('span', null, 'Primär: neue Termine landen hier'), primarySwitch)),
    footer: [
      cal ? h('button', { class: 'btn danger', onClick: async () => {
        const n = data.events.filter((e) => e.calendarId === cal.id).length;
        if (!await confirmDialog({ title: 'Kalender entfernen?', message: cal.icloudUrl ? `„${cal.name}“ wird aus Studyless entfernt (${n} Termine). In Apple Kalender bleibt alles erhalten.` : `„${cal.name}“ und ${n} Termine werden gelöscht.`, confirmLabel: 'Entfernen', danger: true })) return;
        if (cal.icloudUrl) store.updateCalendar(cal.id, { icloudUrl: '' }); // stop syncing first so no deletes reach Apple
        store.deleteCalendar(cal.id); dlg.close();
      } }, 'Entfernen') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onClick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', onClick: () => {
        if (!name.value.trim()) { name.classList.add('invalid'); name.focus(); return; }
        let id = cal?.id;
        if (cal) store.updateCalendar(id, { name: name.value.trim(), color });
        else id = store.addCalendar({ name: name.value.trim(), color }).id;
        if (primary && !cal?.primary) store.setPrimaryCalendar(id);
        dlg.close();
      } }, cal ? 'Speichern' : 'Erstellen'),
    ],
    focus: 'input',
  });
  return dlg;
}

// ---------------------------------------------------------------- items per day (events + exams + todos + blocks)
function dayItems(data, from, to, withBlocks) {
  const items = eventsBetween(data, from, to);
  for (const ex of data.exams || []) {
    if (!ex.date) continue;
    const d = parseYmd(ex.date);
    if (d >= from && d < to) items.push({ id: `exam:${ex.id}`, kind: 'exam', title: `${ex.course}, ${ex.title}`, allDay: true, _start: d, _end: addDays(d, 1), _color: ex.color || 'var(--accent)', exam: ex });
  }
  for (const t of data.todos || []) {
    if (t.completed || !t.dueDate) continue;
    const d = parseYmd(t.dueDate);
    if (d >= from && d < to) items.push({ id: `todo:${t.id}`, kind: 'todo', title: t.title, allDay: true, _start: d, _end: addDays(d, 1), _color: 'var(--muted)' });
  }
  if (withBlocks) for (let d = new Date(from); d < to; d = addDays(d, 1)) {
    for (const b of blocksOn(data, d)) {
      const s = new Date(d); s.setHours(0, minutes(b.startTime)); const e = new Date(d); e.setHours(0, minutes(b.endTime));
      items.push({ id: `block:${b.id}:${ymd(d)}`, kind: 'block', title: b.title, allDay: false, _start: s, _end: e, _color: b.color || 'var(--muted)', block: b });
    }
  }
  return items.sort((a, b) => Number(!!b.allDay) - Number(!!a.allDay) || a._start - b._start || a._end - b._end);
}
function openItem(it) {
  if (it.kind === 'exam') nav.go('calendar', { focus: it.exam.id });
  else if (it.kind === 'todo') nav.go('todos');
  else if (it.kind === 'block') nav.go('weekplan');
  else openEventDialog(it.id);
}
const chip = (it) => h('button', { class: `ag-chip k-${it.kind || 'event'}`, dataset: { item: it.id }, style: { '--c': it._color }, title: it.title, onClick: (e) => { e.stopPropagation(); openItem(it); } },
  it.kind === 'todo' ? icon('check', 11) : null, h('span', { class: 'ellip' }, it.title || '(Ohne Titel)'));

// ---------------------------------------------------------------- week
function weekView(data, withBlocks) {
  const days = narrow() ? 1 : 7;
  const from = days === 7 ? startOfWeek(anchor) : startOfDay(anchor), to = addDays(from, days);
  const items = dayItems(data, from, to, withBlocks);
  const today = new Date();
  const cols = [];
  const allDayRow = h('div', { class: 'ag-allday', style: { '--days': days } }, h('div', { class: 'ag-gutter small' }, 'ganzt.'));
  const head = h('div', { class: 'ag-head', style: { '--days': days } }, h('div', { class: 'ag-gutter' }));
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i), next = addDays(d, 1);
    head.append(h('button', { class: `ag-day-head ${sameDay(d, today) ? 'today' : ''}`, onClick: () => { anchor = d; if (!narrow()) { mode = 'day'; } nav.go('agenda'); } }, h('span', null, WEEKDAYS[d.getDay()]), h('b', null, String(d.getDate()))));
    const allDay = items.filter((it) => it.allDay && it._start < next && it._end > d);
    allDayRow.append(h('div', { class: 'ag-allday-cell' }, allDay.map(chip)));
    const timed = layoutDay(items.filter((it) => !it.allDay && it._start < next && it._end > d).map((it) => ({ ...it, _start: it._start < d ? d : it._start, _end: it._end > next ? next : it._end })));
    const col = h('div', { class: `ag-col ${sameDay(d, today) ? 'today' : ''}`, onClick: (e) => {
      if (e.target !== col) return;
      const rect = col.getBoundingClientRect(), y = (e.clientY - rect.top) / rect.height * 24 * 60;
      const s = new Date(d); s.setHours(0, Math.floor(y / 30) * 30);
      openEventDialog(null, { start: s, end: new Date(s.getTime() + 3600_000) });
    } });
    for (const it of timed) {
      const top = (it._start - d) / 60000 / 60 * HOUR_PX, height = Math.max(18, (it._end - it._start) / 60000 / 60 * HOUR_PX - 2);
      col.append(h('button', {
        class: `ag-ev k-${it.kind || 'event'} ${height < 34 ? 'short' : ''}`, dataset: { item: it.id },
        style: { top: `${top}px`, height: `${height}px`, left: `calc(${(it._col / it._cols) * 100}% + 2px)`, width: `calc(${100 / it._cols}% - 4px)`, '--c': it._color },
        title: `${it.title}\n${fmtRange(it)}${it.location ? `\n${it.location}` : ''}`,
        onClick: (e) => { e.stopPropagation(); openItem(it); },
      }, h('b', { class: 'ellip' }, it.title || '(Ohne Titel)'), height >= 34 ? h('span', { class: 'ellip' }, `${hm(it._start)}–${hm(it._end)}${it.location ? `, ${it.location}` : ''}`) : null));
    }
    if (sameDay(d, today)) { const m = today.getHours() * 60 + today.getMinutes(); col.append(h('div', { class: 'ag-now', style: { top: `${m / 60 * HOUR_PX}px` } })); }
    cols.push(col);
  }
  const hours = h('div', { class: 'ag-hours' }, Array.from({ length: 24 }, (_, i) => h('span', { style: { top: `${i * HOUR_PX}px` } }, i ? `${String(i).padStart(2, '0')}:00` : '')));
  const grid = h('div', { class: 'ag-grid', style: { '--days': days, height: `${24 * HOUR_PX}px` } }, hours, ...cols);
  const scroller = h('div', { class: 'ag-scroll' }, grid);
  return { el: h('div', { class: 'ag-week' }, head, allDayRow, scroller), afterMount: () => { scroller.scrollTop = 7 * HOUR_PX - 8; } };
}

// ---------------------------------------------------------------- month
function monthView(data, withBlocks) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1), from = startOfWeek(first), to = addDays(from, 42);
  const items = dayItems(data, from, to, false); // blocks would fill every cell
  const today = new Date();
  const grid = h('div', { class: 'ag-month' }, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => h('div', { class: 'ag-mwd' }, d)));
  for (let i = 0; i < 42; i++) {
    const d = addDays(from, i), next = addDays(d, 1);
    const list = items.filter((it) => it._start < next && it._end > d);
    const cell = h('div', { class: `ag-mcell ${d.getMonth() !== first.getMonth() ? 'out' : ''} ${sameDay(d, today) ? 'today' : ''}`, onDblclick: () => openEventDialog(null, { start: (() => { const s = new Date(d); s.setHours(9); return s; })() }) },
      h('button', { class: 'ag-mnum', onClick: () => { anchor = d; mode = 'day'; nav.go('agenda'); } }, String(d.getDate())),
      ...list.slice(0, 3).map((it) => h('button', { class: `ag-mitem k-${it.kind || 'event'}`, style: { '--c': it._color }, onClick: (e) => { e.stopPropagation(); openItem(it); } },
        it.allDay ? null : h('span', { class: 'ag-mtime' }, hm(it._start)), h('span', { class: 'ellip' }, it.title || '(Ohne Titel)'))),
      list.length > 3 ? h('button', { class: 'ag-more', onClick: () => { anchor = d; mode = 'day'; nav.go('agenda'); } }, `+${list.length - 3} weitere`) : null);
    grid.append(cell);
  }
  return { el: grid };
}

// ---------------------------------------------------------------- day / agenda list
function listView(data, withBlocks, days) {
  const from = startOfDay(anchor), to = addDays(from, days);
  const items = dayItems(data, from, to, withBlocks);
  const wrap = h('div', { class: 'ag-list' });
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i), next = addDays(d, 1);
    const list = items.filter((it) => it._start < next && it._end > d);
    if (!list.length && days > 1) continue;
    wrap.append(h('section', { class: `ag-lday ${sameDay(d, new Date()) ? 'today' : ''}` },
      h('div', { class: 'ag-lhead' }, h('b', null, `${WEEKDAYS_LONG[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}`), h('span', { class: 'small' }, list.length ? `${list.length} ${list.length === 1 ? 'Eintrag' : 'Einträge'}` : 'Frei')),
      list.length ? list.map((it) => h('button', { class: `ag-litem k-${it.kind || 'event'}`, dataset: { item: it.id }, style: { '--c': it._color }, onClick: () => openItem(it) },
        h('span', { class: 'ag-ltime' }, it.allDay ? 'ganztägig' : hm(it._start < d ? d : it._start)),
        h('i', { class: 'ag-lbar' }),
        h('span', { class: 'grow' }, h('b', { class: 'ellip' }, it.title || '(Ohne Titel)'), h('span', { class: 'small ellip' }, [it.allDay ? '' : `${hm(it._start)}–${hm(it._end)}`, it.location, it.kind === 'exam' ? 'Prüfung' : it.kind === 'todo' ? 'Aufgabe fällig' : it.kind === 'block' ? 'Wochenplan' : ''].filter(Boolean).join(', ')))))
        : h('div', { class: 'small ag-free' }, 'Keine Termine.')));
  }
  if (!wrap.childElementCount) wrap.append(h('div', { class: 'small ag-free' }, 'In den nächsten Wochen ist nichts eingetragen.'));
  return { el: wrap };
}

// ---------------------------------------------------------------- side panel
function sidePanel(data, withBlocks, rerender) {
  const cals = calendarsOf(data);
  const mini = (() => {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1), from = startOfWeek(first), today = new Date();
    const evDays = new Set(eventsBetween(data, from, addDays(from, 42)).flatMap((e) => { const out = []; for (let d = startOfDay(e._start); d < e._end; d = addDays(d, 1)) out.push(ymd(d)); return out; }));
    return h('div', { class: 'panel mc' },
      h('div', { class: 'mc-head' }, h('span', null, `${MONTHS[first.getMonth()]} ${first.getFullYear()}`),
        h('div', { class: 'mc-nav' }, h('button', { class: 'icon-btn plain', 'aria-label': 'Vorheriger Monat', onClick: () => { anchor = new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1); rerender(); } }, icon('chevL', 13)),
          h('button', { class: 'icon-btn plain', 'aria-label': 'Nächster Monat', onClick: () => { anchor = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1); rerender(); } }, icon('chevR', 13)))),
      h('div', { class: 'mc-grid' }, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((x) => h('span', { class: 'mc-wd' }, x)),
        Array.from({ length: 42 }, (_, i) => { const d = addDays(from, i); return h('button', { class: `mc-day ${d.getMonth() !== first.getMonth() ? 'out' : ''} ${sameDay(d, today) ? 'today' : ''} ${evDays.has(ymd(d)) ? 'has-ev' : ''}`, onClick: () => { anchor = d; rerender(); } }, String(d.getDate())); })));
  })();
  const calList = h('div', { class: 'panel ag-cals' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Kalender'), h('button', { class: 'icon-btn plain', 'aria-label': 'Kalender hinzufügen', title: 'Kalender hinzufügen', onClick: () => openCalendarDialog() }, icon('plus', 14))),
    cals.length ? cals.map((c) => h('div', { class: 'ag-cal' },
      h('button', { class: `ag-cal-toggle ${c.hidden ? 'off' : ''}`, role: 'checkbox', 'aria-checked': String(!c.hidden), 'aria-label': `${c.name} anzeigen`, style: { '--c': c.color || 'var(--accent)' }, onClick: () => store.updateCalendar(c.id, { hidden: !c.hidden }) }, c.hidden ? null : icon('check', 11)),
      h('span', { class: 'grow ellip' }, c.name),
      c.icloudUrl && !c.primary ? h('span', { class: 'tag' }, 'iCloud') : null,
      c.primary ? h('span', { class: 'tag accent' }, 'Primär') : null,
      h('button', { class: 'icon-btn plain ag-cal-edit', 'aria-label': `${c.name} bearbeiten`, onClick: () => openCalendarDialog(c.id) }, icon('edit', 12))))
      : h('div', { class: 'small', style: 'padding:12px 16px;color:var(--muted)' }, 'Noch kein Kalender.'),
    h('div', { class: 'ag-cal-foot' },
      h('label', { class: 'switch-row' }, h('span', null, 'Wochenplan einblenden'), h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(withBlocks), 'aria-label': 'Wochenplan einblenden', onClick: () => { writePref(!withBlocks); rerender(); } })),
      h('button', { class: 'btn sm ghost', onClick: () => nav.go('settings', { section: 'calendar' }) }, icon('sync', 13), 'iCloud-Abgleich')));
  return h('aside', { class: 'ag-side' }, mini, calList);
}

/** Highlight one item after a jump (Heute): scroll to it and pulse it once. */
function spotlight(root, id) {
  if (!id) return;
  const el = [...root.querySelectorAll('[data-item]')].find((x) => x.dataset.item === id);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('ag-spot');
  setTimeout(() => el.classList.remove('ag-spot'), 2400);
}

export function mount(params = {}) {
  const data = store.getData();
  const withBlocks = readPref();
  let spotId = null;
  if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
    anchor = parseYmd(params.date);
    if (mode === 'month') mode = 'week';
  }
  if (params.sessionId || params.eventId) {
    const ses = params.sessionId ? (data.studysessions || []).find((x) => x.id === params.sessionId) : null;
    spotId = params.eventId || ses?.eventId || null;
    const ev = spotId && (data.events || []).find((e) => e.id === spotId);
    if (ev && !params.date && ev.start) anchor = startOfDay(new Date(ev.start));
  }
  const rerender = () => nav.go('agenda');
  const effective = narrow() && mode === 'week' ? 'list' : mode;
  const view = effective === 'month' ? monthView(data, withBlocks) : effective === 'day' ? listView(data, withBlocks, 1) : effective === 'list' ? listView(data, withBlocks, 21) : weekView(data, withBlocks);
  const step = (dir) => { anchor = mode === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1) : addDays(anchor, dir * (mode === 'day' || narrow() ? 1 : 7)); rerender(); };
  const from = mode === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth(), 1) : mode === 'day' || narrow() ? anchor : startOfWeek(anchor);
  const label = mode === 'month' ? `${MONTHS[from.getMonth()]} ${from.getFullYear()}`
    : mode === 'day' || narrow() ? `${WEEKDAYS_LONG[from.getDay()]}, ${from.getDate()}. ${MONTHS[from.getMonth()]}`
      : (() => { const to = addDays(from, 6); return from.getMonth() === to.getMonth() ? `${from.getDate()}.–${to.getDate()}. ${MONTHS[to.getMonth()]} ${to.getFullYear()}` : `${from.getDate()}. ${MONTHS[from.getMonth()].slice(0, 3)} – ${to.getDate()}. ${MONTHS[to.getMonth()].slice(0, 3)} ${to.getFullYear()}`; })();
  const toolbar = h('div', { class: 'ag-toolbar' },
    h('div', { class: 'row', style: 'gap:6px' },
      h('button', { class: 'btn sm', onClick: () => { anchor = startOfDay(new Date()); rerender(); } }, 'Heute'),
      h('button', { class: 'icon-btn', 'aria-label': 'Zurück', onClick: () => step(-1) }, icon('chevL', 14)),
      h('button', { class: 'icon-btn', 'aria-label': 'Weiter', onClick: () => step(1) }, icon('chevR', 14)),
      h('b', { class: 'ag-label' }, label)),
    narrow() ? null : segmented([{ value: 'day', label: 'Tag' }, { value: 'week', label: 'Woche' }, { value: 'month', label: 'Monat' }], mode, (v) => { mode = v; rerender(); }));
  const head = pageHead({ iconName: 'agenda', eyebrow: calendarsOf(data).some((c) => c.icloudUrl) ? 'Mit Apple iCloud synchronisiert' : `${(data.events || []).length} Termine`, title: 'Kalender',
    actions: [h('button', { class: 'btn primary', onClick: () => openEventDialog(null, mode === 'day' ? { start: (() => { const s = new Date(anchor); s.setHours(9); return s; })() } : {}) }, icon('plus', 14), 'Termin')] });
  const el = h('div', { class: 'page agenda-page' }, head, h('div', { class: 'ag-layout' }, h('section', { class: 'panel ag-main' }, toolbar, view.el), sidePanel(data, withBlocks, rerender)));
  return { el, afterMount: () => { view.afterMount?.(); if (spotId) requestAnimationFrame(() => setTimeout(() => spotlight(el, spotId), 80)); } };
}
