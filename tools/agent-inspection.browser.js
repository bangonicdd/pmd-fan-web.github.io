// Offline tests for native inspection, named throw targets and long dialogs.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest, titlePage } = require('./agent-guest');

async function inspection(browser) {
  const page = await guest(browser, true, 'en');
  const panel = page.locator('#agent-actions');
  const click = name => panel.getByRole('button', { name, exact: true }).click();
  const run = fn => page.evaluate(fn);
  await run(() => {
    setup();
    const m = makeCreature(728, 8);
    Object.assign(m, { x: 11, y: 10, item: 'oran', held: 'muscleband', hp: 1, speed: 0 });
    Dungeon.floor.mons.push(m);
    AgentView.refresh();
  });
  const before = await run(() => state());
  assert.ok(before.actions.some(a => a.act.t === 'look'));
  assert.doesNotMatch(JSON.stringify(before.mons), /oran|muscleband|carrying|"held"|"item"/i);
  assert.doesNotMatch(await page.locator('#agent-nearby').innerText(), /Oran Berry|Muscle Band/);
  await click('Look');
  const body = await run(() => state().modal.body);
  assert.match(body, /Popplio.*Carrying.*Oran Berry.*Held.*Muscle Band/);
  assert.equal(await run(() => state().turn), before.turn);
  await click('Close');
  await page.keyboard.press('Tab');
  assert.ok(await run(() => document.activeElement !== document.body));
  assert.deepEqual(await run(() => [state().turn, state().auto, state().modal]), [before.turn, null, null]);
  assert.ok(await run(() => act('look').ok));
  await click('Pick a tile');
  const x = page.locator('#agent-inspect [name=x]');
  await x.fill('11');
  await page.keyboard.press('ArrowUp');
  assert.equal(await x.inputValue(), '12');
  await x.fill('11');
  await click('Inspect tile');
  assert.match(await run(() => state().modal.body), /Popplio.*Oran Berry/);
  await click('OK');
  assert.equal(await run(() => state().turn), before.turn);
  await run(() => act('wait'));
  await page.waitForFunction(() => state().idle);
  assert.ok(await run(() => act('look').ok));
  const after = await run(() => state().modal.body);
  assert.match(after, /Popplio.*Held.*Muscle Band/);
  assert.doesNotMatch(after, /Carrying|Oran Berry/);
  await click('Close');
  await run(() => {
    const d = Dungeon.floor, m = d.mons[0];
    d.visible[m.y * d.w + m.x] = 0;
    act('look');
  });
  assert.doesNotMatch(await run(() => state().modal.body), /Popplio|Muscle Band/);
  await click('Pick a tile');
  assert.equal(await run(() => act('inspect', { x: -1, y: 10 }).ok), false);
  assert.ok(await run(() => act('inspect', { x: 11, y: 10 }).ok));
  assert.doesNotMatch(await run(() => state().modal.body), /Popplio|Muscle Band/);
  await click('OK');
  await run(() => {
    Game.save.missions.accepted = [{ id: 'example', dungeon: 'forest', floor: 1, kind: 'rescue', client: 964, reward: 100 }];
    Game.missionAlert(Game.save.missions.accepted);
  });
  await click('Got it');
  await click('Missions');
  const mission = await run(() => state().modal.body);
  assert.match(mission, /Palafin.*Small Forest 1F.*This floor/);
  await click('Close');
  await page.keyboard.press('j');
  assert.equal(await run(() => state().modal.body), mission);
  assert.equal(await run(() => state().turn), before.turn + 1);
  await page.close();
  console.log('Look, tile inspection, berry consumption, Tab and Missions passed');
}

