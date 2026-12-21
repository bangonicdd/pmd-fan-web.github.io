// Offline checks for Last input on the native number keys and mirrored choices.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { titlePage, enterTown } = require('./agent-guest');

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

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const keyboard of [true, false]) {
      await story(browser, keyboard);
      for (const prior of [true, false]) await boss(browser, keyboard, prior);
      console.log((keyboard ? 'Number keys' : 'Panel choices') + ' passed ten story lines, Skip and both Beach Cave 8F prompts');
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
