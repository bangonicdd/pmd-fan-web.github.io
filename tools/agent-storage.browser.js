// Offline browser coverage for town changes, storage and the faint decision.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest, titlePage } = require('./agent-guest');

const mirror = (page, name) => page.locator('#agent-actions').getByRole('button', { name, exact: true });
const focused = locator => locator.evaluate(b => document.activeElement === b);

async function town(browser, mode = true) {
  const page = await titlePage(browser, mode, 'en');
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    Game.save.settings.padModeAsked = true;
    Game.save.giftsGot = GLOBAL_GIFTS.map(g => g.id);
    Object.assign(Game.save, { storage: { oran: 4 }, bag: [], money: 1000 });
    ITEMS.leppa.price = 120;
    Game.setTab('storage');
    if (AgentMode.on) {
      AgentView.refresh();
      window.updates = [];
      window.watch = node => new MutationObserver(records => {
        for (const record of records) updates.push(record.target.textContent);
      }).observe(node, { childList: true });
      watch(document.getElementById('agent-town-updates'));
    }
  });
  return page;
}

async function storage(browser) {
  const page = await town(browser);
  const withdraw = page.locator('[data-act=withdraw][data-arg=oran]');
  const counts = () => page.evaluate(() => [Game.save.storage.oran || 0, Game.save.bag.filter(b => b.id === 'oran' && b.n === 1).length]);
  await withdraw.click();
  const quantity = page.locator('#agent-quantity');
  await quantity.fill('5');
  assert.equal(await mirror(page, 'OK').isDisabled(), true);
  await mirror(page, 'Cancel').click();
  assert.equal(await focused(withdraw), true);
  assert.deepEqual(await counts(), [4, 0]);

  await withdraw.click();
  await mirror(page, 'Max 4').click();
  assert.equal(await quantity.inputValue(), '4');
  await page.evaluate(() => { updates.length = 0; });
  await mirror(page, 'OK').click();
  await page.waitForFunction(() => updates.length);
  assert.deepEqual(await counts(), [0, 4]);
  assert.equal(await focused(page.locator('#town-tabs .on')), true);
  assert.deepEqual(await page.evaluate(() => {
    Game.renderTown();
    AgentView.refresh();
    return updates;
  }), ['Bag 4/' + await page.evaluate(() => bagMax()) + ' · Oran Berry ×4']);

  await page.evaluate(() => {
    Game.save.storage.oran = 5;
    Game.save.bagMax = 6;
    Game.renderTown();
  });
  await withdraw.click();
  assert.equal(await quantity.getAttribute('max'), '2');
  await quantity.fill('2');
  await mirror(page, 'OK').click();
  assert.deepEqual(await counts(), [3, 6]);
  assert.equal(await withdraw.isDisabled(), true);
  await page.close();

  const normal = await town(browser, false);
  await normal.locator('[data-act=withdraw][data-arg=oran]').click();
  assert.deepEqual(await normal.evaluate(() => [Game.save.storage.oran, Game.save.bag.length, UI.isOpen()]), [3, 1, false]);
  await normal.close();
  console.log('Withdraw four, invalid/cancel, remaining capacity and ordinary one-at-a-time passed');
}

