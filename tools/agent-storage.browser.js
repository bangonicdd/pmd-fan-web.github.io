// Offline browser coverage for town changes, storage and the faint decision.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest, titlePage, enterTown } = require('./agent-guest');

const mirror = (page, name) => page.locator('#agent-actions').getByRole('button', { name, exact: true });
const focused = locator => locator.evaluate(b => document.activeElement === b);

async function town(browser, mode = true) {
  const page = await titlePage(browser, mode, 'en');
  await enterTown(page);
  await page.evaluate(() => {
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
  assert.equal(await focused(page.locator('#town-tabs .on')), true);
  await page.close();

  const normal = await town(browser, false);
  await normal.locator('[data-act=withdraw][data-arg=oran]').click();
  assert.deepEqual(await normal.evaluate(() => [Game.save.storage.oran, Game.save.bag.length, UI.isOpen()]), [3, 1, false]);
  await normal.close();
  console.log('Withdraw four, invalid/cancel, remaining capacity and ordinary one-at-a-time passed');
}

async function removedRows(browser) {
  for (const id of ['A', 'B']) {
    const page = await town(browser);
    await page.evaluate(() => {
      Game.save.missions.board = ['A', 'B', 'C'].map((id, i) => ({
        id, kind: 'rescue', dungeon: 'forest', floor: i + 1, client: 25, reward: 50,
      }));
      Game.setTab('mission');
    });
    const button = page.locator(`[data-act=take-mission][data-arg="${id}"]`);
    await button.focus();
    await page.evaluate(() => Game.renderTown());
    assert.equal(await focused(button), true);
    await page.keyboard.press('Enter');
    assert.equal(await focused(page.locator('#town-tabs .on')), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => Game.save.missions.accepted.map(m => m.id)), [id]);
    await page.close();
  }
  const page = await town(browser);
  for (const oran of [1, 3, 0]) {
    await page.evaluate(oran => {
      Game.save.bag = [];
      Game.save.storage = { reviver: 1, ...(oran ? { oran } : {}) };
      Game.renderTown();
    }, oran);
    await page.locator('[data-act=withdraw][data-arg=reviver]').click();
    assert.equal(await focused(page.locator('#town-tabs .on')), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => [Game.save.bag, Game.save.storage.oran || 0, UI.isOpen()]),
      [[{ id: 'reviver', n: 1 }], oran, false]);
  }
  // Positional arguments can be reused by a different item after a splice.
  await page.evaluate(() => {
    Game.save.bag = [{ id: 'reviver', n: 1 }, { id: 'oran', n: 1 }];
    Game.setTab('bag');
  });
  await page.locator('[data-act=deposit]').first().click();
  assert.equal(await focused(page.locator('#town-tabs .on')), true);
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => Game.save.bag), [{ id: 'oran', n: 1 }]);
  await page.close();
  console.log('Mission, withdrawal and deposit focus after row removal passed');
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
    Dungeon.enter({ ...Dungeon.run, dungeon: 'beach', floor: 3 });
    setup(1);
    Object.assign(Dungeon.run.p, { lv: 12, exp: expFor(12), belly: 0, held: 'focussash', ability: sticky ? 60 : 9 });
    Dungeon.run.bag = Array.from({ length: sos ? 2 : 4 }, () => ({ id: 'oran', n: 1 }));
    Dungeon.run.money = 10;
    Game.save.money = 100;
    Object.assign(Game.save.roster[25], { lv: 11, exp: expFor(11) });
    Game.save.bag = [{ id: 'apple', n: 1 }];
    Story.check = () => {};
    Story.pending = () => false;
    window.posts = 0;
    Online.loggedIn = () => sos;
    Online.postSOS = async () => { posts++; };
  }, { sticky, sos });
  await page.waitForFunction(() => Dungeon.agent.idle());
  assert.equal(await page.evaluate(() => act('wait').ok), true);
  const actions = page.locator('#agent-actions');
  const ok = actions.getByRole('button', { name: /^(OK|확인).*SOS.*(Give up|포기)/ });
  await ok.waitFor();
  if (sos) {
    assert.match(await page.locator('#agent-status').innerText(), /Lv12[\s\S]*HP 0\/[\s\S]*(Bag|가방) 2\/16/);
    assert.deepEqual(await page.evaluate(() => state().bag.map(b => b.id)), ['oran', 'oran']);
  }
  await ok.click();
  await actions.getByText(/50%/).waitFor();
  const body = await page.evaluate(() => state().modal.body);
  assert.match(body, sticky ? /1\/4.*25%.*50%/ : /half.*money found.*held item.*50%/);
  const giveUp = actions.getByRole('button', { name: /Give up and return|포기하고 돌아간다/ });
  const code = actions.getByRole('button', { name: /SOS/ });
  assert.equal(await giveUp.isEnabled(), true);
  assert.equal(await code.isEnabled(), true);
  if (sos) {
    const bags = sticky ? /쓰러졌을 때 · Lv12 · 가방 2\/16 · 오랭열매 ×2.*마을 · Lv11 · 가방 1\/16 · 사과 ×1/
      : /Fainted run · Lv12 · Bag 2\/16 · Oran Berry ×2.*Town · Lv11 · Bag 1\/16 · Apple ×1/;
    assert.match(body, bags);
    assert.match(await actions.innerText(), bags);
    assert.equal(await actions.getByRole('button', { name: /rescue board|구조 게시판/ }).isDisabled(), true);
    assert.equal(await page.evaluate(() => act('choose', { i: 0 }).ok), false);
    await code.click();
    assert.deepEqual(await page.evaluate(() => [posts, Game.save.sos.friend, Game.save.sos.lv, Game.save.sos.snap.bag]),
      [0, true, 12, [{ id: 'oran', n: 1 }, { id: 'oran', n: 1 }]]);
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
    await removedRows(browser);
    await focusAndUpdates(browser);
    for (const sticky of [false, true]) for (const sos of [false, true]) await faint(browser, sticky, sos);
    console.log('Faint choices, held-item loss, human-only board and rescue notice passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
