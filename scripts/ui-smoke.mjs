// Renderer smoke test against a static preview of src/renderer (e.g. `npx http-server src/renderer -p 8765`):
// grouped navigation, exam dialog incl. target retention, decks, statistics, calendar ↔ weekplan, assistant panel,
// command palette, lazy wave-2 routes and settings; all three styles, no renderer errors.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const candidates = process.env.PLAYWRIGHT_CHROMIUM ? [process.env.PLAYWRIGHT_CHROMIUM] : process.platform === 'win32'
  ? [
      path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
      path.join(process.env.PROGRAMFILES || '', 'Microsoft/Edge/Application/msedge.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    ]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = candidates.find((item) => item && fs.existsSync(item));
if (!executablePath) throw new Error('No Chromium-compatible browser found');

const baseURL = process.env.STUDYLESS_PREVIEW_URL || 'http://127.0.0.1:8765';
const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
await page.addInitScript(() => { if (!sessionStorage.getItem('smoke')) { localStorage.clear(); sessionStorage.setItem('smoke', '1'); } });
const errors = [];
let step = 'start';
page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource: the server responded with a status of 404')) errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(`[${step}] ${error.message}${error.stack ? `\n${error.stack.split('\n').slice(1, 3).join('\n')}` : ''}`));
const shots = {};
const shot = async (name) => { const file = path.join(os.tmpdir(), `studyless-ui-${name}.png`); await page.screenshot({ path: file }); shots[name] = file; };
const go = (route, params = {}) => page.evaluate(([r, p]) => import('./views/ui.js').then((m) => m.nav.go(r, p)), [route, params]);
const noOverflow = async (label) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 1) throw new Error(`${label}: horizontal overflow ${over}px`);
};

