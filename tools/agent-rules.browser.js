// Optional offline integration test. Run with playwright-core and CHROME_PATH.
'use strict';
const assert = require('node:assert/strict');
const { guest } = require('./agent-guest');
const { chromium } = require('playwright-core');

async function manualFacing(browser, mode) {
  const page = await guest(browser, mode, 'en');
  const press = key => page.keyboard.press(key);
  const layout = scenario => page.evaluate(scenario => {
    // Flower Paradise 12F. The closer Beautifly competes with Breloom
    // for Lucario's Aura Sphere. Keep both in place for the next turn.
    const turn = setup(), d = Dungeon.floor;
    d.dg = dungeonById('flower');
    Object.assign(Dungeon.run, { dungeon: d.dg.id, floor: 12 });
    Object.assign(d.player, makeCreature(448, 28, { player: true, moves: [98, 232, 526, 396] }),
      { x: 17, y: 20, dir: 0, belly: 100 });
    for (const [sp, x, y] of [[286, 20, 20], [267, 19, 18]])
      d.mons.push(Object.assign(makeCreature(sp, 25), { x, y, hp: 400, maxhp: 400, skipTurn: 3 }));
    if (scenario === 'wall') d.tiles[20 * d.w + 18] = 0;
    if (scenario === 'hidden') d.visible[20 * d.w + 20] = 0;
    if (scenario === 'confused') Object.assign(d.player, { status: 'cnf', statusT: 5 });
    window.random ??= Math.random;
    Math.random = () => 0.6;
    return turn;
  }, scenario);
  const check = async (turn, expected) => {
    await page.waitForFunction(t => Dungeon.agent.idle() && Dungeon.floor.turn === t + 1, turn);
    assert.deepEqual(await page.evaluate(() => Dungeon.floor.mons.map(m => m.hp < 400)), expected);
  };
  const east = [true, false], northeast = [false, true];
  let turn = await layout();
  await press('Shift+d');
  await press('4');
  await check(turn, northeast);
  if (mode) {
    await page.getByRole('button', { name: 'Automation rules' }).click();
    await page.getByRole('checkbox', { name: 'Prefer manual facing' }).check();
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    turn = await layout();
    await press('Shift+d');
    await press('4');
    await check(turn, east);
    await page.evaluate(() => { Dungeon.floor.visible.fill(1); Dungeon.floor.mons[0].hp = 400; });
    await press('4');
    await check(turn + 1, northeast);
    for (const scenario of ['same', 'explicit', 'wall', 'hidden', 'confused', 'blocked step', 'floor']) {
      turn = await layout(scenario);
      if (scenario === 'blocked step') {
        await page.evaluate(() => { Dungeon.floor.tiles[20 * Dungeon.floor.w + 18] = 0; });
        await press('d');
        await page.waitForFunction(() => Dungeon.floor.player.dir === 2);
        await page.evaluate(() => { Dungeon.floor.tiles[20 * Dungeon.floor.w + 18] = 1; });
      } else {
        if (scenario === 'same') await page.evaluate(() => { Dungeon.floor.player.dir = 2; });
        assert.equal(await page.evaluate(() => act('face', { dir: 2 }).ok), true);
      }
      if (scenario === 'floor') {
        await page.evaluate(() => { Math.random = window.random; Dungeon.enter({ ...Dungeon.run, floor: 13 }); });
        await page.waitForFunction(() => Dungeon.agent.idle());
        turn = await layout();
        await page.evaluate(() => { Dungeon.floor.player.dir = 2; });
        assert.equal(await page.evaluate(() => state().automation.rules.preferManualFacing.enabled), true);
      }
      assert.equal(await page.evaluate(explicit => act('skill', explicit ? { slot: 3, dir: 3 } : { slot: 3 }).ok, scenario === 'explicit'), true);
      await check(turn, scenario === 'same' ? east : northeast);
    }
  }
  await page.close();
}

