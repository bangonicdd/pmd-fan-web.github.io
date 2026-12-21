// F100. Exercise native award timing with disposable offline wallets and records.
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

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await promotion(browser);
    await record(browser);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
