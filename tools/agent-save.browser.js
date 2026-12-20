// Offline checks for Town > Info, the accessibility snapshot and native file import.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { guest, titlePage } = require('./agent-guest');

const decoder = path.resolve(__dirname, 'agent_save_decode.py');
const button = '[data-act="save-export"] + [data-act="save-text"]';

async function unavailable(page) {
  assert.equal(await page.getByRole('button', { name: /Show save as text|세이브를 글로 보기/ }).count(), 0);
  assert.equal(await page.evaluate(() => AgentMode.saveText()), null);
  assert.equal(await page.evaluate(() => AgentMode.act({ t: 'saveText' }).ok), false);
  assert.doesNotMatch(await page.evaluate(() => AgentMode.text()), /PMDSAVE1/);
}

async function startTown(page) {
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    Game.save.giftsGot = GLOBAL_GIFTS.map(g => g.id);
    Game.save.settings.padModeAsked = true;
  });
  await unavailable(page);
}

async function roundTrip(browser, dir) {
  const page = await titlePage(browser, true, 'en');
  await unavailable(page);
  await startTown(page);
  await page.locator('#agent-town-info').click();
  assert.equal(await page.locator(button).innerText(), 'Show save as text');
  await page.evaluate(() => {
    Game.save.teamName = 'Team "AI  봇" \\ test';
    Game.save.money = 1973;
    Game.persist = () => { throw new Error('Export must not persist or schedule a cloud upload'); };
  });
  await page.locator(button).click();
  const box = page.locator('#agent-save-text');
  const ready = box.getByText('END PMDSAVE1', { exact: true });
  await ready.waitFor();
  assert.match(await box.innerText(), /No suspended run/);
  const first = await box.innerText();
  await page.evaluate(() => { Game.save.money = 1974; Game.renderTown(); AgentView.refresh(); });
  assert.equal(await box.innerText(), first, 'snapshot unchanged on the same tab');
  await page.locator('#town-tabs [data-tab="bag"]').click();
  assert.equal(await box.count(), 0, 'leaving Info immediately closes the snapshot');
  await unavailable(page);
  await page.locator('#town-tabs [data-tab="info"]').click();
  assert.equal(await box.count(), 0, 'returning does not reopen the previous export');
  assert.equal(await page.evaluate(() => AgentMode.act({ t: 'saveText' }).ok), true);
  await ready.waitFor();

  // Read it the way an agent does: from the accessibility snapshot, then decode outside the browser.
  const snap = await box.ariaSnapshot();
  const n = +snap.match(/lines=(\d+)/)[1];
  for (const line of await box.locator('li').allInnerTexts()) assert.ok(snap.includes(line), 'snapshot has every line unchanged');
  assert.equal(await box.locator('li').count(), n);
  fs.writeFileSync(path.join(dir, 'copied.txt'), snap);
  const out = path.join(dir, 'save.json');
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const said = execFileSync(python, ['-I', decoder, path.join(dir, 'copied.txt'), out], { encoding: 'utf8' });
  assert.match(said, /^OK: /);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.game, 'pmd-web');
  assert.equal(file.save.teamName, 'Team "AI  봇" \\ test');
  assert.deepEqual(file.save.roster, await page.evaluate(() => Game.save.roster));
  assert.equal(file.save.money, 1974);

  // A changed character is caught and named.
  fs.writeFileSync(path.join(dir, 'bad.txt'), snap.replace(/(\d+\/\d+ [0-9a-f]{8} )(.)/, (m, a, c) => a + (c === 'A' ? 'B' : 'A')));
  assert.throws(() => execFileSync(python, ['-I', decoder, path.join(dir, 'bad.txt'), out], { stdio: 'pipe' }), /Re-read lines: bad \[1\]/);

  await box.locator('button', { hasText: 'Close save text' }).click();
  assert.equal(await box.count(), 0, 'closed');
  assert.doesNotMatch(await page.evaluate(() => AgentMode.text()), /PMDSAVE1/);
  await page.close();

  // The decoded file loads back through the game's own import.
  const fresh = await titlePage(browser, true, 'en');
  const upload = fresh.locator('#title-import');
  const choice = name => fresh.locator('#agent-actions').getByRole('button', { name, exact: true });
  const [chooser] = await Promise.all([
    fresh.waitForEvent('filechooser'),
    fresh.getByText('Load save file').click(),
  ]);
  await chooser.setFiles(out);
  await choice('Cancel').click();
  assert.equal(await fresh.evaluate(() => Game.save), null);
  await upload.setInputFiles(out);
  await Promise.all([fresh.waitForEvent('load'), choice('Load').click()]);
  await fresh.waitForFunction(() => Game.save?.money === 1974);
  assert.match(await fresh.evaluate(() => AgentMode.state().imported), /Save loaded/);
  assert.deepEqual(await fresh.evaluate(() => [Game.save.money, Game.save.teamName]), [1974, 'Team "AI  봇" \\ test']);
  await unavailable(fresh); // Title with an existing save
  assert.equal(await upload.count(), 0);
  await fresh.close();
  console.log(`Save text: ${n} lines, snapshot decode, corruption check and import round trip passed`);
}

async function town(browser, mode) {
  const page = await titlePage(browser, mode, 'ko');
  assert.equal(await page.locator('#title-import').count(), mode ? 1 : 0);
  await startTown(page);
  await page.locator('#town-tabs [data-tab="info"]').click();
  await page.locator('[data-act="save-export"]').waitFor();
  const show = page.locator(button);
  if (!mode) {
    await unavailable(page);
  } else {
    assert.equal(await show.innerText(), '세이브를 글로 보기');
    const result = await page.evaluate(() => AgentMode.saveText());
    assert.match(result.header, /^PMDSAVE1 deflate-raw /);
    assert.equal(await page.locator('#agent-save-text').count(), 0, 'API does not display a save');
    await show.click();
    const box = page.getByRole('region', { name: '세이브 글' });
    await box.getByText('세이브 글 준비 완료').waitFor();
    assert.match(await box.innerText(), /저장된 탐험 없음/);
    await page.locator('#agent-town-bag').click();
    await unavailable(page);
    await page.locator('#agent-town-info').click();
    await show.click();
    await box.getByText('세이브 글 준비 완료').waitFor();
    await page.evaluate(() => { crypto.subtle.digest = async () => { throw new Error('mock failure'); }; });
    await show.click();
    await box.getByText(/세이브 글을 만들지 못했다/).waitFor();
    assert.doesNotMatch(await box.innerText(), /PMDSAVE1/, 'failed request clears stale data');
    await box.getByRole('button', { name: '세이브 글 닫기' }).click();
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-save-'));
  try {
    await roundTrip(browser, dir);
    await town(browser, true);
    await town(browser, false);
    const dungeon = await guest(browser, true, 'en');
    await unavailable(dungeon);
    await dungeon.keyboard.press('i');
    await dungeon.locator('#agent-panel.has-dialog').waitFor();
    await unavailable(dungeon);
    await dungeon.close();
    console.log('Town Info only, Korean controls, failed export, standard view and dungeon checks passed');
  } finally {
    await browser.close();
    for (const file of ['copied.txt', 'bad.txt', 'save.json']) fs.rmSync(path.join(dir, file), { force: true });
    fs.rmdirSync(dir);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
