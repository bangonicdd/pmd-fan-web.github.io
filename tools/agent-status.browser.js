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

async function statusDamage(page, status) {
  const button = name => page.getByRole('button', { name, exact: true });
  const option = page.getByRole('checkbox', { name: 'Ignore status damage' });
  const prepare = scenario => page.evaluate(({ scenario, status }) => {
    // Leech Seed is a timed effect. Rest needs some missing HP to start.
    const turn = setup(scenario === 'hp' ? 45 : status === 'seed' ? 95 : 100, 100);
    const d = Dungeon.floor;
    Math.random = () => 0.4;
    d.stairs.x = 16;
    d.player.seeded = status === 'seed' || scenario === 'combined' ? { t: 5, k: 0 } : null;
    if (status !== 'seed') Object.assign(d.player, { status, statusT: 5, stTick: 0 });
    if (scenario === 'attack') {
      // A delayed 1 HP hit on the first damage tick is offset by regeneration.
      // No visible enemy can interrupt the command and hide a failed damage stop.
      const user = Object.assign(makeCreature(7, 1), { x: 1, y: 1 });
      d.delayed.push({ user, targets: [d.player], at: turn + 2, move: { ...DATA.moves[33], p: 1 } });
    } else if (scenario === 'enemy') {
      if (status === 'seed') d.player.seeded.k = 1;
      else d.player.stTick = 1;
      const m = enemy(2, 0, true);
      d.visible[m.y * d.w + m.x] = 0;
    }
    return { turn, mark: Dungeon._log.length, status };
  }, { scenario, status });
  const results = async start => {
    await page.waitForFunction(turn => Dungeon.agent.idle() && Dungeon.floor.turn > turn, start.turn);
    return page.evaluate(({ turn, mark, status }) => {
      const log = Dungeon._log.slice(mark).map(e => e.text);
      const { me, lastAuto, lastBundle } = state();
      const seedTicks = log.filter(line => line.startsWith('Leech Seed →') && line.includes('damage 8')).length;
      return { turns: Dungeon.floor.turn - turn, spent: lastAuto?.turns, hp: me.hp, lines: lastBundle.lines, seedTicks,
        ticks: status === 'seed' ? seedTicks : log.filter(line => line.startsWith(STATUS_NAMES[status] + ' →') && line.includes('damage 7')).length,
        stopped: log.filter(line => line.includes('drained HP')).length, log: log.join('\n') };
    }, start);
  };
  if (status === 'brn') {
    const start = await prepare('clear');
    await page.keyboard.press('g');
    await page.waitForFunction(() => AgentMode.text().includes('Auto stopped: Condition: Burned'));
    assert.equal(await page.evaluate(() => state().turn), start.turn);
    // Disable the status stop to exercise the independent damage stop first.
    await button('Automation rules').click();
    await page.locator('[data-id=status] [data-key=enabled]').uncheck();
    await button('Apply').click();
  }
  for (const enabled of [false, true]) {
    if (enabled) {
      await button('Automation rules').click();
      assert.equal(await option.isChecked(), false);
      await option.check();
      if (status === 'brn') {
        await page.locator('[data-id=status] [data-key=enabled]').check();
        await page.locator('[data-id=status] select').selectOption('popup');
      }
      await button('Apply').click();
    }
    assert.equal(await page.evaluate(() => state().automation.rules.ignoreStatusDamage.enabled), enabled);
    for (const command of ['explore', 'rest']) {
      const start = await prepare('clear');
      if (command === 'explore') await page.keyboard.press('o');
      else await control(page, 'rest').click();
      if (!enabled) {
        const first = await results(start);
        assert.deepEqual([first.turns, first.ticks, first.stopped], [2, 1, 1]);
        if (status === 'seed') assert.match(first.log, /Leech Seed drained HP. No visible enemies/);
        assert.ok(first.hp < (status === 'seed' ? 95 : 100));
        assert.equal(await page.evaluate(t => act(t).ok, command), true);
      }
      const outcome = await results(start);
      assert.equal(outcome.ticks, 2);
      assert.equal(outcome.stopped, enabled ? 0 : 2);
      if (!enabled) assert.deepEqual([outcome.turns, outcome.spent], [4, 2]);
      else if (command === 'explore') assert.deepEqual([outcome.turns, outcome.spent], [5, 5]);
      else assert.equal(outcome.hp, 100);
      if (!enabled || command === 'explore') assert.ok(outcome.hp < (status === 'seed' ? 95 : 100));
    }
    const travelStart = await prepare('clear');
    assert.equal(await page.evaluate(() => act('stairs').ok), true);
    if (enabled) {
      await page.waitForFunction(() => state().modal);
      assert.equal(await page.evaluate(() => act('cancel').ok), true);
    }
    const travel = await results(travelStart);
    assert.deepEqual([travel.turns, travel.ticks, travel.stopped], enabled ? [6, 2, 0] : [2, 1, 1]);
    for (const scenario of ['attack', 'hp', 'enemy']) {
      const start = await prepare(scenario);
      assert.equal(await page.evaluate(() => act('explore').ok), true);
      const outcome = await results(start);
      assert.deepEqual([outcome.turns, outcome.ticks], [scenario === 'enemy' ? 1 : 2, 1]);
      if (scenario === 'attack') {
        assert.match(outcome.lines.join(' '), /damage 1 .*Regeneration \+1 HP/);
        assert.match(outcome.log, /You were attacked/);
      } else if (scenario === 'hp') assert.match(outcome.log, status === 'seed' ? /Auto stopped: HP 38\/100/ : /Auto stopped: HP 39\/100/);
      else assert.match(outcome.log, /Auto stopped: New enemy/);
    }
    if (status !== 'seed') {
      const start = await prepare('combined');
      assert.equal(await page.evaluate(() => act('explore').ok), true);
      const outcome = await results(start);
      assert.deepEqual([outcome.turns, outcome.ticks, outcome.seedTicks, outcome.stopped], enabled ? [5, 2, 2, 0] : [2, 1, 1, 1]);
    }
  }
  await button('Automation rules').click();
  await button('Restore defaults').click();
  assert.equal(await option.isChecked(), false);
  await button('Apply').click();
  assert.equal(await page.evaluate(() => state().automation.rules.ignoreStatusDamage.enabled), false);
  await page.close();
}

