// Shared offline fixtures for the text-mode browser tests.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

async function titlePage(browser, mode, lang, beforeLoad) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', e => { throw e; });
  const root = path.resolve(__dirname, '..');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (url.origin !== 'http://127.0.0.1:8765' || !file.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  });
  await page.addInitScript(lang => localStorage.setItem('pmd-lang', lang), lang);
  if (beforeLoad) await page.addInitScript(beforeLoad);
  await page.goto('http://127.0.0.1:8765/' + (mode ? '?agent=1' : ''));
  assert.deepEqual(await page.evaluate(() => [ENV, Online.enabled(), AgentMode.on]), ['dev', false, mode]);
  return page;
}

// Start in Town without unrelated story, control setup or global gift prompts.
async function enterTown(page) {
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    Game.save.settings.padModeAsked = true;
    Game.save.giftsGot ??= GLOBAL_GIFTS.map(g => g.id);
  });
}

async function guest(browser, mode, lang, beforeLoad) {
  const page = await titlePage(browser, mode, lang, beforeLoad);
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    Game.save.settings.autoDescend = false;
    Game.save.settings.padModeAsked = true;
    document.querySelector('.screen.active').classList.remove('active');
    document.querySelector('#dungeon-screen').classList.add('active');
    Story.inDungeon = () => {};
    const p = makeCreature(25, 5, { player: true });
    p.belly = 100;
    Dungeon.enter({ dungeon: 'forest', floor: 1, mode: 'normal', p, bag: [], kit: [], money: 0, done: [], party: [] });
    window.state = () => AgentMode.state();
    window.act = (t, fields) => AgentMode.act({ t, ...fields });
    window.setup = (hp = 26, maxhp = 26) => {
      UI.closeAll();
      const d = Dungeon.floor;
      d.auto = d.weather = null;
      d.mons = []; d.items = []; d.traps = []; d.prompts = []; d.houses = [];
      d.spawnT = 999; d.regen = 0; d.stairs = { x: 14, y: 10 }; d.stairsNoted = false;
      d.tiles.fill(1); d.room.fill(-1); d.explored.fill(1); d.visible.fill(1);
      Object.assign(d.player, { x: 10, y: 10, hp, maxhp, belly: 100, status: null, statusT: 0, dir: 2 });
      window.enemy = (dx, dy, sleep = false) => {
        const m = makeCreature(19, 3);
        Object.assign(m, { x: 10 + dx, y: 10 + dy, status: sleep ? 'slp' : null, statusT: 9999, napping: sleep });
        d.mons.push(m);
        return m;
      };
      return d.turn;
    };
    setup(4);
  });
  await page.waitForFunction(() => Dungeon.agent.idle());
  return page;
}

module.exports = { titlePage, enterTown, guest };
