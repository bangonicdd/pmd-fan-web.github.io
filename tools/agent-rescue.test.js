'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const source = readFileSync(require.resolve('../js/agent-rescue.js'), 'utf8');
const minute = 60000;
const created = new Date(2026, 11, 31, 23, 55, 10).getTime();
const deadline = created + 30 * minute;
const request = Object.freeze({ created, friend: true });

function load(en = true) {
  return runInNewContext(source + '\nAgentRescue;', {
    L: (ko, english) => en ? english : ko,
    SOS_AUTO_NAME: en ? 'Team Stench' : '구린내 탐험대',
    SOS_AUTO_MS: 30 * minute, SOS_HOLD_MS: 20 * minute, SOS_TTL_MS: 7 * 24 * 60 * minute,
  });
}

test('local rescue time crosses midnight and the event survives reload without duplicating', () => {
  const events = [];
  const add = (kind, text, extra) => events.push({ kind, text, ...extra });
  for (const mode of [load(), load(false)]) {
    const start = mode.status(request, created);
    assert.equal(start.deadline, deadline);
    assert.equal(start.minutesLeft, 30);
    assert.match(start.text, /2027-01-01 00:25:10/);
    const last = mode.status(request, deadline - 1);
    assert.equal(last.minutesLeft, 1);
    assert.equal(last.eligible, false);
    mode.record(start, () => events, add);
    mode.record(last, () => events, add);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].deadline, deadline);
  assert.match(events[0].text, /Team Stench.*2027-01-01 00:25:10/);
});

test('eligibility waits for active rescuers and never implies completed rescue', () => {
  const mode = load(false);
  const held = { created, takenAt: deadline - minute };
  const waiting = mode.status(held, deadline);
  assert.equal(waiting.held, true);
  assert.equal(waiting.minutesLeft, 0);
  assert.equal(waiting.eligible, false);
  assert.match(waiting.text, /다른 탐험대가 구조 중$/);
  assert.equal(mode.status(held, held.takenAt + 20 * minute).eligible, true);
  const due = mode.status(request, deadline);
  assert.equal(due.eligible, true);
  assert.match(due.text, /구린내 탐험대.*확인 대기/);
  assert.equal(mode.status({ created, revived: {} }, created + minute), null);
  assert.equal(mode.status(null, deadline), null);
});

test('read-only legacy requests use board time only when available', () => {
  const mode = load();
  const legacy = Object.freeze({ docId: created + '_example' });
  assert.equal(mode.status(legacy, created).deadline, deadline);
  assert.equal(mode.status(Object.freeze({}), created), null);
});

test('the Town notice depends only on waiting, even before a legacy timer is available', () => {
  for (const english of [true, false]) {
    const { notice } = load(english);
    assert.match(notice(Object.freeze({})), english ? /town bag.*objectives/ : /마을 가방.*목표/);
    assert.equal(notice(request), notice({ online: true, takenAt: deadline }));
    assert.equal(notice({ ...request, revived: {} }), null);
    assert.equal(notice(null), null);
  }
});

test('letter expiry uses the posted document timestamp, including after resuming', () => {
  const mode = load();
  const docId = '0' + created + '_12';
  const expiry = created + 7 * 24 * 60 * minute;
  assert.equal(mode.letterExpired({ created: created - minute, docId }, expiry - 1), false);
  assert.equal(mode.letterExpired({ id: docId }, expiry), true);
  assert.equal(mode.letterExpired({ id: 12 }, expiry), false);
});
