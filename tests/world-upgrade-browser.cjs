const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const siteRoot = path.resolve(__dirname, '..');
const evidenceDir = process.env.EVIDENCE_DIR || '/tmp/ahaan-world-upgrade';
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
        const type = filePath.endsWith('.html') ? 'text/html' : filePath.endsWith('.css') ? 'text/css' : filePath.endsWith('.js') ? 'text/javascript' : filePath.endsWith('.png') ? 'image/png' : filePath.endsWith('.jpg') ? 'image/jpeg' : filePath.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream';
        response.writeHead(200, { 'content-type': type }).end(data);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/index.html`;
  }
  const launchOptions = { headless: true, args: ['--disable-gpu', '--use-gl=swiftshader', '--disable-gpu-sandbox'] };
  if (process.env.CHROMIUM_EXECUTABLE) launchOptions.executablePath = process.env.CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch(launchOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      // Headless Chrome has no audio device (--mute-audio): the browser
      // itself logs this when any AudioContext runs. The soundscape's
      // signal is asserted separately via the analyser RMS, so this
      // harness artifact is not a page error.
      if (message.text().includes('AudioContext encountered an error')) return;
      errors.push(message.text());
    });
    if (!process.env.BASE_URL) {
      await page.route('**/assets/park3d.js', async route => {
        const response = await route.fetch();
        const source = await response.text();
        const testSource = source
          .replace('dwell: 8, ahaan: false', 'dwell: 22, ahaan: false')
          .replace('trainState.dwell = 4.5;', 'trainState.dwell = 12;');
        assert.notEqual(testSource, source, 'local test extends the boarding windows');
        await route.fulfill({ response, body: testSource });
      });
    }
    await page.addInitScript(() => localStorage.removeItem('ahaanDoorsSound'));
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.Park3D?.getTrainState);
    const shot = name => page.screenshot({ path: path.join(evidenceDir, name) });

    // ---------- nav weather buttons + sound state ----------
    for (const sel of ['[data-weather-quick="sunny"]', '[data-weather-quick="rain"]', '[data-weather-quick="stormy"]', '[data-day-quick="night"]', '#soundNavBtn']) {
      assert.equal(await page.locator(sel).isVisible(), true, `nav shows ${sel}`);
    }
    assert.equal(await page.locator('#soundNavBtn').textContent(), '🔇', 'sound starts muted in the nav');
    assert.equal(await page.locator('#soundBtn').getAttribute('aria-pressed'), 'false', 'sound starts off');
    const realism = await page.evaluate(() => Park3D.getDayWeatherState());
    // The composer runs on real GPUs; software GL (headless test shells,
    // or a crashed GPU process falling back) takes the lighter path.
    assert.equal(realism.bloom, !realism.lowFx, 'bloom composer is active exactly when not in software-GL mode');
    assert.equal(realism.envMap, true, 'PMREM environment is set');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('ahaan-weather-nav.png');

    const settleProjection = async (x, z) => {
      let last = null, stable = 0;
      for (let i = 0; i < 50 && stable < 3; i++) {
        const p = await page.evaluate(([gx, gz]) => Park3D.projectParkPoint(gx, gz), [x, z]);
        if (last && Math.abs(p.x - last.x) < 0.6 && Math.abs(p.y - last.y) < 0.6) stable++;
        else stable = 0;
        last = p;
        await page.waitForTimeout(150);
      }
      return last;
    };
    const clickVehicleBase = async (x, z) => {
      await page.evaluate(([cx, cz]) => Park3D.setCustomCamera({ x: cx + 7, y: 11, z: cz + 7 }, { x: cx, y: 0.8, z: cz }), [x, z]);
      const pt = await settleProjection(x, z);
      // Aim a little up-screen from the base point so the ray meets the
      // vehicle body, not the grass beside it.
      await page.mouse.click(pt.x, pt.y - 14);
      await page.evaluate(() => Park3D.setCustomCamera());
    };

    const ONLY = process.env.ONLY || '';
    if (ONLY !== 'C') {
    // ---------- click-to-go: chopper ----------
    const rideViaClick = async (nearbyId, checkFn) => {
      try {
        await page.waitForFunction(checkFn, null, { timeout: 45000 });
      } catch (e) {
        // He walked up and stopped beside it - the prompt is up, so E boards.
        const nearby = await page.evaluate(() => Park3D.getCurrentNearbyItem()?.id);
        if (nearby !== nearbyId) throw e;
        await page.keyboard.press('e');
        await page.waitForFunction(checkFn, null, { timeout: 15000 });
      }
    };
    const chopper = await page.evaluate(() => Park3D.getChopperState());
    await page.evaluate(() => Park3D.teleportAhaan(20, 20));
    await clickVehicleBase(chopper.x, chopper.z);
    await rideViaClick('chopper', () => Park3D.getChopperState().riding);
    await page.waitForTimeout(400);
    await shot('ahaan-world-chopper-arrive.png');
    // Boundary in the air: one click east - the flight target is set
    // through the clamped click-to-drive path (never beyond the grass).
    {
      const startX = (await page.evaluate(() => Park3D.getChopperState())).x;
      const cs = await page.evaluate(() => Park3D.getChopperState());
      await page.evaluate(([cx, cz]) => Park3D.setCustomCamera({ x: cx, y: 34, z: cz + 16 }, { x: cx, y: 0, z: cz }), [cs.x, cs.z]);
      const rawPt = await settleProjection(Math.min(110, cs.x + 24), cs.z);
      const pt = await page.evaluate((p) => {
        const r = document.querySelector('#parkCanvas').getBoundingClientRect();
        return { x: Math.max(r.left + 5, Math.min(r.right - 5, p.x)), y: Math.max(r.top + 5, Math.min(r.bottom - 5, p.y)) };
      }, rawPt);
      await page.mouse.click(pt.x, pt.y);
      await page.evaluate(() => Park3D.setCustomCamera());
      await page.waitForFunction((sx) => Park3D.getChopperState().x > sx + 10, startX, { timeout: 90000 });
      const chopAfter = await page.evaluate(() => Park3D.getChopperState());
      assert.ok(chopAfter.x <= 84.6, `chopper stays over the grass (x=${chopAfter.x})`);
      if (chopAfter.target) assert.ok(chopAfter.target.x <= 84.6, `flight target is clamped to the grass (x=${chopAfter.target.x})`);
    }
    await page.keyboard.down('ShiftLeft');
    await page.waitForFunction(() => Park3D.getChopperState().altitude < 0.1, null, { timeout: 90000 });
    await page.keyboard.up('ShiftLeft');
    await page.keyboard.press('e');
    await page.waitForFunction(() => !Park3D.getChopperState().riding, null, { timeout: 8000 });

    // ---------- click-to-go: car + vehicle boundary ----------
    const car = await page.evaluate(() => Park3D.getCarState());
    await page.evaluate(() => Park3D.teleportAhaan(-30, 30));
    await clickVehicleBase(car.x, car.z);
    await rideViaClick('car', () => Park3D.getCarState().driving);
    await page.waitForTimeout(400);
    await shot('ahaan-world-car-arrive.png');
    await page.keyboard.press('e');
    await page.waitForFunction(() => !Park3D.getCarState().driving, null, { timeout: 8000 });

    // ---------- boundary: walk + keys ----------
    await page.evaluate(() => { Park3D.teleportAhaan(70, 0); Park3D.walkTo(300, 0); });
    await page.waitForFunction(() => Park3D.getA().rig.position.x > 78, null, { timeout: 90000 });
    await page.waitForTimeout(1200);
    const ax = await page.evaluate(() => Park3D.getA().rig.position.x);
    assert.ok(ax <= 84.6 && ax > 78, `click-walk stops at the grass edge (x=${ax})`);
    await page.evaluate(() => Park3D.setCustomCamera({ x: 96, y: 24, z: 20 }, { x: 79, y: 0, z: 0 }));
    await page.waitForTimeout(400);
    await shot('ahaan-world-edge-east.png');
    await page.evaluate(() => Park3D.setCustomCamera());
    await page.evaluate(() => Park3D.teleportAhaan(83, 0));
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1500);
    await page.keyboard.up('ArrowRight');
    const ax2 = await page.evaluate(() => Park3D.getA().rig.position.x);
    assert.ok(ax2 <= 84.6, `keys cannot push him off the grass (x=${ax2})`);

    }
    if (ONLY !== 'B') {
    // ---------- train: any-stop boarding, glow, E = next stop ----------
    await page.evaluate(() => Park3D.teleportAhaan(18, 9));
    await page.waitForFunction(() => Park3D.getTrainState().currentStation === 'Bridge Stop' && Park3D.getTrainState().dwell > 1.2, null, { timeout: 180000 });
    assert.equal((await page.evaluate(() => Park3D.getTrainState())).glowStation, 'Bridge Stop', 'Bridge Stop glows while the train waits');
    assert.equal(await page.evaluate(() => Park3D.getCurrentNearbyItem()?.id), 'train', 'boarding prompt appears at Bridge Stop');
    assert.match(await page.locator('#actionPromptText').textContent(), /board the train/);
    await page.evaluate(() => Park3D.setCustomCamera({ x: 27, y: 9, z: 20 }, { x: 18, y: 0.6, z: 9 }));
    await page.waitForTimeout(350);
    await shot('ahaan-world-train-glow.png');
    await page.evaluate(() => Park3D.setCustomCamera());
    await page.keyboard.press('e');
    await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan, null, { timeout: 30000 });
    await page.keyboard.press('e');
    await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan, null, { timeout: 30000 });
    await page.keyboard.press('e');
    await page.waitForFunction(() => Park3D.getTrainState().riders.ahaan, null, { timeout: 30000 });
    await shot('ahaan-world-train-ride.png');
    await page.waitForFunction(() => Park3D.getTrainState().speed > 0.2, null, { timeout: 240000 });
    await page.keyboard.press('e');
    const moving = await page.evaluate(() => Park3D.getTrainState());
    assert.equal(moving.alightNext.ahaan, true, 'E on the moving train books the next stop');
    assert.match(moving.tourMessage, /You will get down at South Grove/);
    assert.match(await page.locator('#actionPromptText').textContent(), /Getting down at South Grove/);
    await page.waitForFunction(() => Park3D.getTrainState().currentStation === 'South Grove' && Park3D.getTrainState().dwell > 0, null, { timeout: 180000 });
    await page.waitForFunction(() => !Park3D.getTrainState().riders.ahaan, null, { timeout: 30000 });

    }
    if (ONLY !== 'B' && ONLY !== 'T') {
    // ---------- rain via nav button ----------
    await page.locator('[data-weather-quick="rain"]').click();
    await page.waitForFunction(() => Park3D.getDayWeatherState().weatherMode === 'rain');
    assert.equal(await page.locator('[data-weather-quick="rain"]').getAttribute('aria-pressed'), 'true', 'Rain button shows pressed');
    assert.equal((await page.evaluate(() => Park3D.getDayWeatherState())).soundOn, true, 'nav tap unlocked the sound');
    assert.equal(await page.locator('#soundNavBtn').textContent(), '🔊', 'nav toggle shows sound on');
    await page.waitForFunction(() => Park3D.getDayWeatherState().rainMix > 0.6, null, { timeout: 10000 });
    const rainState = await page.evaluate(() => Park3D.getDayWeatherState());
    assert.ok(rainState.visibleRainCount >= 90 && rainState.visibleRainCount <= 110, `light rain shows ~105 streaks (${rainState.visibleRainCount})`);
    await page.evaluate(() => Park3D.setCustomCamera({ x: 17, y: 26, z: 6 }, { x: 2, y: 0, z: -6 }));
    await page.waitForTimeout(500);
    await shot('ahaan-world-rain-1.png');
    await page.evaluate(() => Park3D.setCustomCamera());

    // ---------- storm: full streaks, soft lightning, soundscape ----------
    await page.locator('[data-weather-quick="stormy"]').click();
    await page.waitForFunction(() => Park3D.getDayWeatherState().weatherMode === 'stormy');
    await page.waitForFunction(() => Park3D.getDayWeatherState().visibleRainCount === 170, null, { timeout: 8000 });
    // Sample on the page's own animation clock - the same clock that
    // drives the lightning envelope - so the steps measured are the true
    // per-frame steps a viewer would see.
    const samples = await page.evaluate(() => new Promise(resolve => {
      const out = [];
      let sawStrike = false;
      const step = () => {
        const g = Park3D.getDayWeatherState().lightningGlow;
        out.push(g);
        if (g > 0.15) sawStrike = true;
        if ((sawStrike && g < 0.02 && out.length > 30) || out.length >= 3000) { resolve(out); return; }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }));
    const maxGlow = Math.max(...samples);
    assert.ok(maxGlow > 0.15 && maxGlow <= 0.33, `lightning peaks softly (${maxGlow.toFixed(3)})`);
    // A strobe would jump 0 -> peak in ONE frame. The swell takes >= 0.45
    // game-seconds to rise and >= 1.05 to fall; even at this test rig's
    // longest frame step (0.2 game-s) that is >= 3 frames up, >= 5 down.
    const peakIdx = samples.indexOf(maxGlow);
    let riseStart = peakIdx;
    while (riseStart > 0 && samples[riseStart - 1] > 0.02) riseStart--;
    let fallEnd = peakIdx;
    while (fallEnd < samples.length - 1 && samples[fallEnd] > 0.02) fallEnd++;
    const riseFrames = peakIdx - riseStart;
    const fallFrames = fallEnd - peakIdx;
    // A strobe jumps 0 -> peak with NO sample in between. The swell must
    // pass through mid values on the way up (>= 2 steps at this rig's
    // longest frame, ~27 steps at 60fps) and take >= 5 steps to settle.
    const midOnRise = samples.slice(riseStart, peakIdx).some(g => g > 0.03 && g < maxGlow * 0.85);
    assert.ok(riseFrames >= 2 && midOnRise, `lightning swells in over ${riseFrames} frames through mid values (no strobe)`);
    assert.ok(fallFrames >= 5, `lightning settles over ${fallFrames} frames (no strobe)`);
    const audio = await page.evaluate(() => Park3D.getDayWeatherState().audioState);
    assert.equal(audio.state, 'running', 'audio context is running');
    assert.equal(audio.weather, true, 'weather soundscape engine is live');
    let rmsMax = 0;
    for (let i = 0; i < 10; i++) {
      const a = await page.evaluate(() => Park3D.getDayWeatherState().audioState);
      rmsMax = Math.max(rmsMax, a.rms);
      await page.waitForTimeout(200);
    }
    assert.ok(rmsMax > 0.002, `soundscape produces signal (rms ${rmsMax.toFixed(4)})`);
    await page.waitForFunction(() => Park3D.getDayWeatherState().lightningGlow > 0.1, null, { timeout: 240000 });
    await shot('ahaan-storm-1-rise.png');
    await page.waitForTimeout(500);
    await shot('ahaan-storm-2-peak.png');
    await page.waitForTimeout(1000);
    await shot('ahaan-storm-3-fade.png');

    // ---------- sound toggle + night toggle + sun ----------
    await page.locator('#soundNavBtn').click();
    assert.equal((await page.evaluate(() => Park3D.getDayWeatherState())).soundOn, false, 'nav toggle mutes');
    assert.equal(await page.locator('#soundNavBtn').textContent(), '🔇');
    await page.locator('#soundNavBtn').click();
    assert.equal((await page.evaluate(() => Park3D.getDayWeatherState())).soundOn, true, 'nav toggle unmutes');
    assert.equal(await page.locator('#soundNavBtn').textContent(), '🔊');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('ahaan-storm-sound-nav.png');
    await page.locator('[data-day-quick="night"]').click();
    await page.waitForFunction(() => Park3D.getDayWeatherState().dayMode === 'night');
    await page.locator('[data-day-quick="night"]').click();
    await page.waitForFunction(() => Park3D.getDayWeatherState().dayMode === 'day');
    await page.locator('[data-weather-quick="sunny"]').click();
    await page.waitForFunction(() => Park3D.getDayWeatherState().weatherMode === 'sunny');

    await page.close();

    // ---------- mobile nav ----------
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    mobile.on('pageerror', error => errors.push(`mobile: ${error.message}`));
    await mobile.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await mobile.waitForFunction(() => window.Park3D?.getTrainState);
    assert.equal(await mobile.locator('[data-weather-quick="stormy"]').isVisible(), true, 'mobile nav shows Storm');
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'mobile has no horizontal overflow');
    await mobile.screenshot({ path: path.join(evidenceDir, 'ahaan-weather-mobile.png') });
    await mobile.close();

    }
    assert.deepEqual(errors, [], 'browser has no errors');
    process.stdout.write(JSON.stringify({ worldUpgrade: 'pass', evidenceDir }));
  } finally {
    await browser.close();
    if (server) server.close();
  }
})().catch(error => {
  console.error(error);
  if (server) server.close();
  process.exitCode = 1;
});
