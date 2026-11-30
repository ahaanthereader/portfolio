const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const siteRoot = path.resolve(__dirname, '..');
const evidenceDir = process.env.EVIDENCE_DIR || '/tmp/ahaan-jurassic-dinosaur';
const errors = [];

(async () => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  let server;
  let baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const filePath = path.resolve(siteRoot, `.${pathname}`);
      if (!filePath.startsWith(`${siteRoot}${path.sep}`)) { response.writeHead(403).end(); return; }
      const target = fs.existsSync(filePath) && fs.statSync(filePath).isDirectory() ? path.join(filePath, 'index.html') : filePath;
      fs.readFile(target, (error, data) => {
        if (error) { response.writeHead(404).end(); return; }
        const type = target.endsWith('.html') ? 'text/html' : target.endsWith('.css') ? 'text/css' : target.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
        response.writeHead(200, { 'content-type': type }).end(data);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'mobile', width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
      page.on('pageerror', error => errors.push(`${viewport.name} page: ${error.message}`));
      page.on('console', message => { if (message.type() === 'error') errors.push(`${viewport.name} console: ${message.text()}`); });
      page.on('requestfailed', request => errors.push(`${viewport.name} request: ${request.url()} ${request.failure()?.errorText || ''}`));
      await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.Park3D?.getTrainState);
      const initial = await page.evaluate(() => Park3D.getTrainState());
      assert.equal(initial.engineColor, 0x287fc0, `${viewport.name}: train stays blue`);
      assert.equal(initial.carriageCount, 3, `${viewport.name}: train keeps its carriages`);
      await page.evaluate(() => {
        document.querySelector('.fresh-drops-home')?.remove();
        Park3D.teleportAhaan(40, 40);
        Park3D.getA().rig.visible = false;
        const { x, z } = Park3D.getTrainState().enginePosition;
        const h = Park3D.getTrainState().engineHeading;
        const forwardX = Math.sin(h);
        const forwardZ = Math.cos(h);
        const distance = window.innerWidth < 600 ? 9.5 : 8;
        const side = window.innerWidth < 600 ? -4.5 : -4.2;
        Park3D.setCustomCamera({ x: x + forwardX * distance + forwardZ * side, y: window.innerWidth < 600 ? 5.7 : 5.2, z: z + forwardZ * distance - forwardX * side }, { x: x + forwardX * 0.9, y: 1.2, z: z + forwardZ * 0.9 });
      });
      await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(evidenceDir, `jurassic-dinosaur-${viewport.name}.png`) });
      await page.evaluate(() => Park3D.setCustomCamera());
      await page.evaluate(() => Park3D.teleportAhaan(5, -17));
      await page.keyboard.press('E');
      await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan);
      await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2, null, { timeout: 20000 });
      const train = await page.evaluate(() => Park3D.getTrainState());
      assert.equal(train.riders.ahaan, true, `${viewport.name}: Ahaan rides the train`);
      assert.ok(train.routeLength > 180, `${viewport.name}: train keeps the route`);
      await page.goto(`${baseUrl}/fresh-drops.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      const drop = page.locator('.fresh-drop').filter({ hasText: 'A blue dinosaur with scales and claws' }).first();
      await drop.waitFor();
      assert.equal(await drop.locator('[data-fresh-new]').isVisible(), true, `${viewport.name}: Fresh Drops card shows NEW`);
      const liveScreenshot = drop.locator('img');
      await liveScreenshot.evaluate(image => image.decode());
      assert.ok(await liveScreenshot.evaluate(image => image.naturalWidth >= 1200), `${viewport.name}: live screenshot loads`);
      await page.close();
    }
    assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`);
    process.stdout.write(JSON.stringify({ desktop: 'pass', mobile: 'pass', trainRide: 'pass', route: 'pass', freshDrops: 'pass', errors, screenshots: evidenceDir }));
  } finally {
    await browser.close();
    server?.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
