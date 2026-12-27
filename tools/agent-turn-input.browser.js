// Offline checks for failed movement, lost turns and a rescue beside the leader.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function feedback(page, en) {
  const signal = page.locator('.agent-signal');
  const expect = pattern => signal.filter({ hasText: pattern }).waitFor();
  const idle = turn => page.waitForFunction(t => state().idle && state().turn === t, turn);
  await page.evaluate(() => {
    setup();
    const d = Dungeon.floor;
    d.tiles[10 * d.w + 9] = d.tiles[9 * d.w + 9] = 0;
    AgentView.refresh();
  });
  await page.keyboard.press('z');
  await expect(en ? /Z · Rejected: A wall corner blocks the diagonal · facing southwest · no turn spent/
    : /Z · 거절: 벽 모서리라 대각선으로 못 감 · 남서쪽을 바라본다 · 턴을 쓰지 않았다/);
  await page.keyboard.press('Home');
  await expect(en ? /Home · Rejected: Wall · facing northwest · no turn spent/
    : /Home · 거절: 벽 · 북서쪽을 바라본다 · 턴을 쓰지 않았다/);
  assert.deepEqual(await page.evaluate(() => [state().turn, state().me.dir, state().lastBundle]), [0, 5, null]);
  await page.evaluate(() => {
    setup();
    window.random = Math.random;
    Math.random = () => 0.1;
    Object.assign(Dungeon.floor.player, { status: 'par', statusT: 1 });
  });
  await page.keyboard.press('d');
  await idle(1);
  await expect(en ? /D · Accepted · Couldn't act \(Paralysis\) · turn spent/ : /D · 받아들였다 · 행동 불가 \(마비\) · 한 턴 소모/);
  assert.deepEqual(await page.evaluate(() => [state().me.x, state().me.status]), [10, null]);
  await page.evaluate(() => {
    Math.random = () => 0.9;
    Object.assign(Dungeon.floor.player, { status: 'par', statusT: 1 });
  });
  await page.keyboard.press('d');
  await idle(2);
  await expect(en ? /D · Accepted · Move east/ : /D · 받아들였다 · 이동 동/);
  assert.equal(await page.evaluate(() => state().me.x), 11);
  await page.evaluate(() => {
    Math.random = window.random;
    setup();
    Dungeon.floor.player.flinch = true;
    Object.assign(enemy(1, 0, true), { hp: 12, napping: false });
    AgentView.refresh();
  });
  await page.locator('#agent-actions button').filter({ hasText: en ? /^Bump attack .*east/ : /^부딪혀 공격 .* 동:/ }).click();
  await idle(3);
  await expect(en ? /Couldn't act \(Flinch\) · turn spent/ : /행동 불가 \(풀죽음\) · 한 턴 소모/);
  assert.deepEqual(await page.evaluate(() => [state().mons[0].hp, state().me.flinch]), [12, false]);
  await page.evaluate(() => {
    setup();
    Object.assign(enemy(0, 1), { npc: true, mission: 'rescue' });
    AgentView.refresh();
  });
  await page.keyboard.down('o');
  await expect(en ? /Move south to rescue Rattata · O: rescue/ : /남쪽으로 이동해 꼬렛 구조 · O: 구조/);
  await page.keyboard.down('o'); // OS repeat after the stop must not talk.
  await page.keyboard.up('o');
  assert.deepEqual(await page.evaluate(() => Dungeon.run.done), []);
  assert.equal(await page.evaluate(() => state().turn), 3);
  await page.evaluate(() => { Game.save.settings.keys = { auto: 'KeyH' }; AgentView.refresh(); });
  await expect(en ? /H: rescue/ : /H: 구조/);
  await page.evaluate(() => {
    window.departures = [];
    Game.endRun = outcome => departures.push(outcome);
  });
  await page.keyboard.press('h');
  await page.waitForFunction(() => state().modal && performance.now() - UI.top().t0 > 300);
  assert.deepEqual(await page.evaluate(() => [state().turn, Dungeon.run.done]), [3, ['rescue']]);
  await expect(en ? /H · Mission complete · No turn spent/ : /H · 임무 완료 · 턴을 쓰지 않았다/);
  await page.keyboard.down('2');
  await page.waitForFunction(() => UI.top()?.opts.requireFreshChoice && performance.now() - UI.top().t0 > 300);
  await page.keyboard.down('2');
  await page.keyboard.up('2');
  assert.deepEqual(await page.evaluate(() => [UI.top().sel, departures]), [1, []]);
  await page.keyboard.press('Escape');
  await idle(3);
  // Friend rescue uses a separate dialog. Keep the same exit guard.
  await page.evaluate(() => Game.rescueDialog({ m: { client: 19 }, lines: [], code: 'MOCK' }));
  assert.deepEqual(await page.evaluate(() => [act('choose', { i: 1 }).ok, UI.top().opts.requireFreshChoice,
    act('choose', { i: 1 }).ok, departures]), [true, true, true, []]);
  await idle(3);

  // A blocked diagonal takes a movement turn. Stop again before rescuing.
  await page.evaluate(() => {
    setup();
    Game.save.settings.keys = {};
    Object.assign(enemy(1, 1), { npc: true, mission: 'corner' });
    Dungeon.floor.tiles[10 * Dungeon.floor.w + 11] = 0;
    AgentView.refresh();
  });
  await page.keyboard.press('o');
  await expect(en ? /southeast · Go around the corner .*O: go around/ : /남동쪽 .*벽 모서리.*O: 우회/);
  const detour = await page.evaluate(() => state().actions.find(a => a.act.t === 'explore').act);
  assert.equal(detour.detour, true);
  assert.equal(await page.evaluate(() => act('explore').ok), true);
  await idle(4);
  await expect(en ? /Move east .*O: rescue/ : /동쪽으로 .*O: 구조/);
  assert.deepEqual(await page.evaluate(() => [state().me.x, state().me.y, Dungeon.run.done]), [10, 11, ['rescue']]);
  assert.equal(await page.evaluate(a => AgentMode.act(a).ok, detour), false);
  await page.locator('#agent-actions button').filter({ hasText: en ? /^Rescue Rattata$/ : /^꼬렛 구조$/ }).click();
  await page.waitForFunction(() => state().modal);
  await expect(en ? /Mission complete · No turn spent/ : /임무 완료 · 턴을 쓰지 않았다/);
  assert.deepEqual(await page.evaluate(() => [state().turn, Dungeon.run.done]), [4, ['rescue', 'corner']]);
  assert.deepEqual(await page.evaluate(() => [act('choose', { i: 1 }).ok, act('choose', { i: 0 }).ok, departures]), [true, true, ['escape']]);

  // A manual step leaves this client behind. The next Explore heads for the stairs.
  await page.evaluate(() => {
    setup();
    Object.assign(enemy(0, 1), { npc: true, mission: 'skip' });
    AgentView.refresh();
  });
  await page.keyboard.press('o');
  await expect(en ? /O: rescue/ : /O: 구조/);
  const rescue = await page.evaluate(() => state().actions.find(a => a.act.t === 'explore').act);
  assert.equal(await page.evaluate(() => {
    Dungeon.floor.player.hp = 1;
    const rejected = !act('explore').ok;
    Dungeon.floor.player.hp = 26;
    return rejected;
  }), true);
  await page.keyboard.press('w');
  await idle(5);
  assert.equal(await page.evaluate(a => AgentMode.act(a).ok, rescue), false);
  await page.keyboard.press('o');
  await page.waitForFunction(() => state().idle && state().stairs?.noted);
  assert.deepEqual(await page.evaluate(() => Dungeon.run.done), ['rescue', 'corner']);

  // Damage can interrupt the detour before the next exploration tick.
  const before = await page.evaluate(() => {
    const turn = setup();
    Object.assign(enemy(1, 1), { npc: true, mission: 'interrupted' });
    const d = Dungeon.floor;
    d.tiles[10 * d.w + 11] = 0;
    Object.assign(d.player, { status: 'psn', statusT: 1, stTick: 1 });
    return turn;
  });
  await page.keyboard.press('o');
  await expect(en ? /O: go around/ : /O: 우회/);
  await page.keyboard.press('o');
  await idle(before + 1);
  assert.equal(await page.evaluate(() => state().mons[0].rescueNoted), false);
  await page.keyboard.press('o');
  await expect(en ? /O: rescue/ : /O: 구조/);
  assert.deepEqual(await page.evaluate(() => Dungeon.run.done), ['rescue', 'corner']);
  assert.equal(await page.evaluate(() => {
    setup();
    Object.assign(enemy(0, 1), { npc: true, mission: 'manual' });
    return act('rules').ok && act('applyRules', { changes: { rescueOnExplore: { enabled: false } } }).ok;
  }), true);
  await page.keyboard.press('o');
  await expect(en ? /O to keep exploring/ : /O로 계속 탐색/);
  await page.keyboard.press('s');
  await page.waitForFunction(() => state().modal);
  assert.equal(await page.evaluate(() => Dungeon.run.done.at(-1)), 'manual');
  await page.close();
}

async function ordinary(page) {
  await page.evaluate(() => {
    setup();
    Object.assign(enemy(0, 1), { npc: true, mission: 'ordinary' });
  });
  await page.keyboard.press('o');
  await page.waitForFunction(() => Dungeon.floor.npcSeen?.size && !Dungeon.floor.auto);
  await page.keyboard.press('o');
  await page.waitForFunction(() => Dungeon.floor.stairsNoted && !Dungeon.floor.auto);
  assert.deepEqual(await page.evaluate(() => Dungeon.run.done), []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const lang of ['en', 'ko']) await feedback(await guest(browser, true, lang), lang === 'en');
    await ordinary(await guest(browser, false, 'en'));
    console.log('Blocked steps, lost turns, rescue commands and return confirmation passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
