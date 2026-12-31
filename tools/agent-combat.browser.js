// Offline combat, targeting and visibility checks with disposable guests.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function effectiveness(browser, lang, mode) {
  const page = await guest(browser, mode, lang);
  const ko = ['효과가 굉장했다!', '효과가 별로인 것 같다...'];
  const en = ["It's super effective!", "It's not very effective..."];
  const expected = lang === 'en' ? en : ko;
  const outcomes = [];
  // Vine Whip against Squirtle, Bulbasaur and Rattata.
  for (const [i, sp] of [7, 1, 19].entries()) {
    const [turn, mark] = await page.evaluate(sp => {
      const turn = setup(100, 100), d = Dungeon.floor;
      Math.random = () => 0.5;
      d.player.moves = [{ id: 22, pp: 10, max: 10 }];
      d.mons.push(Object.assign(makeCreature(sp, 5), { x: 11, y: 10, hp: 100, maxhp: 100, skipTurn: 1 }));
      return [turn, Dungeon._log.length];
    }, sp);
    await page.keyboard.press('1');
    await page.waitForFunction(t => Dungeon.agent.idle() && Dungeon.floor.turn === t + 1, turn);
    const { lines, hp, pp } = await page.evaluate(mark => ({
      lines: AgentMode.on ? state().lastBundle.lines : Dungeon._log.slice(mark).map(e => e.text),
      hp: Dungeon.floor.mons[0].hp, pp: Dungeon.floor.player.moves[0].pp,
    }), mark);
    outcomes.push([hp, pp]);
    assert.deepEqual(lines.filter(line => ko.includes(line) || en.includes(line)), expected.slice(i, i + 1));
    if (mode && expected[i]) {
      await page.locator('#agent-bundle').filter({ hasText: expected[i] }).waitFor();
      assert.ok((await page.locator('#agent-log').innerText()).includes(expected[i]));
    }
  }
  if (mode) {
    await page.locator('#agent-full-log > summary').click();
    const history = await page.locator('#agent-full-log pre').innerText();
    const dialog = await page.evaluate(() => { Dungeon.showLog(); return state().modal.body; });
    for (const text of expected) {
      assert.ok(history.includes(text), history);
      assert.ok(dialog.includes(text), dialog);
    }
  }
  await page.close();
  return outcomes;
}

async function f130(browser, mode) {
  const page = await guest(browser, mode, 'en');
  // Lv50 Lucario vs Bisharp. Exercise both native keys on the running build.
  for (const key of ['f', 'o']) for (const corner of [false, true]) {
    for (const [hp, pp, move] of [[86, 10, 396], [86, 0, null], [1, 0, 98]]) {
      const turn = await page.evaluate(([corner, hp, pp]) => {
        const turn = setup(), d = Dungeon.floor;
        Math.random = () => 0.5;
        Dungeon.run.hard = true;
        Object.assign(d.player, makeCreature(448, 50, { player: true, ability: 80, moves: [98, 396], pp: [10, pp] }),
          { x: 10, y: 10, dir: 6, belly: 100, partners: 2 });
        window.bisharp = Object.assign(makeCreature(625, 50, { ability: 128 }),
          { x: corner ? 11 : 12, y: corner ? 11 : 10, hp, skipTurn: 1 });
        d.mons.push(bisharp);
        if (corner) d.tiles[10 * d.w + 11] = 0;
        return turn;
      }, [corner, hp, pp]);
      await page.keyboard.press(key);
      await page.waitForFunction(t => Dungeon.agent.idle() && Dungeon.floor.turn > t, turn);
      const result = await page.evaluate(() => {
        const { player: p, turn } = Dungeon.floor;
        return [turn, p.x, p.y, p.dir, p.moves.map(m => m.pp), bisharp.hp];
      });
      const position = move ? [10, 10, corner ? 1 : 2] : [corner ? 10 : 11, 11, corner ? 0 : 1];
      const left = [10 - Number(move === 98), pp - Number(move === 396)];
      assert.deepEqual(result, [turn + 1, ...position, left, move ? 0 : hp], JSON.stringify({ mode, key, corner, hp, pp }));
    }
  }
  await page.close();
}

async function hornAttack(page, en) {
  for (const layout of ['open', 'wall', 'radar']) {
    const result = await page.evaluate(layout => {
      const turn = setup(), d = Dungeon.floor;
      d.player.moves = [{ id: 30, pp: 10, max: 10 }];
      for (const n of [1, 2]) Object.assign(enemy(n, n), { hp: 300, maxhp: 300, skipTurn: 1 });
      if (layout === 'wall') d.tiles[11 * d.w + 12] = 0; // Corner on the second diagonal step.
      d.radar = layout === 'radar';
      if (d.radar) d.visible[12 * d.w + 12] = 0;
      const { moves: [move], mons, radar } = state();
      const random = Math.random;
      Math.random = () => 0.5;
      try {
        const ok = act('skill', { slot: 0, dir: 1 }).ok;
        return { turn, ok, label: move.rangeLabel, targets: move.targets.map(t => [t.dir, t.dist]),
          reach: mons.map(m => m.canHitNow), markers: radar?.enemies, hits: d.mons.map(m => m.hp < 300) };
      } finally { Math.random = random; d.radar = false; }
    }, layout);
    assert.ok(result.ok);
    assert.equal(result.label, en ? 'Line 2' : '직선 2칸');
    assert.deepEqual(result.targets, layout === 'open' ? [[1, 1], [1, 2]] : [[1, 1]], layout);
    assert.deepEqual(result.reach, layout === 'radar' ? [true] : [true, layout === 'open'], layout);
    if (layout === 'radar') assert.deepEqual(result.markers, [{ x: 12, y: 12 }]);
    // Radar never grants a target preview, but a blind hit still lands.
    assert.deepEqual(result.hits, [true, layout !== 'wall'], layout);
    await page.waitForFunction(t => Dungeon.agent.idle() && Dungeon.floor.turn === t + 1, result.turn);
  }
}

