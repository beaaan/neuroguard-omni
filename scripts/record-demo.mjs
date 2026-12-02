import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = path.join(ROOT_DIR, 'artifacts');
const TMP_VIDEO_DIR = path.join(ARTIFACTS_DIR, 'raw-video');
fs.mkdirSync(TMP_VIDEO_DIR, { recursive: true });

const PORT = 8796;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUTPUT_MP4 = path.join(ARTIFACTS_DIR, 'neuroguard-omni-demo.mp4');

function findFfmpeg() {
  return 'ffmpeg';
}

async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Demo server failed to start');
}

async function main() {
  const tsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(BASE_URL);
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    let rawWebmPath = '';
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        recordVideo: {
          dir: TMP_VIDEO_DIR,
          size: { width: 1280, height: 720 },
        },
      });

      const page = await context.newPage();
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="base-block"]')?.textContent ?? '').includes('#'),
        { timeout: 15_000 }
      );

      // Scene 1: Live ETHUSDT telemetry overview (~5s)
      await page.waitForTimeout(4500);

      // Scene 2: Trigger Calm Liquidity -> Volatility Spike -> Flash Crash Cascade (~12s)
      await page.getByTestId('preset-calm').click();
      await page.waitForTimeout(3000);
      await page.getByTestId('preset-caution').click();
      await page.waitForTimeout(3500);
      await page.getByTestId('preset-cascade').click();
      await page.waitForTimeout(4500);

      // Scroll slightly to show live 24h ETHUSDT chart
      await page.evaluate(() => window.scrollTo({ top: 440, behavior: 'smooth' }));
      await page.waitForTimeout(3000);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(1000);

      // Scene 3: Reactive Omni Loop tab (live Base Sepolia & Lasna blocks + latency comparison, ~8s)
      await page.getByTestId('tab-loop').click();
      await page.waitForTimeout(4500);
      await page.evaluate(() => window.scrollTo({ top: 320, behavior: 'smooth' }));
      await page.waitForTimeout(3500);

      // Scene 4: Model & Parity Audit tab (10/10 0-ULP verifier table, ~9s)
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.getByTestId('tab-audit').click();
      await page.waitForTimeout(3500);
      await page.evaluate(() => window.scrollTo({ top: 380, behavior: 'smooth' }));
      await page.waitForTimeout(4500);

      const video = page.video();
      await context.close();
      rawWebmPath = await video.path();
    } finally {
      await browser.close();
    }

    const ffmpeg = findFfmpeg();
    console.log(`[Demo] Transcoding ${rawWebmPath} -> ${OUTPUT_MP4} via ${ffmpeg}`);
    execFileSync(
      ffmpeg,
      [
        '-y',
        '-i',
        rawWebmPath,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'medium',
        '-crf',
        '22',
        '-movflags',
        '+faststart',
        OUTPUT_MP4,
      ],
      { stdio: 'inherit' }
    );

    const stat = fs.statSync(OUTPUT_MP4);
    console.log(`[Demo] Created ${OUTPUT_MP4} (${(stat.size / 1024 / 1024).toFixed(2)} MB)`);
  } finally {
    serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[Demo] FAILED:', err);
  process.exit(1);
});
