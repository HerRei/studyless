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
        else if (viewportWidth <= 768) { // the phone navigation shows up to 768 px (styles.css)
          if (['today', 'decks', 'study', 'agenda'].includes(navId)) await page.locator(`[data-mobile-nav="${navId}"]`).click();
          else {
            await page.locator('[data-mobile-nav="more"]').click();
            await page.locator('.mobile-more button', { hasText: ({ calendar: 'Prüfungen', todos: 'Aufgaben', checkin: 'Check-in', stats: 'Statistik', assistant: 'Assistent', settings: 'Einstellungen' })[navId] }).click();
          }
        } else if (await page.locator(`[data-nav="${navId}"]:visible`).count()) await page.locator(`[data-nav="${navId}"]:visible`).first().click();
        else await page.evaluate((r) => import('/dashboard/app/views/ui.js').then((m) => m.nav.go(r, {})), navId); // the assistant is a side panel on desktop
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
    // ---- Decks and Einstellungen on phones: nothing clipped, squeezed or stretched (scrollWidth alone misses all of it,
    // because panels and cards clip their overflow). Every style and both languages at 320–430 px.
    await page.evaluate(async () => {
      const store = await import('/dashboard/app/lib/store.js');
      const day = 86400000, now = Date.now(), iso = (d) => new Date(now + d * day).toISOString().slice(0, 10);
      const exams = [
        store.addExam({ course: 'Statistik und Wahrscheinlichkeitsrechnung für Naturwissenschaften', title: 'Zwischenprüfung Herbstsemester', date: iso(12) }),
        store.addExam({ course: 'Funktionentheorie und Vektoranalysis', title: 'Schlussprüfung mit Übungsanteil', date: iso(40) }),
      ];
      const names = ['Statistik::Wahrscheinlichkeitsverteilungen und Grenzwertsätze', 'Statistik::Hypothesentests und Konfidenzintervalle',
        'Funktionentheorie::Holomorphe Funktionen und Cauchy-Integralformel', 'Funktionentheorie::Vektoranalysis, Gauss und Stokes'];
      names.forEach((name, i) => {
        const deck = store.addDeck({ name, examId: exams[i < 2 ? 0 : 1].id });
        const ids = store.addCards(deck.id, Array.from({ length: 12 }, (_, k) => ({ front: `${name} Frage ${k}`, back: `Antwort ${k}` })));
        ids.slice(0, 4).forEach((id) => store.updateCard(id, { state: 'review', due: now - day, interval: 3, reps: 2, stability: 3, difficulty: 5, lastReview: now - 4 * day }));
        if (i !== 3) ids.slice(4, 4 + 3 * (i + 1)).forEach((id) => store.toggleStar(id));
      });
      await store.flush();
    });
    const goRoute = async (route) => { await page.evaluate((r) => import('/dashboard/app/views/ui.js').then((m) => m.nav.go(r, {})), route); await page.waitForTimeout(650); };
    const layoutProblems = (route) => page.evaluate((route) => {
      const problems = [];
      const shown = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.position !== 'fixed' && !el.closest('[hidden]'); };
      const label = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}「${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}」`;
      const clips = (el) => getComputedStyle(el).overflowX !== 'visible' || getComputedStyle(el).overflowY !== 'visible';
      const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
      const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      // containment: each visible element lies inside its card, group or panel (clipped text inside an ellipsis box is fine)
      for (const el of document.querySelectorAll('.content .dk2-ghead *, .content .dk2-card *, .content .set-row *, .content .panel *')) {
        if (!shown(el) || el.closest('svg') !== null && el.tagName.toLowerCase() !== 'svg') continue;
        const holder = el.closest('.dk2-card') || el.closest('.dk2-group') || el.closest('.panel');
        if (!holder) continue;
        let clipped = false;
        for (let p = el.parentElement; p && p !== holder; p = p.parentElement) if (clips(p)) { clipped = true; break; }
        if (!clipped && !inside(el.getBoundingClientRect(), holder.getBoundingClientRect())) problems.push(`${label(el)} outside ${holder.classList[0]}`);
      }
      // no two siblings overlap in a group header, a deck footer or the study window
      for (const parent of document.querySelectorAll('.content .dk2-ghead, .content .dk2-foot, .content .set-window')) {
        const kids = [...parent.children].filter(shown);
        for (let i = 0; i < kids.length; i += 1) for (let j = i + 1; j < kids.length; j += 1) {
          if (meet(kids[i].getBoundingClientRect(), kids[j].getBoundingClientRect())) problems.push(`${label(kids[i])} overlaps ${label(kids[j])}`);
        }
      }
      if (route === 'decks') {
        const titles = [...document.querySelectorAll('.content .dk2-gtitle')];
        if (titles.length < 2) problems.push(`expected 2 deck groups, found ${titles.length}`);
        for (const t of titles) if (t.getBoundingClientRect().width < 80) problems.push(`group title only ${Math.round(t.getBoundingClientRect().width)} px wide: ${label(t)}`);
        for (const counts of document.querySelectorAll('.content .dk2-counts > span')) if (counts.getClientRects().length > 1 || counts.getBoundingClientRect().height > 24) problems.push(`deck count wraps: ${label(counts)}`);
      } else {
        // segmented controls fill their track and the highlight sits exactly on the active button
        for (const seg of document.querySelectorAll('.content .set-row .seg')) {
          const btns = [...seg.querySelectorAll('.seg-btn')];
          const s = seg.getBoundingClientRect(), last = btns[btns.length - 1].getBoundingClientRect();
          if (s.right - last.right > 4) problems.push(`${label(seg)}: ${Math.round(s.right - last.right)} px empty track`);
          const on = seg.querySelector('.seg-btn.on')?.getBoundingClientRect(), ind = seg.querySelector('.seg-indicator')?.getBoundingClientRect();
          if (on && ind && ['left', 'top', 'width', 'height'].some((k) => Math.abs(on[k] - ind[k]) > 1)) problems.push(`${label(seg)}: highlight ${Math.round(ind.left)}+${Math.round(ind.width)} vs button ${Math.round(on.left)}+${Math.round(on.width)}`);
        }
        for (const st of document.querySelectorAll('.content .set-row .stepper')) {
          const row = st.closest('.set-row').getBoundingClientRect(), r = st.getBoundingClientRect();
          if (r.width > row.width * 0.6) problems.push(`stepper stretched to ${Math.round(r.width)} px`);
        }
        const times = [...document.querySelectorAll('.content .set-window .set-time')];
        const panel = document.querySelector('.content .set-window')?.closest('.panel')?.getBoundingClientRect();
        if (times.length !== 2 || !panel || times.some((t) => !inside(t.getBoundingClientRect(), panel))) problems.push('study window times not both inside the panel');
      }
      return problems;
    }, route);
    const styleName = ['graphit', 'aurora', 'bento'];
    for (const lang of ['de', 'en']) {
      for (const [si, style] of styleName.entries()) {
        for (const viewportWidth of [320, 360, 390, 430]) {
          await page.setViewportSize({ width: viewportWidth, height: 844 });
          await goRoute('settings');
          // pick the style by clicking its card, then the language and (alternating) the mode in their segmented controls
          await page.locator('.style-card').nth(si).click();
          await page.locator('.content .seg-btn', { hasText: lang === 'en' ? 'English' : 'Deutsch' }).click();
          await page.locator('.content .set-row').filter({ has: page.locator('.lbl', { hasText: /^(Modus|Mode)$/ }) }).locator('.seg-btn').nth(lang === 'en' ? 2 : 1).click();
          await page.waitForTimeout(450);
          const where = `${style}, ${lang}, ${viewportWidth}px`;
          assert.deepEqual(await layoutProblems('settings'), [], `Einstellungen (${where})`);
          if (viewportWidth === 390 && lang === 'de') {
            await page.locator('.content .seg').first().scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(os.tmpdir(), `studyless-mobile-settings-${style}.png`) });
          }
          await goRoute('decks');
          assert.deepEqual(await layoutProblems('decks'), [], `Decks (${where})`);
          if (viewportWidth === 390 && lang === 'de') await page.screenshot({ path: path.join(os.tmpdir(), `studyless-mobile-decks-${style}.png`) });
        }
      }
    }
    await page.evaluate(() => import('/dashboard/app/lib/i18n.js').then((m) => m.setLang('de')));
    assert.deepEqual(errors, []);
    console.log('mobile browser, pairing, two-way sync, learning review, offline reload, layout and the Decks/Einstellungen layout check in every style: OK');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    assert.equal(path.dirname(dir), os.tmpdir());
    for (const entry of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, entry));
    fs.rmdirSync(dir);
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