async function corners(page, en) {
  const nearby = page.locator('#agent-nearby pre');
  const makeLayout = walls => page.evaluate(walls => {
    setup();
    const d = Dungeon.floor;
    d.dg = dungeonById('crystal');
    Dungeon.run.dungeon = d.dg.id;
    Dungeon.run.bag = [{ id: 'gravel', n: 2 }];
    d.turn = 168;
    Object.assign(d.player, makeCreature(447, 20, { player: true }), {
      x: 31, y: 11, dir: 1, belly: 100, moves: [98, 364, 232].map(id => ({ id, pp: 44, max: 44 })),
    });
    if (walls & 1) d.tiles[11 * d.w + 32] = 0;
    if (walls & 2) d.tiles[12 * d.w + 31] = 0;
    d.mons.push(Object.assign(makeCreature(111, 10), { x: 32, y: 12, hp: 300, maxhp: 300, skipTurn: 3 }));
    AgentView.refresh();
    const { mons: [m], moves, dirs } = state();
    return [m.canHitNow, dirs[1].diag, ...moves.map(mv => mv.targets.some(t => t.id === m.id)),
      m.inLine, m.throwReach, dirs[1].throwHit?.id === m.id];
  }, walls);
  for (const walls of [0, 1, 2, 3]) {
    assert.deepEqual(await makeLayout(walls), [true, !walls, true, true, !walls, true, true, true]);
    const line = await nearby.innerText();
    if (walls) {
      assert.match(line, en ? /Attacks in reach \(Quick Attack, Feint\) · Blocked by the corner \(Basic attack, Metal Claw\)/
        : /닿는 공격 \(전광석화, 페인트\) · 벽 모서리에 막힘 \(기본 공격, 메탈클로\)/);
      const forward = page.getByRole('button', { name: en ? /^Attack ahead.*A wall corner blocks basic attacks/ : /^바라보는 쪽.*벽 모서리.*기본 공격/ });
      assert.ok(await forward.isEnabled());
      const bump = page.getByRole('button', { name: en ? /^Bump attack/ : /^부딪혀 공격/ });
      assert.ok(await bump.isDisabled());
      const reason = await bump.getAttribute('aria-description');
      assert.match(reason, en ? /A wall corner blocks basic attacks.*move previews/ : /벽 모서리.*기본 공격.*기술/);
      assert.ok((await bump.locator('..').innerText()).includes(reason));
    } else {
      assert.match(line, en ? /Attacks in reach \(Basic attack, Quick Attack, Feint, Metal Claw\)/ : /닿는 공격 \(기본 공격, 전광석화, 페인트, 메탈클로\)/);
      assert.doesNotMatch(line, /Blocked by the corner|벽 모서리에 막힘/);
    }
    // Compare the preview with actual damage from each native action.
    for (const [t, slot, hit] of [['attack', null, !walls], ['skill', 0, true], ['skill', 1, true], ['skill', 2, !walls], ['throw', 0, true]]) {
      if (t !== 'attack') await makeLayout(walls);
      const result = await page.evaluate(([t, slot]) => {
        const random = Math.random;
        Math.random = () => 0.5;
        try {
          const ok = act(t, { dir: 1, slot }).ok;
          return [ok, Dungeon.floor.mons[0].hp < 300];
        } finally { Math.random = random; }
      }, [t, slot]);
      assert.deepEqual(result, [true, hit], JSON.stringify({ walls, t, slot }));
      await page.waitForFunction(() => Dungeon.agent.idle());
    }
  }
  await makeLayout(1);
  await page.evaluate(() => {
    Dungeon.floor.player.moves[1].pp = 0;
    Dungeon.floor.player.dir = 2;
  });
  await page.keyboard.press('Shift+c');
  await page.waitForFunction(() => state().me.dir === 1);
  await nearby.filter({ hasText: en ? /Attacks in reach \(Quick Attack\).*Blocked.*Metal Claw/ : /닿는 공격 \(전광석화\).*막힘.*메탈클로/ }).waitFor();
  for (const turn of [169, 170]) {
    await page.keyboard.press('3');
    await page.waitForFunction(t => state().idle && state().turn === t, turn);
    assert.deepEqual(await page.evaluate(() => [state().moves[2].pp, Dungeon.floor.mons[0].hp]), [44 - (turn - 168), 300]);
    assert.match(await page.evaluate(() => state().lastBundle.lines.join(' ')), en ? /hit no one/ : /아무도 맞지 않았다/);
  }
  assert.deepEqual(await page.evaluate(() => {
    Dungeon.floor.player.moves[0].pp = 0;
    AgentView.refresh();
    const [m] = state().mons;
    return [m.canHitNow, m.throwReach];
  }), [false, true]);
  assert.doesNotMatch(await nearby.innerText(), /Attacks in reach|닿는 공격|Quick Attack|전광석화/);
}