async function radar(browser, lang) {
  const page = await guest(browser, true, lang);
  const en = lang === 'en';
  const click = name => page.locator('#agent-actions').getByRole('button', { name, exact: true }).click();
  const nearby = page.locator('#agent-nearby');
  const before = await page.evaluate(() => {
    setup();
    const d = Dungeon.floor;
    Dungeon.run.bag = [{ id: 'radar', n: 1 }, { id: 'gravel', n: 2 }];
    d.visible.fill(0); d.explored.fill(0);
    d.visible[10 * d.w + 11] = d.explored[10 * d.w + 11] = 1;
    d.items.push({ x: 11, y: 10, money: 50 }, { x: 15, y: 13, id: 'oran', n: 1 },
      { x: 16, y: 10, money: 123 }, { x: 17, y: 10, id: 'quest', n: 1 });
    Object.assign(enemy(5, 0, true), { held: 'muscleband' });
    enemy(5, 2, true).npc = true;
    AgentView.refresh();
    return state();
  });
  assert.equal(before.radar, null);
  assert.deepEqual(before.items.map(i => i.money), [50]);
  assert.doesNotMatch(await nearby.innerText(), /\(15,10\)|\(15,13\)/);
  await click(en ? 'Use: Radar Orb' : '사용: 탐지구슬');
  await page.waitForFunction(() => state().idle);
  const after = await page.evaluate(() => state());
  assert.equal(after.turn, before.turn + 1);
  assert.deepEqual(after.radar, {
    enemies: [{ x: 15, y: 10 }],
    items: [{ x: 15, y: 13, kind: 'item' }, { x: 16, y: 10, kind: 'money' }, { x: 17, y: 10, kind: 'quest' }],
  });
  assert.deepEqual(after.mons, []);
  assert.deepEqual(after.items, before.items);
  assert.equal(await page.evaluate(() => Dungeon.floor.explored[10 * Dungeon.floor.w + 15]), 0);
  assert.ok(after.dirs.every(d => !d.throwHit) && after.moves.every(m => !m.targets.length));
  assert.equal(after.automation.decisions.explore.switching, false);
  const lines = await nearby.innerText();
  assert.match(lines, /₽50 \(11,10\)/);
  await click(en ? 'Look' : '조사');
  for (const text of [lines, await page.evaluate(() => state().modal.body)]) {
    assert.match(text, en ? /Radar Orb · Out of sight/ : /탐지구슬 · 시야 밖/);
    assert.match(text, /\(15,10\).*\(15,13\).*₽ \(16,10\).*(Requested item|의뢰품) \(17,10\)/s);
    assert.doesNotMatch(text, /Rattata|꼬렛|Oran Berry|오랭열매|Muscle Band|힘의머리띠|₽123/);
  }
  await click(en ? 'Close' : '닫기');
  const visible = await page.evaluate(() => {
    const d = Dungeon.floor;
    d.mons[0].x = 12;
    d.items[1].x = 12; d.items[1].y = 11;
    return state();
  });
  assert.equal(visible.turn, after.turn);
  assert.equal(visible.mons.length, 1);
  assert.equal(visible.items.length, 2);
  assert.deepEqual(visible.radar.enemies, []);
  assert.equal(visible.radar.items.length, 2);
  await page.close();
  console.log(lang, 'Radar Orb markers stay separate from visible enemies, items and targets');
}

async function targets(browser) {
  const page = await guest(browser, true, 'en');
  const cdp = await page.context().newCDPSession(page);
  const panel = page.locator('#agent-actions');
  const labels = await page.evaluate(() => {
    setup();
    Dungeon.run.bag = [{ id: 'stun', n: 1 }, { id: 'gravel', n: 2 }];
    const d = Dungeon.floor;
    const m = Object.assign(makeCreature(283, 3), { x: 7, y: 13 });
    d.mons.push(m);
    const throws = () => state().actions.filter(a => a.act.t === 'throw').map(a => a.label);
    d.tiles[11 * d.w + 9] = 0;
    const blocked = throws();
    d.tiles[11 * d.w + 9] = 1;
    m.x = 21; m.y = 10;
    const distant = throws();
    m.x = 7; m.y = 13;
    d.mons.push(Object.assign(makeCreature(84, 3), { x: 8, y: 10 }));
    AgentView.refresh();
    return { blocked, distant, clear: throws() };
  });
  for (const list of [labels.blocked, labels.distant]) {
    assert.equal(list.length, 2);
    for (const label of list) assert.match(label, /Facing \(east\).*no visible target/);
  }
  assert.equal(labels.clear.length, 4);
  assert.ok(labels.clear.some(n => /^Throw Stun Seed at Surskit E\d+ \(southwest\)$/.test(n)));
  assert.ok(labels.clear.some(n => /^Throw Gravelerock at Doduo E\d+ \(west\)$/.test(n)));
  for (const summary of await panel.locator('summary').all()) await summary.click();
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  for (const name of labels.clear) {
    const b = panel.getByRole('button', { name, exact: true });
    assert.equal(await b.innerText(), name);
    assert.equal(await b.getAttribute('aria-label'), name);
    assert.equal(nodes.filter(n => n.role.value === 'button' && n.name?.value === name).length, 1);
  }
  await panel.getByRole('button', { name: /^Throw Stun Seed at Surskit/ }).click();
  assert.deepEqual(await page.evaluate(() => [state().me.dir, state().bag.length, state().turn]), [7, 1, 1]);
  await page.close();
  console.log('Facing, obstacles, range and named throw buttons in DOM and Chrome accessibility tree passed');
}

async function throwFocus(browser) {
  const page = await guest(browser, true, 'en');
  await page.evaluate(() => {
    setup();
    Object.assign(Dungeon.run, { mode: 'rogue', hard: true,
      bag: [{ id: 'gravel', n: 1 }, { id: 'thorn', n: 4 }, { id: 'gravel', n: 3 }] });
    Object.assign(enemy(2, 0, true), { hp: 100, maxhp: 100, napping: false });
    AgentView.refresh();
  });
  const rocks = page.locator('details[data-throw-id=gravel]');
  await rocks.locator('summary').click();
  const target = rocks.locator('button[data-throw-target]');
  const id = await target.getAttribute('data-throw-target');
  await target.focus();
  for (const input of ['Space', 'Space', 'click', 'Enter']) {
    const turn = await page.evaluate(() => state().turn);
    if (input === 'click') await target.click();
    else if (input === 'Enter') await page.keyboard.down(input);
    else await page.keyboard.press(input);
    await page.waitForFunction(t => state().turn === t + 1 && state().idle, turn);
    assert.ok((await page.locator('.agent-signal').innerText()).endsWith('Accepted · Throw Gravelerock at Rattata E' + id));
    if (input !== 'Enter') {
      await page.waitForFunction(id => document.activeElement.dataset.throwTarget === id, id);
      assert.deepEqual(JSON.parse(await target.getAttribute('data-agent-act')), { t: 'throw', slot: 1, dir: 2 });
    }
  }
  await page.keyboard.down('Enter'); // An exhausted stack must not turn a repeat into an attack.
  await page.keyboard.up('Enter');
  assert.deepEqual(await page.evaluate(() => [state().turn, state().bag.length, document.activeElement.dataset.throwTarget || null]), [4, 1, null]);
  await page.close();
}

