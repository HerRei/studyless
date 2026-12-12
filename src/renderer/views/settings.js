// "Einstellungen"
import { h, shortcut, platform } from '../lib/render.js';
import * as store from '../lib/store.js';
import { icon, segmented, select, toast, confirmDialog, pageHead, openDialog, field } from './ui.js';
import { ACCENTS, STYLES, getAccent, setAccent, isCustomAccent, getStyle, setStyle, applyAccent, getAccent2, setAccent2, applyAccent2, getAurora, setAurora, onAppearance } from '../lib/accent.js';
import { colorPicker } from './colorpicker.js';
import { LANGS, getLang, setLang } from '../lib/i18n.js';
import { calendarSection } from './calendarSettings.js';

/** Live miniature of a style in the current mode: it carries its own data-style / data-theme, so tokens.css styles it. */
export const stylePreview = (id) => h('span', { class: 'sp', 'data-style': id, 'data-theme': document.documentElement.dataset.theme || 'dark', 'aria-hidden': 'true' },
  h('span', { class: 'sp-side' }, h('i'), h('i'), h('i'), h('i'), h('i')),
  h('span', { class: 'sp-main' },
    h('i', { class: 'sp-h' }), h('span', { class: 'sp-strip' }, h('i'), h('i'), h('i')), h('span', { class: 'sp-rows' }, h('i'), h('i'), h('i')), h('i', { class: 'sp-btn' }),
    h('i', { class: 'sp-tile hero' }), h('i', { class: 'sp-tile' }), h('i', { class: 'sp-tile' }), h('i', { class: 'sp-tile' }), h('i', { class: 'sp-tile' })));

