// Offline checks for keyboard input across Town, dungeon and modal boundaries.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { titlePage, enterTown, guest } = require('./agent-guest');

const ready = page => page.waitForFunction(() => UI.top() && performance.now() - UI.top().t0 > 300);

async function depart(browser, input) {
  const page = await titlePage(browser, true, 'en');
  await enterTown(page);
  await page.evaluate(() => {
    Game.save.cleared.crystal = true;
    Game.save.missions.accepted = [];
    Game.setTab('dungeon');
  });
  await page.locator('[data-act=go][data-arg=plains]').click();
  await ready(page);
  if (input === 'press') await page.keyboard.press('1');
  if (input === 'hold') {
    await page.keyboard.down('1');
    await page.keyboard.down('1'); // Repeat during floor setup.
  }
  if (input === 'click') await page.locator('#agent-actions').getByRole('button', { name: 'Depart' }).click();
  await page.waitForFunction(() => Dungeon.floor && Dungeon.agent.idle());
  if (input === 'hold') {
    await page.keyboard.down('1'); // Repeat after the floor is ready.
    await page.keyboard.up('1');
  }
  assert.deepEqual(await page.evaluate(() => {
    AgentView.refresh();
    return [Dungeon.run.dungeon, Dungeon.floor.turn, UI.isOpen()];
  }), ['plains', 0, false]);
  assert.match(await page.locator('.agent-signal').innerText(), /Last input: Answered the dialog$/);
  if (input === 'hold') {
    await page.keyboard.press('1');
    assert.equal(await page.evaluate(() => Dungeon.floor.turn), 1);
  }
  if (input === 'click') {
    // F90. The pointer highlights Give up without explicitly focusing it.
    await page.evaluate(() => Game.saveRunSnapshot({ ...Dungeon.run, dungeon: 'beach', floor: 6 }));
    await page.reload();
    await page.evaluate(async () => {
      Story.check = () => {};
      Story.pending = () => false;
      await document.querySelector('#btn-start').onclick();
    });
    await ready(page);
    await page.locator('.choice').filter({ hasText: 'Give up' }).hover();
    await page.evaluate(() => document.activeElement.blur());
    assert.equal(await page.evaluate(() => document.activeElement === document.body && UI.top().sel === 1), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => [UI.top()?.sel, Game.save.run?.dungeon, Game.save.run?.floor, !!Dungeon.floor]), [1, 'beach', 6, false]);
  }
  await page.close();
}

async function checkQuantityGuards(page, field, verify, value = '2') {
  await ready(page);
  for (const n of ['', '0', '1.5', '99']) {
    await field.fill(n);
    await page.keyboard.press('Enter');
    await verify();
  }
  await field.fill(value);
  await field.evaluate(input => {
    const dialog = UI.top();
    const enter = (repeat = false) => input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, repeat }));
    input.focus();
    dialog.t0 = performance.now();
    enter();
    dialog.t0 -= 301;
    enter(true);
    dialog.items[0].disabled = true;
    enter();
    dialog.items[0].disabled = false;
    const cover = UI.open({ title: 'Cover', choices: [{ label: 'Nested', fn: () => { throw Error('Stale counter'); } }] });
    cover.t0 -= 301;
    enter();
    UI.close(cover);
  });
  await verify();
  await field.focus();
}

async function quantity(browser, shop, panel) {
  const page = await titlePage(browser, true, 'en');
  await enterTown(page);
  await page.evaluate(shop => {
    Object.assign(Game.save, { storage: { oran: 4 }, bag: [], money: 1000 });
    ITEMS.leppa.price = 120;
    Game.setTab(shop ? 'shop' : 'storage');
  }, shop);
  await page.locator(shop ? '[data-act=buy][data-arg=leppa]' : '[data-act=withdraw][data-arg=oran]').click();
  const field = page.locator(panel ? '#agent-quantity' : '.cnt-n');
  const verify = async () => assert.deepEqual(await page.evaluate(() =>
    [!!UI.top()?.opts.perUnit, Game.save.bag.length, Game.save.money, Game.save.storage.oran]), [true, 0, 1000, 4]);
  await checkQuantityGuards(page, field, verify, panel && shop ? '02' : '2');
  await page.keyboard.press(panel === shop ? 'NumpadEnter' : 'Enter');
  assert.deepEqual(await page.evaluate(() => [UI.isOpen(), Game.save.bag.length, Game.save.money, Game.save.storage.oran]),
    shop ? [false, 2, 760, 4] : [false, 2, 1000, 2]);
  await page.close();
}

