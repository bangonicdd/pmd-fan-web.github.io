// Exercise native award timing and the Meteor Crater gift with disposable offline guests.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest, titlePage, enterTown } = require('./agent-guest');

async function history(page, source, expected) {
  const entries = await page.evaluate(source => AgentMode.events().filter(e => e.text.includes(source)), source);
  assert.equal(entries.length, 1);
  assert.match(entries[0].text, expected);
  await page.locator('#agent-all-events summary').click();
  const row = page.locator('#agent-all-events li').filter({ hasText: source });
  assert.match(await row.innerText(), expected);
  assert.equal(await page.evaluate(() => Game.save.money), 1321);
}

async function promotion(browser) {
  const page = await titlePage(browser, true, 'en');
  await enterTown(page);
  await page.evaluate(() => {
    Object.assign(Game.save, { rank: { pts: 25, seen: 0 }, money: 321, storage: {} });
    Game.renderTown();
  });
  const actions = page.locator('#agent-actions');
  const skip = actions.getByRole('button', { name: /Skip/ });
  await skip.waitFor();
  // The first ceremony line follows the credit. The gift dialog comes later.
  assert.deepEqual(await page.evaluate(() => [Game.save.money, Game.save.storage, AgentMode.events().filter(e => e.reward === 'promotion').length]),
    [1321, { reviver: 2, elixir: 1 }, 1]);
  await skip.click();
  await actions.getByRole('button', { name: 'Get the promotion gift' }).click();
  assert.match(await page.locator('#modal-root .modal').innerText(), /Promotion gift[\s\S]*Reviver Seed ×2.*Max Elixir.*₽1000/);
  await actions.getByRole('button', { name: 'OK', exact: true }).click();
  assert.equal(await page.evaluate(() => UI.isOpen()), false);
  await history(page, 'Promotion gift', /Promotion gift · Bronze · ₽1000.*Reviver Seed ×2.*Max Elixir/);
  await page.close();
  console.log('Bronze gift credited once and retained after the native ceremony and dialog passed');
}

async function record(browser) {
  const page = await guest(browser, true, 'en');
  await page.evaluate(() => {
    Dungeon.enter({ ...Dungeon.run, dungeon: 'beach', floor: 3, money: 17 });
    setup();
    // A shiny on either generated floor can also earn ₽1000 at the next record check.
    Game.save.shinySeen = {};
    Game.save.money = 321;
    Game.save.stats.kills = 99;
    Game.save.ach.kill1 = 1;
    Dungeon.floor.mons.push(Object.assign(makeCreature(963, 3), { x: 11, y: 10, hp: 1 }));
  });
  await page.waitForFunction(() => Dungeon.agent.idle());
  assert.deepEqual(await page.evaluate(() => {
    // Hit Finizen without rolling a recruitment prompt.
    const random = Math.random;
    Math.random = () => 0.5;
    try { return [act('attack', { dir: 2 }).ok, Game.save.stats.kills, Game.save.money, state().runMoney]; }
    finally { Math.random = random; }
  }), [true, 100, 321, 17]);
  const toast = page.locator('.toast').filter({ hasText: 'Battle-Hardened' });
  const notice = /Record complete: Battle-Hardened — ₽1000/;
  assert.match(await toast.innerText(), notice);
  await toast.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => [Progress.check().length, state().money, state().runMoney]), [0, 1321, 17]);
  assert.match(await page.locator('#agent-status').innerText(), /₽1321 \(this run \+17\)/);
  await history(page, 'Battle-Hardened', notice);
  await page.close();
  console.log('Delayed Battle-Hardened credit and native toast passed with unchanged run money');
}

async function megaGift(browser, lang) {
  const page = await titlePage(browser, true, lang);
  await enterTown(page);
  const en = lang === 'en';
  const offer = page.locator('#agent-town-megaGift');
  const actions = page.locator('#agent-actions');
  const button = name => actions.getByRole('button', { name, exact: true });
  const later = button(en ? /^Choose later/ : /^나중에 고르기/);
  const grant = () => page.evaluate(() => [
    Game.save.megaGift || null,
    MEGA_STONES.filter(id => Game.save.storage[id]).map(id => [id, Game.save.storage[id]]),
    AgentMode.events().filter(e => e.reward === 'megaGift').map(e => e.text),
  ]);
  assert.deepEqual(await page.evaluate(() => {
    const s = Game.save, open = () => AgentMode.act({ t: 'town', tab: 'megaGift' }).ok;
    s.story = { seen: { p2ch1: true } };
    const noClear = open();
    s.cleared.meteor = 1;
    delete s.story.seen.p2ch1;
    const noStory = open();
    s.story.seen.p2ch1 = true;
    Game.persist();
    // Open immediately, before the scheduled native reminder.
    AgentView.refresh();
    const label = document.getElementById('agent-town-megaGift').textContent;
    return [noClear, noStory, label, open(), open()];
  }), [false, false, en ? 'Mega Stone choice' : '메가스톤 선택권', true, false]);
  await later.click();
  await page.waitForTimeout(1700); // Choose later also cancels the 1600 ms reminder for this visit.
  assert.ok(await offer.isEnabled());
  assert.deepEqual(await grant(), [null, [], []]);

  await page.reload();
  await enterTown(page);
  await later.click(); // Automatic offer on the next visit.
  await offer.click();
  const { id, name, count, modal } = await page.evaluate(() => {
    const stones = UI.top().box.querySelectorAll('[data-mg]');
    const id = stones[stones.length - 1].dataset.mg;
    return { id, name: ITEMS[id].n, count: stones.length, modal: AgentMode.state().modal };
  });
  assert.equal(modal.buttons.length, count);
  assert.equal(modal.moreButtons, 0);
  const last = modal.buttons.at(-1);
  assert.ok(last.k >= 80 && last.label.startsWith(name + ' · '));
  await button(last.label).click();
  await button(en ? 'Choose again' : '다시 고른다').click();
  assert.deepEqual(await grant(), [null, [], []]);
  await button(last.label).click();
  await button(en ? 'Take this' : '이걸로 한다').click();
  const ok = button(en ? 'OK' : '확인');
  await ok.waitFor();
  const notice = await actions.innerText();
  assert.ok(notice.includes(name) && notice.includes(en ? 'to storage' : '창고로'));
  await ok.click();
  const receipt = en ? `Meteor's gift · ${name} ×1 → Storage` : `운석의 선물 · ${name} ×1 → 창고`;
  const claimed = async () => {
    assert.equal(await offer.count(), 0);
    assert.equal(await page.evaluate(() => AgentMode.act({ t: 'town', tab: 'megaGift' }).ok), false);
    assert.deepEqual(await grant(), [id, [[id, 1]], [receipt]]);
  };
  await claimed();
  await page.reload();
  await enterTown(page);
  await claimed();
  await page.close();
  console.log(lang, count, 'Mega Stone choices, deferral, confirmation and single Storage delivery after reload passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await promotion(browser);
    await record(browser);
    for (const lang of ['ko', 'en']) await megaGift(browser, lang);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
