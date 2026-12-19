// Offline Chrome checks. Only this page can trigger the private board callback.
'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { titlePage } = require('./agent-guest');

async function town(browser, lang = 'en', mode = true) {
  const page = await titlePage(browser, mode, lang);
  const main = readFileSync(require.resolve('../js/main.js'), 'utf8');
  await page.route('**/js/main.js*', route => route.fulfill({ contentType: 'text/javascript',
    body: main.replace('return { endlessAlly,', 'return { receiveAOK, endlessAlly,') }));
  await page.reload();
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    window.calls = [];
    Online.thankSOS = async (...args) => calls.push(args);
    window.state = () => AgentMode.state();
    window.choose = i => AgentMode.act({ t: 'choose', i }).ok;
    window.resume = () => AgentMode.act({ t: 'town', tab: 'continue' }).ok;
    const s = Game.save;
    s.settings.padModeAsked = true;
    s.giftsGot = GLOBAL_GIFTS.map(g => g.id);
    s.bag = [];
    s.storage = { apple: 2 };
    s.missions.accepted = [{ id: 'patrat', client: 504, kind: 'rescue', dungeon: 'forest', floor: 1, reward: 120 }];
    s.sos = { id: 12, docId: Date.now() + '_12', online: true, created: Date.now(),
      sp: 25, lv: 5, dungeon: 'forest', floor: 2, snap: { bag: [{ id: 'oran', n: 1 }], money: 42, done: ['patrat'] } };
    window.doc = s.sos.docId;
    window.delivery = () => [calls.length, s.thxQueue?.length || 0, s.storage.apple];
    Game.renderTown();
  });
  return page;
}

async function bareEnter(page) {
  await page.waitForTimeout(350);
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => delivery()), [0, 0, 2]);
}

async function board(browser, noGift, direct) {
  const page = await town(browser);
  const run = f => page.evaluate(f);
  const notice = 'items kept for this run';
  await page.waitForFunction(() => document.querySelector('#agent-town')?.innerText.includes('town bag'));
  const text = await page.locator('#agent-town').innerText();
  assert.equal(text.split(notice).length, 2);
  assert.match(text, /Bag 0\/\d+\s+Empty/);
  assert.match(text, /Patrat/);
  assert.equal(await run(() => resume()), false);
  await page.evaluate(noGift => { Game.receiveAOK({ id: 12, sp: 25, lv: 5, noGift }, 'Friendly'); }, noGift);
  assert.equal(await run(() => state().town.rescueNotice), null);
  assert.equal(await run(() => choose(0)), true);
  const verifyLetter = async () => {
    const modal = await run(() => state().modal);
    assert.match(modal.body, /Friendly/);
    assert.match(modal.human, /thank-you/);
    if (noGift) assert.equal(modal.choices.length, 2);
    else assert.ok(modal.choices.some(c => c.label.includes('Apple')));
    assert.equal(await run(() => resume()), false);
    for (const c of modal.choices.slice(0, -1)) {
      assert.equal(c.human, true);
      assert.equal(await page.evaluate(i => choose(i), c.i), false);
    }
    await bareEnter(page);
    assert.equal(await run(() => state().modal.title), modal.title);
  };
  await verifyLetter();
  assert.equal(await run(() => choose(state().modal.choices.at(-1).i)), true);
  assert.deepEqual(await run(() => delivery()), [0, 0, 2]);
  if (direct) await page.locator('#agent-town-continue').click();
  else {
    await run(() => Game.setTab('mission'));
    await page.locator('[data-act=sos-resume]').click();
  }
  await page.waitForFunction(() => Dungeon.agent.idle());
  await bareEnter(page);
  assert.deepEqual(await run(() => [Game.save.sos, Dungeon.run.floor, Dungeon.run.bag, Dungeon.run.money,
    Dungeon.run.done, Game.save.missions.accepted.length, state().modal]), [null, 2, [{ id: 'oran', n: 1 }], 42, ['patrat'], 1, null]);
  assert.equal(await run(() => JSON.parse(localStorage.getItem(SAVE_KEY)).deferredThanks[0].id === doc), true);
  await run(() => {
    Game.endRun('escape');
    UI.closeAll();
    Game.setTab('mission');
  });
  await page.locator('[data-act=sos-thanks]').click();
  await verifyLetter();
  const choices = page.locator('#modal-root .choice');
  await (noGift ? choices.first() : choices.filter({ hasText: 'Apple' })).click();
  assert.equal(await run(() => calls.length === 1 && calls[0][0] === doc), true);
  assert.equal(await run(() => calls[0][1]), noGift ? null : 'apple');
  assert.equal(await run(() => Game.save.storage.apple), noGift ? 2 : 1);
  assert.equal(await page.locator('[data-act=sos-thanks]').count(), 0);
  await page.close();
}

