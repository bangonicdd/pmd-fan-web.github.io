// Offline checks for Last input on dialog choices and dungeon shortcuts.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { titlePage, enterTown, guest } = require('./agent-guest');

async function town(browser) {
  const page = await titlePage(browser, true, 'en');
  await enterTown(page);
  return page;
}

async function requestSave(page) {
  await page.locator('#agent-town-info').click();
  await page.locator('[data-act="save-text"]').click();
  await page.locator('#agent-save-text').getByText('END PMDSAVE1', { exact: true }).waitFor();
  assert.match(await page.locator('.agent-signal').innerText(), /Last input: Requested save text/);
}

async function answer(page, keyboard, key, name) {
  const choice = page.locator('#agent-actions').getByRole('button', { name });
  if (!keyboard) return choice.click();
  await choice.waitFor();
  await page.waitForFunction(() => performance.now() - UI.top().t0 > 300);
  await page.keyboard.press(key);
}

const ack = /Last input: Answered the dialog$/;
async function story(browser, keyboard) {
  const page = await town(browser);
  await requestSave(page);
  await page.evaluate(() => {
    Story.play(Array.from({ length: 12 }, (_, i) => [null, null, 'Line ' + (i + 1) + '.']));
  });
  const line = n => page.locator('#agent-actions pre').filter({ hasText: 'Line ' + n + '.' }).waitFor();
  const signal = page.locator('.agent-signal');
  await line(1);
  if (keyboard) {
    await page.waitForFunction(() => performance.now() - UI.top().t0 > 300);
    await page.keyboard.press('9');
    assert.match(await signal.innerText(), /Requested save text/, 'unavailable choices do not acknowledge');
  }
  for (let n = 2; n <= 11; n++) {
    await answer(page, keyboard, '1', /^Next$/);
    await line(n);
    assert.match(await signal.innerText(), ack);
  }
  await answer(page, keyboard, '2', /Skip/);
  await signal.filter({ hasText: 'Choose a town menu' }).waitFor();
  assert.match(await signal.innerText(), ack);
  assert.equal(await page.evaluate(() => AgentMode.state().modal), null);
  await page.close();
}

async function boss(browser, keyboard, prior) {
  const page = await town(browser);
  if (prior) await requestSave(page);
  await page.evaluate(() => {
    Game.save.cleared.beach = true; // Use the boss prompt without the earlier story.
    document.querySelector('.screen.active').classList.remove('active');
    document.querySelector('#dungeon-screen').classList.add('active');
    const p = makeCreature(25, 20, { player: true });
    p.belly = 100;
    Dungeon.enter({ dungeon: 'beach', floor: 8, mode: 'normal', p, bag: [], kit: [], money: 0, done: [], party: [] });
  });
  const signal = page.locator('.agent-signal');
  await signal.filter({ hasText: 'Turn 0: Waiting for a dialog choice' }).waitFor();
  assert.equal((await signal.innerText()).includes('Last input:'), prior);
  await answer(page, keyboard, '1', /^Fight!$/);
  await signal.filter({ hasText: 'Turn 0 complete, waiting for input' }).waitFor();
  assert.match(await signal.innerText(), ack);
  assert.deepEqual(await page.evaluate(() => {
    const s = AgentMode.state();
    return [s.dungeon.id, s.floor, s.idle, s.turn, s.modal, s.lastBundle];
  }), ['beach', 8, true, 0, null, null]);
  if (keyboard) await page.keyboard.press('x');
  else await page.getByRole('button', { name: 'Wait one turn', exact: true }).click();
  await signal.filter({ hasText: 'Turn 1 complete' }).waitFor();
  await page.keyboard.press('b');
  await page.locator('#agent-bundle h2').filter({ hasText: 'Last completed turn 1' }).waitFor();
  assert.match(await page.evaluate(() => AgentMode.state().modal.title), /^Bag/);
  await page.close();
}

