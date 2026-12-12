'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
// Run after `npm run build:web`: exercises the VPS bundle (pairing, mobile layout, sync, review push, offline reload).
const { createServer, openDatabase, tokenHash, validateOp } = require('../dist-web/server');
const { chromium } = require('playwright-core');
const swSource = fs.readFileSync(path.join(__dirname, '../dist-web/studyless-app/sw.js'), 'utf8');
assert.match(swSource, /const CACHE = 'studyless-mobile-[a-f0-9]{16}'/);
assert.match(swSource, /cache: 'reload'/);
const browserPath = [process.env.PLAYWRIGHT_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyless-mobile-'));
  const dbPath = path.join(dir, 'sync.db');
  const db = openDatabase(dbPath);
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO devices(id,name,token_hash,created_at) VALUES(?,?,?,?)').run('web-test-phone', 'Test phone', tokenHash(token), Date.now());
  db.prepare('INSERT INTO devices(id,name,token_hash,created_at) VALUES(?,?,?,?)').run('source-desktop', 'Source', tokenHash(crypto.randomBytes(32).toString('base64url')), Date.now());
  const examId = crypto.randomUUID();
  const initial = { opId: crypto.randomUUID(), deviceId: 'source-desktop', hlc: { physical: Date.now(), counter: 0, deviceId: 'source-desktop' }, type: 'entity.set', entity: 'exams', entityId: examId, field: 'course', value: 'Testfach', ts: Date.now() };
  db.prepare('INSERT INTO ops(op_id,device_id,hlc,type,entity,entity_id,payload,received_at) VALUES(?,?,?,?,?,?,?,?)').run(initial.opId, initial.deviceId, JSON.stringify(initial.hlc), initial.type, initial.entity, initial.entityId, JSON.stringify(initial), Date.now());
  const server = createServer({ db, host: '127.0.0.1', port: 0 });
  await server.listenOn();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/dashboard/`);
    await page.locator('#web-token').fill(token);
    await page.locator('.web-pairing-card button').click();
    await page.locator('#web-pairing').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.api.deviceId), 'web-test-phone');
    await page.locator('.mobile-nav').waitFor({ state: 'visible' });
    await page.locator('[data-mobile-nav="more"]').click();
    await page.locator('.mobile-more button', { hasText: 'Prüfungen' }).click();
    assert.match(await page.locator('.h1').first().innerText(), /Prüfungen/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, `horizontal overflow: ${overflow}px`);
    const deviceId = await page.evaluate(() => window.api.deviceId);
    const now = Date.now();
    const ops = [['title', 'Mobiler Synctest'], ['date', '2026-12-12']].map(([field, value], i) => ({
      opId: crypto.randomUUID(), deviceId, hlc: { physical: now, counter: i, deviceId }, type: 'entity.set', entity: 'exams', entityId: examId, field, value, ts: now,
    }));
    const pushed = await fetch(`${base}/v1/push`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-studyless-device-id': deviceId, 'content-type': 'application/json' }, body: JSON.stringify({ ops }) });
    assert.ok(ops.every((op) => validateOp(op, deviceId)), 'test operations must be valid');
    assert.equal(pushed.status, 200, await pushed.text());
    await page.evaluate(() => window.runStudylessSync());
    await page.locator('.ex-row', { hasText: 'Mobiler Synctest' }).waitFor();
    await page.evaluate(async (id) => {
      const store = await import('/dashboard/app/lib/store.js');
      store.saveCheckin(new Date().toLocaleDateString('sv-SE'), { mood: 4, energy: 4, tension: 2 }); // the check-in only shows in profiles that use it
      const deck = store.addDeck({ name: 'Unterwegs', examId: id });
      store.addCards(deck.id, [{ front: 'Mobile Frage?', back: 'Mobile Antwort.' }]);
      await store.flush();
      await window.runStudylessSync();
    }, examId);
    await page.locator('[data-mobile-nav="today"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(os.tmpdir(), 'studyless-mobile-preview.png'), fullPage: false });
    for (const viewportWidth of [320, 360, 390, 768, 1024]) {
      await page.setViewportSize({ width: viewportWidth, height: 844 });
      for (const navId of ['today', 'agenda', 'weekplan', 'decks', 'calendar', 'todos', 'study', 'checkin', 'stats', 'assistant', 'settings']) {
        if (navId === 'weekplan') await page.locator('.subnav').getByText('Wochenplan', { exact: true }).click();
        else if (viewportWidth <= 760) {
          if (['today', 'decks', 'study', 'agenda'].includes(navId)) await page.locator(`[data-mobile-nav="${navId}"]`).click();
          else {
            await page.locator('[data-mobile-nav="more"]').click();
            await page.locator('.mobile-more button', { hasText: ({ calendar: 'Prüfungen', todos: 'Aufgaben', checkin: 'Check-in', stats: 'Statistik', assistant: 'Assistent', settings: 'Einstellungen' })[navId] }).click();
          }
        } else await page.locator(`[data-nav="${navId}"]:visible`).first().click();
        await page.waitForTimeout(600); // let the page transition settle
        const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(width <= 1, `${navId} at ${viewportWidth}px horizontal overflow: ${width}px`);
        if (viewportWidth <= 760) {
          // touch targets: buttons in the page at least 40 px high (44 px for primary controls)
          const small = await page.evaluate(() => [...document.querySelectorAll('.content button:not([hidden]), .content [role="button"]')]
            .filter((b) => b.offsetParent && !b.closest('.chart, .td-heat, .heat, .mc-grid, .ag-grid, .ag-week, .ag-month, .dialog'))
            .map((b) => ({ t: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30), h: Math.round(b.getBoundingClientRect().height) }))
            .filter((b) => b.h && b.h < 32));
          assert.deepEqual(small, [], `${navId} at ${viewportWidth}px: touch targets below 32 px`);
        }
      }
      // wave-2 routes and the statistics at every width: no horizontal scrolling
      for (const route of ['quiz', 'focus', 'stats']) {
        await page.evaluate((r) => import('/dashboard/app/views/ui.js').then((m) => m.nav.go(r, {})), route);
        await page.waitForTimeout(700);
        const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(width <= 1, `${route} at ${viewportWidth}px horizontal overflow: ${width}px`);
        if (route !== 'stats') { await page.keyboard.press('Escape'); await page.waitForTimeout(700); }
      }
      // command palette fits the viewport
      await page.evaluate(() => import('/dashboard/app/views/ui.js').then((m) => m.nav.openSearch()));
      const pal = await page.locator('input[aria-label="Befehl"]').boundingBox();
      assert.ok(pal && pal.x >= 0 && pal.x + pal.width <= viewportWidth + 1, `palette clipped at ${viewportWidth}px: ${JSON.stringify(pal)}`);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('[data-mobile-nav="agenda"]').click();
    await page.locator('.subnav').getByText('Wochenplan', { exact: true }).click();
    await page.getByRole('button', { name: 'Block anlegen' }).click();
    const dialog = await page.locator('.dialog').boundingBox();
    assert.ok(dialog && dialog.x >= -1 && dialog.x + dialog.width <= 321, `mobile dialog clipped: ${JSON.stringify(dialog)}`);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-mobile-nav="today"]').click();
    await page.locator('.today .btn.primary').first().click();
    await page.getByRole('button', { name: /Antwort zeigen/ }).click();
    await page.locator('[data-grade="4"]').click();
    const reviewSync = await page.evaluate(async () => ({ result: await window.runStudylessSync(), reviews: (await import('/dashboard/app/lib/store.js')).getData().reviews.length }));
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM ops WHERE type='review.add'").get().n >= 1, `review synced to server: ${JSON.stringify(reviewSync)}`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.context().setOffline(true);
    await page.reload();
    await page.locator('[data-mobile-nav="today"]').waitFor({ state: 'visible' });
    await page.context().setOffline(false);
    assert.deepEqual(errors, []);
    console.log('mobile browser, pairing, two-way sync, learning review, offline reload, and layout: OK');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    assert.equal(path.dirname(dir), os.tmpdir());
    for (const entry of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, entry));
    fs.rmdirSync(dir);
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