async function repeatedThrows(browser) {
  const page = await guest(browser, true, 'en');
  await page.evaluate(() => {
    setup();
    // Suppress recruitment and EXP prompts. Each target falls to one hit.
    Object.assign(Dungeon.run, { mode: 'rogue', hard: true,
      bag: [{ id: 'gravel', n: 1 }, { id: 'thorn', n: 4 }, { id: 'gravel', n: 2 }] });
    enemy(2, 0, true).hp = 1;
    Object.assign(enemy(0, 1, true), { hp: 1, napping: false });
    AgentView.refresh();
  });
  const rocks = page.locator('#agent-actions details[data-throw-id=gravel]');
  const summary = rocks.locator('summary');
  const button = name => rocks.getByRole('button', { name });
  assert.equal(await summary.innerText(), 'Throw: Gravelerock ×3 (2 slots)');
  await summary.click();
  assert.equal(await button(/at Rattata/).count(), 2);
  await button(/at Rattata E\d+ \(east\)/).click();
  await rocks.locator('summary').filter({ hasText: '×2 (1 slot)' }).waitFor();
  assert.equal(await rocks.getAttribute('open'), '');
  assert.equal(await rocks.locator('button').count(), 1);
  const south = button(/at Rattata E\d+ \(south\)/);
  assert.equal(await south.evaluate(b => b === document.activeElement), false);
  assert.deepEqual(JSON.parse(await south.getAttribute('data-agent-act')), { t: 'throw', slot: 1, dir: 0 });
  // No second throw during redraws or the next native input window.
  await page.waitForTimeout(350);
  assert.deepEqual(await page.evaluate(() => [state().turn, state().me.dir, state().bag[1].n]), [1, 2, 2]);
  await south.click();
  const facing = button(/×1 \(1 slot\).*Facing \(south\).*no visible target/);
  await facing.waitFor();
  assert.equal(await facing.evaluate(b => b === document.activeElement), false);
  assert.equal(await rocks.locator('button').count(), 1);
  await facing.click();
  await page.waitForFunction(() => state().idle && document.querySelector('#agent-actions details[data-throw-id=thorn]') &&
    !document.querySelector('#agent-actions details[data-throw-id=gravel]'));
  assert.equal(await rocks.count(), 0);
  assert.deepEqual(await page.evaluate(() => [state().turn, state().bag.map(i => i.id)]), [3, ['thorn']]);
  await page.evaluate(() => { Dungeon.addToBag('gravel', 2); AgentView.refresh(); });
  assert.equal(await rocks.getAttribute('open'), null);
  await page.close();
  console.log('Repeated throws update stacks, slots and targets, then retire the exhausted picker');
}

async function dialogs(browser, lang) {
  const page = await titlePage(browser, true, lang);
  const panel = page.locator('#agent-actions');
  const expand = panel.getByRole('button', { name: lang === 'en' ? 'Show full text' : '전체 보기' });
  for (const n of [5000, 5001, 5300]) {
    const body = await page.evaluate(n => {
      const text = 'A'.repeat(4999) + '🫐' + 'B'.repeat(n - 5000);
      window.picked = 0;
      UI.open({ title: 'Mission', html: '<p>' + text + '</p>', choices: [{ label: 'Finish', fn: () => picked++ }] });
      AgentView.refresh();
      return text;
    }, n);
    assert.equal(await page.evaluate(() => AgentMode.state().modal.body), body);
    assert.equal(await panel.locator('pre').innerText(), Array.from(body).slice(0, 5000).join(''));
    assert.equal(await expand.count(), n > 5000 ? 1 : 0);
    if (n > 5000) {
      assert.ok(!await page.evaluate(body => AgentMode.text().includes(body), body));
      await expand.click();
      assert.ok(await page.evaluate(body => AgentMode.text().includes(body), body));
      assert.equal(await page.evaluate(() => picked), 0);
    }
    assert.equal(await page.evaluate(() => AgentMode.events().at(-1).text.length), 300);
    await panel.getByRole('button', { name: 'Finish', exact: true }).click();
    assert.equal(await page.evaluate(() => picked), 1);
  }
  await page.close();
  console.log(lang, 'dialog preview limits, expansion, choices and event limit passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await inspection(browser);
    await targets(browser);
    await throwFocus(browser);
    await repeatedThrows(browser);
    for (const lang of ['en', 'ko']) {
      await radar(browser, lang);
      await dialogs(browser, lang);
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