async function sleepFeedback(page, en) {
  const start = await page.evaluate(() => {
    const turn = setup(100, 100);
    const sleeper = Object.assign(makeCreature(833, 3), { x: 11, y: 10, moves: [], napping: true, status: 'slp', statusT: 99999 });
    Dungeon.floor.mons.push(sleeper);
    const hidden = enemy(10, 10, true);
    Dungeon.floor.visible[hidden.y * Dungeon.floor.w + hidden.x] = 0;
    return turn;
  });
  const wait = async scenario => {
    await idle(page);
    return page.evaluate(scenario => {
      const m = Dungeon.floor.mons[0];
      Math.random = () => scenario === 'wake' ? 0.25 : 0.4;
      if (scenario === 'wait') m.skipTurn = 1;
      if (scenario === 'expire') Object.assign(m, { status: 'slp', statusT: 1 });
      const ok = act('wait').ok, { turn, lastBundle } = state();
      return { ok, turn, log: lastBundle.lines.join(' '), status: m.status, remaining: m.statusT };
    }, scenario);
  };
  const asleep = en ? /E\d+ Chewtle is asleep\./ : /E\d+ 깨물부기.*잠들어 있다\./;
  const waited = en ? /E\d+ Chewtle waited/ : /E\d+ 깨물부기 대기/;
  const woke = en ? /woke up!/ : /눈을 떴다!/;
  const nap = await wait('nap');
  assert.deepEqual([nap.ok, nap.turn, nap.remaining], [true, start + 1, 99998]);
  assert.match(nap.log, asleep);
  assert.doesNotMatch(nap.log, waited);
  assert.doesNotMatch(nap.log, /Rattata|꼬렛/);
  const wake = await wait('wake');
  assert.match(wake.log, woke);
  assert.doesNotMatch(wake.log, asleep);
  assert.match((await wait('wait')).log, waited);
  const expired = await wait('expire');
  assert.match(expired.log, asleep);
  assert.match(expired.log, woke);
  assert.deepEqual([expired.turn, expired.status], [start + 4, null]);
}

