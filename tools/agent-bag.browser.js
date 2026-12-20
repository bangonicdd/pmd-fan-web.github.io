// F79. Disposable offline guests on a controlled Beach Cave 5F.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function floor(browser, mode = true, lang = 'en') {
  const page = await guest(browser, mode, lang);
  await page.evaluate(() => {
    Dungeon.enter({ ...Dungeon.run, dungeon: 'beach', floor: 5 });
    window.fill = (...ids) => {
      const start = setup();
      const d = Dungeon.floor;
      d.ignore.clear();
      d.fullSkip = new Set();
      d.stairsNoted = true;
      d.stairs.x = 14;
      d.items = ids.map((id, i) => ({ id, x: 11 + i, y: 10, n: 1 }));
      Dungeon.run.bag = Array.from({ length: bagMax() }, () => ({ id: 'oran', n: 1 }));
      return start;
    };
    fill('apple', 'deepseascale');
  });
  await page.waitForFunction(() => Dungeon.agent.idle());
  return page;
}

async function test(browser) {
  const page = await floor(browser);
  const run = fn => page.evaluate(fn);
  const idle = () => page.waitForFunction(() => state().idle);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const edit = async fullBag => {
    assert.deepEqual(await page.evaluate(fullBag => [act('rules').ok, act('applyRules', { changes: { fullBag } }).ok], fullBag), [true, true]);
  };
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => {
    const s = state();
    return [s.dungeon.id, s.floor, s.turn, s.me.x, s.foot.id, s.foot.fits, s.bag.length === s.bagMax,
      s.actions.filter(a => a.act.t === 'swap').length, act('swap', { slot: -1 }).ok, act('pick').ok];
  }), ['beach', 5, 1, 11, 'apple', false, true, 1, false, false]);
  await page.waitForFunction(() => /Bag full.*Apple/.test(AgentMode.text()));
  await click('Auto-explore');
  await idle();
  assert.deepEqual(await run(() => [state().turn, state().me.x, state().foot.id, state().lastAuto.turns]), [2, 12, 'deepseascale', 1]);
  await page.locator('#agent-actions summary').filter({ hasText: 'Swap for Deep Sea Scale' }).click();
  await click('Swap Oran Berry for Deep Sea Scale');
  await idle();
  assert.deepEqual(await run(() => [state().turn, state().foot.id, state().bag.at(-1).id, state().lastBundle.label]),
    [3, 'oran', 'deepseascale', 'Swap Oran Berry for Deep Sea Scale']);
  console.log('Beach Cave 5F stops once per missed pickup and offers native grouped swaps');

  await run(() => fill('apple', 'deepseascale'));
  await edit({ value: 600, response: 'popup' });
  await page.keyboard.press('g');
  await page.waitForFunction(() => state().automation.popup);
  assert.deepEqual(await run(() => [state().automation.popup.hits.map(h => h.id), state().me.x, act('wait').ok]), [['fullBag'], 12, false]);
  await click('Return to manual control');
  await idle();
  assert.equal(await run(() => act('use', { slot: 0 }).ok), true);
  await idle();
  assert.equal(await run(() => act('pick').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().foot, state().bag.at(-1).id]), [null, 'deepseascale']);

  await run(() => fill('apple'));
  await edit({ value: 0 });
  assert.equal(await run(() => act('move', { dir: 2 }).ok), true);
  await page.waitForFunction(() => state().automation.popup);
  await click('Return to manual control');
  await idle();
  await click('Use Apple underfoot');
  await idle();
  assert.deepEqual(await run(() => [state().foot, state().bag.length === state().bagMax, act('useFoot').ok]), [null, true, false]);
  console.log('Travel threshold, popup, manual recovery and use underfoot passed');

  const start = await run(() => fill('deepseascale'));
  await click('Automation rules');
  const field = page.locator('[data-id=fullBag]');
  await field.locator('[data-swap-id=oran]').check();
  await field.locator('[data-key=travel]').uncheck();
  await field.locator('[data-key=value]').fill('600');
  await click('Apply');
  assert.deepEqual(await run(() => state().automation.rules.fullBag), {
    enabled: true, value: 600, keepOne: true, swapIds: ['oran'], response: 'popup', actions: { explore: true, travel: false },
  });
  await run(() => { Dungeon.floor.stairsNoted = false; Dungeon.floor.stairs.x = 13; });
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().me.x, state().turn, state().lastAuto.turns, state().bag.at(-1).id,
    Dungeon.floor.items.map(i => i.id)]), [12, start + 3, 3, 'deepseascale', ['oran']]);
  // Cross the discarded berry with a free slot. Automatic travel leaves it, manual pickup still works.
  await run(() => {
    Dungeon.run.bag.shift();
    Dungeon.floor.stairs.x = 9;
    Dungeon.floor.stairsNoted = false;
  });
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().me.x, Dungeon.floor.items.length, act('move', { dir: 2 }).ok]), [10, 1, true]);
  await idle();
  assert.equal(await run(() => Dungeon.floor.items.length), 0);
  console.log('Editor, native swap turn, continuation and manual recovery after repeat crossing passed');

  await run(() => fill('deepseascale'));
  assert.equal(await run(() => act('stairs').ok), true);
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().automation.popup, state().bag.at(-1).id, act('cancel').ok]), [null, 'oran', true]);
  await idle();
  await edit({ value: 0, actions: { travel: true } });
  await run(() => {
    // Even an allowed upgrade must yield to another stop on the movement turn.
    fill('deepseascale');
    Dungeon.floor.player.belly = 10.01;
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.deepEqual(await run(() => state().automation.popup.hits.map(h => h.id)), ['belly', 'fullBag']);
  assert.equal(await run(() => state().bag.at(-1).id), 'oran');
  await click('Return to manual control');
  await idle();
  await run(() => {
    fill('gravel', 'apple', 'apple');
    Dungeon.run.bag[0] = { id: 'gravel', n: 4 };
    Dungeon.floor.items[1] = { x: 12, y: 10, money: 25 };
    Dungeon.floor.items[2].price = 50;
    act('stairs');
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().me.x, state().bag[0].n, Dungeon.run.money, state().automation.popup, act('cancel').ok]),
    [14, 5, 25, null, true]);
  await idle();
  console.log('Travel switch, combined warnings, stack merging, money and shop exclusions passed');

  await run(() => {
    fill('quest');
    Dungeon.floor.items[0].mission = 'find-item';
    act('explore');
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [Dungeon.run.done, state().automation.popup, act('cancel').ok]), [['find-item'], null, true]);
  await idle();
  await run(() => {
    fill('deepseascale');
    Dungeon.run.bag.slice(1).forEach(b => { b.id = 'apple'; });
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.equal(await run(() => state().foot.id), 'deepseascale');
  await click('Return to manual control');
  await idle();
  // The same item should not interrupt a second crossing. A fresh one should.
  await run(() => act('move', { dir: 2 }));
  await idle();
  await run(() => {
    Dungeon.floor.stairs.x = 9;
    Dungeon.floor.stairsNoted = false;
    act('explore');
  });
  await idle();
  assert.equal(await run(() => state().me.x), 10);
  await run(() => {
    Dungeon.floor.items[0] = { ...Dungeon.floor.items[0] };
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.equal(await run(() => state().me.x), 11);
  await click('Return to manual control');
  await idle();
  await edit({ value: 600 });
  const detour = await run(() => {
    const turn = fill('apple');
    Dungeon.floor.items[0].x = 9;
    act('explore');
    return turn;
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().turn, state().me.x, act('cancel').ok]), [detour + 4, 14, true]);
  await idle();
  await edit({ enabled: false, keepOne: false });
  await run(() => { fill('deepseascale'); act('stairs'); });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().me.x, state().automation.popup, state().bag.at(-1).id]), [14, null, 'oran']);
  console.log('Quest, last-copy protection, repeated crossings, distinct items and disabling passed');
  await page.close();

  const ko = await floor(browser, true, 'ko');
  await ko.keyboard.press('o');
  await ko.waitForFunction(() => state().idle && state().foot);
  await ko.waitForFunction(() => /가방이 가득.*사과/.test(AgentMode.text()));
  await ko.close();
  const ordinary = await floor(browser, false);
  await ordinary.keyboard.press('g');
  await ordinary.waitForFunction(() => UI.isOpen());
  assert.deepEqual(await ordinary.evaluate(() => [Dungeon.floor.player.x, Dungeon.floor.items.length]), [14, 2]);
  await ordinary.close();
  console.log('Korean keyboard and ordinary full-bag travel passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try { await test(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
