// Optional offline Chrome checks with disposable guests. See agent-guest.js.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { titlePage } = require('./agent-guest.js');

async function picker(browser) {
  const page = await titlePage(browser, true, 'en');
  const run = fn => page.evaluate(fn);
  const mirror = name => page.locator('#agent-actions').getByRole('button', { name });
  await page.locator('#btn-start').click();
  await mirror(/Pick myself/).click();
  await mirror(/Bulbasaur .*Grass.*Base stats HP/).waitFor();
  assert.ok(await run(() => starterIds().length > 40));
  const choices = page.getByRole('button', { name: /Base stats HP/ });
  const client = await page.context().newCDPSession(page);
  const species = async () => (await client.send('Accessibility.getFullAXTree')).nodes
    .filter(node => !node.ignored && node.role.value === 'button' && node.name.value.includes('Base stats HP'))
    .map(node => node.name.value);
  assert.equal(await choices.count(), 20);
  const first = await choices.allTextContents();
  assert.deepEqual(await species(), first);
  assert.equal(await page.locator('#pk-grid .pk:visible').count(), 20);
  await mirror(/^Next$/).click();
  assert.equal(await choices.count(), 20);
  assert.deepEqual(await species(), await choices.allTextContents());
  assert.ok((await choices.allTextContents()).every(name => !first.includes(name)));
  await page.locator('#pk-t').selectOption({ label: 'Grass' });
  assert.match(await page.locator('#modal-root [role=status]').innerText(), /Page 1/);
  assert.ok((await choices.allTextContents()).every(name => name.includes('Grass')));
  await page.locator('#pk-q').fill('charmander');
  assert.equal(await choices.count(), 0);
  await page.locator('#pk-q').fill('BULBASAUR');
  assert.equal(await choices.count(), 1);
  await page.locator('#pk-grid .pk:visible').click();
  await mirror(/Choose again/).click();
  await mirror(/Bulbasaur .*Grass/).click();
  await run(() => { Story.check = () => {}; });
  await mirror(/Choose this Pokémon/).click();
  await page.waitForFunction(() => Game.save?.current === 1);
  await run(() => UI.closeAll());
  await run(() => { Game.save.settings.padModeAsked = true; ITEMS.leppa.price = 120; Game.save.money = 500; });
  console.log('Starter paging, filters and selection passed');
  return page;
}