async function filteredFinishers(browser) {
  const page = await guest(browser, true, 'en');
  // Aegislash could walk toward the healthy Chansey to the east. A KO to
  // the south (direction zero) is the only reason to stay and shoot.
  for (const command of ['fight', 'explore']) for (const scenario of [
    { moves: [308], use: 308 },                         // Hydro Cannon
    { moves: [308], sleeper: true },                    // Piercing would wake the rear foe.
    { moves: [308, 84], sleeper: true, use: 84 },       // Thunder Shock stops at the KO.
    { moves: [253, 84], hp: 32 },                      // Only the excluded Uproar can KO.
  ]) {
    const result = await page.evaluate(({ command, moves, hp = 1, sleeper }) => {
      const start = setup(), d = Dungeon.floor;
      const p = Object.assign(d.player, makeCreature(681, 50, { player: true, ability: 176, moves }),
        { x: 10, y: 10, dir: 6, blade: false, fsp: null, baseAbility: 176, recharge: false });
      const chansey = (dx, dy) => {
        const foe = Object.assign(makeCreature(113, 50, { ability: 30 }), { x: p.x + dx, y: p.y + dy, skipTurn: 1 });
        d.mons.push(foe);
        return foe;
      };
      const east = chansey(2, 0), south = chansey(0, 3);
      south.hp = hp;
      const rear = sleeper && Object.assign(chansey(0, 4), { status: 'slp', statusT: 99, napping: true });
      const pp = p.moves.map(m => m.pp), random = Math.random;
      let draws = 0;
      const snapshot = () => JSON.stringify([draws, d.turn, p.dir, p.x, p.y, p.hp, p.moves, p.blade, p.fsp,
        p.atk, p.fxUse, d.fx.length, d.popups.length, Dungeon._log, d.mons.map(m => [m.hp, m.status])]);
      try {
        Math.random = () => { draws++; return 0.6; };
        const before = snapshot(), first = state().automation.decisions, middle = snapshot();
        const second = state().automation.decisions, unchanged = before === middle && middle === snapshot();
        const ok = act(command).ok;
        return {
          unchanged, first, second, ok, turns: d.turn - start, position: [p.x, p.y], dir: p.dir, blade: p.blade,
          spent: p.moves.map((m, i) => pp[i] - m.pp), south: south.hp, east: east.hp === east.maxhp,
          safe: !rear || (rear.hp === rear.maxhp && rear.status === 'slp'),
        };
      } finally { Math.random = random; }
    }, { command, ...scenario });
    const description = command + ' ' + JSON.stringify(scenario);
    assert.equal(result.unchanged, true, description);
    assert.deepEqual(result.first, result.second, description);
    assert.deepEqual(Object.keys(result.first).sort(), ['explore', 'fight', 'rest', 'travel']);
    assert.equal(result.first.explore.switching, true, description);
    assert.deepEqual([result.ok, result.turns, result.east, result.safe], [true, 1, true, true], description);
    assert.deepEqual(result.spent, scenario.moves.map(id => Number(id === scenario.use)), description);
    assert.deepEqual(result.position, scenario.use ? [10, 10] : [11, 11], description);
    assert.equal(result.south, scenario.use ? 0 : scenario.hp ?? 1, description);
    assert.equal(result.blade, !!scenario.use, description);
    if (scenario.use) assert.equal(result.dir, 0, description);
    await page.waitForFunction(() => state().idle);
  }
  await page.close();
  console.log('Read-only previews, off-axis finishers, collateral safety and rampage exclusion passed');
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

  // Fight's editable HP switch is off. The status damage option cannot relax the
  // native cutoff on an explicit fight or an exploration that would fight.
  await edit({ ignoreStatusDamage: { enabled: true } });
  for (const command of ['fight', 'explore']) {
    const start = await run(() => {
      const t = setup(29, 100);
      Object.assign(Dungeon.floor.player, { status: 'psn', statusT: 15, stTick: 0 });
      Object.assign(enemy(1, 0), { hp: 100, maxhp: 100, skipTurn: 1 });
      return t;
    });
    assert.equal(await has(command), false);
    assert.match(await page.evaluate(t => act(t).why, command), /below 30% HP/);
    assert.equal(await turn(), start);
    await run(() => { Dungeon.floor.player.hp = 30; });
    assert.equal(await has(command), true);
    assert.equal(await page.evaluate(t => act(t).ok, command), true);
    await idle();
    assert.equal(await turn(), start + 1);
  }
  console.log('Ignore status damage preserves the 29% and 30% combat boundary');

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
  // Charging, delayed and rampage shots are the only options across this
  // strip of water. No fallback walk can conceal a filtered move.
  const unreachable = await run(() => {
    setup();
    const d = Dungeon.floor;
    d.player.moves = [];
    for (let y = 0; y < d.h; y++) d.tiles[y * d.w + 11] = 2;
    Object.assign(enemy(3, 0), { skipTurn: 3, hp: 999, maxhp: 999 });
    const decisions = state().automation.decisions;
    d.player.moves = [76, 248, 253].map(id => ({ id, pp: 1, max: 5 }));
    return decisions;
  });
  assert.match(unreachable.fight.why, /No eligible enemy/);
  assert.equal(unreachable.explore.switching, false);
  assert.equal(unreachable.travel.why, '');
  await edit({ avoidForced: { response: 'popup' } });
  for (const command of ['fight', 'explore']) assert.equal(await has(command), false);
  const blocked = await turn();
  await press('f');
  assert.equal(await run(() => state().automation.popup.hits[0].id), 'avoidForced');
  await click('Return to manual control');
  assert.match(await run(() => act('explore').why), /no safe action/);
  assert.equal(await turn(), blocked);
  await run(() => { Dungeon.floor.player.moves.length = 1; });
  await edit({ avoidForced: { enabled: false } });
  assert.equal(await run(() => act('fight').ok), true);
  await idle();
  // Restore the mock floor's sight after the charging turn recomputes it.
  await run(() => Dungeon.floor.visible.fill(1));
  assert.equal(await run(() => state().me.forced), true);
  assert.equal(await has('fight'), false);
  await edit({ forced: { enabled: false }, avoidForced: { enabled: true }, avoidSleep: { enabled: true } });
  assert.equal(await has('fight'), true);
  const preview = await run(() => {
    const d = Dungeon.floor, cell = 10 * d.w + 15;
    d.radar = true;
    const clear = state().automation.decisions;
    enemy(5, 0, true);
    d.visible[cell] = 0;
    const hidden = state();
    d.visible[cell] = 1;
    const seen = state().automation.decisions.fight.why;
    d.mons.pop();
    return { clear, hidden: hidden.automation.decisions, radar: hidden.radar.enemies, seen };
  });
  assert.deepEqual(preview.radar, [{ x: 15, y: 10 }]);
  assert.deepEqual(preview.hidden, preview.clear);
  assert.match(preview.seen, /Avoid hitting sleepers/);
  assert.deepEqual(await run(() => {
    const { player, mons: [foe] } = Dungeon.floor, move = player.moves[0], random = Math.random;
    Math.random = () => 0.5;
    try { return [move.pp, act('fight').ok, move.pp, !!player.charging, foe.hp < foe.maxhp]; }
    finally { Math.random = random; }
  }), [0, true, 0, false, true]);
  assert.equal(await turn(), blocked + 2);
  console.log('Unreachable foe, charging, delayed and rampage exclusions and zero-PP release passed');
  await page.close();

  const ko = await guest(browser, true, 'ko');
  await ko.getByRole('button', { name: '자동 행동 규칙' }).click();
  await ko.getByRole('checkbox', { name: '상태 피해 무시' }).check();
  assert.match(await ko.locator('[data-id=ignoreStatusDamage]').innerText(), /독·화상·씨뿌리기/);
  await ko.getByRole('checkbox', { name: '수동 방향 우선' }).check();
  await ko.getByRole('checkbox', { name: /아는 함정 위 도구 건너뛰기/ }).check();
  assert.equal(await ko.evaluate(() => state().automation.draft.ignoreStatusDamage.enabled), true);
  await ko.getByRole('button', { name: '취소', exact: true }).click();
  assert.equal(await ko.evaluate(() => state().automation.rules.ignoreStatusDamage.enabled), false);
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
  try {
    for (const mode of [true, false]) await manualFacing(browser, mode);
    console.log('Manual facing, one-turn expiry, fallbacks, explicit aim and ordinary auto-aim passed');
    await filteredFinishers(browser);
    await test(browser);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
