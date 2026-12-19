// Offline status parity, exploration and rescue results with disposable guests.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

const control = (page, t) => page.locator(`#agent-actions button[data-agent-act='{"t":"${t}"}']`);
const idle = page => page.waitForFunction(() => Dungeon.agent.idle());

async function automatic(page, panel) {
  const results = [];
  for (const status of ['par', 'psn']) {
    for (const [command, key] of [['explore', 'o'], ['fight', 'f'], ['rest', 'r']]) {
      const start = await page.evaluate(({ status, command }) => {
        const turn = setup(100, 100);
        const d = Dungeon.floor;
        Object.assign(d.player, { status, statusT: 15, stTick: 0 });
        if (command === 'fight') Object.assign(enemy(1, 0), { hp: 100, maxhp: 100, skipTurn: 1 });
        Math.random = () => 0.3;
        return turn;
      }, { status, command });
      if (panel) {
        await page.waitForFunction(t => state().actions.some(a => a.act.t === t), command);
        await control(page, command).click();
      } else await page.keyboard.press(key);
      await page.waitForFunction(turn => Dungeon.floor.turn > turn && Dungeon.agent.idle(), start);
      const outcome = await page.evaluate(start => {
        const d = Dungeon.floor, p = d.player;
        return [d.turn - start, p.status, p.statusT, p.hp, p.x, p.y];
      }, start);
      results.push(outcome);
      if (command === 'fight') assert.deepEqual(outcome.slice(0, 3), [1, status, 14]);
      else if (status === 'psn') {
        assert.deepEqual(outcome.slice(0, 3), [2, 'psn', 13]);
        assert.ok(outcome[3] < 100);
        if (panel) assert.match(await page.evaluate(() => AgentMode.text()), /Poison drained HP. No visible enemies/);
      } else if (command === 'rest') assert.deepEqual(outcome.slice(0, 2), [15, null]);
      else assert.equal(outcome[0], 3);
    }
  }
  await page.close();
  return results;
}

async function conditions(page, lang) {
  const en = lang === 'en';
  for (const [status, match] of [
    ['slp', en ? /walk.*move.*turn.*without moving or using PP/ : /이동.*기술.*PP.*턴/],
    ['cnf', en ? /different direction.*preview.*costs PP/ : /다른 방향.*PP/],
    ['psn', en ? /every two turns.*Pecha Berry.*Lum Berry/ : /두 턴.*복슝열매.*리샘열매/],
    ['par', en ? /immediately.*25%.*attack this turn/ : /즉시.*25%.*공격/],
  ]) {
    await page.evaluate(status => {
      setup();
      Object.assign(Dungeon.floor.player, { status, statusT: 15 });
    }, status);
    const tip = page.locator('#agent-status [title]').filter({ hasText: /15/ });
    await page.waitForFunction(s => document.querySelector('#agent-status [title]')?.textContent.includes(STATUS_NAMES[s]), status);
    assert.match(await tip.getAttribute('title'), match);
    assert.equal(await tip.getAttribute('aria-description'), await tip.getAttribute('title'));
  }
  // 0.24 loses the action, 0.25 permits it. Check both actors, including
  // the enemy's response in the same turn a Stun Seed hits it.
  for (const roll of [0.24, 0.25]) {
    const player = await page.evaluate(roll => {
      setup();
      const p = Dungeon.floor.player;
      Object.assign(p, { status: 'par', statusT: 15 });
      Math.random = () => roll;
      return [act('move', { dir: 2 }).ok, p.x, p.statusT];
    }, roll);
    assert.deepEqual(player, [true, roll < 0.25 ? 10 : 11, 14]);
    await idle(page);
    const foe = await page.evaluate(roll => {
      setup(100, 100);
      const m = Object.assign(makeCreature(283, 5), { x: 11, y: 10, moves: [{ id: 145, pp: 10, max: 10 }] });
      Dungeon.floor.mons.push(m);
      Dungeon.run.bag = [{ id: 'stun', n: 1 }];
      Math.random = () => roll;
      return [act('throw', { slot: 0, dir: 2 }).ok, m.status, m.statusT, m.moves[0].pp];
    }, roll);
    assert.deepEqual(foe, [true, 'par', 14, roll < 0.25 ? 10 : 9]);
    await idle(page);
    assert.match(await page.locator('#agent-nearby [title]').getAttribute('aria-description'), /25%/);
  }
  await page.close();
}

async function stairsAndRescue(page) {
  const initial = await page.evaluate(() => {
    const turn = setup();
    Dungeon.floor.stairs.x = 11;
    Dungeon.floor.items.push({ id: 'apple', n: 1, x: 9, y: 10 });
    return turn;
  });
  const explore = control(page, 'explore');
  await explore.filter({ hasText: /^Auto-explore$/ }).click();
  await explore.filter({ hasText: /^Keep exploring$/ }).waitFor();
  assert.equal(await page.evaluate(() => state().turn), initial);
  assert.match(await page.evaluate(() => AgentMode.text()), /O: keep exploring/);
  await explore.click();
  // The disposable floor has nothing else to explore after the Apple.
  // Ordinary exploration then walks back to the stairs and asks to leave.
  await page.waitForFunction(t => state().turn > t && Dungeon.run.bag.some(i => i.id === 'apple') && !!state().modal, initial);
  assert.equal(await page.evaluate(() => act('cancel').ok), true);
  await idle(page);
  const start = await page.evaluate(() => {
    const turn = setup();
    const npc = Object.assign(makeCreature(964, 5), { x: 11, y: 10, npc: true, mission: 'palafin' });
    Dungeon.floor.mons.push(npc);
    return turn;
  });
  await explore.filter({ hasText: /^Auto-explore$/ }).waitFor();
  await page.getByRole('button', { name: /^Talk .*Palafin/ }).click();
  await page.waitForFunction(() => state().modal?.title === 'Mission complete');
  assert.deepEqual(await page.evaluate(() => [state().turn, Dungeon.run.done, state().modal.body.includes('Palafin rescued')]), [start, ['palafin'], true]);
  const result = page.locator('.agent-signal');
  assert.match(await result.innerText(), /Last input: Mission complete.*No turn spent/);
  assert.equal(await page.evaluate(() => act('choose', { i: 0 }).ok), true);
  await idle(page);
  assert.equal(await page.evaluate(() => {
    Object.assign(enemy(1, 0), { npc: true });
    return act('move', { dir: 2 }).ok;
  }), false);
  assert.match(await result.innerText(), /Rejected: Not accepted/);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const ordinary = await automatic(await guest(browser, false, 'en'), false);
    const panel = await automatic(await guest(browser, true, 'en'), true);
    assert.deepEqual(panel, ordinary);
    console.log('Native keyboard and AI panel agree on Paralysis and Poison');
    for (const lang of ['en', 'ko']) await conditions(await guest(browser, true, lang), lang);
    console.log('Both languages, status tooltips, player actions and same-turn enemy actions passed');
    await stairsAndRescue(await guest(browser, true, 'en'));
    console.log('Keep exploring, Palafin rescue and rejected input passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
