'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const AgentCore = require('../js/agent-core.js');

const source = readFileSync(require.resolve('../js/agent-town.js'), 'utf8');
const save = {
  current: 25, roster: { 25: { lv: 7 } }, money: 500, day: 3,
  bag: [{ id: 'berry', n: 1 }, { id: 'berry', n: 1 }, { id: 'rock', n: 5 }],
  missions: { accepted: [{ dungeon: 'forest', floor: 2 }] },
};
function load(overrides = {}) {
  return runInNewContext(source + '\nAgentTown;', {
    AgentCore, Event, L: (ko, en) => en, spName: () => 'Pikachu', Game: { save },
    document: { querySelector: selector => selector === '#title-screen.active' },
    ...overrides,
  });
}

test('import confirmation uses the loaded save once and disappears after a different save or reload', () => {
  const store = new Map();
  const sessionStorage = { setItem: (k, v) => store.set(k, v), getItem: k => store.get(k), removeItem: k => store.delete(k) };
  function boot(s) {
    const mode = load({ sessionStorage, Game: { save: s } });
    mode.checkImport(s);
    return mode.imported();
  }
  assert.equal(boot(save), null);
  load({ sessionStorage }).rememberImport(save);
  assert.match(boot(save), /Save loaded · Pikachu Lv7 · ₽500 · Day 3 · 3 bag slots used/);
  assert.equal(boot(save), null);
  load({ sessionStorage }).rememberImport(save);
  assert.equal(boot({ ...save, day: 4 }), null);
  assert.equal(boot(save), null);
});

test('town keeps slot counts, groups inventory and opens only named menus outside dialogs', () => {
  const tabs = [];
  const mode = load({
    Game: { save, setTab: t => tabs.push(t), canChooseMegaGift: () => false, missionText: () => '<b>Rescue</b> on Forest 2F' },
    UI: { isOpen: () => false }, bagMax: () => 24, dungeonById: () => ({ n: 'Forest' }),
    ITEMS: { berry: { n: 'Berry' }, rock: { n: 'Rock' } }, esc: String,
    document: {
      querySelector: selector => selector === '#town-screen.active' ? {} : null,
      querySelectorAll: () => ['mission', 'shop'].map(tab => ({ dataset: { tab }, textContent: tab, classList: { contains: () => false } })),
    },
  });
  const town = mode.snapshot();
  const text = mode.townHtml(town);
  assert.deepEqual(Array.from(town.tabs, t => t.id), ['agent-town-mission', 'agent-town-shop', 'agent-town-board']);
  assert.match(text, /id="agent-town-shop"/);
  assert.match(mode.townHtml({ ...town, blocked: true }), /id="agent-town-shop"[^>]* disabled/);
  assert.deepEqual(Object.keys(town.bag[0]).sort(), ['id', 'n', 'name', 'slots']);
  assert.equal(town.bag[0].slots, 2);
  assert.match(text, /₽500 · Bag 3\/24<br>Berry ×2 · Rock ×5/);
  assert.match(text, /Rescue on Forest 2F/);
  const open = (tab, modal) => mode.perform({ t: 'town', tab }, { town, modal }).ok;
  assert.equal(open('board'), true);
  assert.equal(open('shop'), true);
  assert.equal(open('shop', {}), false);
  assert.equal(open('reset'), false);
  assert.deepEqual(tabs, ['mission', 'shop']);
});

test('only shop quantities can change and a valid edit updates the native total without confirmation', () => {
  const sum = { textContent: '₽20 · 5' };
  let updates = 0;
  const input = {
    value: '1', get valueAsNumber() { return +this.value; }, min: '1', max: '8', validity: { valid: true },
    dispatchEvent(e) { assert.equal(e.type, 'input'); updates++; sum.textContent = `₽${this.value * 20} · ${this.value * 5}`; },
  };
  const prompt = { textContent: 'How many bundles?'.padEnd(1800, '?') };
  const top = { opts: {}, box: { querySelector: selector => selector === '.cnt-sum' ? sum : selector === '.modal-body > p' ? prompt : input } };
  const mode = load({ UI: { top: () => top }, esc: String });
  const modal = {};
  mode.attachQuantity(top, modal);
  assert.equal(modal.quantity, undefined);
  top.opts.perUnit = 5;
  mode.attachQuantity(top, modal);
  assert.equal(modal.quantity.unit, 'bundles');
  const edit = n => mode.perform({ t: 'quantity', n }, { modal }).ok;
  for (const n of [null, '5', -1, 0, 1.2, 9, NaN]) assert.equal(edit(n), false);
  assert.equal(updates, 0);
  assert.equal(edit(5), true);
  assert.equal(updates, 1);
  mode.attachQuantity(top, modal);
  assert.equal(modal.quantity.n, 5);
  assert.equal(modal.quantity.total, '₽100 · 25');
  assert.match(mode.quantityHtml(modal.quantity), /Total ₽100 · 25/);
  assert.equal(modal.body, prompt.textContent);
  top.opts.perUnit = 1;
  mode.attachQuantity(top, modal);
  assert.equal(modal.quantity.unit, 'items');
});
