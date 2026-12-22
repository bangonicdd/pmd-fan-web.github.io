// Exercise the native Missions field in isolated offline saves.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { titlePage, enterTown } = require('./agent-guest');

async function test(browser, lang, mode = true) {
  const page = await titlePage(browser, mode, lang);
  const en = lang === 'en', voucher = 'CLAUDE-REVIVER-1';
  const missions = async () => {
    await enterTown(page);
    await page.locator(mode ? '#agent-town-mission' : '#town-tabs [data-tab="mission"]').click();
  };
  const submit = async code => {
    await page.locator('#code-input').fill(code);
    await page.locator('[data-act="code-enter"]').click();
    await page.waitForFunction(() => UI.isOpen());
  };
  const check = async (code, expected) => {
    await submit(code);
    const dialog = page.locator(mode ? '#agent-actions' : '#modal-root .modal');
    await dialog.filter({ hasText: expected }).waitFor();
    if (mode) await dialog.getByRole('button', { name: en ? 'OK' : '확인', exact: true }).click();
    else {
      await page.waitForFunction(() => performance.now() - UI.top().t0 > 300);
      await dialog.locator('.choice').click();
    }
  };
  const inventory = () => page.evaluate(() => {
    const read = s => [s.storage, s.money, s.bag, s.giftsGot];
    return [read(Game.save), read(JSON.parse(localStorage.getItem(SAVE_KEY)))];
  });
  await missions();
  await page.evaluate(() => {
    Object.assign(Game.save, { storageMax: 1, storage: { reviver: 1 }, autoSell: ['reviver'] });
    Game.persist();
  });
  const before = await inventory();
  assert.deepEqual(before[0], before[1]);
  await check(voucher + '2', en ? /Code error/ : /코드 오류/);
  await check(voucher, en ? /Free one slot in Storage/ : /창고에 한 칸/);
  assert.deepEqual(await inventory(), before);
  await page.evaluate(() => {
    Game.save.storageMax = 2;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === SAVE_KEY) throw new DOMException('Test quota', 'QuotaExceededError');
      return set.call(this, key, value);
    };
    window.restoreWrites = () => { Storage.prototype.setItem = set; };
  });
  await check(voucher, en ? /Could not save.*try/ : /저장하지 못했습니다.*다시/);
  assert.deepEqual(await inventory(), before);
  await page.evaluate(() => restoreWrites());
  await check(voucher, en ? /1 Reviver Seed to Storage/ : /부활씨 1개를 창고에/);
  const after = await inventory();
  assert.deepEqual(after[0], after[1]);
  assert.deepEqual(after[0][0], { reviver: 2 });
  assert.deepEqual(after[0].slice(1, 3), before[0].slice(1, 3));
  assert.equal(after[0][3].length, before[0][3].length + 1);
  const used = en ? /already been redeemed/ : /이미 사용한 교환권/;
  await check('claude reviver 1', used);
  assert.deepEqual(await inventory(), after);
  await page.reload();
  await missions();
  await check(voucher, used);
  assert.deepEqual(await inventory(), after);
  if (mode) {
    const events = await page.evaluate(() => AgentMode.events());
    assert.equal(events.filter(e => e.reward === 'voucher').length, 1);
    assert.ok(!JSON.stringify(events).includes(voucher));
  }

  // Enter ordinary locally encoded rescue codes through the same field.
  const [sos, aok] = await page.evaluate(() => {
    Game.save.sos = { id: 42, created: Date.now(), sp: 25, lv: 5, dungeon: 'forest', floor: 2,
      snap: { bag: [], money: 0, done: [] } };
    Game.renderTown();
    return [Codes.encode('sos', { id: 41, dg: DUNGEONS.findIndex(d => d.id === 'forest'), fl: 1, sp: 7, lv: 5 }),
      Codes.encode('aok', { id: 42, sp: 4, lv: 6 })];
  });
  await submit(sos);
  assert.equal(await page.evaluate(() => UI.chooseTop(0)), true);
  await page.waitForFunction(() => Game.save.missions.accepted.some(m => m.kind === 'sos' && m.sosId === 41));
  await submit(aok);
  assert.deepEqual(await page.evaluate(() => [Game.save.sos.revived.sp, Game.save.sos.thx]), [4, 'code']);
  assert.deepEqual(await inventory(), after);
  await page.close();
  console.log(lang, mode ? 'text' : 'standard', 'voucher retry, single grant after reload, SOS and A-OK passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const lang of ['en', 'ko']) await test(browser, lang);
    await test(browser, 'en', false);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
