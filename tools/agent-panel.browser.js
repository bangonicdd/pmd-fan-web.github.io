// Offline checks for the keyboard reference, compact history and input timing.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest, titlePage } = require('./agent-guest');

async function shortcuts(browser) {
  const title = await titlePage(browser, true, 'en');
  const keys = '.agent-shortcuts';
  assert.doesNotMatch(await title.locator(keys).textContent(), /attack|Auto/);
  await title.close();
  const page = await guest(browser, true, 'en');
  const panel = page.locator(keys);
  await panel.locator('summary').click();
  const all = await panel.innerText();
  assert.match(all, /Enter = basic attack in the facing direction/);
  assert.match(all, /F = One turn of auto battle/);
  assert.doesNotMatch(all, /Tab.*auto battle/);
  assert.match(all, /Escape = Menu/);
  assert.match(all, /Shift \+ move key = move details/);
  await page.evaluate(() => { document.activeElement.blur(); setup(); });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => state().idle && state().turn === 1);
  assert.match(await page.evaluate(() => state().lastBundle.label), /Attack east/);
  assert.match(await page.evaluate(() => state().lastBundle.lines.join(' ')), /used Basic attack!/);
  await page.evaluate(() => { Game.save.settings.keys = { attack: 'KeyB', wait: 'Enter' }; });
  await panel.filter({ hasText: 'Enter = Wait' }).waitFor();
  assert.match(await panel.innerText(), /B = basic attack/);
  assert.doesNotMatch(await panel.innerText(), /Enter = basic|B = Bag/);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => state().idle && state().turn === 2);
  assert.match(await page.evaluate(() => state().lastBundle.label), /^Wait/);
  await page.keyboard.press('k');
  await panel.filter({ hasText: 'Esc = close dialog' }).waitFor();
  assert.doesNotMatch(await panel.innerText(), /basic attack/);
  assert.doesNotMatch(await panel.innerText(), /K = close the window/);
  await page.keyboard.press('Escape');
  await panel.filter({ hasText: 'Enter = Wait' }).waitFor();
  await page.keyboard.press('i');
  await panel.filter({ hasText: 'I = close the window' }).waitFor();
  await page.keyboard.press('i');
  await panel.filter({ hasText: 'Enter = Wait' }).waitFor();
  await page.keyboard.press('n');
  await panel.filter({ hasText: 'close the large map' }).waitFor();
  await page.keyboard.press('n');
  await panel.filter({ hasText: 'Enter = Wait' }).waitFor();
  await page.evaluate(() => { setup(12); act('rest'); });
  assert.match(await panel.textContent(), /stop automatic play/);
  await page.keyboard.press('x');
  await page.waitForFunction(() => state().idle);
  await page.close();
  const ko = await guest(browser, true, 'ko');
  await ko.locator(keys).filter({ hasText: 'Enter = 바라보는 방향으로 기본 공격' }).waitFor();
  await ko.close();
  console.log('Title, dungeon, custom bindings, dialog, map, automatic play and Korean shortcuts passed');
}

async function history(browser) {
  const page = await guest(browser, true, 'en');
  const run = fn => page.evaluate(fn);
  const log = page.locator('#agent-log'), events = page.locator('#agent-events');
  await run(() => { setup(); act('wait', { why: 'first marker' }); UI.toast('Mission accepted'); });
  await events.filter({ hasText: 'Mission accepted' }).waitFor();
  assert.match(await log.innerText(), /first marker/);
  await run(() => { UI.open({ title: 'Rescue report', choices: [{ label: 'OK' }] }); });
  await events.filter({ hasText: 'Rescue report' }).waitFor();
  assert.match(await events.innerText(), /\[Dialog\] Rescue report/);
  await run(() => act('choose', { i: 0 }));
  assert.doesNotMatch(await events.innerText(), /Mission accepted|Rescue report/);
  const start = await run(() => { setup(24); const t = state().turn; act('rest'); return t; });
  await page.waitForFunction(() => state().idle && state().lastAuto);
  const count = await run(() => state().lastAuto.turns);
  assert.ok(count > 1);
  await log.filter({ hasText: '[Turn ' + (start + count) + ']' }).waitFor();
  const compact = await log.innerText();
  assert.doesNotMatch(compact, /first marker/);
  for (let i = 1; i <= count; i++) assert.ok(compact.includes('[Turn ' + (start + i) + ']'));
  await page.keyboard.press('x');
  await log.filter({ hasText: '[Turn ' + (start + count + 1) + ']' }).waitFor();
  assert.ok(!(await log.innerText()).includes('[Turn ' + (start + 1) + ']'));
  assert.doesNotMatch(await run(() => AgentMode.text()), /first marker|Mission accepted|Rescue report/);
  await events.locator('summary').click();
  await events.filter({ hasText: 'Mission accepted' }).waitFor();
  assert.match(await events.innerText(), /Rescue report/);
  await events.locator('summary').click();
  await run(() => { setup(); Dungeon.floor.stairs.x = 11; act('move', { dir: 2 }); });
  await page.waitForFunction(() => state().modal?.title === 'Stairs');
  await run(() => act('choose', { i: 0 }));
  await log.filter({ hasText: 'New map' }).waitFor();
  assert.match(await log.innerText(), /──── 2F/);
  assert.doesNotMatch(await log.innerText(), /──── 1F/);
  await log.locator('summary').click();
  await log.filter({ hasText: 'first marker' }).waitFor();
  assert.match(await log.innerText(), /──── 1F[\s\S]*──── 2F[\s\S]*▼ Since last input/);
  await page.close();
  console.log('New events, multi-turn and keyboard boundaries, floor dividers and expanded histories passed');
}

