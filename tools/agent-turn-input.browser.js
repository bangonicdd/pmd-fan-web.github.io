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
  await page.keyboard.press('o');
  await expect(en ? /Move south to rescue Rattata · O to keep exploring/ : /남쪽으로 이동해 꼬렛 구조 · O로 계속 탐색/);
  assert.equal(await page.evaluate(() => state().turn), 3);
  await page.evaluate(() => { Game.save.settings.keys = { auto: 'KeyH' }; AgentView.refresh(); });
  await expect(en ? /H to keep exploring/ : /H로 계속 탐색/);
  await page.evaluate(() => {
    const d = Dungeon.floor;
    d.mons[0].x = 11;
    d.tiles[10 * d.w + 11] = 0;
    AgentView.refresh();
  });
  await expect(en ? /southeast · Go around the corner/ : /남동쪽 .*벽 모서리/);
  await page.evaluate(() => {
    const d = Dungeon.floor;
    d.mons[0].x = 10;
    d.tiles[10 * d.w + 11] = 1;
    AgentView.refresh();
  });
  await page.keyboard.press('s');
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await page.evaluate(() => [state().turn, Dungeon.run.done]), [3, ['rescue']]);
  assert.doesNotMatch(await signal.innerText(), /to rescue|이동해 .* 구조/);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const lang of ['en', 'ko']) await feedback(await guest(browser, true, lang), lang === 'en');
    console.log('Blocked steps, lost turns and rescue hints passed in English and Korean');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