async function town(page) {
  const run = fn => page.evaluate(fn);
  const shop = page.locator('#agent-town-shop');
  await page.locator('#agent-town-shop:enabled').waitFor();
  await shop.focus();
  assert.equal(await run(() => document.activeElement.id), 'agent-town-shop');
  assert.deepEqual(await run(() => {
    const current = AgentMode.state().town.tabs.find(t => t.tab === 'shop');
    const stale = document.activeElement;
    Story.play([[null, null, 'Welcome']]);
    stale.click();
    document.querySelector('#town-tabs [data-tab=shop]').click();
    return [current.id, AgentMode.act({ t: 'town', tab: 'shop' }).ok, !!document.querySelector('#town-tabs .on')];
  }), ['agent-town-shop', false, false]);
  assert.equal(await shop.isDisabled(), true);
  await page.locator('#agent-actions').getByRole('button', { name: 'Next', exact: true }).click();
  assert.equal(await run(() => document.activeElement.id), 'agent-town-shop');
  await shop.click();
  await page.locator('#town-tabs [data-tab=shop].on').waitFor();
  console.log('Town tab identity, blocked input and focus passed');

  const buy = page.locator('[data-act=buy][data-arg=leppa]');
  const panel = page.locator('#agent-quantity');
  const native = page.locator('.cnt-n');
  const balance = () => run(() => [Game.save.money, Game.save.bag.filter(i => i.id === 'leppa').length]);
  const original = await balance();
  const check = async () => {
    assert.deepEqual(await run(() => [
      document.querySelector('#agent-quantity').value,
      document.querySelector('.cnt-n').value,
      document.querySelector('#agent-actions output').textContent,
      document.querySelector('.cnt-sum').textContent,
      AgentMode.state().modal.quantity.n,
    ]), ['4', '4', 'Total ₽480', '₽480', 4]);
    assert.deepEqual(await balance(), original);
  };
  await buy.click();
  await panel.fill('4');
  await check();
  assert.equal(await run(() => {
    document.querySelector('[data-act=buy][data-arg=leppa]').click();
    return document.querySelectorAll('.modal-back').length;
  }), 1);
  for (const n of ['', '0', '1.2', '5']) {
    await panel.fill(n);
    assert.equal(await run(() => AgentMode.act({ t: 'choose', i: 0 }).ok), false);
    assert.equal(await page.locator('.choice').first().isDisabled(), true);
  }
  await page.locator('#agent-actions').getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await balance(), original);

  await buy.click();
  await native.fill('1');
  for (let i = 0; i < 3; i++) await native.press('ArrowUp');
  await check();
  assert.deepEqual(await run(() => {
    const under = UI.top();
    UI.alert('Nested', 'Only this dialog accepts input.');
    under.box.querySelector('[data-cn]').click();
    under.items[0].click();
    return [under.el.inert, UI.top().opts.title, AgentMode.act({ t: 'quantity', n: 1 }).ok];
  }), [true, 'Nested', false]);
  await run(() => AgentMode.act({ t: 'cancel' }));
  await check();
  await page.locator('#agent-actions').getByRole('button', { name: 'OK', exact: true }).click();
  assert.deepEqual(await balance(), [original[0] - 480, original[1] + 4]);
  assert.equal(await run(() => UI.isOpen()), false);
  console.log('Shop quantity, validation, duplicate clicks, cancel and one purchase passed');

  // Mock two kinds of permanent stock. The native buy path owns slot handling.
  await run(() => {
    Game.save.bag = [];
    Game.save.money = 2000;
    ITEMS.apple.stack = true;
    ITEMS.apple.price = 20;
    Game.renderTown();
  });
  await buy.click();
  await panel.fill('5');
  assert.equal(await run(() => AgentMode.state().modal.quantity.total), '₽600');
  await run(() => AgentMode.act({ t: 'choose', i: 0 }));
  assert.deepEqual(await balance(), [1400, 5]);
  await page.locator('[data-act=buy][data-arg=apple]').click();
  await panel.fill('5');
  assert.deepEqual(await run(() => {
    const { total, perUnit, unit } = AgentMode.state().modal.quantity;
    return [total, perUnit, unit];
  }), ['₽100 · 25', 5, 'bundles']);
  await run(() => AgentMode.act({ t: 'choose', i: 0 }));
  assert.deepEqual(await run(() => [Game.save.money, Game.save.bag.length, Game.save.bag[5]]),
    [1300, 6, { id: 'apple', n: 25 }]);
  console.log('Five units and five bundles passed');
}

async function otherModes(browser) {
  const ko = await titlePage(browser, true, 'ko');
  await ko.locator('#btn-start').click();
  await ko.locator('#agent-actions').getByRole('button', { name: /직접 고르기/ }).click();
  await ko.locator('#pk-q').fill('이상해씨');
  await ko.getByRole('button', { name: /이상해씨 .*풀.*종족값 HP/ }).click();
  await ko.locator('#agent-actions').getByRole('button', { name: /다시 고른다/ }).waitFor();
  const normal = await titlePage(browser, false, 'en');
  await normal.locator('#btn-start').click();
  await normal.waitForFunction(() => UI.isOpen() && performance.now() - UI.top().t0 > 300);
  await normal.getByRole('button', { name: /Pick myself/ }).click();
  await normal.locator('#pk-grid').waitFor();
  assert.ok(await normal.locator('#pk-grid button.pk:visible').count() > 20);
  assert.equal(await normal.locator('#agent-panel, .screen[inert]').count(), 0);
  console.log('Korean starter labels and ordinary picker passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await town(await picker(browser));
    await otherModes(browser);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