async function fallback(browser, lang, mode = true) {
  const page = await town(browser, lang, mode);
  await page.evaluate(() => {
    Game.save.sos.online = false;
    Game.save.sos.created -= SOS_AUTO_MS + 100;
    Game.renderTown();
  });
  await page.waitForFunction(() => UI.isOpen());
  if (mode) {
    const modal = await page.evaluate(() => state().modal);
    assert.deepEqual(modal.choices.map(c => c.label), [lang === 'en' ? 'Continue' : '계속']);
    assert.match(modal.body, lang === 'en' ? /waited.*Boss!.*back on its feet/s : /기다리고.*형님.*기운을 되찾았다/s);
    assert.deepEqual(await page.evaluate(() => [choose(0), resume()]), [true, false]);
    assert.equal(await page.evaluate(() => state().modal.choices.length), 2);
    assert.equal(await page.evaluate(() => choose(1)), true);
    assert.equal(await page.evaluate(() => resume()), true);
    assert.equal(await page.evaluate(() => Game.save.deferredThanks), undefined);
  } else {
    assert.deepEqual(await page.evaluate(() => UI.top().opts.choices.map(c => c.label)), ['Next', '⏭ Skip']);
  }
  await page.close();
}

async function cancel(browser) {
  const page = await town(browser, 'ko');
  assert.match(await page.evaluate(() => state().town.rescueNotice), /마을 가방/);
  await page.evaluate(() => {
    Game.save.sos.online = false;
    Game.setTab('mission');
  });
  await page.locator('[data-act=sos-giveup]').click();
  assert.equal(await page.evaluate(() => choose(0)), true);
  assert.deepEqual(await page.evaluate(() => [Game.save.sos, state().town.rescueNotice, resume()]), [null, null, false]);
  await page.close();
}

async function expired(browser) {
  const page = await town(browser);
  await page.evaluate(() => {
    const s = Game.save;
    s.sos = null;
    s.deferredThanks = [{ id: doc, online: true, revived: { from: 'Friendly' } }];
    Game.setTab('mission');
  });
  await page.locator('[data-act=sos-thanks]').click();
  await page.waitForTimeout(350);
  await page.evaluate(() => { const now = Date.now(); Date.now = () => now + SOS_TTL_MS; });
  await page.locator('#modal-root .choice').filter({ hasText: 'Apple' }).click();
  assert.deepEqual(await page.evaluate(() => delivery()), [0, 0, 2]);
  assert.equal(await page.locator('[data-act=sos-thanks]').count(), 0);
  await page.close();
}

async function code(browser, mode) {
  const page = await town(browser, 'en', mode);
  await page.evaluate(() => {
    Game.save.sos.online = false;
    Game.receiveAOK({ id: 12, sp: 25, lv: 5 });
    UI.chooseTop(0);
  });
  assert.equal(await page.evaluate(() => UI.top().opts.choices.length), 2);
  await page.evaluate(() => {
    UI.chooseTop(1);
    Game.setTab('mission');
  });
  await page.locator('[data-act=sos-resume]').click();
  assert.deepEqual(await page.evaluate(() => [Dungeon.run.floor, !!Game.save.deferredThanks, ...delivery()]), [2, false, 0, 0, 2]);
  if (mode) {
    await page.evaluate(() => {
      Online.loggedIn = () => true;
      Online.postSOS = async () => { calls.push('post'); };
      Game.endRun('faint');
    });
    assert.equal(await page.evaluate(() => choose(0)), false);
    await bareEnter(page);
    assert.equal(await page.evaluate(() => Game.save.sos), null);
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const noGift of [false, true]) for (const direct of [false, true]) await board(browser, noGift, direct);
    for (const lang of ['ko', 'en']) await fallback(browser, lang);
    await fallback(browser, 'en', false);
    await cancel(browser);
    await expired(browser);
    for (const mode of [true, false]) await code(browser, mode);
    console.log('Rescue waiting, continuation, deferred letters and narration passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