async function focusAndUpdates(browser) {
  const page = await town(browser);
  for (const tab of ['ach', 'shop']) {
    await page.locator('#agent-town-' + tab).click();
    const next = page.locator('#tab-content [data-page=next]');
    const prev = page.locator('#tab-content [data-page=prev]');
    const status = page.locator('#tab-content nav [role=status]');
    const count = Number((await status.innerText()).split('/')[1]);
    assert.ok(count > 1);
    for (const [button, other, target] of [[next, prev, count], [prev, next, 1]]) {
      await status.evaluate(node => { updates.length = 0; watch(node); });
      for (let i = 1; i < count; i++) await button.click();
      assert.equal(await focused(other), true);
      await page.evaluate(() => { Game.renderTown(); AgentView.refresh(); });
      assert.equal(await focused(other), true);
      assert.equal(await status.innerText(), target + ' / ' + count);
      assert.deepEqual(await page.evaluate(() => updates), Array.from({ length: count - 1 },
        (_, i) => (target === 1 ? count - 1 - i : i + 2) + ' / ' + count));
    }
  }
  const buy = page.locator('[data-act=buy][data-arg=leppa]');
  await buy.click();
  await page.locator('#agent-quantity').fill('2');
  assert.equal(await focused(page.locator('#agent-quantity')), true);
  await mirror(page, 'OK').click();
  await page.waitForFunction(() => updates.some(t => t.includes('₽760')));
  assert.equal(await focused(buy), true);
  await page.evaluate(() => { Game.renderTown(); AgentView.refresh(); });
  assert.equal(await focused(buy), true);
  assert.deepEqual(await page.evaluate(() => updates.slice(-2)), ['Total ₽240', '₽760 · Bag 2/' + await page.evaluate(() => bagMax()) + ' · Leppa Berry ×2']);
  assert.equal(await page.locator('#agent-town-updates').getAttribute('role'), 'status');
  await page.close();
  console.log('Shop and Records first/last pages, purchase focus and live-region mutations passed');
}

async function faint(browser, sticky, sos) {
  const page = await guest(browser, true, sticky ? 'ko' : 'en');
  await page.evaluate(({ sticky, sos }) => {
    setup(1);
    Object.assign(Dungeon.run.p, { belly: 0, held: 'focussash', ability: sticky ? 60 : 9 });
    Dungeon.run.bag = Array.from({ length: 4 }, () => ({ id: 'oran', n: 1 }));
    Dungeon.run.money = 10;
    Game.save.money = 100;
    Story.check = () => {};
    Story.pending = () => false;
    window.posts = 0;
    Online.loggedIn = () => sos;
    Online.postSOS = async () => { posts++; };
    act('wait');
  }, { sticky, sos });
  const actions = page.locator('#agent-actions');
  await actions.getByRole('button', { name: /^(OK|확인).*SOS.*(Give up|포기)/ }).click();
  await actions.getByText(/50%/).waitFor();
  const body = await page.evaluate(() => state().modal.body);
  assert.match(body, sticky ? /1\/4.*25%.*50%/ : /half.*money found.*held item.*50%/);
  const giveUp = actions.getByRole('button', { name: /Give up and return|포기하고 돌아간다/ });
  const code = actions.getByRole('button', { name: /SOS/ });
  assert.equal(await giveUp.isEnabled(), true);
  assert.equal(await code.isEnabled(), true);
  if (sos) {
    assert.equal(await actions.getByRole('button', { name: /rescue board|구조 게시판/ }).isDisabled(), true);
    assert.equal(await page.evaluate(() => act('choose', { i: 0 }).ok), false);
    await code.click();
    assert.deepEqual(await page.evaluate(() => [posts, Game.save.sos.friend, Game.save.sos.snap.bag.length]), [0, true, 4]);
    const notice = await page.evaluate(() => state().town.rescueNotice);
    assert.match(notice, sticky ? /마을 가방.*모두 창고.*가방이 복원/ : /everything in your town bag to Storage.*restores your run bag/);
  } else {
    // 0.4 is below the usual held-item threshold but above Sticky Hold's.
    await page.evaluate(() => {
      const random = Math.random;
      Math.random = () => new Error().stack.includes('faintLoss') ? 0.4 : random();
    });
    await giveUp.click();
    assert.deepEqual(await page.evaluate(() => [Game.save.bag.length, Game.save.money, Game.save.roster[25].held]),
      [sticky ? 3 : 2, 90, sticky ? 'focussash' : null]);
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await storage(browser);
    await focusAndUpdates(browser);
    for (const sticky of [false, true]) for (const sos of [false, true]) await faint(browser, sticky, sos);
    console.log('Faint choices, held-item loss, human-only board and rescue notice passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