async function gameplay(browser, lang) {
  const page = await guest(browser, true, lang);
  const en = lang === 'en', signal = page.locator('.agent-signal');
  const expect = pattern => signal.filter({ hasText: pattern }).waitFor();
  await page.evaluate(() => {
    const p = makeCreature(447, 15, { player: true });
    p.belly = 100;
    Dungeon.enter({ dungeon: 'crystal', floor: 1, mode: 'normal', p, bag: [], kit: [], money: 0, done: [], party: [] });
    setup();
    Dungeon.floor.stairs.x = 10;
  });
  await page.waitForFunction(() => state().idle);
  await page.keyboard.press('g');
  await answer(page, true, '1', en ? /Go down/ : /내려간다/);
  await expect(en ? ack : /마지막 입력: 창에 답했다$/);
  assert.deepEqual(await page.evaluate(() => [state().floor, state().turn]), [2, 0]);
  await page.evaluate(() => {
    setup(104, 110); // Six regeneration turns before moving.
    Dungeon.floor.player.moves = [];
  });
  await page.waitForFunction(() => state().idle);
  await page.keyboard.press('r');
  await page.waitForFunction(() => state().idle && state().turn === 6);
  await expect(en ? /Last input: R · Started rest/ : /마지막 입력: R · 휴식 시작/);
  await page.keyboard.press('q');
  await expect(en ? /Last input: Q · Accepted · Move northwest/ : /마지막 입력: Q · 받아들였다 · 이동 북서/);
  await page.waitForFunction(() => state().idle && state().turn === 7);
  await page.evaluate(() => { Object.assign(enemy(0, -1), { hp: 100, maxhp: 100, skipTurn: 1 }); });
  await page.keyboard.press('f');
  await expect(en ? /Last input: F · Accepted · Attack east/ : /마지막 입력: F · 받아들였다 · 공격 동/);
  await page.waitForFunction(() => state().idle && state().turn === 8);
  for (const turn of [173, 261]) {
    await page.evaluate(n => {
      setup();
      Dungeon.floor.turn = n - 1;
      act('wait', { why: 'keep this turn' });
      Object.assign(Dungeon.floor.player, { status: 'cnf', statusT: 5 });
      enemy(1, 0);
    }, turn);
    await page.waitForFunction(() => state().idle);
    const previous = await page.evaluate(() => state().lastBundle);
    for (const count of [1, 2]) {
      await page.keyboard.press('f');
      await page.waitForFunction(n => document.querySelector('#agent-log').innerText.match(/Auto stopped|자동 멈춤/g)?.length === n, count);
      await expect(en ? /Last input: F · Rejected.*Confused/ : /마지막 입력: F · 거절.*혼란/);
      assert.doesNotMatch(await signal.innerText(), /Accepted|받아들였다/);
      assert.match(await page.locator('#agent-log').innerText(), /keep this turn/);
      assert.deepEqual(await page.evaluate(() => [state().turn, state().lastBundle]), [turn, previous]);
    }
  }
  await page.evaluate(() => { Game.save.settings.quickItem = null; });
  await page.keyboard.press('t');
  await expect(en ? /T · Rejected.*Set as quick use/ : /T · 거절.*빠른 사용으로 등록/);
  assert.match(await page.locator('#agent-log').innerText(), /keep this turn/);
  await page.keyboard.press('Shift+c');
  await expect(en ? /Shift\+C · Facing southeast/ : /Shift\+C · 남동쪽/);
  await page.evaluate(() => { Game.save.settings.keys = { fight: 'KeyH' }; });
  await page.keyboard.press('h');
  await expect(en ? /H · Rejected.*Confused/ : /H · 거절.*혼란/);
  assert.equal(await page.evaluate(() => state().turn), 261);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const keyboard of [true, false]) {
      await story(browser, keyboard);
      for (const prior of [true, false]) await boss(browser, keyboard, prior);
      console.log((keyboard ? 'Number keys' : 'Panel choices') + ' passed ten story lines, Skip and both Beach Cave 8F prompts');
    }
    for (const lang of ['en', 'ko']) await gameplay(browser, lang);
    console.log('Crystal Cave 2F input feedback passed for stairs, Rest, movement, Fight, repeated Confusion refusals and remapping');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