try {
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('body[data-ready="1"]').waitFor();

  // Onboarding: an empty profile starts here; stays local, name + calendars + exam end up in the app
  step = 'Onboarding';
  const next = () => page.locator('.ob-foot .btn.primary').click();
  await page.locator('.ob').waitFor();
  await page.keyboard.press('Control+k');
  if (await page.locator('.palette').count()) throw new Error('palette opens over the onboarding');
  await page.getByLabel('Name', { exact: true }).fill('Alex');
  await page.waitForTimeout(500); await shot('onboarding-1'); await next();
  await page.locator('.ob .style-card').first().waitFor(); await page.waitForTimeout(500); await shot('onboarding-2'); await next();
  await page.locator('.ob-choice[aria-pressed="true"]', { hasText: 'Nur auf diesem Gerät' }).waitFor(); await page.waitForTimeout(500); await shot('onboarding-3'); await next();
  await page.locator('.ob-foot').getByRole('button', { name: 'Zurück' }).click(); await next();
  await page.locator('.ob-body').getByRole('button', { name: 'Kalender' }).click();
  await page.locator('.ob-row input').nth(1).fill('Sport');
  await page.waitForTimeout(500); await shot('onboarding-4'); await next();
  await page.getByLabel('Fach').fill('Physik'); await next();
  await page.locator('.ob-exam input.invalid').waitFor(); // subject without a date
  await page.getByLabel('Datum').fill('2027-01-20');
  await page.waitForTimeout(500); await shot('onboarding-5'); await next();
  await page.getByRole('heading', { name: /, Alex.$/ }).waitFor();
  const first = await page.evaluate(() => import('./lib/store.js').then((m) => { const d = m.getData(); return [d.calendars.map((c) => c.name + (c.primary ? '*' : '')).join(), d.exams.map((e) => e.course).join(), d.profile.name].join('|'); }));
  if (first !== 'Persönlich*,Sport|Physik|Alex') throw new Error('onboarding result: ' + first);
  if (await page.locator('[data-nav="checkin"]:visible').count()) throw new Error('check-in visible in a new profile');
  await shot('today-new');
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('body[data-ready="1"]').waitFor();
  if (await page.locator('.ob').count()) throw new Error('onboarding shown twice');

  // Prüfungen: add an exam with its own target retention
  step = 'Prüfungen: add an exam with it';
  await page.locator('[data-nav="calendar"]:visible').first().click();
  await page.getByRole('heading', { name: 'Prüfungen' }).waitFor();
  await page.getByRole('button', { name: 'Prüfung hinzufügen' }).first().click();
  await page.locator('input[aria-label="Fach"]').fill('Smoke');
  await page.locator('input[aria-label="Titel"]').fill('Test');
  await page.locator('input[aria-label="Datum"]').fill('2027-01-28');
  await page.locator('input[aria-label="Ziel-Retention in Prozent"]').fill('85');
  await page.getByRole('button', { name: 'Zufällige Farbe' }).click();
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByText('Smoke · Test').first().waitFor();
  const retention = await page.evaluate(() => import('./lib/store.js').then((s) => s.getData().exams.find((e) => e.course === 'Smoke')?.retention));
  if (retention !== 0.85) throw new Error(`exam.retention not saved: ${retention}`);
  await page.locator('.ex-row', { hasText: 'Smoke · Test' }).click();
  await page.locator('.ex-detail').first().waitFor();
  await shot('exams');

  // Decks: one deck, one primary action on the page
  step = 'Decks: one deck, one primary a';
  await page.evaluate(() => import('./lib/store.js').then((s) => { const exam = s.getData().exams.find((e) => e.course === 'Smoke'); const d = s.addDeck({ name: 'Smoke-Deck', examId: exam.id }); s.addCards(d.id, [{ front: 'Frage?', back: 'Antwort.' }]); }));
  await page.locator('[data-nav="decks"]:visible').first().click();
  await page.locator('.dk-row', { hasText: 'Smoke-Deck' }).waitFor();
  const primaries = await page.locator('.content .btn.primary:visible').count();
  if (primaries !== 1) throw new Error(`Decks: ${primaries} primary buttons`);

  // Heute in all three styles
  step = 'Heute in all three styles';
  for (const style of ['graphit', 'aurora', 'bento']) {
    await page.evaluate((s) => import('./lib/accent.js').then((m) => m.setStyle(s)), style);
    await page.locator('[data-nav="today"]:visible').first().click().catch(() => go('today'));
    await page.locator(`.today.td-${style}`).waitFor();
    await noOverflow(`today ${style}`);
    await shot(`today-${style}`);
  }
  await page.evaluate(() => import('./lib/accent.js').then((m) => m.setStyle('graphit')));

  // Statistik
  step = 'Statistik';
  await page.locator('[data-nav="stats"]:visible').first().click();
  await page.getByRole('heading', { name: 'Statistik' }).waitFor();
  await page.locator('.stat-strip').first().waitFor();
  await shot('stats');

  // Kalender ↔ Wochenplan
  step = 'Kalender ↔ Wochenplan';
  await page.locator('[data-nav="agenda"]:visible').first().click();
  await page.locator('.subnav').waitFor();
  await page.locator('.subnav').getByText('Wochenplan', { exact: true }).click();
  await page.getByRole('heading', { name: 'Wochenplan' }).waitFor();

  // Aufgaben
  step = 'Aufgaben';
  await page.locator('[data-nav="todos"]:visible').first().click();
  await page.getByRole('heading', { name: 'Aufgaben' }).waitFor();

  // Command palette
  step = 'Command palette';
  await page.keyboard.press('Control+k');
  await page.locator('input[aria-label="Befehl"]').waitFor();
  await page.keyboard.type('statistik');
  await page.keyboard.press('Escape');

  // Assistant side panel
  step = 'Assistant side panel';
  await page.keyboard.press('Control+j');
  await page.locator('aside.assist-panel:not([hidden])').waitFor();
  await page.getByLabel('Nachricht an den Assistenten').fill('Zeige mir meine nächste Prüfung.');
  await shot('assistant');
  await page.keyboard.press('Control+j');

  // Lazy wave-2 routes: render or show their placeholder, never throw
  step = 'Lazy wave-2 routes: render or ';
  await go('checkin');
  await page.waitForTimeout(300);
  if (await page.locator('.content[data-view="checkin"]').count()) throw new Error('check-in reachable in a new profile');
  await page.evaluate(() => import('./lib/store.js').then((m) => import('./lib/checkin.js').then((c) => m.saveCheckin(c.localIso(Date.now()), { mood: 4, energy: 4, tension: 2 }))));
  await page.locator('[data-nav="checkin"]:visible').first().waitFor(); // a profile that uses it keeps it
  for (const route of ['quiz', 'focus']) {
    await go(route);
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
  }

  // Einstellungen incl. the 3.0 fields
  step = 'Einstellungen incl. the 3.0 fi';
  await go('settings');
  await page.getByLabel('Sync-Adresse').waitFor();
  await page.getByLabel('API-Basisadresse').waitFor();
  await page.getByLabel('Lernfenster Beginn').fill('07:30');
  await page.getByLabel('Lernfenster Beginn').press('Tab');
  await page.getByRole('switch', { name: 'Falsche Quizantworten früher fällig' }).click();
  const s = await page.evaluate(() => import('./lib/store.js').then((m) => m.settings()));
  if (s.studyWindowStart !== '07:30' || s.quizBoost !== true) throw new Error(`settings not saved: ${JSON.stringify({ start: s.studyWindowStart, boost: s.quizBoost })}`);
  await shot('settings');
  if (errors.length) throw new Error(`Renderer errors:\n${errors.join('\n')}`);
  process.stdout.write(`${JSON.stringify(shots)}\n`);
} catch (error) {
  const failure = path.join(os.tmpdir(), 'studyless-ui-smoke-failure.png');
  await page.screenshot({ path: failure, fullPage: true });
  if (errors.length) process.stderr.write(`Renderer errors:\n${errors.join('\n')}\n`);
  process.stderr.write(`Failure screenshot: ${failure}\n`);
  throw error;
} finally {
  await browser.close();
}
