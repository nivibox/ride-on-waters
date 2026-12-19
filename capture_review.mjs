import { createServer } from 'node:http';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, join, resolve } from 'node:path';

const ROOT = resolve('/Users/sbmalik/Desktop/engineering/misc_tasks/ride-on-waters');
const GAME_DIR = join(ROOT, 'game');
const OUT_DIR = join(ROOT, 'review_shots');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE_DIR = '/tmp/ride-on-waters-chrome-review';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const SDK_STUB = `
window.NiviPlay = Object.freeze({
  ready: Promise.resolve({ mode: 'single', signedIn: false, queues: false }),
  load: async () => null,
  save: async () => true
});
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function startStaticServer() {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(async (req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/sdk.js') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        res.end(SDK_STUB);
        return;
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = resolve(GAME_DIR, rel);
      if (!fullPath.startsWith(GAME_DIR)) {
        res.writeHead(403).end();
        return;
      }
      try {
        const data = await readFile(fullPath);
        res.writeHead(200, { 'content-type': MIME[extname(fullPath)] || 'application/octet-stream' });
        res.end(data);
      } catch {
        res.writeHead(404).end();
      }
    });
    server.on('error', rejectServer);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function connectCdp(wsUrl) {
  return new Promise((resolveWs, rejectWs) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];

    ws.addEventListener('open', () => {
      resolveWs({
        errors,
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        }
      });
    });

    ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const ex = msg.params?.exceptionDetails;
        errors.push(`Exception: ${ex?.text || 'Unknown'} ${ex?.exception?.description || ''}`.trim());
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map(a => a.value ?? a.description ?? '').join(' ');
        errors.push(`ConsoleError: ${text}`);
      }
    });

    ws.addEventListener('error', err => rejectWs(err));
  });
}

async function launchChrome() {
  await rm(PROFILE_DIR, { recursive: true, force: true });
  await mkdir(PROFILE_DIR, { recursive: true });

  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=metal',
      '--window-size=1280,800',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    let stderrBuf = '';
    const timer = setTimeout(() => rejectUrl(new Error('Timed out waiting for Chrome DevTools')), 12000);
    proc.stderr.on('data', chunk => {
      stderrBuf += chunk.toString();
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    });
    proc.on('exit', code => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chrome exited early with code ${code}`));
    });
  });

  const browserWs = new URL(wsUrl);
  const listRes = await fetch(`http://${browserWs.host}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  return { proc, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const { server, url } = await startStaticServer();
  let chromeProc = null;
  let cdp = null;

  try {
    const launched = await launchChrome();
    chromeProc = launched.proc;
    cdp = await connectCdp(launched.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });

    await cdp.send('Page.navigate', { url });
    // Wait until WebGL2 3D GLB surfer is loaded and ready
    for (let i = 0; i < 60; i++) {
      const r = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `Boolean(window.__RIDE_DEBUG__?.getHeroState?.().ready)`
      });
      if (r.result?.value) break;
      await sleep(150);
    }
    await sleep(300);

    // Front hero shot (Brock at t=0.5s)
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0); window.__RIDE_DEBUG__?.setHeroTime(0.5);` });
    await sleep(180);
    const h1 = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `window.__RIDE_DEBUG__?.getHeroState()` });
    const shot1 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01_title_brock.png'), Buffer.from(shot1.data, 'base64'));

    // Multi-pose shot (Brock at t=2.8s: real 3D head turn, weight shift, knee flex, arm swing!)
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setHeroTime(2.8);` });
    await sleep(180);
    const h2 = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `window.__RIDE_DEBUG__?.getHeroState()` });
    const shot1t2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01_title_brock_t2.png'), Buffer.from(shot1t2.data, 'base64'));
    console.log('HERO_BROCK_T0:', JSON.stringify(h1.result?.value || {}));
    console.log('HERO_BROCK_T2:', JSON.stringify(h2.result?.value || {}));

    // 3/4 angled camera orbit (+18 deg) proving real 3D human anatomy & 3D surfboard held in hand!
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.32); window.__RIDE_DEBUG__?.setHeroTime(1.6);` });
    await sleep(180);
    const shotAngle = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01_title_brock_angle.png'), Buffer.from(shotAngle.data, 'base64'));

    // Real 3D eyelid blink morph check on Brock
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0); window.__RIDE_DEBUG__?.setHeroTime(0.5); window.__RIDE_DEBUG__?.setHeroBlink(0.98);` });
    await sleep(180);
    const shotBlink = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01_title_brock_blink.png'), Buffer.from(shotBlink.data, 'base64'));
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setHeroBlink(null);` });

    // Select Marcus on the pier
    await cdp.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-rider="marcus"]')?.click();`
    });
    for (let i = 0; i < 40; i++) {
      const r = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `window.__RIDE_DEBUG__?.getHeroState?.()`
      });
      if (r.result?.value?.riderId === 'marcus' && r.result?.value?.ready) break;
      await sleep(120);
    }
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0); window.__RIDE_DEBUG__?.setHeroTime(0.5);` });
    await sleep(220);
    const shotMarcus = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01a_title_marcus.png'), Buffer.from(shotMarcus.data, 'base64'));

    // Select Maya on the pier
    await cdp.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-rider="maya"]')?.click();`
    });
    for (let i = 0; i < 40; i++) {
      const r = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `window.__RIDE_DEBUG__?.getHeroState?.()`
      });
      if (r.result?.value?.riderId === 'maya' && r.result?.value?.ready) break;
      await sleep(120);
    }
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0); window.__RIDE_DEBUG__?.setHeroTime(0.5);` });
    await sleep(220);
    const shot1b = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01b_title_maya.png'), Buffer.from(shot1b.data, 'base64'));

    // Maya 3/4 angled orbit view
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(-0.30); window.__RIDE_DEBUG__?.setHeroTime(2.6);` });
    await sleep(180);
    const shot1bt2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '01b_title_maya_angle.png'), Buffer.from(shot1bt2.data, 'base64'));

    // Reset orbit and capture mobile Start screen (390x844) before clicking Play
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0); window.__RIDE_DEBUG__?.setHeroTime(null);` });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(450);
    const shotMobileTitle = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '04_mobile_title.png'), Buffer.from(shotMobileTitle.data, 'base64'));

    // Restore desktop 1280x800 and click Play (Maya's Coral Pearl board!)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(300);
    await cdp.send('Runtime.evaluate', {
      expression: `document.getElementById('btn-play')?.click();`
    });
    await sleep(1500);

    const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '02_coaster_ride.png'), Buffer.from(shot2.data, 'base64'));

    // Clean UI-free 1280x800 cover frame from the upgraded ocean
    await cdp.send('Runtime.evaluate', {
      expression: `document.getElementById('hud').style.display='none';document.getElementById('btn-jump').style.display='none';`
    });
    await sleep(120);
    const shotCover = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '00_cover_clean.png'), Buffer.from(shotCover.data, 'base64'));
    await cdp.send('Runtime.evaluate', {
      expression: `document.getElementById('hud').style.display='';document.getElementById('btn-jump').style.display='';`
    });

    // Hard rail carve right (550ms) to verify realistic 33deg board bank, slip-yaw, 3D rooster-tail spray & lens droplets!
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
    await sleep(550);
    const carveTelRes = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `window.__RIDE_DEBUG__ ? window.__RIDE_DEBUG__.getState() : null`
    });
    const shotCarve = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '02b_hard_carve.png'), Buffer.from(shotCarve.data, 'base64'));

    // Jump off crest while carving
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space' });
    await sleep(320);

    const shot3 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '03_carve_air.png'), Buffer.from(shot3.data, 'base64'));

    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });

    // Capture explosive 3D splashdown crown + GoPro lens droplet drench & rivulets
    await cdp.send('Runtime.evaluate', {
      expression: `window.__RIDE_DEBUG__?.triggerSplashTest();`
    });
    await sleep(160);
    const splashTelRes = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `window.__RIDE_DEBUG__ ? window.__RIDE_DEBUG__.getState() : null`
    });
    const shotSplash = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '03b_splashdown.png'), Buffer.from(shotSplash.data, 'base64'));

    // Mobile portrait gameplay check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(600);
    const shot4 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '05_mobile_play.png'), Buffer.from(shot4.data, 'base64'));

    // Desktop 1280x800: measure 45-frame average frame time + capture Sunset & Storm moods
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send('Page.navigate', { url: `${url}?previewMood=sunset` });
    await sleep(1600);
    const avgRes = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `new Promise(resolve => {
        const times = [];
        let last = performance.now();
        function tick(now) {
          times.push(now - last);
          last = now;
          if (times.length >= 45) {
            const avg = times.slice(1).reduce((a, b) => a + b, 0) / (times.length - 1);
            resolve(Number(avg.toFixed(2)));
          } else {
            requestAnimationFrame(tick);
          }
        }
        requestAnimationFrame(tick);
      })`
    });
    const avgFrameMs = avgRes?.result?.value ?? -1;

    const shotSunset = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '06_mood_sunset.png'), Buffer.from(shotSunset.data, 'base64'));

    await cdp.send('Page.navigate', { url: `${url}?previewMood=storm` });
    await sleep(1600);
    const shotStorm = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(OUT_DIR, '07_mood_storm.png'), Buffer.from(shotStorm.data, 'base64'));

    console.log(`SCREENSHOTS_CAPTURED ${OUT_DIR}`);
    console.log(`CARVE_TELEMETRY ${JSON.stringify(carveTelRes?.result?.value || {})}`);
    console.log(`SPLASH_TELEMETRY ${JSON.stringify(splashTelRes?.result?.value || {})}`);
    console.log(`AVG_FRAME_MS ${avgFrameMs}`);
    console.log(`CONSOLE_ERRORS ${cdp.errors.length}`);
    if (cdp.errors.length > 0) {
      console.error(cdp.errors.join('\n'));
      process.exitCode = 1;
    }
  } finally {
    if (cdp) { try { cdp.close(); } catch {} }
    if (chromeProc && chromeProc.exitCode === null) {
      chromeProc.kill('SIGTERM');
      await sleep(350);
      if (chromeProc.exitCode === null) chromeProc.kill('SIGKILL');
    }
    await rm(PROFILE_DIR, { recursive: true, force: true });
    server.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
