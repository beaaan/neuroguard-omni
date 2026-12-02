import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = path.join(ROOT_DIR, 'artifacts');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const PORT = 8795;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function main() {
  const tsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProc.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[server:err] ${d}`));

  try {
    const health = await waitForServer(BASE_URL);
    console.log('[E2E] /api/health OK:', JSON.stringify(health.rpc));

    if (!health.rpc.baseSepolia.reachable || !health.rpc.baseSepolia.blockNumber) {
      throw new Error('Base Sepolia RPC not reachable in /api/health');
    }
    if (!health.rpc.reactiveLasna.reachable || !health.rpc.reactiveLasna.blockNumber) {
      throw new Error('Reactive Lasna RPC not reachable in /api/health');
    }

    const marketRes = await fetch(`${BASE_URL}/api/live-market`);
    if (!marketRes.ok) throw new Error(`/api/live-market returned ${marketRes.status}`);
    const market = await marketRes.json();
    if (!market.priceUsd || market.priceUsd < 100) {
      throw new Error(`Invalid live ETHUSDT price: ${market.priceUsd}`);
    }
    console.log(`[E2E] /api/live-market OK: ETHUSDT=$${market.priceUsd} (${market.source})`);

    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      const consoleErrors = [];
      const pageErrors = [];
      const failedUrls = [];
      page.on('requestfailed', (req) => {
        const url = req.url();
        if (!url.includes('local.adguard.org')) {
          failedUrls.push(`${url} (${req.failure()?.errorText})`);
        }
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          const loc = msg.location()?.url ?? '';
          const isAdguardNoise =
            loc.includes('local.adguard.org') ||
            (text.includes('ERR_CONNECTION_REFUSED') && loc === '');
          if (!isAdguardNoise) {
            consoleErrors.push(`${text} [${loc || 'page'}]`);
          }
        }
      });
      page.on('pageerror', (err) => pageErrors.push(String(err)));

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        () => {
          const eth = document.querySelector('[data-testid="eth-price"]')?.textContent ?? '';
          const base = document.querySelector('[data-testid="base-block"]')?.textContent ?? '';
          const lasna = document.querySelector('[data-testid="lasna-block"]')?.textContent ?? '';
          return eth.includes('$') && base.includes('#') && lasna.includes('#');
        },
        { timeout: 15_000 }
      );

      // Desktop Monitor screenshot (live state)
      await page.waitForTimeout(600);
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'desktop-monitor.png'),
        fullPage: true,
      });

      // Click Flash Crash Cascade preset and verify CASCADE_PROTECT fires
      await page.getByTestId('preset-cascade').click();
      await page.waitForTimeout(250);
      const cascadeRegime = await page.getByTestId('predicted-regime').textContent();
      if (cascadeRegime?.trim() !== 'CASCADE_PROTECT') {
        throw new Error(`Expected CASCADE_PROTECT on crash preset, got: ${cascadeRegime}`);
      }
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'desktop-cascade.png'),
        fullPage: false,
      });

      // Verify zero horizontal overflow on desktop
      const desktopOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      if (desktopOverflow) throw new Error('Horizontal overflow detected on desktop viewport');

      // Switch to Reactive Omni Loop tab
      await page.getByTestId('tab-loop').click();
      await page.waitForTimeout(500);
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'desktop-loop.png'),
        fullPage: true,
      });

      // Switch to Model & Parity Audit tab and verify 10/10 EXACT (0 ULP)
      await page.getByTestId('tab-audit').click();
      await page.waitForTimeout(400);
      const bodyText = await page.locator('body').innerText();
      if (!bodyText.includes('10/10 EXACT (0 ULP)')) {
        throw new Error('Model Audit tab missing 10/10 EXACT (0 ULP) badge');
      }
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'desktop-audit.png'),
        fullPage: true,
      });

      // Mobile viewport check (390x844)
      const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const mobilePage = await mobileCtx.newPage();
      mobilePage.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          const loc = msg.location()?.url ?? '';
          const isAdguardNoise =
            loc.includes('local.adguard.org') ||
            (text.includes('ERR_CONNECTION_REFUSED') && loc === '');
          if (!isAdguardNoise) {
            consoleErrors.push(`${text} [${loc || 'mobile'}]`);
          }
        }
      });
      mobilePage.on('requestfailed', (req) => {
        const url = req.url();
        if (!url.includes('local.adguard.org')) {
          failedUrls.push(`${url} (${req.failure()?.errorText})`);
        }
      });
      mobilePage.on('pageerror', (err) => pageErrors.push(String(err)));
      await mobilePage.goto(BASE_URL, { waitUntil: 'networkidle' });
      await mobilePage.waitForTimeout(800);
      const mobileOverflow = await mobilePage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      if (mobileOverflow) throw new Error('Horizontal overflow detected on mobile 390x844 viewport');
      await mobilePage.screenshot({
        path: path.join(ARTIFACTS_DIR, 'mobile-monitor.png'),
        fullPage: false,
      });

      if (failedUrls.length > 0) {
        throw new Error(`Failed non-AdGuard requests: ${failedUrls.join(' | ')}`);
      }
      if (consoleErrors.length > 0) {
        throw new Error(`Console errors found: ${consoleErrors.join(' | ')} || Failed URLs: ${failedUrls.join(' | ')}`);
      }
      if (pageErrors.length > 0) {
        throw new Error(`Page errors found: ${pageErrors.join(' | ')}`);
      }

      console.log('[E2E] ALL CHECKS PASSED! Screenshots saved to artifacts/.');
    } finally {
      await browser.close();
    }
  } finally {
    serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[E2E] FAILED:', err);
  process.exit(1);
});
