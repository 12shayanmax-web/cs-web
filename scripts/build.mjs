import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const game = resolve('game');
const gameMain = resolve(game, 'src/main.js');
const gameHtml = resolve(game, 'index.html');
if (!existsSync(gameMain) || !existsSync(resolve(game, 'package.json'))) {
  throw new Error('Game submodule is missing. Run: git submodule update --init --recursive');
}

// Keep the upstream source pinned and unchanged in Git. These two build-time edits only localize its start overlay
// and enable the existing no-pointer-lock input path on touch devices.
let main = await readFile(gameMain, 'utf8');
const lockLine = "const NO_LOCK = navigator.webdriver === true || new URLSearchParams(location.search).get('nolock') === '1';";
const patchedLockLine = "const NO_LOCK = navigator.webdriver === true || new URLSearchParams(location.search).get('nolock') === '1' || new URLSearchParams(location.search).get('mobile') === '1';";
if (main.includes(lockLine)) main = main.replace(lockLine, patchedLockLine);
else if (!main.includes("get('mobile') === '1'")) throw new Error('Could not find expected NO_LOCK line in game/src/main.js');

// Keep the in-game loader readable and report initialization failures instead of leaving a disabled button silently.
if (main.includes(oldProgress)) main = main.replace(oldProgress, newProgress);
else if (!main.includes("آماده است؛ برای ورود کلیک کن")) throw new Error('Could not find expected game loading block in game/src/main.js');
await writeFile(gameMain, main);

let html = await readFile(gameHtml, 'utf8');
html = html.replace('<title>Dust2 A — Browser FPS</title>', '<title>CSWEB — Browser Edition</title>')
  .replace('CLICK TO PLAY', 'برای شروع لمس کن')
  .replace('WASD move · Shift crouch · Ctrl walk · Space jump · 1/2/3 weapons · RMB aim · R reload · E defuse', 'W A S D حرکت · ماوس چرخاندن دید · Esc توقف')
  .replace('loading map…', 'در حال آماده‌سازی محیط بازی...');
await writeFile(gameHtml, html);

const base = process.env.PAGES_BASE_PATH || './';
// The game is served from /game/ on Render. In a relative-root deployment, its assets must be relative to that iframe URL (./), not ./game/ (which would incorrectly resolve to /game/game/).
const gameBase = base === './' ? './' : `${base.replace(/\/$/, '')}/game/`;
const build = spawnSync('npm', ['run', 'build'], {
  cwd: game,
  stdio: 'inherit',
  env: { ...process.env, BASE_PATH: gameBase },
  shell: process.platform === 'win32',
});
if (build.status !== 0) throw new Error(`Game build failed with exit code ${build.status}`);

const dist = resolve(root, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(resolve(dist, 'src'), { recursive: true });
await mkdir(resolve(dist, 'game'), { recursive: true });
await mkdir(resolve(dist, 'media'), { recursive: true });
await cp(resolve(root, 'index.html'), resolve(dist, 'index.html'));
await cp(resolve(root, 'src/portal.js'), resolve(dist, 'src/portal.js'));
await cp(resolve(root, 'src/portal.css'), resolve(dist, 'src/portal.css'));
await cp(resolve(game, 'dist'), resolve(dist, 'game'), { recursive: true });
await cp(resolve(game, 'docs/screenshot-1.jpg'), resolve(dist, 'media/map-preview.jpg'));
await writeFile(resolve(dist, '.nojekyll'), '');
console.log(`CSWEB ready in ${dist} (base ${base})`);