async function flinch(page, en) {
  const status = page.locator('#agent-status pre');
  await page.evaluate(() => {
    setup();
    const d = Dungeon.floor;
    d.dg = dungeonById('ultra');
    d.turn = 56;
    Object.assign(Dungeon.run, { dungeon: d.dg.id, floor: 23, bag: [{ id: 'foesleep', n: 1 }, { id: 'warp', n: 1 }] });
    Object.assign(d.player, makeCreature(3, 65, { player: true }), { x: 10, y: 10, hp: 222, maxhp: 304, belly: 100 });
    // Let the native Iron Head roll inflict Flinch on Venusaur.
    Math.random = () => 0.2;
    d.mons.push(Object.assign(makeCreature(1154, 62, { moves: [442] }), { x: 11, y: 10 }));
    act('wait');
  });
  await idle(page);
  const orb = page.getByRole('button', { name: en ? 'Use: Slumber Orb' : '사용: 수면구슬', exact: true });
  await orb.waitFor();
  assert.equal(await orb.isEnabled(), true);
  assert.match(await status.innerText(), en ? /Status: Flinch\n.*turn without using the item/ : /상태: 풀죽음\n.*도구를 사용하지 못한 채 한 턴/);
  assert.deepEqual(await page.evaluate(() => [state().turn, state().me.status, state().me.flinch]), [57, null, true]);
  assert.match(await page.evaluate(() => state().lastBundle.lines.join(' ')), en ? /Iron Head/ : /아이언헤드/);
  await page.evaluate(() => {
    Math.random = () => 0.5;
    Dungeon.floor.mons.push(Object.assign(makeCreature(19, 28, { moves: [] }), { x: 10, y: 11 }));
  });
  await orb.click();
  await page.waitForFunction(() => state().idle && state().turn === 58);
  assert.deepEqual(await page.evaluate(() => [state().me.flinch, state().bag.map(i => i.id)]), [false, ['foesleep', 'warp']]);
  const lines = await page.evaluate(() => state().lastBundle.lines);
  assert.match(lines.join(' '), en ? /flinched/ : /풀이 죽어/);
  assert.equal(lines.filter(l => l.includes('→') && l.includes('HP')).length, 2);
  await status.filter({ hasText: en ? 'Status: None' : '상태: 없음' }).waitFor();
  assert.doesNotMatch(await status.innerText(), /Flinch|풀죽음|도구를 사용하지 못한 채|without using the item/);
  await page.getByRole('button', { name: en ? 'Use: Warp Seed' : '사용: 워프씨', exact: true }).click();
  await page.waitForFunction(() => state().idle && state().turn === 59);
  assert.deepEqual(await page.evaluate(() => state().bag.map(i => i.id)), ['foesleep']);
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
  await sleepFeedback(page, en);
  await flinch(page, en);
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
    for (const status of ['psn', 'brn', 'seed']) await statusDamage(await guest(browser, true, 'en'), status);
    console.log('Poison, Burn and Leech Seed switch, Explore, Rest, Travel, mixed damage and independent stops passed');
    for (const lang of ['en', 'ko']) await conditions(await guest(browser, true, lang), lang);
    console.log('Both languages, status tooltips, sleep feedback, same-turn enemy actions and Flinch before item use passed');
    await stairsAndRescue(await guest(browser, true, 'en'));
    console.log('Keep exploring, Palafin rescue and rejected input passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
