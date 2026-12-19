import { createServer } from 'node:http';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, join, resolve } from 'node:path';

const ROOT = resolve('/Users/sbmalik/Desktop/engineering/misc_tasks/ride-on-waters');
const GAME_DIR = join(ROOT, 'game');
const FRAMES_DIR = join(ROOT, 'demo_frames');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE_DIR = '/tmp/ride-on-waters-chrome-demo';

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
      '--window-size=960,600',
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
  await rm(FRAMES_DIR, { recursive: true, force: true });
  await mkdir(FRAMES_DIR, { recursive: true });

  const { server, url } = await startStaticServer();
  let chromeProc = null;
  let cdp = null;
  let frameIdx = 0;
  let hitGameOver = false;

  const snap = async () => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    const name = `frame_${String(frameIdx++).padStart(4, '0')}.jpg`;
    await writeFile(join(FRAMES_DIR, name), Buffer.from(shot.data, 'base64'));
  };

  const waitRiderReady = async id => {
    for (let i = 0; i < 60; i++) {
      const r = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `window.__RIDE_DEBUG__?.getHeroState?.()`
      });
      if (r.result?.value?.riderId === id && r.result?.value?.ready) return true;
      await sleep(120);
    }
    return false;
  };

  const recordGameplayRun = async startFrame => {
    frameIdx = startFrame;
    hitGameOver = false;
    await cdp.send('Runtime.evaluate', { expression: `document.getElementById('btn-play')?.click();` });
    await sleep(650);

    const totalFrames = 76;
    for (let i = 0; i < totalFrames; i++) {
      if (i === 12) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
      } else if (i === 28) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space' });
      } else if (i === 32) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });
      } else if (i === 46) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' });
      } else if (i === 64) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' });
      }

      const stRes = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `window.__RIDE_DEBUG__?.getState?.().phase`
      });
      if (stRes.result?.value && stRes.result.value !== 'playing') {
        hitGameOver = true;
        break;
      }

      await snap();
      await sleep(66);
    }

    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
  };

  try {
    const launched = await launchChrome();
    chromeProc = launched.proc;
    cdp = await connectCdp(launched.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 960,
      height: 600,
      deviceScaleFactor: 1,
      mobile: false
    });

    await cdp.send('Page.navigate', { url });
    await waitRiderReady('brock');
    await sleep(300);
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setHeroTime(null);` });

    // Segment 1: Brock title + smooth 3D orbit (26 frames)
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const yaw = Math.sin(t * Math.PI) * 0.28;
      await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(${yaw.toFixed(4)});` });
      await sleep(58);
      await snap();
    }

    // Segment 2: Marcus switch + orbit (18 frames)
    await cdp.send('Runtime.evaluate', { expression: `document.querySelector('[data-rider="marcus"]')?.click();` });
    await waitRiderReady('marcus');
    for (let i = 0; i < 18; i++) {
      const t = i / 17;
      const yaw = -Math.sin(t * Math.PI) * 0.22;
      await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(${yaw.toFixed(4)});` });
      await sleep(58);
      await snap();
    }

    // Segment 3: Maya switch + orbit (20 frames)
    await cdp.send('Runtime.evaluate', { expression: `document.querySelector('[data-rider="maya"]')?.click();` });
    await waitRiderReady('maya');
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      const yaw = Math.sin(t * Math.PI) * 0.22;
      await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(${yaw.toFixed(4)});` });
      await sleep(58);
      await snap();
    }

    // Segment 4: Live first-person surfing (76 frames, auto-retry once if early wipeout)
    await cdp.send('Runtime.evaluate', { expression: `window.__RIDE_DEBUG__?.setTitleOrbit(0.0);` });
    const gameplayStart = frameIdx;
    await recordGameplayRun(gameplayStart);
    if (hitGameOver) {
      console.log('RETRYING_GAMEPLAY_RUN_AFTER_EARLY_WIPEOUT');
      await sleep(300);
      await cdp.send('Runtime.evaluate', { expression: `document.getElementById('btn-retry')?.click();` });
      await sleep(600);
      await recordGameplayRun(gameplayStart);
    }

    console.log(`DEMO_FRAMES_CAPTURED ${frameIdx} hitGameOver=${hitGameOver}`);
    console.log(`CONSOLE_ERRORS ${cdp.errors.length}`);
    if (cdp.errors.length) console.log(cdp.errors.join('\n'));
  } finally {
    try { cdp?.close(); } catch {}
    try { chromeProc?.kill('SIGKILL'); } catch {}
    server.close();
    await rm(PROFILE_DIR, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
