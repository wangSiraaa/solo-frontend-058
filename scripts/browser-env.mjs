// Playwright/Chromium 启动助手。
// 本环境无 root，Chromium 所需系统库通过 scripts 文档化的 deb 解包到 ~/local-libs，
// 这里把对应库目录追加到 LD_LIBRARY_PATH；若系统已具备全部库则无需任何特殊处理。
import { chromium } from 'playwright';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PW_BUILD = 'chromium-1148';
const FALLBACK_CHROME = join(homedir(), '.cache', 'ms-playwright', PW_BUILD, 'chrome-linux', 'chrome');
const LOCAL_LIB_DIRS = [
  join(homedir(), 'local-libs', 'usr', 'lib', 'aarch64-linux-gnu'),
  join(homedir(), 'local-libs', 'lib', 'aarch64-linux-gnu'),
  join(homedir(), 'local-libs', 'usr', 'lib', 'x86_64-linux-gnu'),
  join(homedir(), 'local-libs', 'lib', 'x86_64-linux-gnu'),
].filter((d) => existsSync(d));

export function chromeExecutablePath() {
  return process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)
    ? process.env.CHROME_BIN
    : existsSync(FALLBACK_CHROME)
      ? FALLBACK_CHROME
      : undefined;
}

export function browserEnv() {
  const extra = LOCAL_LIB_DIRS.join(':');
  const ld = extra ? `${extra}${process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : ''}` : process.env.LD_LIBRARY_PATH;
  return { ...process.env, ...(ld ? { LD_LIBRARY_PATH: ld } : {}) };
}

export async function launchChromium(options = {}) {
  const executablePath = chromeExecutablePath();
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--js-flags=--expose-gc',
      '--enable-precise-memory-info',
      ...(options.args ?? []),
    ],
    env: browserEnv(),
    ...options,
    args: [...new Set([
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--js-flags=--expose-gc',
      '--enable-precise-memory-info',
      ...(options.args ?? []),
    ])],
  });
}