async function rareCandy(browser, mode, lang) {
  const page = await titlePage(browser, mode, lang);
  await enterTown(page);
  await page.evaluate(() => {
    Object.assign(Game.save, { storage: { candy: 4 }, bag: [] });
    Game.setTab('storage');
  });
  await page.locator('[data-act=use-candy]').click();
  const field = page.locator('.candy-n');
  const counts = () => page.evaluate(() => [Game.save.storage.candy, Game.save.roster[Game.save.current].lv]);
  if (mode) {
    await checkQuantityGuards(page, field, async () => assert.deepEqual(await counts(), [4, 5]));
    await page.locator('.choice').nth(1).hover(); // Cancel is highlighted, but the field still owns Enter.
    await page.keyboard.press(lang === 'en' ? 'Enter' : 'NumpadEnter');
  } else {
    await ready(page);
    await field.fill('2');
    await page.keyboard.press('Enter');
    assert.deepEqual(await counts(), [4, 5]);
    await page.locator('.choice').first().click();
  }
  assert.deepEqual(await counts(), [2, 7]);
  await page.close();
}

async function newMove(browser, lang) {
  const page = await guest(browser, true, lang);
  const moves = () => page.evaluate(() => Dungeon.floor.player.moves.map(m => m.id));
  const initial = [98, 232, 136, 396];
  await page.evaluate(ids => {
    setup();
    const d = Dungeon.floor;
    d.player.moves = ids.map(id => newMove(d.player, id));
    d.learnQueue.push(198); // Bone Rush
    UI.open({ title: 'Story', choices: [{ label: 'Next', fn: () => act('wait') }] });
  }, initial);
  await ready(page);
  await page.keyboard.down('1');
  await ready(page);
  const selection = () => page.evaluate(() => UI.top()?.sel);
  assert.equal(await selection(), 4);
  await page.keyboard.down('1');
  await page.keyboard.up('1');
  assert.equal(await selection(), 4);
  assert.deepEqual(await moves(), initial);
  await page.locator('.choice').nth(3).hover();
  assert.equal(await selection(), 3);
  await page.keyboard.press('Enter');
  assert.deepEqual(await moves(), initial);
  await page.keyboard.press('5');
  assert.deepEqual(await moves(), initial);
  await page.evaluate(() => { Dungeon.floor.learnQueue.push(198); act('wait'); });
  await ready(page);
  assert.equal(await selection(), 4, 'stationary pointer must not select a move to forget');
  await page.keyboard.press('1');
  assert.deepEqual(await moves(), [198, ...initial.slice(1)]);
  const titles = await page.evaluate(() => [3, 4, 6].map(n => {
    Game.save.mastery = { 447: { 98: masteryNeed(98, n) } };
    return masteryStar(447, 98);
  }));
  for (const [i, n] of [3, 4, 6].entries()) assert.ok(titles[i].includes((lang === 'en' ? 'max PP +' : 'PP 최대 +') + n * 10 + '%'));
  await page.close();
}

async function ordinary(browser) {
  const page = await guest(browser, false, 'en');
  await page.evaluate(() => {
    setup();
    const d = Dungeon.floor;
    d.player.moves = [98, 232, 136, 396].map(id => newMove(d.player, id));
    d.learnQueue.push(198);
  });
  await page.keyboard.press('x');
  await ready(page);
  assert.equal(await page.evaluate(() => UI.top().sel), 0);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => Dungeon.floor.player.moves[0].id), 198);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const input of ['press', 'hold', 'click']) await depart(browser, input);
    console.log('Thunder Plains departure, key release and Resume highlight passed');
    for (const shop of [true, false]) for (const panel of [false, true]) await quantity(browser, shop, panel);
    console.log('Native and panel counters passed for Shop and Storage');
    for (const lang of ['en', 'ko']) await rareCandy(browser, true, lang);
    await rareCandy(browser, false, 'en');
    console.log('Rare Candy Enter, Numpad Enter and ordinary Feed passed');
    for (const lang of ['en', 'ko']) await newMove(browser, lang);
    await ordinary(browser);
    console.log('New move and mastery tooltips passed in both languages');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
