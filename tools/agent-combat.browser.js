// Offline combat wording and visibility checks with disposable guests.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function test(browser, lang) {
  const page = await guest(browser, true, lang);
  const en = lang === 'en';
  const run = fn => page.evaluate(fn);
  const button = name => page.getByRole('button', { name });
  const nearby = page.locator('#agent-nearby pre');
  const wait = button(en ? /^Wait one turn$/ : /^대기 \(한 턴\)$/);
  await run(() => {
    window.layout = () => {
      setup();
      const d = Dungeon.floor;
      d.player.moves = [22, 98, 364, 145].map(id => ({ id, pp: 10, max: 10 }));
      Dungeon.run.bag = [{ id: 'gravel', n: 5 }];
      window.cell = (dx, dy) => (10 + dy) * d.w + 10 + dx;
      return d;
    };
    layout();
  });
  const empty = button(en ? /^Vine Whip · No visible target · Use east · Normally costs 1 PP/ : /^덩굴채찍 · 보이는 대상 없음 · 동쪽으로 사용 · 보통 PP 1 소모/);
  await empty.waitFor();
  assert.doesNotMatch(await empty.innerText(), /in reach/);
  assert.ok(await empty.isEnabled());
  const usual = await wait.getAttribute('title');
  if (en) {
    await empty.click();
    await page.waitForFunction(() => state().idle && state().turn === 1);
    assert.match(await run(() => state().lastBundle.lines.join(' ')), /hit no one/);
    assert.equal(await run(() => state().moves[0].pp), 9);
    await run(() => {
      layout();
      enemy(1, 0);
      const accuracy = DATA.moves[22].a, random = Math.random;
      DATA.moves[22].a = 1;
      Math.random = () => 0.95;
      try { act('skill', { slot: 0, dir: 2 }); }
      finally { DATA.moves[22].a = accuracy; Math.random = random; }
    });
    await page.waitForFunction(() => state().idle && state().turn === 2);
    assert.match(await run(() => state().lastBundle.lines.join(' ')), /Rattata avoided the attack/);
  }
  for (const walls of [1, 2]) {
    const targets = await page.evaluate(n => {
      const d = layout();
      d.player.dir = 1;
      enemy(1, 1);
      d.tiles[cell(1, 0)] = 0;
      if (n === 2) d.tiles[cell(0, 1)] = 0;
      return state().moves.slice(1, 3).map(m => m.targets.length);
    }, walls);
    assert.deepEqual(targets, [1, 1]);
    const forward = button(en ? /^Attack ahead.*A wall corner blocks basic attacks/ : /^바라보는 쪽.*벽 모서리.*기본 공격/);
    await forward.waitFor();
    assert.ok(await forward.isEnabled());
    const bump = button(en ? /^Bump attack/ : /^부딪혀 공격/);
    assert.ok(await bump.isDisabled());
    const reason = await bump.getAttribute('aria-description');
    assert.match(reason, en ? /A wall corner blocks basic attacks.*move previews/ : /벽 모서리.*기본 공격.*기술/);
    assert.ok((await bump.locator('..').innerText()).includes(reason));
  }
  assert.deepEqual(await run(() => {
    const d = layout(), targets = () => state().moves.slice(1, 3).map(m => m.targets.length);
    enemy(2, 2);
    d.tiles[cell(1, 0)] = 0;
    const corner = targets();
    d.tiles[cell(1, 0)] = 1;
    d.tiles[cell(1, 1)] = 0;
    return [corner, targets()];
  }), [[0, 1], [0, 0]]);
  await run(() => { layout(); enemy(3, -1); });
  await nearby.filter({ hasText: en ? 'Off your attack line · You can hit now' : '내 공격 직선 밖 · 내가 지금 공격 가능' }).waitFor();
  const hint = await nearby.innerText();
  assert.match(hint, en ? /Some area moves.*off-line targets within 3 tiles with clear sight/ : /일부 범위 기술.*시야.*직선 밖.*3칸/);
  assert.doesNotMatch(hint, /Bubble|거품/);
  assert.deepEqual(await run(() => {
    const d = Dungeon.floor, hit = () => state().moves[3].targets.length;
    const clear = hit();
    d.tiles[cell(1, 0)] = 0;
    const blocked = hit();
    d.tiles[cell(1, 0)] = 1;
    d.mons[0].x++;
    return [clear, blocked, hit()];
  }), [1, 0, 0]);
  await run(() => { const d = layout(); d.player.moves = []; enemy(3, -1); AgentView.refresh(); });
  assert.match(await nearby.innerText(), en ? /Off your attack line.*\nSome area moves/ : /내 공격 직선 밖.*\n일부 범위 기술/);
  assert.doesNotMatch(await nearby.innerText(), /You can hit now|내가 지금 공격 가능|Bubble|거품/);

  await run(() => { const d = layout(); enemy(3, 0); d.tiles[cell(1, 0)] = 0; });
  await nearby.filter({ hasText: en ? /move blocked by a wall, throw blocked by a wall/ : /기술 벽에 막힘, 던지기 벽에 막힘/ }).waitFor();
  await run(() => { Dungeon.floor.visible[cell(1, 0)] = 0; });
  await nearby.filter({ hasText: en ? /throw out of reach/ : /던지기 닿지 않음/ }).waitFor();
  await run(() => { const d = Dungeon.floor; d.tiles[cell(1, 0)] = 1; });
  await nearby.filter({ hasText: en ? /move in reach, throw in reach/ : /기술 닿음, 던지기 닿음/ }).waitFor();
  assert.equal(await run(() => {
    const before = JSON.stringify(state());
    enemy(1, 0);
    return before === JSON.stringify(state());
  }), true);
  await run(() => { layout(); enemy(6, 0); });
  await nearby.filter({ hasText: en ? /move beyond range, throw in reach/ : /기술 사거리 밖, 던지기 닿음/ }).waitFor();
  await run(() => { layout(); enemy(11, 0); });
  await nearby.filter({ hasText: en ? /throw beyond range/ : /던지기 사거리 밖/ }).waitFor();

  await run(() => { const d = layout(); enemy(2, 0); d.tiles[cell(2, 0)] = 2; });
  const water = nearby.locator('[title]');
  await water.waitFor();
  assert.match(await water.getAttribute('aria-description'), en ? /crossing water/ : /물 위/);
  assert.match(await wait.getAttribute('title'), en ? /enemies may act/ : /적이 행동/);
  assert.ok(await wait.isEnabled());
  await run(() => { Dungeon.floor.tiles[cell(2, 0)] = 3; });
  await water.waitFor({ state: 'detached' });
  await run(() => { Dungeon.floor.tiles[cell(2, 0)] = 2; });
  await water.waitFor();
  await run(() => { Dungeon.floor.mons[0].x++; });
  await water.waitFor({ state: 'detached' });
  await run(() => { Dungeon.floor.mons[0].x--; });
  await water.waitFor();
  await run(() => { Dungeon.floor.visible[cell(2, 0)] = 0; });
  await water.waitFor({ state: 'detached' });
  assert.equal(await wait.getAttribute('title'), usual);
  await run(() => { layout(); enemy(-2, 0); enemy(2, 0); });
  await nearby.filter({ hasText: en ? /Enemies 2/ : /적 2/ }).waitFor();
  await page.locator('#agent-actions summary').filter({ hasText: en ? 'Throw: Gravelerock' : '던지기: 자갈' }).click();
  for (const dir of en ? ['west', 'east'] : ['서', '동']) {
    const name = en ? 'Throw Gravelerock at Rattata' : '자갈 던지기 → 꼬렛';
    assert.equal(await button(new RegExp('^' + name + ' E[0-9]+ [(]' + dir + '[)]$')).count(), 1);
  }
  await page.close();
  console.log(lang, 'combat wording, targets, visibility and tooltips passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try { for (const lang of ['en', 'ko']) await test(browser, lang); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