async function napAfterCure(page, en) {
  const nearby = page.locator('#agent-nearby pre');
  const map = page.locator('#agent-map li').filter({ hasText: 'y=10 ' });
  const nap = en ? /Sleep · Napping until disturbed/ : /잠듦 · 낮잠/;
  const advance = async (t, roll) => {
    const turn = await page.evaluate(([t, roll]) => {
      const before = state().turn, random = Math.random;
      Math.random = () => roll;
      try { return act(t, t === 'move' ? { dir: 2 } : {}).ok ? before : null; }
      finally { Math.random = random; }
    }, [t, roll]);
    assert.notEqual(turn, null);
    await page.waitForFunction(turn => state().idle && state().turn === turn + 1, turn);
  };
  await page.evaluate(() => {
    setup(500, 500);
    const d = Dungeon.floor;
    d.player.moves = [{ id: 63, pp: 5, max: 5 }];
    d.mons.push(Object.assign(makeCreature(536, 32, { ability: 93 }), {
      x: 12, y: 10, status: 'slp', statusT: 99999, napping: true,
    }));
    AgentView.refresh();
  });
  assert.match(await nearby.innerText(), nap);
  // Hydration cures the status but enemyAct still waits until disturbed.
  await advance('wait', 0.05);
  assert.equal(await page.evaluate(() => Dungeon.floor.mons[0].status), null);
  await advance('wait', 0.5);
  const { mons: [m], lastBundle, automation } = await page.evaluate(() => state());
  assert.deepEqual([m.status, m.statusName, m.statusT, m.napping, m.sleeping, m.x, m.y],
    [null, null, 0, true, true, 12, 10]);
  assert.match(lastBundle.lines.join(' '), en ? /is asleep/ : /잠들어 있다/);
  assert.match(await map.innerText(), /@\.z/);
  assert.match(await nearby.innerText(), nap);
  assert.match(automation.decisions.explore.why, en ? /Nearby sleeper/ : /가까이 잠든 적/);
  // Without the proximity stop, still avoid direct and piercing hits.
  assert.deepEqual(await page.evaluate(() => {
    act('rules');
    const ok = act('applyRules', { changes: { sleeper: { enabled: false } } }).ok;
    const refused = !act('fight').ok;
    Object.assign(enemy(1, 0), { hp: 500, maxhp: 500, skipTurn: 1 });
    return [ok, refused];
  }), [true, true]);
  await advance('fight', 0.5);
  assert.deepEqual(await page.evaluate(() => {
    const d = Dungeon.floor;
    d.mons.pop();
    return [d.player.moves[0].pp, d.mons[0].hp === d.mons[0].maxhp];
  }), [5, true]);
  await advance('move', 0.5);
  assert.equal(await page.evaluate(() => state().dirs[2].creature.sleeping), true);
  await advance('wait', 0.05);
  assert.deepEqual(await page.evaluate(() => {
    const { mons: [m], dirs } = state();
    return [m.napping, m.sleeping, dirs[2].creature.sleeping];
  }), [false, false, false]);
  assert.match(await map.innerText(), /@E/);
  assert.doesNotMatch(await nearby.innerText(), /Napping|낮잠/);
}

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
  await nearby.filter({ hasText: en ? 'Off your attack line · Attacks in reach (Bubble)' : '내 공격 직선 밖 · 닿는 공격 (거품)' }).waitFor();
  const hint = await nearby.innerText();
  assert.match(hint, en ? /Some area moves.*off-line targets within 3 tiles with clear sight/ : /일부 범위 기술.*시야.*직선 밖.*3칸/);
  assert.doesNotMatch(hint.split('\n').find(line => /Some area moves|일부 범위 기술/.test(line)), /Bubble|거품/);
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
  assert.doesNotMatch(await nearby.innerText(), /Attacks in reach|닿는 공격|Bubble|거품/);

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
  await corners(page, en);
  await hornAttack(page, en);
  await napAfterCure(page, en);
  await page.close();
  console.log(lang, 'combat wording, Horn Attack, visibility, tooltips and naps after cures passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const mode of [false, true]) await f130(browser, mode);
    console.log('F130 Fight and Explore passed at two tiles and across a corner in both modes');
    for (const lang of ['en', 'ko']) {
      const ordinary = await effectiveness(browser, lang, false);
      assert.deepEqual(await effectiveness(browser, lang, true), ordinary);
      console.log(lang, 'effectiveness messages, neutral hits, damage and PP passed in both modes');
      await test(browser, lang);
    }
  }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
