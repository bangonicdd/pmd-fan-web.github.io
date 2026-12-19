// Optional offline integration test. Run with playwright-core and CHROME_PATH.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function guest(browser, mode, lang) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => { throw e; });
  const root = path.resolve(__dirname, '..');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (url.origin !== 'http://127.0.0.1:8765' || !file.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  });
  await page.addInitScript(lang => localStorage.setItem('pmd-lang', lang), lang);
  await page.goto('http://127.0.0.1:8765/' + (mode ? '?agent=1' : ''));
  assert.deepEqual(await page.evaluate(() => [ENV, Online.enabled(), AgentMode.on]), ['dev', false, mode]);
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

async function test(browser) {
  const page = await guest(browser, true, 'en');
  const run = fn => page.evaluate(fn);
  const idle = () => page.waitForFunction(() => state().idle);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const edit = async changes => {
    await idle();
    assert.deepEqual(await page.evaluate(changes => [act('rules').ok, act('applyRules', { changes }).ok], changes), [true, true]);
  };
  const press = key => page.keyboard.press(key);
  const turn = () => run(() => state().turn);
  const has = t => page.evaluate(t => state().actions.some(a => a.act.t === t), t);

  await click('Automation rules');
  await page.locator('[data-id=hp] [data-key=rest]').uncheck();
  await press('x');
  assert.equal(await run(() => state().automation.draft.hp.actions.rest), false);
  await page.locator('[data-id=enemy] select').selectOption('popup');
  assert.equal(await run(() => state().automation.draft.enemy.response), 'popup');
  await click('Cancel');
  assert.equal(await run(() => state().automation.rules.enemy.response), 'stop');
  assert.equal(await has('rest'), false);
  await click('Automation rules');
  await page.locator('[data-id=hp] [data-key=rest]').uncheck();
  await click('Apply');
  assert.equal(await turn(), 0);
  assert.equal(await has('rest'), true);
  await click('Rest until HP recovers');
  await idle();
  assert.equal(await run(() => state().me.hp), 26);
  await run(() => setup(4));
  assert.deepEqual(await run(() => [act('rest').ok, act('rules').ok, act('cancelRules').ok, state().auto]), [true, true, true, null]);
  await click('Automation rules');
  await page.locator('[data-id=hp] [data-key=value]').fill('120');
  await click('Apply');
  assert.equal(await run(() => state().automation.draft.hp.value), 40);
  await click('Restore defaults');
  await click('Apply');
  await press('r');
  assert.equal(await has('rest'), false);
  await edit({ hp: { value: 15 } });
  assert.equal(await has('rest'), true);
  await edit({ hp: { value: 16 } });
  assert.equal(await has('rest'), false);
  console.log('Panel edits, cancel, restore, interrupt and low HP Rest passed');

  const travel = await run(() => { const t = setup(3); Dungeon.floor.stairs.x = 11; return t; });
  await press('g');
  assert.equal(await has('stairs'), false);
  await edit({ hp: { value: 40, actions: { travel: false } } });
  assert.equal(await has('rest'), false);
  assert.equal(await run(() => act('stairs').ok), true);
  await page.waitForFunction(() => state().modal);
  assert.equal(await turn(), travel + 1);
  await run(() => { setup(3); Dungeon.floor.stairs.x = 11; });
  await edit({ hp: { actions: { travel: true } } });
  assert.equal(await run(() => act('move', { dir: 2 }).ok), true);
  await page.waitForFunction(() => state().modal);
  assert.equal(await turn(), travel + 2);
  console.log('Independent Travel and manual stairs passed');

  const fight = await run(() => { const t = setup(40, 100); enemy(1, 0); return t; });
  for (const hp of [29, 30, 31, 39, 40, 41]) {
    await page.evaluate(hp => { Dungeon.floor.player.hp = hp; }, hp);
    assert.equal(await has('fight'), hp > 40);
  }
  await edit({ hp: { actions: { fight: false } }, exploreFight: { enabled: true, response: 'popup' } });
  await run(() => { Dungeon.floor.player.hp = 29; });
  assert.equal(await run(() => act('fight').ok), false);
  await run(() => { Dungeon.floor.player.hp = 30; });
  assert.equal(await has('fight'), true);
  await press('o');
  assert.equal(await run(() => state().automation.popup.hits[0].id), 'exploreFight');
  await press('Enter');
  await press('Escape');
  assert.equal(await run(() => act('wait').ok), false);
  await click('Return to manual control');
  assert.equal(await turn(), fight);
  assert.equal(await run(() => act('explore').ok), false);
  assert.equal(await run(() => state().automation.popup), null);
  assert.equal(await run(() => act('fight').ok), true);
  await idle();
  assert.equal(await turn(), fight + 1);
  await run(() => { setup(31, 100); enemy(1, 0); Dungeon.floor.player.status = 'cnf'; Dungeon.floor.player.statusT = 10; });
  await edit({ exploreFight: { enabled: false } });
  for (const t of ['fight', 'explore']) assert.equal(await has(t), false);
  await edit({ status: { enabled: false } });
  for (const t of ['fight', 'explore']) assert.equal(await has(t), true);
  await press('o');
  await idle();
  assert.equal(await turn(), fight + 2);
  assert.equal(await run(() => state().me.status), 'cnf');
  await run(() => { setup(31, 100); enemy(1, 0); Dungeon.floor.player.status = 'cnf'; Dungeon.floor.player.statusT = 10; });
  await click('Auto-fight one turn');
  await idle();
  assert.equal(await turn(), fight + 3);
  assert.equal(await run(() => state().me.status), 'cnf');
  console.log('HP boundaries, Explore switch, Confusion and explicit Fight passed');

  const sleep = await run(() => { const t = setup(); enemy(3, 1, true); return t; });
  assert.match(await run(() => act('explore').why), /next step/);
  assert.equal(await turn(), sleep);
  await edit({ sleeper: { value: 1 } });
  assert.equal(await has('explore'), true);
  await edit({ sleeper: { enabled: false, value: 2 } });
  assert.equal(await has('explore'), true);
  assert.equal(await has('rest'), false);
  console.log('Sleeping enemy preview passed');

  const start = await run(() => setup());
  await edit({ enemy: { response: 'popup' }, belly: { response: 'popup', value: 25 } });
  const first = await run(() => {
    const d = Dungeon.floor;
    enemy(2, 0, true); d.visible[10 * d.w + 12] = 0;
    d.player.belly = 25.01;
    return [act('wait').ok, act('wait').ok, state().automation.popup, state().actions, state().lastBundle.turn];
  });
  assert.deepEqual(first.slice(0, 2), [true, false]);
  assert.deepEqual(first[2].hits.map(h => h.id), ['enemy', 'belly']);
  assert.equal(first[3].length, 1);
  assert.equal(first[4], start + 1);
  assert.equal(await page.getByRole('alertdialog').count(), 1);
  await page.keyboard.down('x');
  await press('Enter');
  await press('Escape');
  await click('Return to manual control');
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  await idle();
  assert.equal(await turn(), start + 1);
  assert.equal(await has('explore'), false);
  await press('x');
  await idle();
  assert.equal(await turn(), start + 2);
  const second = await run(() => {
    const d = Dungeon.floor;
    enemy(0, 2, true); d.visible[12 * d.w + 10] = 0;
    act('wait');
    return state().automation.popup;
  });
  assert.notEqual(first[2].token, second.token);
  assert.equal(await page.evaluate(a => AgentMode.act(a).ok, first[3][0].act), false);
  assert.equal(await run(() => AgentMode.act(state().actions[0].act).ok), true);
  await idle();
  await edit({ enemy: { response: 'stop' }, belly: { enabled: false } });
  await run(() => {
    setup(18); enemy(2, 0, true);
    Dungeon.floor.visible[10 * Dungeon.floor.w + 12] = 0;
    act('rest');
  });
  await idle();
  assert.equal(await turn(), start + 4);
  assert.equal(await has('wait'), true);
  console.log('Repeated waits, combined alert, stale acknowledgment, held keys and stop-only passed');
  // Stairs own the input until the native dialog closes. The interrupted
  // automatic descent must not fire after the alert is acknowledged.
  await edit({ belly: { enabled: true } });
  await run(() => {
    setup();
    Game.save.settings.autoDescend = true;
    Dungeon.floor.stairs.x = 11;
    Dungeon.floor.player.belly = 25.01;
    act('stairs');
  });
  await page.waitForFunction(() => state().modal);
  assert.equal(await run(() => state().automation.deferred), true);
  assert.equal(await page.locator('#agent-rules').count(), 0);
  await run(() => act('cancel'));
  await page.getByRole('button', { name: 'Return to manual control' }).waitFor();
  await press('Tab');
  await press('Space');
  await idle();
  assert.equal(await run(() => state().floor), 1);
  assert.equal(await run(() => state().auto), null);
  console.log('Native dialog precedence and interrupted descent passed');

  await run(() => setup());
  await edit({ avoidSleep: { response: 'popup' } });
  for (const t of ['fight', 'explore']) {
    for (const [id, dx, dy] of [[63, 3, 0], [434, 0, 3], [2001, 1, 1]]) {
      const result = await page.evaluate(({ t, id, dx, dy }) => {
        setup();
        const d = Dungeon.floor;
        d.player.moves = [{ id, pp: 5, max: 5 }];
        const awake = enemy(1, 0);
        awake.hp = awake.maxhp = 999;
        const sleeper = enemy(dx, dy, true);
        const hp = sleeper.hp;
        const ok = act(t).ok;
        return [ok, d.player.moves[0].pp, sleeper.hp === hp];
      }, { t, id, dx, dy });
      assert.deepEqual(result, [true, 5, true]);
      await idle();
    }
  }
  await run(() => { setup(); enemy(3, 0, true); });
  assert.equal(await has('fight'), false);
  await click('fight · Show alert');
  await click('Return to manual control');
  await edit({ avoidSleep: { enabled: false } });
  assert.equal(await has('fight'), true);
  console.log('Area, piercing and wide collateral, filter alert and disable passed');
  // A line attack is the only way across this strip of water. No fallback
  // walk can conceal a filtered move or consume a turn.
  await run(() => {
    setup();
    const d = Dungeon.floor;
    d.player.moves = [{ id: 76, pp: 5, max: 5 }];
    for (let y = 0; y < d.h; y++) d.tiles[y * d.w + 11] = 2;
    enemy(3, 0);
  });
  await edit({ avoidForced: { response: 'popup' } });
  assert.equal(await has('fight'), false);
  await press('f');
  assert.equal(await run(() => state().automation.popup.hits[0].id), 'avoidForced');
  await click('Return to manual control');
  await edit({ avoidForced: { enabled: false } });
  assert.equal(await run(() => act('fight').ok), true);
  await idle();
  assert.equal(await run(() => state().me.forced), true);
  assert.equal(await has('fight'), false);
  await edit({ forced: { enabled: false } });
  assert.equal(await has('fight'), true);
  console.log('Charging move exclusion and forced turn toggles passed');
  await page.close();

  const ko = await guest(browser, true, 'ko');
  await ko.getByRole('button', { name: '자동 행동 규칙' }).click();
  await ko.getByRole('button', { name: '취소', exact: true }).click();
  assert.deepEqual(await ko.evaluate(() => {
    const before = state().automation.rules;
    act('rules');
    const bad = act('applyRules', { changes: { hp: { value: -1 } } });
    const kept = state().automation.draft.hp.value === before.hp.value;
    act('applyRules', { changes: { hp: { response: 'popup' } } });
    act('rest');
    return [bad.ok, kept, state().actions[0].label];
  }), [false, true, '직접 조작으로 돌아가기']);
  await ko.evaluate(() => Dungeon.leave());
  await ko.locator('#agent-rules').waitFor({ state: 'detached' });
  await ko.close();
  const ordinary = await guest(browser, false, 'en');
  assert.equal(await ordinary.evaluate(() => act('rules').ok), false);
  await ordinary.keyboard.press('x');
  assert.equal(await ordinary.evaluate(() => Dungeon.floor.turn), 1);
  await ordinary.waitForFunction(() => Dungeon.agent.idle());
  await ordinary.evaluate(() => { setup(31, 100); enemy(1, 0); });
  await ordinary.keyboard.press('f');
  await ordinary.waitForFunction(() => Dungeon.floor.turn === 2);
  assert.equal(await ordinary.locator('#agent-panel, #agent-rules').count(), 0);
  console.log('Korean controls and ordinary play passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try { await test(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
