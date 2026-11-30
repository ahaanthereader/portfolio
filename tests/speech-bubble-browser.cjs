const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const siteRoot = path.resolve(__dirname, '..');
const evidenceDir = process.env.EVIDENCE_DIR || '/tmp/ahaan-speech-bubble';
let server;

(async () => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  let baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const filePath = path.resolve(siteRoot, `.${pathname}`);
      if (!filePath.startsWith(`${siteRoot}${path.sep}`)) { response.writeHead(403).end(); return; }
      const target = fs.existsSync(filePath) && fs.statSync(filePath).isDirectory() ? path.join(filePath, 'index.html') : filePath;
      fs.readFile(target, (error, data) => {
        if (error) { response.writeHead(404).end(); return; }
        const type = target.endsWith('.html') ? 'text/html' : target.endsWith('.css') ? 'text/css' : target.endsWith('.js') ? 'text/javascript' : target.endsWith('.png') ? 'image/png' : 'application/octet-stream';
        response.writeHead(200, { 'content-type': type }).end(data);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const viewports = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'mobile', width: 390, height: 844 }].filter(viewport => !process.env.ONLY_VIEWPORT || viewport.name === process.env.ONLY_VIEWPORT);
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport, isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
      page.on('pageerror', error => errors.push(`${viewport.name}: ${error.message}`));
      page.on('console', message => { if (message.type() === 'error') errors.push(`${viewport.name}: ${message.text()}`); });
      await page.goto(`${baseUrl.replace(/\/$/, '')}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.Park3D && document.querySelector('#top canvas'));

      const bubble = page.locator('#ahaanBubble');
      assert.equal(await bubble.isHidden(), true, `${viewport.name}: bubble stays hidden on load`);
      await page.screenshot({ path: path.join(evidenceDir, `${viewport.name}-no-bubble.png`) });

      const tiger = { id: 'zoo-tiger', x: -45, z: 37 };
      const standAt = (() => {
        const dx = -45 - tiger.x, dz = 45 - tiger.z, distance = Math.hypot(dx, dz);
        return { x: tiger.x + dx / distance * 4.6, z: tiger.z + dz / distance * 4.6 };
      })();
      await page.evaluate(({ x, z }) => window.Park3D.teleportAhaan(x, z), standAt);
      await page.evaluate(({ x, z }) => window.Park3D.setCustomCamera({ x: x + 7, y: 20, z: z + 20 }, { x, y: 1, z }), tiger);
      await page.waitForFunction(() => window.Park3D.getCurrentNearbyItem()?.id === 'zoo-tiger');
      await page.locator('#actionPromptBtn').click();
      await page.waitForFunction(() => !document.querySelector('#ahaanBubble').hidden);
      assert.match(await page.locator('#abSub').textContent(), /Hi, Tiger|Tiger.*swim/i, `${viewport.name}: tiger interaction has related speech`);
      assert.equal(await page.locator('#abLang').textContent(), 'Hindi · India');
      await page.locator('#abCycleBtn').click({ force: true });
      assert.equal(await page.locator('#abLang').textContent(), 'English · United States', `${viewport.name}: switcher selects English`);
      assert.equal(await page.locator('#abGreeting').textContent(), 'Hello there!');
      await page.locator('#abCycleBtn').click({ force: true });
      assert.equal(await page.locator('#abLang').textContent(), 'Hindi · India', `${viewport.name}: switcher returns to Hindi`);
      await page.screenshot({ path: path.join(evidenceDir, `${viewport.name}-tiger-interaction.png`) });

      await page.locator('#parkControls summary').click();
      assert.equal(await page.locator('#parkControls').evaluate(element => element.open), true);
      await page.locator('#actionPromptBtn').click();
      await page.waitForFunction(() => !document.querySelector('#ahaanBubble').hidden);
      const overlap = await page.evaluate(() => {
        const bubble = document.querySelector('#ahaanBubble');
        const panel = document.querySelector('#parkControlsPanel');
        const a = bubble.getBoundingClientRect(), b = panel.getBoundingClientRect();
        return !bubble.hidden && !bubble.classList.contains('is-obscured') && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
      assert.equal(overlap, false, `${viewport.name}: speech does not overlap the open Controls panel`);
      await page.screenshot({ path: path.join(evidenceDir, `${viewport.name}-panel-interaction.png`) });

      await page.waitForFunction(() => document.querySelector('#ahaanBubble').hidden, null, { timeout: 9500 });
      await page.close();
    }

    for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'mobile', width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
      page.on('pageerror', error => errors.push(`fresh drops ${viewport.name}: ${error.message}`));
      page.on('console', message => { if (message.type() === 'error') errors.push(`fresh drops ${viewport.name}: ${message.text()}`); });
      await page.goto(`${baseUrl.replace(/\/$/, '')}/fresh-drops.html`, { waitUntil: 'domcontentloaded' });
      const card = page.locator('.fresh-drop').filter({ hasText: 'Ahaan speaks when you say hello' }).first();
      assert.equal(await card.locator('time').getAttribute('datetime'), '2026-11-30');
      assert.equal(await card.locator('[data-fresh-new]').getAttribute('hidden'), null, `${viewport.name}: Fresh Drops entry shows NEW`);
      const image = card.locator('img');
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(element => element.decode());
      assert.ok(await image.evaluate(element => element.naturalWidth > 0), `${viewport.name}: Fresh Drops screenshot loads`);
      await page.screenshot({ path: path.join(evidenceDir, `${viewport.name}-fresh-drops.png`), fullPage: true });
      await page.close();
    }

    assert.deepEqual(errors, [], `browser has no console or page errors: ${errors.join(' | ')}`);
    process.stdout.write(JSON.stringify({ viewports: viewports.map(viewport => `${viewport.name} ${viewport.width}x${viewport.height}`), loadHidden: true, interaction: 'tiger greeting', language: 'Hindi/English', panelOverlap: 'none', autoHide: 'pass', freshDrops: 'pass', errors, evidenceDir }));
  } finally {
    await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); if (server) server.close(); process.exitCode = 1; });