async function manualHistory(browser) {
  const page = await guest(browser, true, 'en');
  const full = page.locator('#agent-full-log');
  const signal = page.locator('.agent-signal');
  const retained = () => full.locator('pre').filter({ hasText: 'first marker' }).waitFor();
  await page.evaluate(() => { setup(); act('wait', { why: 'first marker' }); });
  await signal.filter({ hasText: 'Turn 1 complete' }).waitFor();
  await full.locator('summary').click();
  await retained();
  await page.keyboard.press('b');
  await signal.filter({ hasText: 'Waiting for a dialog choice' }).waitFor();
  await retained();
  await page.keyboard.press('Escape');
  await signal.filter({ hasText: 'Turn 1 complete' }).waitFor();
  assert.equal(await page.evaluate(() => act('move', { dir: 8 }).ok), false);
  await retained();
  assert.equal(await page.evaluate(() => act('face', { dir: 4 }).ok), true);
  await retained();
  assert.equal(await page.evaluate(() => state().turn), 1);

  await page.keyboard.press('d');
  await signal.filter({ hasText: 'Turn 2 complete' }).waitFor();
  assert.equal(await full.evaluate(box => box.open), false);
  assert.equal(await full.locator('pre').count(), 0);
  await full.locator('summary').click();
  await retained();
  assert.match(await full.innerText(), /\[Turn 2\].*Move east/);
  await page.getByRole('button', { name: 'Wait one turn', exact: true }).click();
  await signal.filter({ hasText: 'Turn 3 complete' }).waitFor();
  assert.equal(await full.evaluate(box => box.open), false);
  assert.doesNotMatch(await page.evaluate(() => AgentMode.text()), /first marker/);
  await full.locator('summary').click();
  await retained();
  assert.match(await full.innerText(), /\[Turn 2\].*Move east[\s\S]*\[Turn 3\].*Wait/);
  // Fight resolves immediately without leaving an automatic sequence active.
  assert.equal(await page.evaluate(() => {
    setup();
    Object.assign(enemy(1, 0), { hp: 100, maxhp: 100, skipTurn: 1 });
    return act('fight').ok;
  }), true);
  await signal.filter({ hasText: 'Turn 4 complete' }).waitFor();
  await retained();
  assert.equal(await full.evaluate(box => box.open), true);
  await page.close();
  console.log('Full run log stayed open across free actions and collapsed after a keyboard step and panel Wait');
}

async function readyHp(browser) {
  const page = await guest(browser, true, 'en');
  const signal = page.locator('.agent-signal');
  await page.evaluate(() => {
    setup(11, 39);
    // Fix only the amount of the next hit. The keyboard, damage and turn
    // completion paths all run through the game.
    const d = Dungeon.floor, hit = calcHit;
    d.delayed.push({ user: enemy(3, 0, true), targets: [d.player], at: d.turn + 1, move: DATA.moves[33] });
    calcHit = () => { calcHit = hit; return { hit: true, dmg: 10, eff: 1 }; };
    AgentView.refresh();
  });
  assert.match(await signal.innerText(), /HP 11\/39/);
  await page.keyboard.press('x');
  await signal.filter({ hasText: 'Turn 1 complete' }).waitFor();
  assert.equal(await page.evaluate(() => state().me.hp), 1);
  assert.match(await signal.ariaSnapshot(), /Turn 1 complete, waiting for input · HP 1\/39/);
  await page.close();
  console.log('The first ready signal after keyboard damage includes HP 1/39');
}

async function timing(browser) {
  // Isolate the turn-completion notification. The old periodic refresh
  // would otherwise let this test pass even if the notification were lost.
  const page = await guest(browser, true, 'en', () => {
    const interval = window.setInterval;
    window.setInterval = (fn, ms, ...args) => ms === 120 ? 0 : interval(fn, ms, ...args);
  });
  const run = fn => page.evaluate(fn);
  await run(() => AgentView.refresh());
  const signal = page.locator('.agent-signal');
  const wait = page.getByRole('button', { name: 'Wait one turn', exact: true });
  await wait.click();
  await signal.filter({ hasText: 'Turn 1 complete' }).waitFor();
  assert.ok(await wait.isEnabled());
  const result = await run(() => {
    setup();
    const d = Dungeon.floor, user = enemy(3, 0, true);
    d.delayed.push({ user, targets: [d.player], at: d.turn + 1, move: { ...DATA.moves[147], a: 0 } });
    const first = act('wait', { why: 'delayed effect' });
    const second = act('wait', { why: 'must be rejected' });
    return [first.ok, second.ok, state().turn, state().idle, d.player.status, document.querySelector('.agent-signal').innerText];
  });
  assert.deepEqual(result.slice(0, 5), [true, false, 2, false, 'slp']);
  assert.match(result[5], /Processing/);
  await signal.filter({ hasText: 'Turn 2 complete' }).waitFor();
  assert.ok(await wait.isEnabled());
  assert.match(await page.locator('#agent-bundle').innerText(), /sleep|asleep/i);
  assert.match(await page.locator('#agent-log').innerText(), /delayed effect/);
  assert.doesNotMatch(await page.locator('#agent-log').innerText(), /must be rejected/);
  assert.equal(await run(() => state().turn), 2);
  const attack = await run(() => {
    setup(100, 100);
    enemy(1, 0).moves = [];
    const random = Math.random;
    Math.random = () => 0.4;
    try {
      act('wait');
      return state().lastBundle.lines.join(' ');
    } finally { Math.random = random; }
  });
  assert.match(attack, /Rattata used Basic attack!.*Rattata · Basic attack/);
  assert.doesNotMatch(attack, /공격/);
  await page.close();
  console.log('Immediate turn, delayed sleep, premature refusal and automatic recovery of controls passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try { await shortcuts(browser); await history(browser); await manualHistory(browser); await readyHp(browser); await timing(browser); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