export function mount(params = {}) {
  const data = store.getData();
  const s = data.settings;
  const set = (patch) => store.updateSettings(patch);
  const api = window.api;

  const row = (label, desc, control) => h('div', { class: 'set-row' }, h('div', null, h('div', { class: 'lbl' }, label), desc ? h('div', { class: 'desc' }, desc) : null), control);

  const retOut = h('output', null, `${Math.round(s.targetRetention * 100)} %`);
  const ret = h('input', { type: 'range', min: '80', max: '98', step: '1', value: String(Math.round(s.targetRetention * 100)), 'aria-label': 'Ziel-Retention' });
  ret.addEventListener('input', () => { retOut.textContent = `${ret.value} %`; });
  ret.addEventListener('change', () => set({ targetRetention: Number(ret.value) / 100 }));

  const num = h('input', { type: 'number', min: '1', max: '500', value: String(s.maxNewPerDay), 'aria-label': 'Maximale neue Karten pro Tag' });
  const commitNum = () => { const v = Math.max(1, Math.min(500, Math.round(Number(num.value) || s.maxNewPerDay))); num.value = String(v); if (v !== s.maxNewPerDay) set({ maxNewPerDay: v }); };
  num.addEventListener('change', commitNum);
  const stepper = h('div', { class: 'stepper' },
    h('button', { 'aria-label': 'Weniger', onClick: () => { num.value = String(Number(num.value) - 5); commitNum(); } }, '−'),
    num,
    h('button', { 'aria-label': 'Mehr', onClick: () => { num.value = String(Number(num.value) + 5); commitNum(); } }, '+'));

  const hours = Array.from({ length: 9 }, (_, i) => ({ value: i, label: `${String(i).padStart(2, '0')}:00 Uhr` }));
  const hourSel = select({ options: hours, value: s.dayStartHour, ariaLabel: 'Tagesbeginn', onChange: (v) => set({ dayStartHour: v }) });
  hourSel.el.style.width = '150px';

  const nameInput = h('input', { class: 'input', type: 'text', maxlength: '60', value: store.profile().name || '', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Name' });
  nameInput.addEventListener('change', () => store.setProfile({ name: nameInput.value.trim() }));

  // study window (HH:MM): free time for the time buffer
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const timeInput = (key, def, label) => {
    const inp = h('input', { class: 'input mono set-time', type: 'text', inputmode: 'numeric', maxlength: '5', placeholder: def, value: s[key] || def, 'aria-label': label });
    inp.addEventListener('change', () => { inp.value = inp.value.trim().replace(/^(\d):/, '0$1:').replace(/^(\d\d)(\d\d)$/, '$1:$2'); if (HHMM.test(inp.value)) { inp.classList.remove('invalid'); if (inp.value !== (s[key] || def)) set({ [key]: inp.value }); } else inp.classList.add('invalid'); });
    return inp;
  };
  const winStart = timeInput('studyWindowStart', '08:00', 'Lernfenster Beginn');
  const winEnd = timeInput('studyWindowEnd', '22:00', 'Lernfenster Ende');
  const studyWindow = h('div', { class: 'set-window' }, winStart, h('span', { class: 'small' }, 'bis'), winEnd);
  const boost = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(!!s.quizBoost), 'aria-label': 'Falsche Quizantworten früher fällig',
    onClick: () => { const v = boost.getAttribute('aria-checked') !== 'true'; boost.setAttribute('aria-checked', String(v)); set({ quizBoost: v }); } });

  const themeSeg = segmented([{ value: 'system', label: 'System' }, { value: 'light', label: 'Hell' }, { value: 'dark', label: 'Dunkel' }], s.theme, (v) => set({ theme: v }));

  const langSeg = segmented(LANGS.map((l) => ({ value: l.id, label: l.label })), getLang(), (v) => setLang(v));

  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const swatches = h('div', { class: 'accent-row', role: 'group', 'aria-label': 'Primärakzent' });
  const swatches2 = h('div', { class: 'accent-row', role: 'group', 'aria-label': 'Sekundärakzent' });
  const styleGrid = h('div', { class: 'style-grid', role: 'group', 'aria-label': 'Stil' });
  const openCustom = (second = false) => {
    const get = second ? getAccent2 : getAccent; const apply = second ? applyAccent2 : applyAccent; const save = second ? setAccent2 : setAccent;
    const before = get();
    const preset = ACCENTS.find((a) => a.id === before);
    let picked = /^#/.test(before) ? before : (preset?.[isDark() ? 'dark' : 'light'] || getComputedStyle(document.documentElement).getPropertyValue(second ? '--accent2' : '--accent').trim() || ACCENTS[0].dark);
    if (!/^#[0-9a-f]{6}$/i.test(picked)) picked = ACCENTS[0].dark;
    const picker = colorPicker({ value: picked, onChange: (hex) => { picked = hex; apply(hex); } });
    let dlg, kept = false;
    const done = (keep) => { kept = keep; if (keep) save(picked); dlg.close(); paint(); };
    dlg = openDialog({ title: second ? 'Sekundärakzent' : 'Primärakzent', subtitle: 'Helligkeit passt sich je Modus an.', width: 560, onClose: () => { if (!kept) apply(before); },
      body: picker.el,
      footer: [h('span', { class: 'spacer' }), h('button', { class: 'btn', onClick: () => done(false) }, 'Abbrechen'), h('button', { class: 'btn primary', onClick: () => done(true) }, 'Übernehmen')] });
  };
  const chooseStyle = (id) => {
    const mode = setStyle(id);
    // first switch to a style: its preferred mode, unless the user follows the system
    if (mode && store.settings().theme !== 'system' && store.settings().theme !== mode) set({ theme: mode });
    paint();
  };
  const accentPreview = h('span', { class: 'accent-preview', 'aria-hidden': 'true' });
  const paint = () => {
    const current = getAccent(), style = getStyle();
    const sw = (a, pressed, onClick) => h('button', { class: 'accent-swatch', type: 'button', title: a.label, 'aria-label': a.label, 'aria-pressed': String(pressed), style: { '--sw': isDark() ? a.dark : a.light }, onClick });
    swatches.replaceChildren(
      ...ACCENTS.map((a) => sw(a, a.id === current, () => { setAccent(a.id); paint(); })),
      h('button', { class: 'accent-custom', type: 'button', title: 'Eigene Farbe', 'aria-label': 'Eigene Farbe', 'aria-pressed': String(isCustomAccent(current)), onClick: () => openCustom(false) }));
    const second = getAccent2();
    swatches2.replaceChildren(
      h('button', { class: 'accent-auto', type: 'button', title: 'Automatisch: Nachbarton des Primärakzents', 'aria-label': 'Automatisch', 'aria-pressed': String(second === 'auto'), onClick: () => { setAccent2('auto'); paint(); } }, 'Auto'),
      ...ACCENTS.map((a) => sw(a, a.id === second, () => { setAccent2(a.id); paint(); })),
      h('button', { class: 'accent-custom', type: 'button', title: 'Eigene Farbe', 'aria-label': 'Eigene Farbe', 'aria-pressed': String(/^#/.test(second)), onClick: () => openCustom(true) }));
    accentPreview.replaceChildren(h('i', { class: 'ap-1' }), h('i', { class: 'ap-2' }), h('i', { class: 'ap-mix' }));
    styleGrid.replaceChildren(...STYLES.map((st) => h('button', { class: 'style-card', type: 'button', 'aria-pressed': String(st.id === style), onClick: () => chooseStyle(st.id) },
      stylePreview(st.id), h('span', null, h('b', null, st.label), h('small', null, st.text)))));
    auroraRows.forEach((r) => { r.hidden = style !== 'aurora'; });
  };

  const aur = getAurora();
  const intOut = h('output', null, `${Math.round(aur.intensity * 100)} %`);
  const intRange = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(aur.intensity * 100)), 'aria-label': 'Aurora-Intensität' });
  intRange.addEventListener('input', () => { intOut.textContent = `${intRange.value} %`; setAurora({ intensity: Number(intRange.value) / 100 }); });
  const speedOut = h('output', null, `${aur.speed} s`);
  const speedRange = h('input', { type: 'range', min: '14', max: '90', step: '2', value: String(aur.speed), 'aria-label': 'Aurora-Tempo' });
  speedRange.addEventListener('input', () => { speedOut.textContent = `${speedRange.value} s`; setAurora({ speed: Number(speedRange.value) }); });
  const auroraRows = [
    row('Aurora-Intensität', 'Pro Gerät.', h('div', { class: 'slider-wrap' }, intRange, intOut)),
    row('Aurora-Tempo', 'Sekunden pro Zyklus.', h('div', { class: 'slider-wrap' }, speedRange, speedOut)),
  ];
  paint();
  const offAppearance = onAppearance(() => { if (!styleGrid.isConnected) { offAppearance(); observer.disconnect(); return; } paint(); });
  const observer = new MutationObserver(() => { if (!styleGrid.isConnected) { observer.disconnect(); offAppearance(); return; } paint(); });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const exportBtn = h('button', { class: 'btn', onClick: async () => {
    if (api?.exportBackup) { const p = await api.exportBackup(store.getData()); if (p) toast('Backup gespeichert'); }
    else {
      const blob = new Blob([JSON.stringify(store.getData(), null, 2)], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'studyless-backup.json' });
      document.body.append(a); a.click(); a.remove(); toast('Backup exportiert');
    }
  } }, icon('download', 14), 'Backup exportieren');
  const importBtn = h('button', { class: 'btn', onClick: async () => {
    if (!api?.importBackup) { toast('Backup-Import ist nur in der App verfügbar.'); return; }
    const d = await api.importBackup();
    if (!d) return;
    const ok = await confirmDialog({ title: 'Backup einspielen?', message: `Das Backup enthält ${d.cards.length} Karten in ${d.decks.length} Decks und ${d.exams.length} Prüfungen. Alle aktuellen Daten werden ersetzt.`, confirmLabel: 'Ersetzen', danger: true });
    if (ok) { store.replaceData(d); toast('Backup eingespielt'); }
  } }, 'Backup einspielen …');

  const section = (title, ...rows) => h('div', { class: 'set-section' }, h('div', { class: 'set-title' }, title), h('div', { class: 'panel' }, rows));

  const syncSection = (...rows) => { const el = section('Synchronisation (optional)', ...rows); el.id = 'settings-sync'; return el; };
  const syncUrl = h('input', { class: 'input mono', type: 'url', value: '', 'aria-label': 'Sync-Adresse' });
  const deviceId = h('input', { class: 'input mono', type: 'text', value: api?.deviceId || 'Nur in der Desktop-App verfügbar', readonly: '', 'aria-label': 'Geräte-ID' });
  const syncToken = h('input', { class: 'input mono', type: 'password', value: '', placeholder: 'Gerätetoken', autocomplete: 'off', 'aria-label': 'Gerätetoken' });
  const syncInfo = h('span', { class: 'small' }, 'Nicht verbunden, Daten nur auf diesem Gerät');
  const saveSync = h('button', { class: 'btn', onClick: async () => {
    try {
      if (!api?.sync) throw new Error('Sync ist nur in der Desktop-App verfügbar.');
      const current = await api.sync.getConfig();
      if (!syncUrl.value.trim() || (!syncToken.value.trim() && !current.configured)) { toast('Sync-Adresse und Gerätetoken eingeben.', { kind: 'warn' }); return; }
      const result = await api.sync.configure({ url: syncUrl.value.trim(), token: syncToken.value.trim() });
      syncToken.value = ''; syncInfo.textContent = result.message;
      toast('Sync-Einstellungen gespeichert');
      await window.runStudylessSync?.();
      store.notify('sync-config');
    } catch (error) { toast(error?.message || 'Sync konnte nicht eingerichtet werden.', { kind: 'warn', duration: 8000 }); }
  } }, 'Verbinden');
  const syncNow = h('button', { class: 'btn', onClick: async () => { const result = await window.runStudylessSync?.(); if (result?.message) toast(result.message); } }, icon('sync', 14), 'Jetzt synchronisieren');
  const unpair = h('button', { class: 'btn danger', onClick: async () => {
    if (!api?.sync) return;
    const ok = await confirmDialog({ title: 'Dieses Gerät trennen?', message: 'Das lokale Gerätetoken und der Sync-Cursor werden entfernt. Deine lokalen Lerndaten bleiben erhalten.', confirmLabel: 'Gerät trennen', danger: true });
    if (!ok) return;
    await api.sync.unpair(); toast('Gerät vom Sync getrennt'); window.runStudylessSync?.(); store.notify('sync-config');
  } }, 'Trennen');
  // One button instead of address + token + matching device id: the pairing link `node server/cli.js provision` prints
  // (studyless://pair?server=…#token=…). Data that never synced takes the token's device id, after a backup.
  const ipcMessage = (e, fallback) => String(e?.message || fallback).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
  const pairDialog = () => {
    const link = h('textarea', { class: 'input mono set-pair-link', rows: 3, maxlength: '4000', placeholder: 'studyless://pair?server=…#token=…', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Pairing-Link' });
    const err = h('p', { class: 'small set-err', role: 'alert' });
    let dlg;
    const connect = async () => {
      err.textContent = ''; go.disabled = true; go.textContent = 'Verbinde …';
      try {
        const p = await api.sync.pairCheck(link.value);
        const moved = p.deviceId !== p.currentDeviceId;
        if (moved) {
          if (p.hasSynced) throw new Error(`Diese Daten synchronisieren schon als «${p.currentDeviceId}», das Token gehört zu «${p.deviceId}». Erstelle auf dem Server ein Token für dieses Gerät: node server/cli.js provision ${p.currentDeviceId} <Name>`);
          await store.adoptDeviceId(p.currentDeviceId, p.deviceId);
          try { await api.sync.pairAdopt(p.deviceId); } catch (e) { await store.adoptDeviceId(p.deviceId, p.currentDeviceId); throw e; }
        }
        await api.sync.configure({ url: p.url, token: p.token });
        dlg.close();
        if (moved) { sessionStorage.setItem('studyless.paired', p.deviceId); location.reload(); return; } // new operations need the new id: start fresh, the startup sync follows
        toast('Mit dem Sync-Server verbunden');
        await window.runStudylessSync?.();
        store.notify('sync-config');
      } catch (e) {
        err.textContent = ipcMessage(e, 'Verbinden fehlgeschlagen');
        go.disabled = false; go.textContent = 'Verbinden';
      }
    };
    const go = h('button', { class: 'btn primary', type: 'button', onClick: connect }, 'Verbinden');
    dlg = openDialog({
      title: 'Mit Sync-Server verbinden',
      subtitle: 'Den Link gibt «node server/cli.js provision <Gerät> <Name>» auf dem Server aus, wenn SYNC_URL gesetzt ist.',
      width: 520,
      body: h('div', { class: 'set-pair' }, field('Pairing-Link', link, { hint: 'Hat dieses Gerät noch nie synchronisiert, übernimmt es die Geräte-ID des Tokens. Vorher wird ein Backup angelegt.' }), err),
      footer: [h('span', { class: 'spacer' }), h('button', { class: 'btn', type: 'button', onClick: () => dlg.close() }, 'Abbrechen'), go],
      focus: 'textarea',
    });
  };
  const pairBtn = api?.sync?.pairCheck ? h('button', { class: 'btn primary', type: 'button', onClick: pairDialog }, icon('sync', 14), 'Mit Sync-Server verbinden') : null;

  api?.sync?.getConfig?.().then((cfg) => { if (cfg.url) syncUrl.value = cfg.url; syncInfo.textContent = cfg.configured ? (cfg.secureStorage ? 'Verbunden, Token verschlüsselt gespeichert' : 'Verbunden, Token nur für diese Sitzung') : 'Nicht verbunden, Daten nur auf diesem Gerät'; }).catch(() => {});

  const providerUrl = h('input', { class: 'input mono', type: 'url', value: 'https://api.openai.com', placeholder: 'https://api.openai.com', 'aria-label': 'API-Basisadresse' });
  const providerModel = h('input', { class: 'input mono', type: 'text', value: '', placeholder: 'z. B. gpt-5-mini', maxlength: '200', 'aria-label': 'Modell' });
  const providerKey = h('input', { class: 'input mono', type: 'password', value: '', placeholder: 'API-Key', maxlength: '1000', autocomplete: 'off', 'aria-label': 'API-Key' });
  const providerInfo = h('span', { class: 'small' }, 'Noch nicht eingerichtet');
  const saveProvider = h('button', { class: 'btn', onClick: async () => {
    try {
      if (!api?.assistant) throw new Error('Der Assistent ist nur in der Desktop-App verfügbar.');
      const current = await api.assistant.getConfig();
      if (!providerUrl.value.trim() || !providerModel.value.trim() || (!providerKey.value.trim() && !current.configured)) { toast('API-Adresse, Modell und API-Key eingeben.', { kind: 'warn' }); return; }
      const result = await api.assistant.configure({ provider: 'OpenAI compatible', baseURL: providerUrl.value.trim(), model: providerModel.value.trim(), key: providerKey.value.trim() });
      providerKey.value = ''; providerInfo.textContent = result.message; toast('Assistent konfiguriert');
    } catch (error) { toast(error?.message || 'API-Konfiguration konnte nicht gespeichert werden.', { kind: 'warn', duration: 8000 }); }
  } }, 'API speichern');
  api?.assistant?.getConfig?.().then((cfg) => { if (cfg.baseURL) providerUrl.value = cfg.baseURL; if (cfg.model) providerModel.value = cfg.model; providerInfo.textContent = cfg.configured ? (cfg.secureStorage ? 'API-Key verschlüsselt gespeichert' : 'API-Key nur für diese Sitzung') : 'Noch nicht eingerichtet'; }).catch(() => {});

  return {
    afterMount: () => { if (['calendar', 'sync'].includes(params.section)) document.getElementById(`settings-${params.section}`)?.scrollIntoView({ block: 'start' }); },
    el: h('div', { class: 'page', style: { maxWidth: '820px' } },
      pageHead({ eyebrow: `Studyless ${api?.version || ''}`.trim(), title: 'Einstellungen' }),
      section('Profil', row('Name', null, h('div', { class: 'set-stack' }, nameInput))),
      section('Darstellung',
        h('div', { class: 'set-row' }, h('div', null, h('div', { class: 'lbl' }, 'Stil'), h('div', { class: 'desc' }, 'Pro Gerät. Jeder Stil hell und dunkel.')))
        , styleGrid,
        row('Modus', platform === 'web' ? 'System folgt dem Gerät.' : `System folgt ${platform === 'darwin' ? 'macOS' : 'Windows'}.`, themeSeg),
        row('Primärakzent', 'Auswahl, Fortschritt, Fokus.', swatches),
        row('Sekundärakzent', 'Verläufe, Aurora-Licht, Pausen.', h('div', { class: 'set-stack' }, swatches2, accentPreview)),
        ...auroraRows,
        row('Sprache', null, langSeg)),
      calendarSection(row, section),
      section('Lernen',
        row('Ziel-Retention', 'Standard; je Prüfung anpassbar.', h('div', { class: 'slider-wrap' }, ret, retOut)),
        row('Neue Karten pro Tag', 'Höchstens, je Prüfung.', stepper),
        row('Tagesbeginn', 'Davor zählt zum Vortag.', hourSel.el),
        row('Lernfenster', 'Zählt als freie Zeit.', studyWindow),
        row('Falsche Quizantworten früher fällig', 'Probeklausur.', boost)),
      syncSection(
        pairBtn ? row('Pairing-Link', 'Adresse, Token und Geräte-ID in einem Schritt.', pairBtn) : null,
        row('Geräte-ID', 'Für das Gerätetoken.', deviceId),
        row('Tailscale-Adresse', 'HTTPS im Tailnet.', h('div', { class: 'set-stack' }, syncUrl, syncInfo)),
        row('Gerätetoken', 'Leer lassen behält das gespeicherte.', h('div', { class: 'set-stack' }, syncToken, h('div', { class: 'row end' }, saveSync, syncNow, unpair)))),
      section('Assistent',
        row(platform === 'web' ? 'OpenAI API' : 'OpenAI-kompatible API', platform === 'web' ? 'Key gilt nur für diesen Tab.' : 'Chat-Completions-kompatibel.', h('div', { class: 'set-stack wide-control' }, providerUrl, providerModel, providerKey, providerInfo, h('div', { class: 'row end' }, saveProvider)))),
      section('Daten',
        row('Backup', 'JSON-Datei.', h('div', { class: 'row' }, exportBtn, importBtn)),
        row('Speicherort', null, h('span', { class: 'mono' }, platform === 'web' ? 'Browser-Speicher' : api ? (platform === 'darwin' ? '~/Library/Application Support/Studyless/data.json' : '%APPDATA%\\Studyless\\data.json') : 'Browser-Speicher (Vorschau)')),
        row('Inhalt', null, h('span', { class: 'small tnum' }, `${data.exams.length} Prüfungen, ${data.decks.length} Decks, ${data.cards.length} Karten, ${data.reviews.length} Wiederholungen`))),
      section('Über',
        row('Studyless', null, h('span', { class: 'small' }, `Version ${api?.version || '1.0'}`))),
      section('Tastenkürzel',
        h('div', { class: 'set-row' }, h('div', { class: 'desc', style: 'max-width:none;line-height:2' },
          [[shortcut('K'), 'Suche'], [shortcut('I'), 'Importieren'], [shortcut('N'), 'Neue Karte'], ['Space', 'Antwort zeigen'], ['1–5', 'Bewerten'], [shortcut('Z'), 'Rückgängig'], ['E', 'Karte bearbeiten'], ['Esc', 'Schliessen / Sitzung beenden']]
            .map(([k, t]) => h('span', { style: 'display:inline-flex;align-items:center;gap:8px;margin-right:22px' }, h('span', { class: 'kbd' }, k), t)))))),
  };
}
