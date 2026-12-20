// Offline checks for "Show save as text": the panel shows the save as checked text that survives
// re-renders and dialogs, the accessibility snapshot carries every line unchanged, and the decoded
// file loads back through the normal import.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { guest, titlePage } = require('./agent-guest');

const decoder = path.resolve(__dirname, 'agent_save_decode.py');
const button = 'button:has-text("Show save as text")';

async function roundTrip(browser, dir) {
  const title = await titlePage(browser, true, 'en');
  assert.equal(await title.locator(button).count(), 0, 'no button before a save exists');
  assert.equal(await title.evaluate(() => AgentMode.saveText()), null);
  assert.equal(await title.evaluate(() => AgentMode.act({ t: 'saveText' }).ok), false);
  await title.close();

  const page = await guest(browser, true, 'en');
  await page.evaluate(() => {
    Game.save.teamName = 'Team "AI  봇" \\ test';
    Game.save.money = 1973;
    Game.persist = () => { throw new Error('Export must not persist or schedule a cloud upload'); };
  });
  await page.locator(button).click();
  const box = page.locator('#agent-save-text');
  const ready = box.getByText('END PMDSAVE1', { exact: true });
  await ready.waitFor();
  assert.match(await page.locator('.agent-signal').innerText(), /No turn spent/);
  assert.match(await box.innerText(), /restarts saved floor 1/);
  const first = await box.innerText();
  assert.equal(await page.evaluate(() => state().turn), 0, 'no turn spent');

  // The box survives turns (the panel redraws) and an open dialog.
  await page.evaluate(() => act('wait'));
  await page.waitForFunction(() => state().idle && state().turn === 1);
  await page.locator('.agent-signal', { hasText: 'Turn 1 complete' }).waitFor();
  assert.equal(await box.innerText(), first, 'snapshot unchanged after a turn');
  await page.keyboard.press('i');
  await page.locator('#agent-panel.has-dialog').waitFor();
  assert.equal(await box.innerText(), first, 'snapshot unchanged with a dialog open');
  await page.evaluate(() => { Game.save.money = 1974; });
  await page.locator(button).click();   // also works while the bag is open
  await ready.waitFor();
  assert.deepEqual(await page.evaluate(() => [!!UI.top(), state().turn]), [true, 1]);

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
  const live = await page.evaluate(() => JSON.parse(JSON.stringify(Game.save)));
  assert.equal(file.save.teamName, 'Team "AI  봇" \\ test');
  assert.deepEqual(file.save.run, live.run, 'the suspended run is in the text');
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
  assert.deepEqual(await fresh.evaluate(() => [Game.save.money, Game.save.teamName, Game.save.run.floor]), [1974, 'Team "AI  봇" \\ test', live.run.floor]);
  assert.equal(await upload.count(), 0);
  await fresh.close();
  console.log(`Save text: ${n} lines, snapshot decode, corruption check and import round trip passed`);
}

async function town(browser, mode) {
  const page = await titlePage(browser, mode, 'ko');
  assert.equal(await page.locator('#title-import').count(), mode ? 1 : 0);
  await page.evaluate(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
  });
  const show = page.getByRole('button', { name: /세이브를 글로 보기/ });
  if (!mode) {
    assert.equal(await show.count(), 0);
    assert.equal(await page.evaluate(() => AgentMode.saveText()), null);
    assert.equal(await page.evaluate(() => AgentMode.act({ t: 'saveText' }).ok), false);
  } else {
    const result = await page.evaluate(() => AgentMode.saveText());
    assert.match(result.header, /^PMDSAVE1 deflate-raw /);
    assert.equal(await page.locator('#agent-save-text').count(), 0, 'API does not display a save');
    await show.click();
    const box = page.getByRole('region', { name: '세이브 글' });
    await box.getByText('세이브 글 준비 완료').waitFor();
    assert.match(await box.innerText(), /저장된 탐험 없음/);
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
    console.log('Korean town controls, failed export and standard view passed');
  } finally {
    await browser.close();
    for (const file of ['copied.txt', 'bad.txt', 'save.json']) fs.rmSync(path.join(dir, file), { force: true });
    fs.rmdirSync(dir);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
