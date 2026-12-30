const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const siteRoot = path.resolve(__dirname, '..');
const evidenceDir = '/tmp/ahaan-park-train';
const errors = [];

let server;

(async () => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  let baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    server = http.createServer((request, response) => {
      const requestedPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const filePath = path.resolve(siteRoot, `.${requestedPath}`);
      if (!filePath.startsWith(`${siteRoot}${path.sep}`)) { response.writeHead(403).end(); return; }
      fs.readFile(filePath, (error, data) => {
        if (error) { response.writeHead(404).end(); return; }
        const type = filePath.endsWith('.html') ? 'text/html' : filePath.endsWith('.css') ? 'text/css' : filePath.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
        response.writeHead(200, { 'content-type': type }).end(data);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/index.html`;
  }
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
      if (!process.env.BASE_URL) {
        await page.route('**/assets/park3d.js', async route => {
          const response = await route.fetch();
          const source = await response.text();
          const testSource = source.replace('dwell: 8, ahaan: false', 'dwell: 22, ahaan: false');
          assert.notEqual(testSource, source, 'local train test extends only the first boarding window');
          await route.fulfill({ response, body: testSource });
        });
      }
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.removeItem('ahaanDoorsSound'));
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.Park3D?.getTrainState);
      await page.evaluate(() => Park3D.setCustomCamera({ x: 17, y: 28, z: -2 }, { x: 5, y: 0, z: -17 }));

      const initial = await page.evaluate(() => Park3D.getTrainState());
assert.equal(initial.stationCount, 5, 'five stations exist');
assert.deepEqual(initial.stations, ['Ice Cream Stop', 'Water Park Stop', 'Bridge Stop', 'South Grove', 'West Grove']);
      assert.equal(initial.tieCount, 320, 'track has visible sleepers');
      assert.equal(initial.railCount, 2, 'track has two rails');
      assert.equal(initial.carriageCount, 3, 'train has one engine and two carriages');
      assert.ok(initial.routeLength > 180, 'track forms an outer park loop');
      assert.equal(initial.currentStation, 'Ice Cream Stop', 'train starts at the ice cream station');
      assert.ok(initial.dwell > 0, 'train waits at its station');
      assert.equal(initial.engineColor, 0x287fc0, 'engine uses Ahaan blue');
      assert.equal(initial.dinoSounds, 0, 'station sound count starts at zero');
      assert.equal(initial.trainChuffs, 0, 'moving train sound starts silent');
      assert.equal(initial.tourMessage, '', 'tour caption stays hidden before boarding');
      assert.equal(await page.locator('#soundBtn').getAttribute('aria-pressed'), 'false', 'sound starts off');
      if (!(await page.locator('#parkControls').evaluate(element => element.open))) await page.locator('#parkControls summary').click();
      if (viewport.width === 1280) {
        await page.locator('#soundBtn').click();
      }
      await page.evaluate(() => Park3D.setCustomCamera());
      await page.evaluate(() => Park3D.teleportAhaan(5, -17));
      if (viewport.width === 1280) {
        await page.locator('#togetherBtn').click();
        assert.equal(await page.locator('#togetherBtn').getAttribute('aria-pressed'), 'true', 'Play together enables the second rider');
        await page.locator('#parkControlsOk').click();
        await page.locator('body').click({ position: { x: 5, y: 5 } });
        await page.evaluate(() => Park3D.teleportVihaan(5, -17));
        await page.waitForFunction(() => Park3D.getCurrentNearbyItem()?.id === 'train');
        await page.waitForFunction(() => Park3D.getVihaanNearbyItem() === 'train');
        await page.keyboard.press('E');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
          const riders = Park3D.getTrainState().riders;
          return riders.ahaan && riders.vihaan;
        });
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).tourMessage, 'Welcome aboard! Look left and right as we explore the park.');
        await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2, null, { timeout: 20000 });
        await page.waitForFunction(() => Park3D.getTrainState().tourMessage.includes('ice cream shop'), null, { timeout: 20000 });
        await page.waitForFunction(() => Park3D.getTrainState().trainChuffs > 0, null, { timeout: 5000 });
        await page.waitForTimeout(500);
        const ridingFrame = await page.evaluate(() => Park3D.projectPlayers());
        const centerX = (ridingFrame.ahaan.x + ridingFrame.vihaan.x) / 2;
        const centerY = (ridingFrame.ahaan.y + ridingFrame.vihaan.y) / 2;
        assert.ok(Math.abs(centerX) < 0.12 && Math.abs(centerY) < 0.12, 'camera centers both riders on the moving train');
        assert.ok(Math.abs(ridingFrame.ahaan.x) < 0.5 && Math.abs(ridingFrame.vihaan.x) < 0.5, 'both riders stay in the center view');
        await page.screenshot({ path: path.join(evidenceDir, 'both-riding-1280.png') });
        await page.waitForFunction(() => Park3D.getTrainState().currentStation === 'Bridge Stop' && Park3D.getTrainState().dwell > 2.2, null, { timeout: 120000 });
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).dinoSounds, 2, 'friendly sound plays at Water Park and Bridge stops when enabled');
        assert.ok((await page.evaluate(() => Park3D.getTrainState())).tourMessage.includes('wooden bridge'), 'tour describes the bridge on the right');
        assert.ok(await page.evaluate(() => Math.hypot(Park3D.getV().rig.position.x - 18, Park3D.getV().rig.position.z - 9) < 12), 'Vihaan follows train to Bridge Stop');
      } else {
        await page.keyboard.press('E');
        await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan);
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).tourMessage, 'Welcome aboard! Look left and right as we explore the park.');
        await page.screenshot({ path: path.join(evidenceDir, 'tour-caption-390.png') });
        await page.keyboard.press('E');
        await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan);
      }
      if (viewport.width === 1280) {
        await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2, null, { timeout: 20000 });
        if (!(await page.locator('#parkControls').evaluate(element => element.open))) await page.locator('#parkControls summary').click();
        await page.locator('#breezeBtn').click();
        await page.locator('#parkControlsOk').click();
        await page.waitForFunction(() => document.querySelector('.home-hero').classList.contains('breeze-off'));
        const pauseStart = await page.evaluate(() => Park3D.getTrainState().progress);
        await page.waitForTimeout(350);
        const paused = await page.evaluate(() => Park3D.getTrainState());
        assert.equal(paused.progress, pauseStart, 'Breeze off pauses train motion');
        await page.locator('#parkControls summary').click();
        await page.locator('#breezeBtn').click();
        await page.locator('#parkControlsOk').click();
        await page.waitForFunction(progress => Park3D.getTrainState().progress !== progress, pauseStart, { timeout: 5000 });
        await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2 && Park3D.getTrainState().smokePuffs > 0, null, { timeout: 20000 });
        await page.evaluate(() => {
          Park3D.teleportAhaan(-30, -35);
          const { x, z } = Park3D.getTrainState().enginePosition;
          const heading = Park3D.getTrainState().engineHeading;
          Park3D.setCustomCamera({ x: x + Math.sin(heading) * 7 + Math.cos(heading) * 4, y: 6, z: z + Math.cos(heading) * 7 - Math.sin(heading) * 4 }, { x, y: 1, z });
        });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(evidenceDir, 'dino-smoke-1280.png') });
        await page.evaluate(() => Park3D.setCustomCamera());

        for (const [station, line] of [['South Grove', 'Mississippi River'], ['West Grove', "Ahaan's Zoo"], ['Ice Cream Stop', 'ice cream shop']]) {
          await page.waitForFunction(name => {
            const state = Park3D.getTrainState();
            return state.currentStation === name && state.dwell > 2.2;
          }, station, { timeout: 120000 });
          assert.equal((await page.evaluate(() => Park3D.getTrainState())).dinoSounds, { 'South Grove': 3, 'West Grove': 4, 'Ice Cream Stop': 5 }[station], `friendly sound plays at ${station}`);
          assert.ok((await page.evaluate(() => Park3D.getTrainState())).tourMessage.includes(line), `tour narration appears at ${station}`);
          if (station !== 'Ice Cream Stop') {
            assert.match(await page.locator('#actionPromptText').textContent(), /get down/, `${station}: riders may step down at any stop`);
          }
        }
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).dinoSounds, 5, 'friendly sound plays at all five perimeter stops');
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press('E');
        await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan && Park3D.getTrainState().riders.vihaan);
        await page.evaluate(() => Park3D.teleportAhaan(5, -17));
        await page.waitForFunction(() => Park3D.getCurrentNearbyItem()?.id === 'train');
        await page.keyboard.press('E');
        await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan);
        await page.keyboard.press('E');
        await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan && Park3D.getTrainState().riders.vihaan);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !Park3D.getTrainState().riders.vihaan);
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).tourMessage, '', 'tour caption clears after both riders exit');
        await page.evaluate(() => Park3D.teleportAhaan(18, 9));
        await page.waitForFunction(() => Park3D.getTrainState().currentStation === 'Bridge Stop' && Park3D.getTrainState().dwell > 2.2, null, { timeout: 120000 });
        assert.equal(await page.evaluate(() => Park3D.getCurrentNearbyItem()?.id), 'train', 'boarding prompt appears at Bridge Stop');
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).glowStation, 'Bridge Stop', 'Bridge Stop glows while the train waits');
        await page.keyboard.press('E');
        await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan, null, { timeout: 5000 });
        await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2, null, { timeout: 20000 });
        await page.keyboard.press('E');
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).alightNext.ahaan, true, 'E on the moving train books the next stop');
        await page.waitForFunction(() => Park3D.getTrainState().currentStation === 'South Grove' && Park3D.getTrainState().dwell > 0, null, { timeout: 120000 });
        await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan, null, { timeout: 5000 });
        if (!(await page.locator('#parkControls').evaluate(element => element.open))) await page.locator('#parkControls summary').click();
        await page.locator('#togetherBtn').click();
      } else {
        await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2 && Park3D.getTrainState().smokePuffs > 0, null, { timeout: 20000 });
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).trainChuffs, 0, 'mobile train stays silent when Sound is off');
        await page.evaluate(() => {
          Park3D.teleportAhaan(-30, -35);
          const { x, z } = Park3D.getTrainState().enginePosition;
          const heading = Park3D.getTrainState().engineHeading;
          Park3D.setCustomCamera({ x: x + Math.sin(heading) * 5 + Math.cos(heading) * 3, y: 4.7, z: z + Math.cos(heading) * 5 - Math.sin(heading) * 3 }, { x, y: 1, z });
        });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(evidenceDir, 'dino-smoke-390.png') });
        await page.evaluate(() => Park3D.setCustomCamera({ x: 17, y: 28, z: -2 }, { x: 5, y: 0, z: -17 }));
        await page.locator('#breezeBtn').click();
        await page.waitForFunction(() => document.querySelector('.home-hero').classList.contains('breeze-off'));
        const pauseStart = await page.evaluate(() => Park3D.getTrainState().progress);
        await page.waitForTimeout(350);
        assert.equal((await page.evaluate(() => Park3D.getTrainState())).progress, pauseStart, 'mobile Breeze off pauses train motion');
      }

      await page.screenshot({ path: path.join(evidenceDir, `station-${viewport.width}.png`) });
      assert.deepEqual(errors, [], 'browser has no errors');
      await page.close();
    }
    process.stdout.write(JSON.stringify({ desktop: 'pass', mobile: 'pass', dinoEngine: 'pass', smokePuffs: 'pass', stationSounds: 'pass', stationStops: 'pass', boarding: 'pass', independentExits: 'pass', breezePause: 'pass', errors, screenshots: evidenceDir }));
  } finally {
    await browser.close();
    if (server) server.close();
  }
})().catch(error => {
  console.error(error);
  if (server) server.close();
  process.exitCode = 1;
});
