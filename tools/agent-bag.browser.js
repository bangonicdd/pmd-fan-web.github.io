// Full bags, grouped inventory, swaps and item hints in disposable offline guests.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { guest } = require('./agent-guest');

async function floor(browser, mode = true, lang = 'en') {
  const page = await guest(browser, mode, lang);
  await page.evaluate(() => {
    Dungeon.enter({ ...Dungeon.run, dungeon: 'beach', floor: 5 });
    window.fill = (...ids) => {
      const start = setup();
      const d = Dungeon.floor;
      d.ignore.clear();
      d.fullSkip = new Set();
      d.stairsNoted = true;
      d.stairs.x = 14;
      d.items = ids.map((id, i) => ({ id, x: 11 + i, y: 10, n: 1 }));
      Dungeon.run.bag = Array.from({ length: bagMax() }, () => ({ id: 'oran', n: 1 }));
      return start;
    };
    fill('apple', 'deepseascale');
  });
  await page.waitForFunction(() => Dungeon.agent.idle());
  return page;
}

async function items(browser, lang) {
  const page = await guest(browser, true, lang);
  const en = lang === 'en', actions = page.locator('#agent-actions');
  const button = name => actions.getByRole('button', { name });
  const ready = () => page.waitForFunction(() => state().idle && !!document.querySelector('#agent-actions .agent-group'));
  const hint = async (el, pattern) => {
    const title = await el.getAttribute('title');
    assert.match(title, pattern);
    assert.equal(await el.getAttribute('aria-description'), title);
  };
  const labels = en ? ['Iron Thorn ×4 (1 slot)', 'Gravelerock ×3 (1 slot)', 'Oran Berry ×8']
    : ['쇠가시 ×4 (1칸)', '자갈 ×3 (1칸)', '오랭열매 ×8'];
  await page.evaluate(() => {
    setup();
    Dungeon.run.bag = [{ id: 'thorn', n: 4 }, { id: 'gravel', n: 3 }, ...Array.from({ length: 8 }, () => ({ id: 'oran', n: 1 }))];
    Game.save.bag = structuredClone(Dungeon.run.bag);
    Dungeon.floor.items.push({ id: 'thorn', n: 2, x: 10, y: 10 });
    AgentView.refresh();
  });
  for (const label of labels) assert.ok((await actions.innerText()).includes(label));
  assert.doesNotMatch(await actions.innerText(), /×8 \(\d/);
  assert.deepEqual(await page.evaluate(() => {
    const s = state();
    return [s.bag.length, s.bag.filter(i => i.stack).map(i => i.id), s.actions.filter(a => a.act.t === 'swap').map(a => a.act.slot),
      act('swap', { slot: 0 }).ok, state().turn];
  }), [10, ['thorn', 'gravel'], [1, 2], false, 0]);
  await page.keyboard.press('b');
  await actions.locator('.agent-modal').waitFor();
  const choices = await page.evaluate(() => state().modal.choices.map(c => c.label));
  for (const label of labels) assert.equal(choices.filter(c => c.endsWith(label)).length, 1);
  await button(en ? /Underfoot/ : /발밑/).click();
  await button(en ? /Swap with a bag item/ : /가방의 아이템과 바꾼다/).click();
  assert.equal(await button(en ? /Iron Thorn/ : /쇠가시/).count(), 0);
  await button(en ? /Gravelerock/ : /자갈/).click();
  await ready();
  assert.deepEqual(await page.evaluate(() => [state().foot.id, state().bag[0].n, state().bag.length]), ['gravel', 6, 9]);

  await page.evaluate(() => {
    setup();
    Dungeon.run.bag = [{ id: 'thorn', n: 5 }, { id: 'apple', n: 1 }, { id: 'bigapple', n: 1 }];
    Dungeon.floor.items.push({ id: 'thorn', n: 6, x: 11, y: 10 });
    act('move', { dir: 2 });
  });
  await ready();
  const pickup = en ? 'Picked up Iron Thorn. (6)' : '쇠가시를 주웠다. (6)';
  const pickupHint = en ? /quantity just picked up.*\(6\) means \+6/ : /방금 주운 수량.*\(6\).*\+6/;
  assert.deepEqual(await page.evaluate(line => [state().bag[0].n, state().lastBundle.lines.includes(line),
    Dungeon._log.some(e => e.text === line)], pickup), [11, true, true]);
  const logLine = (section, text) => page.locator(section + ' > pre [title]').filter({ hasText: text });
  for (const section of ['#agent-bundle', '#agent-log']) await hint(logLine(section, pickup), pickupHint);
  await page.evaluate(() => {
    Dungeon.floor.items.push({ id: 'thorn', n: 2, x: 11, y: 10 });
    act('pick');
  });
  await ready();
  assert.equal(await page.evaluate(() => state().bag[0].n), 13);
  await hint(logLine('#agent-log', '(2)'), /\(2\).*\+2/);
  await page.evaluate(() => {
    Dungeon.floor.player.belly = 30;
    Dungeon.floor.items.push({ id: 'apple', n: 1, x: 11, y: 10 });
    AgentView.refresh();
  });
  const appleHint = en ? /50 Belly.*maximum.*30\/100.*80\/100/ : /50.*최댓값.*30\/100.*80\/100/;
  const apple = button(en ? /^Use: Apple$/ : /^사용: 사과$/);
  await hint(apple, appleHint);
  await hint(button(en ? /^Use Apple underfoot$/ : /^발밑의 사과 사용$/), appleHint);
  assert.equal(await button(en ? /^Use: Big Apple$/ : /^사용: 큰사과$/).getAttribute('title'), null);
  await apple.click();
  await ready();
  const food = en ? 'Your belly is full!' : '배가 불러졌다!';
  assert.deepEqual(await page.evaluate(line => [state().me.belly, state().lastBundle.lines.includes(line),
    Dungeon._log.some(e => e.text === line)], food), [80, true, true]);
  await hint(logLine('#agent-bundle', food), appleHint);
  await button(en ? /^Use Apple underfoot$/ : /^발밑의 사과 사용$/).click();
  await ready();
  assert.equal(await page.evaluate(() => state().me.belly), 100);
  await page.locator('#agent-full-log summary').click();
  await hint(logLine('#agent-full-log', pickup), pickupHint);
  await page.evaluate(() => {
    Dungeon.leave();
    document.querySelector('#dungeon-screen').classList.remove('active');
    document.querySelector('#town-screen').classList.add('active');
    Game.setTab('bag');
    AgentView.refresh();
  });
  const town = await page.locator('#agent-town').innerText();
  for (const label of labels) assert.ok(town.includes(label));
  assert.doesNotMatch(town, /×8 \(/);
  await page.evaluate(() => { Game.save.bag[0].n++; AgentView.refresh(); });
  assert.equal(await page.locator('#agent-town-updates').textContent(), en ? 'Iron Thorn ×5 (1 slot)' : '쇠가시 ×5 (1칸)');
  await page.close();
  console.log(lang, 'grouped stacks, underfoot swaps, pickup and Apple tooltips passed');
}

async function trappedItem(browser) {
  const page = await floor(browser);
  const explore = async scenario => {
    const start = await page.evaluate(scenario => {
      const d = Dungeon.floor;
      if (scenario === 'space') {
        Dungeon.run.bag.pop(); // Reconsider the same item without leaving the floor.
      } else {
        d.dg = dungeonById('storm');
        Object.assign(Dungeon.run, { dungeon: d.dg.id, floor: 10 });
        Game.save.bagMax = 40;
        fill(scenario === 'stack' ? 'gravel' : 'sitrus');
        if (scenario === 'stack') Dungeon.run.bag[0] = { id: 'gravel', n: 2 };
        Object.assign(d.player, { x: 47, y: 26 });
        Object.assign(d.items[0], { x: 48, y: 26 });
        d.tiles.fill(0);
        d.tiles.fill(1, 26 * d.w + 47, 26 * d.w + 50);
        d.stairsHidden = true;
        if (scenario === 'frontier') d.explored[26 * d.w + 49] = 0;
        if (scenario !== 'clear') d.traps.push({ x: 48, y: 26, kind: 'slp', seen: scenario !== 'hidden' });
        Math.random = () => scenario === 'trigger' ? 0.1 : 0.99;
      }
      const start = d.turn;
      return [start, act('explore').ok];
    }, scenario);
    assert.equal(start[1], true);
    await page.waitForFunction(() => state().idle);
    return page.evaluate(start => [state().turn - start, state().me.x, state().foot?.id || null], start[0]);
  };
  const visit = [1, 48, 'sitrus'], skip = [0, 47, null];
  assert.deepEqual(await explore('trigger'), visit);
  assert.equal(await page.evaluate(() => state().me.status), 'slp');
  assert.deepEqual(await explore('known'), visit);
  await page.getByRole('button', { name: 'Automation rules' }).click();
  await page.getByRole('checkbox', { name: /Skip items on known traps/ }).check();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  assert.deepEqual(await explore('hidden'), visit);
  assert.deepEqual(await explore('clear'), visit);
  assert.deepEqual(await explore('known'), skip);
  assert.deepEqual(await explore('space'), [1, 48, null]);
  assert.equal(await page.evaluate(() => state().bag.at(-1).id), 'sitrus');
  assert.deepEqual(await explore('stack'), [1, 48, null]);
  assert.equal(await page.evaluate(() => state().bag[0].n), 3);
  assert.deepEqual(await page.evaluate(() => [act('rules').ok, act('applyRules', { changes: { fullBag: { swapIds: ['oran'] } } }).ok]), [true, true]);
  assert.deepEqual(await explore('frontier'), skip);
  assert.equal(await page.evaluate(() => act('move', { dir: 2 }).ok), true);
  await page.waitForFunction(() => state().idle);
  assert.equal(await page.evaluate(() => state().foot.id), 'sitrus');
  await page.close();
  console.log('Stormy Sea 10F known-trap detours, frontiers, hidden traps, manual recovery and bag capacity passed');
}

async function test(browser) {
  const page = await floor(browser);
  const run = fn => page.evaluate(fn);
  const idle = () => page.waitForFunction(() => state().idle);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const edit = async fullBag => {
    assert.deepEqual(await page.evaluate(fullBag => [act('rules').ok, act('applyRules', { changes: { fullBag } }).ok], fullBag), [true, true]);
  };
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => {
    const s = state();
    return [s.dungeon.id, s.floor, s.turn, s.me.x, s.foot.id, s.foot.fits, s.bag.length === s.bagMax,
      s.actions.filter(a => a.act.t === 'swap').length, act('swap', { slot: -1 }).ok, act('pick').ok];
  }), ['beach', 5, 1, 11, 'apple', false, true, 1, false, false]);
  await page.waitForFunction(() => /Bag full.*Apple/.test(AgentMode.text()));
  await click('Auto-explore');
  await idle();
  assert.deepEqual(await run(() => [state().turn, state().me.x, state().foot.id, state().lastAuto.turns]), [2, 12, 'deepseascale', 1]);
  await page.locator('#agent-actions summary').filter({ hasText: 'Swap for Deep Sea Scale' }).click();
  await click('Swap Oran Berry for Deep Sea Scale');
  await idle();
  assert.deepEqual(await run(() => [state().turn, state().foot.id, state().bag.at(-1).id, state().lastBundle.label]),
    [3, 'oran', 'deepseascale', 'Swap Oran Berry for Deep Sea Scale']);
  console.log('Beach Cave 5F stops once per missed pickup and offers native grouped swaps');

  await run(() => fill('apple', 'deepseascale'));
  await edit({ value: 600, response: 'popup' });
  await page.keyboard.press('g');
  await page.waitForFunction(() => state().automation.popup);
  assert.deepEqual(await run(() => [state().automation.popup.hits.map(h => h.id), state().me.x, act('wait').ok]), [['fullBag'], 12, false]);
  await click('Return to manual control');
  await idle();
  assert.equal(await run(() => act('use', { slot: 0 }).ok), true);
  await idle();
  assert.equal(await run(() => act('pick').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().foot, state().bag.at(-1).id]), [null, 'deepseascale']);

  await run(() => fill('apple'));
  await edit({ value: 0 });
  assert.equal(await run(() => act('move', { dir: 2 }).ok), true);
  await page.waitForFunction(() => state().automation.popup);
  await click('Return to manual control');
  await idle();
  await click('Use Apple underfoot');
  await idle();
  assert.deepEqual(await run(() => [state().foot, state().bag.length === state().bagMax, act('useFoot').ok]), [null, true, false]);
  console.log('Travel threshold, popup, manual recovery and use underfoot passed');

  const start = await run(() => fill('deepseascale'));
  await click('Automation rules');
  const field = page.locator('[data-id=fullBag]');
  await field.locator('[data-swap-id=oran]').check();
  await field.locator('[data-key=travel]').uncheck();
  await field.locator('[data-key=value]').fill('600');
  await click('Apply');
  assert.deepEqual(await run(() => state().automation.rules.fullBag), {
    enabled: true, value: 600, keepOne: true, swapIds: ['oran'], skipKnownTraps: false, response: 'popup', actions: { explore: true, travel: false },
  });
  await run(() => { Dungeon.floor.stairsNoted = false; Dungeon.floor.stairs.x = 13; });
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().me.x, state().turn, state().lastAuto.turns, state().bag.at(-1).id,
    Dungeon.floor.items.map(i => i.id)]), [12, start + 3, 3, 'deepseascale', ['oran']]);
  // Cross the discarded berry with a free slot. Automatic travel leaves it, manual pickup still works.
  await run(() => {
    Dungeon.run.bag.shift();
    Dungeon.floor.stairs.x = 9;
    Dungeon.floor.stairsNoted = false;
  });
  assert.equal(await run(() => act('explore').ok), true);
  await idle();
  assert.deepEqual(await run(() => [state().me.x, Dungeon.floor.items.length, act('move', { dir: 2 }).ok]), [10, 1, true]);
  await idle();
  assert.equal(await run(() => Dungeon.floor.items.length), 0);
  console.log('Editor, native swap turn, continuation and manual recovery after repeat crossing passed');

  await run(() => fill('deepseascale'));
  assert.equal(await run(() => act('stairs').ok), true);
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().automation.popup, state().bag.at(-1).id, act('cancel').ok]), [null, 'oran', true]);
  await idle();
  await edit({ value: 0, actions: { travel: true } });
  await run(() => {
    // Even an allowed upgrade must yield to another stop on the movement turn.
    fill('deepseascale');
    Dungeon.floor.player.belly = 10.01;
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.deepEqual(await run(() => state().automation.popup.hits.map(h => h.id)), ['belly', 'fullBag']);
  assert.equal(await run(() => state().bag.at(-1).id), 'oran');
  await click('Return to manual control');
  await idle();
  await run(() => {
    fill('gravel', 'apple', 'apple');
    Dungeon.run.bag[0] = { id: 'gravel', n: 4 };
    Dungeon.floor.items[1] = { x: 12, y: 10, money: 25 };
    Dungeon.floor.items[2].price = 50;
    act('stairs');
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().me.x, state().bag[0].n, Dungeon.run.money, state().automation.popup, act('cancel').ok]),
    [14, 5, 25, null, true]);
  await idle();
  console.log('Travel switch, combined warnings, stack merging, money and shop exclusions passed');

  await run(() => {
    fill('quest');
    Dungeon.floor.items[0].mission = 'find-item';
    act('explore');
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [Dungeon.run.done, state().automation.popup, act('cancel').ok]), [['find-item'], null, true]);
  await idle();
  await run(() => {
    fill('deepseascale');
    Dungeon.run.bag.slice(1).forEach(b => { b.id = 'apple'; });
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.equal(await run(() => state().foot.id), 'deepseascale');
  await click('Return to manual control');
  await idle();
  // The same item should not interrupt a second crossing. A fresh one should.
  await run(() => act('move', { dir: 2 }));
  await idle();
  await run(() => {
    Dungeon.floor.stairs.x = 9;
    Dungeon.floor.stairsNoted = false;
    act('explore');
  });
  await idle();
  assert.equal(await run(() => state().me.x), 10);
  await run(() => {
    Dungeon.floor.items[0] = { ...Dungeon.floor.items[0] };
    act('explore');
  });
  await page.waitForFunction(() => state().automation.popup);
  assert.equal(await run(() => state().me.x), 11);
  await click('Return to manual control');
  await idle();
  await edit({ value: 600 });
  const detour = await run(() => {
    const turn = fill('apple');
    Dungeon.floor.items[0].x = 9;
    act('explore');
    return turn;
  });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().turn, state().me.x, act('cancel').ok]), [detour + 4, 14, true]);
  await idle();
  await edit({ enabled: false, keepOne: false });
  await run(() => { fill('deepseascale'); act('stairs'); });
  await page.waitForFunction(() => state().modal);
  assert.deepEqual(await run(() => [state().me.x, state().automation.popup, state().bag.at(-1).id]), [14, null, 'oran']);
  console.log('Quest, last-copy protection, repeated crossings, distinct items and disabling passed');
  await page.close();

  const ko = await floor(browser, true, 'ko');
  await ko.keyboard.press('o');
  await ko.waitForFunction(() => state().idle && state().foot);
  await ko.waitForFunction(() => /가방이 가득.*사과/.test(AgentMode.text()));
  await ko.close();
  const ordinary = await floor(browser, false);
  await ordinary.keyboard.press('g');
  await ordinary.waitForFunction(() => UI.isOpen());
  assert.deepEqual(await ordinary.evaluate(() => [Dungeon.floor.player.x, Dungeon.floor.items.length]), [14, 2]);
  await ordinary.close();
  console.log('Korean keyboard and ordinary full-bag travel passed');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await trappedItem(browser);
    for (const lang of ['en', 'ko']) await items(browser, lang);
    await test(browser);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
