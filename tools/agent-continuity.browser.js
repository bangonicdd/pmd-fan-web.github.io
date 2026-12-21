// Offline run boundaries, bag keyboard safety and quick use.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function continuity(browser) {
  const page = await guest(browser, true, 'ko');
  const run = fn => page.evaluate(fn);
  const ready = () => page.waitForFunction(() => state().idle);
  const log = page.locator('#agent-full-log');
  const start = await run(() => {
    setup();
    act('move', { dir: 2 });
    const s = state();
    return [s.dungeon.name, s.floor, s.turn, s.me.x, s.me.y, s.lastBundle.summary];
  });
  assert.deepEqual(start.slice(0, 5), ['작은 숲', 1, 1, 11, 10]);
  assert.match(start[5].join(' '), /\(11,10\).*턴 1/);
  await ready();
  await run(() => act('wait', { why: '회복 대기' }));
  await ready();
  await log.locator('summary').click();
  await log.filter({ hasText: '회복 대기' }).waitFor();
  assert.match(await log.innerText(), /\[턴 1\][\s\S]*▼ 마지막 입력 이후[\s\S]*\[턴 2\].*회복 대기/);
  assert.deepEqual(await run(() => {
    Dungeon.floor.player.hp = 15;
    const rest = act('rest'), stop = act('stop');
    return [rest.ok, stop.ok, state().auto, state().lastAuto, state().turn];
  }), [true, true, null, { kind: 'rest', turns: 0 }, 2]);
  await run(() => { Dungeon.floor.stairs = { x: 12, y: 10 }; act('move', { dir: 2 }); });
  await page.waitForFunction(() => state().modal?.title === '계단');
  assert.deepEqual(await run(() => [state().turn, state().stairs.here, state().me.x]), [3, true, 12]);
  await run(() => act('choose', { i: 0 }));
  await page.waitForFunction(() => state().floor === 2 && state().idle);
  assert.equal(await log.evaluate(box => box.open), false, 'the manual step closed the full log');
  await log.locator('summary').click();
  await log.filter({ hasText: '──── 2층' }).waitFor();
  assert.match(await log.innerText(), /──── 1층[\s\S]*──── 2층[\s\S]*▼ 마지막 입력 이후[\s\S]*새 지도/);
  // Regenerate the same floor using the native entry point. If the new
  // stairs happen to be in the starting room, try another layout.
  const reset = await run(() => {
    const r = Dungeon.run;
    const old = Dungeon.floor.stairs;
    Dungeon.floor.explored[old.y * Dungeon.floor.w + old.x] = 1;
    const known = state().stairs;
    for (let i = 0; i < 10; ++i) {
      Dungeon.enter(r);
      if (!state().stairs) break;
    }
    AgentView.refresh();
    const s = state();
    return [known.x, s.floor, s.turn, s.stairs, s.lastBundle, s.actions.some(a => a.act.t === 'stairs')];
  });
  assert.equal(typeof reset[0], 'number');
  assert.deepEqual(reset.slice(1), [2, 0, null, null, false]);
  const map = page.locator('#agent-map');
  assert.match(await map.innerText(), /새 지도, 계단 위치 모름/);
  assert.ok((await log.innerText()).split('──── 2층').length >= 3);
  const coords = await run(() => {
    const d = Dungeon.floor, s = d.stairs;
    d.explored[s.y * d.w + s.x] = 1;
    AgentView.refresh();
    return '(' + state().stairs.x + ',' + state().stairs.y + ')';
  });
  assert.ok((await map.innerText()).includes(coords));
  assert.doesNotMatch(await map.innerText(), /계단 위치 모름/);
  await run(() => {
    Dungeon.leave();
    const p = makeCreature(25, 5, { player: true });
    p.belly = 100;
    Dungeon.enter({ dungeon: 'forest', floor: 1, mode: 'normal', p, bag: [], kit: [], money: 0, done: [], party: [] });
    AgentView.refresh();
  });
  assert.match(await log.innerText(), /──── 1층/);
  assert.doesNotMatch(await log.innerText(), /회복 대기|──── 2층/);
  await page.close();
  console.log('작은 숲 movement, wait, stop, stairs, regeneration and new run passed');
}

async function bag(browser) {
  const page = await guest(browser, true, 'en');
  const run = fn => page.evaluate(fn);
  const press = key => page.keyboard.press(key);
  const button = name => page.locator('#agent-actions').getByRole('button', { name });
  const choice = name => page.locator('#agent-actions .agent-modal').getByRole('button', { name });
  const ready = () => page.waitForFunction(() => state().idle);
  await run(() => {
    setup(15);
    Dungeon.run.bag = [{ id: 'gravel', n: 2 }, { id: 'apple', n: 1 }, { id: 'oran', n: 1 }];
    AgentView.refresh();
  });
  for (const [item, command] of [[/Gravelerock/, /^Throw$/], [/Apple/, /^Put down$/]]) {
    await press('b');
    await choice(item).click();
    await choice(command).click();
    await ready();
    const before = await run(() => [state().bag, state().turn]);
    await press('b');
    await page.waitForFunction(() => state().modal?.title.startsWith('Bag'));
    await page.waitForTimeout(350);
    await press('Enter');
    assert.deepEqual(await run(() => [state().bag, state().turn]), before);
    assert.match(await run(() => state().modal.title), /^Bag/);
    await press('Escape');
    await ready();
  }
  assert.deepEqual(await run(() => state().bag.map(b => [b.id, b.n])), [['gravel', 1], ['oran', 1]]);
  await press('b');
  await choice(/Oran Berry/).click();
  await choice(/Set as quick use/).click();
  await ready();
  assert.equal(await run(() => Game.save.settings.quickItem), 'oran');
  assert.match(await page.locator('#agent-log').innerText(), /Set Oran Berry as quick use/);
  const turn = await run(() => {
    Object.assign(Dungeon.floor.player, { status: 'slp', statusT: 4 });
    AgentView.refresh();
    return state().turn;
  });
  assert.ok(await button(/^Use: Oran Berry/).isDisabled());
  assert.equal(await run(() => act('use', { slot: 1 }).ok), false);
  await press('t');
  await press('b');
  await choice(/Oran Berry/).click();
  assert.ok(await choice(/^Use$/).isDisabled());
  assert.ok(await choice(/^Throw$/).isDisabled());
  assert.deepEqual(await run(() => [state().turn, state().bag.length]), [turn, 2]);
  await run(() => {
    UI.closeAll();
    Dungeon.floor.player.status = null;
    AgentView.refresh();
  });
  await press('t');
  await ready();
  assert.deepEqual(await run(() => [state().turn, state().bag.length, state().me.hp]), [turn + 1, 1, 26]);
  await page.close();
  console.log('Reopening the bag after throwing and dropping, sleep and quick use passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try { await continuity(browser); await bag(browser); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
