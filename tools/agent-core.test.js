// AI·텍스트 모드 순수 함수 시험: node --test tools/agent-core.test.js
// 게임 화면 없이 상태 자료(가짜)만으로 글·행동 목록·안전 멈춤·턴 묶음을 확인한다
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/agent-core.js');

// 가짜 상태: (5,5)에 나, 동쪽 (6,5)에 깨어 있는 적, 북쪽 (5,4)는 벽, 남동 (7,7) 잠든 적
function snap(over = {}) {
  const dirs = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]].map(([dx, dy], d) => ({
    dir: d, x: 5 + dx, y: 5 + dy, wall: d === 4, passable: d !== 4, diag: true, liquid: null, creature: null, trap: null, stairs: false, throwHit: null,
  }));
  dirs[2].creature = { id: 1, name: '꼬렛', hostile: true, ally: false, npc: false, sleeping: false };
  dirs[2].throwHit = { id: 1, name: '꼬렛', hostile: true };
  const s = {
    dungeon: { id: 'beach', name: '해변동굴', floors: 10, endless: false }, floor: 3, hard: false, turn: 12, turns: 40, idle: true, busy: false, auto: null, dead: false,
    weather: null, terrain: null,
    me: { name: '피카츄', sp: 25, lv: 8, x: 5, y: 5, dir: 2, hp: 30, maxhp: 40, belly: 80, bellyMax: 100, status: null, statusName: null, statusT: 0, effects: [], bound: 0, held: null, stages: [] },
    money: 100, runMoney: 20, account: null, party: [], boss: null,
    stairs: { x: 9, y: 2, dist: 4, here: false },
    map: { x0: 3, y0: 3, coverage: 15.3, rows: ['wwwwwww', 'wfffffw', 'wfffffw', 'wfffffw', 'wwwwwww'] },
    mons: [
      { id: 1, name: '꼬렛', sp: 19, lv: 5, x: 6, y: 5, dx: 1, dy: 0, dist: 1, dir: 2, hp: 12, maxhp: 20, status: null, statusName: null, statusT: 0, sleeping: false, napping: false, boss: false, ally: false, npc: false, shop: false, rescue: false, outlaw: false, hostile: true, inLine: true, canHitNow: true, effects: [] },
      { id: 2, name: '구구', sp: 16, lv: 6, x: 7, y: 7, dx: 2, dy: 2, dist: 2, dir: 1, hp: 18, maxhp: 18, status: 'slp', statusName: '잠듦', statusT: 99999, sleeping: true, napping: true, boss: false, ally: false, npc: false, shop: false, rescue: false, outlaw: false, hostile: true, inLine: true, canHitNow: false, effects: [] },
    ],
    items: [{ x: 4, y: 6, name: '오렌열매', n: 1, money: 0, price: 0, dist: 1 }],
    traps: [], foot: null, dirs,
    moves: [
      { slot: 0, name: '전기쇼크', type: '전기', range: 'p', power: 40, pp: 10, max: 30, block: null, targets: [{ id: 1, name: '꼬렛', dir: 2, dist: 1 }] },
      { slot: 1, name: '울음소리', type: '노말', range: 'r', power: 0, pp: 0, max: 40, block: 'PP 없음', targets: [] },
    ],
    bag: [{ slot: 0, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null }, { slot: 1, name: '돌멩이', n: 5, desc: '', throwable: true, use: null, held: false, holdBlock: null }],
    bagMax: 24, settings: { noBumpAttack: false },
  };
  return Object.assign(s, over);
}
const find = (acts, label) => acts.find(a => a.label.includes(label));

test('full bag edits validate action scope and copy the allowed item IDs', () => {
  const rules = A.defaultRules(), catalog = { apple: {}, quest: {} };
  assert.deepEqual(rules.fullBag, { enabled: true, response: 'stop', actions: { explore: true, travel: true }, value: 0, keepOne: true, swapIds: [], skipKnownTraps: false });
  const ids = ['apple', 'apple'];
  const next = A.editRules(rules, { fullBag: { actions: { travel: false }, value: 600, swapIds: ids, skipKnownTraps: true } }, catalog);
  ids.push('quest');
  assert.deepEqual(next.fullBag.swapIds, ['apple']);
  assert.deepEqual(next.fullBag.actions, { explore: true, travel: false });
  assert.equal(next.fullBag.skipKnownTraps, true);
  for (const patch of [{ actions: { fight: true } }, { value: -1 }, { value: 1.5 }, { keepOne: 1 }, { skipKnownTraps: 'true' },
    { swapIds: 'apple' }, { swapIds: ['apple', 'unknown'] }, { swapIds: ['quest'] }, { swapIds: ['toString'] }])
    assert.equal(A.editRules(rules, { hp: { value: 90 }, fullBag: patch }, catalog), null);
  assert.deepEqual(rules, A.defaultRules());
});

test('auto-swap protects stacks, last copies and unlisted goods and requires a strict upgrade', () => {
  const catalog = { apple: { price: 50 }, oran: { price: 100 }, candy: { price: 0, dgPrice: 12000 }, gravel: { price: 40, stack: true } };
  const bag = ['gravel', 'apple', 'oran', 'oran'].map((id, slot) => ({ id, n: slot ? 1 : 5 }));
  const rule = A.defaultRules().fullBag;
  const slot = id => A.swapSlot(rule, { id }, bag, catalog);
  assert.equal(slot('candy'), -1);
  rule.swapIds = ['apple', 'gravel', 'oran'];
  assert.equal(slot('candy'), 2);
  assert.equal(slot('oran'), -1);
  rule.keepOne = false;
  assert.equal(slot('candy'), 1);
  rule.swapIds = ['oran', 'gravel'];
  assert.equal(slot('candy'), 2);
  catalog.apple.price = 100;
  assert.equal(slot('apple'), -1);
  rule.value = 12000;
  assert.equal(slot('candy'), 2);
  rule.value++;
  assert.equal(slot('candy'), -1);
});

test('underfoot actions use physical swap sizes, native stack fit and PP targets', () => {
  const s = snap({ bagMax: 3, foot: { name: '과사열매', fits: false, use: 'ppOne', n: 1 } });
  s.bag = [5, 3, 5].map((n, slot) => ({ ...s.bag[1], id: 'gravel', n, slot }));
  const options = t => A.stateJson(s).actions.filter(a => a.act.t === t);
  assert.deepEqual(options('swap').map(a => a.act.slot), [0, 1]);
  assert.match(options('swap')[0].label, /돌멩이 ×5.*과사열매/);
  assert.deepEqual(options('useFoot').map(a => a.act.move), [0, 1]);
  assert.deepEqual(options('pick'), []);
  s.me.status = 'slp';
  assert.deepEqual(options('useFoot'), []);
  s.foot = { name: '돌멩이', fits: true, n: 2 };
  assert.equal(options('pick').length, 1);
});

test('방향 이름과 상대 위치', () => {
  assert.equal(A.dirName(2), '동');
  assert.equal(A.dirName(4), '북');
  assert.equal(A.relText(2, -1), '오른쪽 2, 위 1');
  assert.equal(A.relText(0, 0), '같은 칸');
});

test('상태 칸: 층·턴·좌표·HP·배고픔·돈·계정', () => {
  const t = A.statusLines(snap()).join('\n');
  assert.match(t, /해변동굴 3층 \/ 10층/);
  assert.match(t, /턴: 12/);
  assert.match(t, /좌표 \(5,5\), 바라보는 쪽 동/);
  assert.match(t, /HP 30\/40 \(75%\), 배고픔 80\/100/);
  assert.match(t, /₽100 \(이번 탐험 \+20\)/);
  assert.match(t, /로그인 안 함/);
});

test('지도 칸: 나·적·잠든 적·도구·계단 기호와 좌표', () => {
  const lines = A.mapLines(snap());
  assert.equal(lines[0], '왼쪽 위 칸 = (3,3), 오른쪽 아래 칸 = (9,7)');
  assert.equal(lines[3], 'y=05 |#.@E..#|');
  assert.equal(lines[4], 'y=06 |#i....#|');
  assert.equal(lines[5], 'y=07 |####z##|');
  assert.equal(A.mapLines(snap({ map: { x0: 1, y0: 2, rows: ['uufu'] } }))[1], 'y=02 |??.?|');
  assert.ok(lines.some(l => l.includes('계단: (9,2), 거리 4')));
});

test('계단을 모르면 "위치 모름", 보스 층이면 "보스를 쓰러뜨려야"', () => {
  assert.match(A.stairsLine(snap({ stairs: null })), /위치 모름/);
  assert.match(A.stairsLine(snap({ stairs: { hidden: true } })), /보스를 쓰러뜨려야/);
});

test('주변 칸: 보스가 맨 앞, 적은 거리순, 잠듦·직선 표시', () => {
  const boss = { ...snap().mons[0], id: 9, name: '갸라도스', boss: true, x: 8, y: 8, dist: 3, seen: true };
  const lines = A.nearbyLines(snap({ boss }));
  assert.match(lines[0], /^★ 보스: 갸라도스/);
  const e1 = lines.findIndex(l => l.includes('E1')), e2 = lines.findIndex(l => l.includes('E2'));
  assert.match(lines[e1], /꼬렛 .*거리 1, HP 12\/20/);
  assert.match(lines[e2], /구구 .*잠듦.*낮잠/);
  assert.match(lines[e1], /직선 위 동/);
});

test('행동: 벽 쪽 이동은 이유와 함께 막히고, 적 쪽은 부딪혀 공격', () => {
  const acts = A.actions(snap());
  const north = acts.find(a => a.act.t === 'move' && a.act.dir === 4);
  assert.equal(north.disabled, true);
  assert.equal(north.why, '벽');
  const east = acts.find(a => a.act.t === 'move' && a.act.dir === 2);
  assert.match(east.label, /부딪혀 공격 → 동: 꼬렛/);
  assert.equal(east.disabled, false);
});

test('행동: 이동으로 공격하지 않는 설정이면 부딪혀 공격은 막힌다', () => {
  const east = A.actions(snap({ settings: { noBumpAttack: true } })).find(a => a.act.t === 'move' && a.act.dir === 2);
  assert.equal(east.disabled, true);
  assert.match(east.why, /방향 공격/);
});

test('행동: 기술은 대상별 버튼, PP가 없으면 이유', () => {
  const acts = A.actions(snap());
  const shock = acts.filter(a => a.act.t === 'skill' && a.act.slot === 0);
  assert.equal(shock.length, 1);
  assert.deepEqual(shock[0].act, { t: 'skill', slot: 0, dir: 2 });
  const growl = acts.find(a => a.act.t === 'skill' && a.act.slot === 1);
  assert.equal(growl.disabled, true);
  assert.equal(growl.why, 'PP 없음');
});

test('행동: 도구 사용·던지기 대상·계단 이동', () => {
  const acts = A.actions(snap());
  assert.ok(find(acts, '사용: 오렌열매'));
  assert.deepEqual(find(acts, '돌멩이 던지기 → 꼬렛 E1 (동)').act, { t: 'throw', slot: 1, dir: 2 });
  assert.match(acts.find(a => a.act.t === 'stairs').label, /계단으로 이동 \(자동, 거리 4\)/);
  const hidden = A.actions(snap({ stairs: { hidden: true } })).find(a => a.act.t === 'stairs');
  assert.equal(hidden.disabled, true);
});

test('행동: 자동 탐색은 HP 40% 이하면 막히고, 휴식은 적이 보이면 막힌다', () => {
  const low = snap(); low.me = { ...low.me, hp: 16 };
  assert.match(A.actions(low).find(a => a.act.t === 'explore').why, /40% 이하/);
  assert.equal(A.actions(snap({ mons: [snap().mons[0]] })).find(a => a.act.t === 'rest').why, '적이 보임');
  assert.match(A.autoBlock(low, 'explore'), /40% 이하/);
  assert.match(A.autoBlock(low, 'rest'), /40% 이하/);
});

test('행동: 잠든 적만 있으면 자동 전투는 막힌다', () => {
  const s = snap(); s.mons = s.mons.filter(m => m.sleeping);
  assert.match(A.autoBlock(s, 'fight'), /가까이 잠든 적/);
  s.mons[0].dist = 3;
  assert.equal(A.actions(s).find(a => a.act.t === 'fight').why, '깨어 있는 적이 안 보임');
});

const safe = (over = {}) => ({ hp: 40, maxhp: 40, belly: 80, status: null, effects: [], foes: [], ...over });
test('안전 멈춤: HP 40% 이하', () => {
  assert.match(A.safetyStop(safe(), safe({ hp: 16 })), /HP 16\/40/);
  assert.equal(A.safetyStop(safe(), safe({ hp: 17 })), null);
  assert.match(A.safetyStop(safe({ hp: 10 }), safe({ hp: 12 })), /40% 이하/);
});
test('안전 멈춤: 새 상태이상·새 효과', () => {
  assert.match(A.safetyStop(safe(), safe({ status: 'cnf' })), /새 상태이상: 혼란/);
  assert.match(A.safetyStop(safe({ status: 'cnf' }), safe({ status: 'cnf' })), /상태이상: 혼란/);
  assert.match(A.safetyStop(safe(), safe({ effects: ['도발'] })), /새 효과: 도발/);
});
test('안전 멈춤: 새 적, 가까워진 잠든 적', () => {
  const f = { id: 3, name: '모래두지', x: 9, y: 9, dist: 5, sleeping: false };
  assert.match(A.safetyStop(safe(), safe({ foes: [f] })), /새 적: 모래두지 \(9,9\)/);
  assert.equal(A.safetyStop(safe({ foes: [f] }), safe({ foes: [{ ...f, dist: 3 }] })), null);   // 이미 알던 적
  const z = { ...f, sleeping: true };
  assert.match(A.safetyStop(safe({ foes: [z] }), safe({ foes: [{ ...z, dist: 2 }] })), /가까이 잠든 적/);
  assert.match(A.safetyStop(safe({ foes: [{ ...z, dist: 2 }] }), safe({ foes: [{ ...z, dist: 1 }] })), /가까이 잠든 적/);
});
test('안전 멈춤: 배고픔', () => {
  assert.match(A.safetyStop(safe({ belly: 11 }), safe({ belly: 10 })), /배고픔 10/);
});

test('턴 묶음: 내 HP·적 HP·새 적·층 이동 요약', () => {
  const b = snap(), a = snap(); a.me = { ...a.me, hp: 25 };
  a.mons = [{ ...a.mons[0], hp: 4 }, { ...a.mons[1], id: 7, name: '꼬마돌', sleeping: false, status: null }];
  const r = A.bundle(b, a, [{ text: '피카츄의 전기쇼크!' }, { text: '꼬렛의 몸통박치기!' }]);
  assert.deepEqual(r.lines, ['피카츄의 전기쇼크!', '꼬렛의 몸통박치기!']);
  const t = r.summary.join('\n');
  assert.match(t, /내 HP 30 → 25 \(-5\), 남은 HP 25\/40/);
  assert.match(t, /꼬렛 HP 12 → 4 \(-8\), 남은 HP 4\/20/);
  assert.match(t, /새로 보인 적: 꼬마돌/);
  assert.match(t, /구구: 보이지 않게 됨/);
  const down = A.bundle(b, snap({ floor: 4 }), []);
  assert.match(down.summary[0], /3층 → 4층 \(새 지도, 계단 위치 모름\)/);
});

test('로그: 턴 번호, 층 구분선, 마지막 입력 표시', () => {
  const lines = A.logLines([{ text: 'a', turn: 1, floor: 1, n: 0 }, { text: 'b', turn: 2, floor: 1, n: 1 }, { text: 'c', turn: 0, floor: 2, n: 2 }], 1);
  assert.deepEqual(lines, ['──── 1층 ────', '[턴 1] a', '▼ 마지막 입력 이후', '[턴 2] b', '──── 2층 ────', '[턴 0] c']);
});

test('사람 몫: 감사 편지·구조 게시판·로그인은 표시, 계단 창은 아님', () => {
  assert.match(A.humanOnly('💌 감사 편지', '감사 편지만 보낼게요'), /감사 편지/);
  assert.match(A.humanOnly('📋 구조 게시판에 올리기', ''), /구조 게시판/);
  assert.match(A.humanOnly('☁ 로그인', '비밀번호'), /비밀번호/);
  assert.equal(A.humanOnly('계단', '다음 층으로 가는 계단이 있다.'), null);
  assert.equal(A.humanChoice('감사 편지를 보낸다'), true);
  assert.equal(A.humanChoice('나중에 (사람이 임무 탭에서 보내기)'), false);
});

test('입력 대기 신호', () => {
  assert.equal(A.signal({ inDungeon: true, idle: true, turn: 12 }), '턴 12 완료, 입력 대기 중');
  assert.match(A.signal({ inDungeon: true, idle: false, turn: 12 }), /처리 중/);
  assert.match(A.signal({ inDungeon: true, idle: false, auto: 'explore', turn: 3 }), /자동 행동\(탐색\)/);
});

test('JSON: 고를 수 있는 행동만', () => {
  const j = A.stateJson(snap());
  assert.ok(j.actions.length > 0);
  assert.ok(j.actions.every(a => a.act && a.label));
  assert.ok(!j.actions.some(a => a.act.t === 'move' && a.act.dir === 4));
  JSON.parse(JSON.stringify(j));
});

test('processing, dialog and automatic play do not offer manual inputs', () => {
  for (const busy of [true, false]) assert.deepEqual(A.stateJson(snap({ idle: false, busy })).actions, []);
  const auto = A.stateJson(snap({ idle: false, auto: 'explore' }));
  assert.deepEqual(auto.actions.map(a => a.act), [{ t: 'stop' }]);
});

test('all automatic inputs share the 40% cutoff and continuing hazards', () => {
  const s = snap({ mons: [snap().mons[0]] });
  for (const hp of [13, 16, 17]) {
    s.me.hp = hp;
    const offered = A.stateJson(s).actions.some(a => a.act.t === 'fight');
    assert.equal(offered, hp > 16);
    assert.equal(offered, !A.autoBlock(s, 'fight'));
  }
  s.mons = [];
  s.me.status = 'cnf';
  for (const t of ['explore', 'fight', 'rest', 'travel']) assert.match(A.autoBlock(s, t), /혼란/);
  assert.deepEqual(A.actions(s).filter(a => a.act.t === 'stairs').map(a => a.disabled), [true]);
  assert.ok(A.stateJson(s).actions.some(a => a.act.t === 'wait'));
  s.me.status = 'slp';
  assert.ok(!A.stateJson(s).actions.some(a => a.act.t === 'use'));
});

test('Paralysis and Poison permit automatic actions while independent stops still apply', () => {
  for (const status of ['par', 'psn']) {
    const s = snap({ mons: [] });
    Object.assign(s.me, { status, statusT: 15 });
    assert.equal(A.safetyStop(safe(), safe({ status })), null);
    assert.equal(A.safetyStop(safe({ status }), safe({ status })), null);
    for (const kind of ['explore', 'rest', 'travel']) assert.equal(A.autoBlock(s, kind), '');
    assert.match(A.autoBlock(s, 'fight'), /적이 안 보임/);
    s.mons = [snap().mons[0]];
    assert.equal(A.autoBlock(s, 'fight'), '');
    assert.match(A.autoBlock(s, 'rest'), /적이 보임/);
    s.me.hp = 1;
    for (const kind of ['explore', 'fight', 'rest', 'travel']) assert.match(A.autoBlock(s, kind), /HP/);
  }
});

test('a line can be clear for a throw but too long for a projectile', () => {
  const s = snap(), m = s.mons[0];
  Object.assign(m, { aligned: true, inLine: false, throwReach: true, dist: 6 });
  assert.match(A.monLine(m, { lineRange: 5, throwRange: 10 }), /직선 위 동.*기술 사거리 밖.*던지기 닿음/);
  s.moves[0].rangeLabel = 'Front 2';
  assert.match(A.actions(s).find(a => a.act.t === 'skill').label, /Front 2/);
  assert.deepEqual(A.actions(s).filter(a => a.act.t === 'throw').map(a => a.act.slot), [1]);
});

test('turn summary uses the balance once and reports the destination', () => {
  const b = snap({ money: 2563, runMoney: 19 }), a = snap({ money: 2589, runMoney: 45 });
  a.me.x++; a.turn++;
  assert.deepEqual(A.bundle(b, a, []).summary, ['돈 ₽2563 → ₽2589', '위치 (6,5) · 턴 13']);
});

test('escape and blast tooltips explain use without changing item actions', () => {
  const s = snap({ bag: [
    { slot: 0, name: '탈출구슬', use: 'escape' },
    { slot: 1, name: '폭발씨', use: 'blast' },
  ] });
  assert.match(A.itemHint('escape'), /탈출하기 전에 적이 행동할 수 있다/);
  assert.match(A.itemHint('blast'), /바라보는 방향.*1칸.*60.*대각선.*습기.*던지면 폭발하지 않는다/);
  assert.equal(A.itemHint('heal'), '');
  const actions = A.stateJson(s).actions.filter(a => ['use', 'throw'].includes(a.act.t));
  assert.deepEqual(actions, [
    { label: '사용: 탈출구슬', act: { t: 'use', slot: 0 } },
    { label: '사용: 폭발씨', act: { t: 'use', slot: 1 } },
  ]);
});

test('grouped item use retains native slots and refreshes after consuming one', () => {
  const s = snap({ bag: [
    { slot: 0, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null },
    { slot: 1, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null },
    { slot: 2, name: '사과', n: 1, desc: '', use: 'food', held: false, holdBlock: null },
  ] });
  const uses = () => A.stateJson(s).actions.filter(a => a.act.t === 'use');
  assert.deepEqual(uses().map(a => a.label), ['사용: 오렌열매 ×2', '사용: 사과']);
  assert.deepEqual(uses().map(a => a.act.slot), [0, 2]);
  assert.match(A.statusLines(s).join(' '), /가방 3\/24/);
  assert.equal(A.actions(s, { groupItems: false }).filter(a => a.act.t === 'use').length, 3);
  s.bag.shift();
  s.bag.forEach((b, i) => { b.slot = i; });
  assert.deepEqual(uses().map(a => a.label), ['사용: 오렌열매', '사용: 사과']);
  assert.deepEqual(uses().map(a => a.act.slot), [0, 1]);
});

test('group by item ID, keep whole-slot drop sizes and distinct PP targets', () => {
  const s = snap(), rock = { ...s.bag[1], id: 'rock' };
  s.bag = [5, 3, 5].map((n, slot) => ({ ...rock, n, slot }));
  s.bag.push({ ...rock, slot: 3, id: 'other', n: 1, use: 'ppOne', throwable: false });
  const before = structuredClone(s.bag);
  const acts = A.actions(s);
  assert.deepEqual(s.bag, before);
  const throws = acts.filter(a => a.act.t === 'throw');
  assert.equal(throws.length, 1);
  assert.match(throws[0].picker, /×13/);
  const drops = acts.filter(a => a.act.t === 'drop');
  assert.deepEqual(drops.map(a => a.act.slot), [0, 1, 3]);
  assert.match(drops[0].label, /×13 중 5개/);
  assert.match(drops[1].label, /×13 중 3개/);
  assert.deepEqual(acts.filter(a => a.act.t === 'use').map(a => a.act.move), [0, 1]);
});

test('grouped bag counts mark catalog stacks, including the last unit and multiple slots', () => {
  const s = snap({ bag: [
    { slot: 0, id: 'gravel', name: '자갈', n: 1, stack: true, throwable: true },
    { slot: 1, id: 'thorn', name: '쇠가시', n: 4, stack: true, throwable: true },
    { slot: 2, id: 'thorn', name: '쇠가시', n: 2, stack: true, throwable: true },
    { slot: 3, id: 'oran', name: '오랭열매', n: 1, use: 'heal' },
    { slot: 4, id: 'oran', name: '오랭열매', n: 1, use: 'heal' },
  ] });
  const actions = A.actions(s);
  assert.deepEqual(actions.filter(a => a.act.t === 'throw').map(a => a.picker), ['던지기: 자갈 ×1 (1칸)', '던지기: 쇠가시 ×6 (2칸)']);
  assert.equal(actions.find(a => a.act.t === 'use').label, '사용: 오랭열매 ×2');
  assert.deepEqual(actions.filter(a => a.act.t === 'drop').map(a => a.act.slot), [0, 1, 2, 3]);
  assert.match(A.itemHint('food', 'apple'), /50.*30\/100.*80\/100/);
  assert.equal(A.itemHint('food', 'bigapple'), '');
});

test('underfoot excludes matching IDs across quantities, preserving other slots even with identical names', () => {
  const s = snap({ foot: { id: 'gravel', n: 2, name: '자갈', fits: true } });
  s.bag = [5, 1, 2].map((n, slot) => ({ slot, id: slot === 1 ? 'other' : 'gravel', name: '자갈', n, stack: true }));
  for (const groupItems of [true, false]) {
    const swaps = A.actions(s, { groupItems }).filter(a => a.act.t === 'swap');
    assert.deepEqual(swaps.map(a => a.act.slot), [1]);
  }
  s.bag[1].id = 'gravel';
  assert.equal(A.actions(s).some(a => a.act.t === 'swap'), false);
});

test('clear weather, EXP variants and full-map coverage appear independently of stairs', () => {
  const s = snap({ stairs: null });
  s.me.exp = { have: 14, need: 60, nextLevel: 9 };
  const status = () => A.statusLines(s).join(' ');
  assert.match(status(), /EXP 14\/60 → Lv9/);
  assert.match(status(), /맑음/);
  assert.match(A.mapLines(s).join(' '), /위치 모름.*벽 포함.*15\.3%/);
  s.weather = '비';
  s.me.exp = { capped: true };
  assert.match(status(), /최고 레벨.*날씨·필드: 비/);
  s.me.exp = { disabled: true };
  assert.match(status(), /경험치 없음/);
  assert.doesNotMatch(status(), /undefined/);
});

test('enemy IDs agree across sorting, targets and turn summaries', () => {
  const s = snap(), after = snap();
  after.mons.reverse();
  after.mons[1].hp--;
  assert.match(A.nearbyLines(after).join(' '), /E1 꼬렛.*E2 구구/);
  for (const t of ['move', 'attack', 'skill', 'throw']) {
    assert.ok(A.actions(s).some(a => a.act.t === t && /꼬렛 E1/.test(a.label)));
  }
  assert.match(A.bundle(s, after, []).summary.join(' '), /E1 꼬렛 HP 12 → 11/);
});

test('a visible defeat identifies only that spawn, even when another identical foe vanishes', () => {
  const before = snap(), after = snap({ mons: [] });
  before.mons[1].name = before.mons[0].name;
  const event = { text: 'E2 꼬렛을 쓰러뜨렸다!', defeated: { id: 2, name: '꼬렛' } };
  const result = A.bundle(before, after, [event]);
  assert.deepEqual(result.lines, [event.text]);
  assert.deepEqual(result.summary, ['E2 꼬렛: 쓰러뜨림', 'E1 꼬렛: 보이지 않게 됨 (결과 불명)']);
  const again = A.bundle(after, snap({ mons: [before.mons[0]] }), []);
  assert.match(again.summary.join(' '), /새로 보인 적.*꼬렛 E1/);
  const unconfirmed = A.bundle(before, after, [{ text: event.text }]);
  assert.ok(unconfirmed.summary.every(line => line.includes('결과 불명')));
});

test('dialogs label the completed result independently of the current turn signal', () => {
  const result = { turn: 12, label: '대기' };
  const modal = { title: '가방' };
  assert.equal(A.bundleTitle(result, modal), '마지막 완료 턴 12 · 대기');
  assert.match(A.signal({ inDungeon: true, turn: 13, modal }), /턴 13: 창 응답 대기/);
  assert.equal(A.bundleTitle(result, null), '이번 턴 묶음: 대기 (턴 12)');
});

test('status names only confirmed moves and reports even a zero-turn automatic command', () => {
  const s = snap({ learnedMoves: [], lastAuto: null });
  const status = () => A.statusLines(s).join(' ');
  assert.doesNotMatch(status(), /새로 배운 기술|직전 자동 행동/);
  s.learnedMoves = ['메탈클로', '전광석화'];
  s.lastAuto = { kind: 'explore', turns: 0 };
  assert.match(status(), /새로 배운 기술: 메탈클로, 전광석화/);
  assert.match(status(), /직전 자동 행동: 탐색 · 0턴/);
  assert.deepEqual(A.stateJson(s).learnedMoves, s.learnedMoves);
  assert.deepEqual(A.stateJson(s).lastAuto, s.lastAuto);
});

test('English labels, readiness and warnings retain the same action keys and targets', () => {
  const source = require('node:fs').readFileSync(require.resolve('../js/agent-core.js'), 'utf8');
  const en = require('node:vm').runInNewContext(source + '\nAgentCore;', { L: (ko, english) => english });
  const s = snap();
  assert.equal(en.dirName(2), 'east');
  assert.equal(en.bundleTitle({ turn: 4, label: 'Wait' }, {}), 'Last completed turn 4 · Wait');
  assert.match(en.bundle(s, snap({ mons: [] }), [{ text: '', defeated: { id: 1, name: 'Rattata' } }]).summary.join(' '),
    /E1 Rattata: Defeated.*E2 .*outcome unknown/);
  for (const n of [0, 1, 5]) {
    const lines = en.statusLines(snap({ learnedMoves: ['Metal Claw'], lastAuto: { kind: 'rest', turns: n } }));
    assert.ok(lines.includes('Newly learned: Metal Claw'));
    assert.ok(lines.includes(`Last auto action: rest · ${n} ${n === 1 ? 'turn' : 'turns'}`));
  }
  assert.match(en.itemHint('escape'), /Enemies can act before you escape/);
  assert.match(en.itemHint('blast'), /60 fixed damage.*1 tile.*direction you face.*diagonals.*Damp.*Throwing.*no explosion/);
  assert.equal(en.signal({ inDungeon: true, idle: true, turn: 9 }), 'Turn 9 complete, waiting for input');
  assert.match(en.statusLines(s).join(' '), /facing east.*Weather and terrain: Clear/);
  assert.match(en.safetyStop(safe(), safe({ status: 'cnf' })), /New condition: Confused/);
  assert.match(en.humanOnly('Rescue board', ''), /Public post/);
  const keys = core => JSON.stringify(core.stateJson(s).actions.map(({ act: { why, ...act } }) => act));
  assert.equal(keys(en), keys(A));
  assert.match(en.actions(s).find(a => a.act.t === 'throw').label, /Throw 돌멩이 at 꼬렛 E1 \(east\)/);
});

test('empty moves retain their native direction, block and PP details', () => {
  const s = snap();
  s.moves = ['f', 'p', 'r', 's'].map((range, slot) => ({ ...s.moves[0], range, slot, targets: [] }));
  const moves = A.actions(s).filter(a => a.act.t === 'skill');
  assert.deepEqual(moves.map(a => a.act.dir), [2, 2, undefined, undefined]);
  for (const move of moves.slice(0, 3)) assert.match(move.label, /^전기쇼크 · 보이는 대상 없음.*보통 PP 1 소모.*PP 10\/30/);
  assert.match(moves[0].label, /동쪽으로 사용/);
  assert.doesNotMatch(moves[2].label, /쪽으로 사용/);
  assert.doesNotMatch(moves[3].label, /대상 없음/);
  s.moves[0].block = 'PP 없음';
  const blocked = A.actions(s).find(a => a.act.t === 'skill');
  assert.equal(blocked.why, 'PP 없음');
  assert.doesNotMatch(blocked.label, /쪽으로 사용/);
});

test('Nearby separates each target, corner blocks, and usable damaging moves', () => {
  const s = snap(), [near, far] = s.mons;
  Object.assign(near, { dir: 3, dy: -1, y: 4, boss: true, seen: true });
  s.dirs[3].diag = false;
  s.boss = near;
  s.moves = [
    { ...s.moves[0], name: '전광석화', range: 'f' },
    { ...s.moves[0], name: '메탈클로', range: 'f', targets: [] },
    { ...s.moves[0], name: '페인트', targets: [{ id: far.id }] },
    { ...s.moves[0], block: 'PP 없음' },
    { ...s.moves[1], block: null, targets: [{ id: near.id }] },
  ];
  assert.deepEqual(A.attackReach(s, near), { hits: ['전광석화'], blocked: ['기본 공격', '메탈클로'] });
  assert.deepEqual(A.attackReach(s, far), { hits: ['페인트'], blocked: [] });
  assert.match(A.nearbyLines(s)[0], /닿는 공격 \(전광석화\) · 벽 모서리에 막힘 \(기본 공격, 메탈클로\)/);
  s.boss.seen = false;
  assert.doesNotMatch(A.nearbyLines(s)[0], /기본 공격|전광석화|메탈클로/);
});

test('Flinch keeps the main condition and its tooltip, then clears independently', () => {
  const s = snap();
  Object.assign(s.me, { status: 'psn', statusT: 4, flinch: true });
  const lines = () => A.statusLines(s, (line, tip) => line + tip).join('\n');
  assert.match(lines(), /독 4턴, 풀죽음.*복슝열매.*\n.*도구를 사용하지 못한 채/);
  assert.ok(A.stateJson(s).actions.some(a => a.act.t === 'use'));
  s.me.flinch = false;
  assert.match(lines(), /독 4턴.*복슝열매/);
  assert.doesNotMatch(lines(), /풀죽음|사용하지 못한 채/);
});

test('a blocked corner warns on both controls while a forward attack stays legal', () => {
  const s = snap();
  s.dirs[1].creature = s.dirs[2].creature;
  s.dirs[2].creature = null;
  s.dirs[1].diag = false;
  s.me.dir = 1;
  const acts = A.actions(s);
  const bump = acts.find(a => a.act.t === 'move' && a.act.dir === 1);
  const forward = acts.find(a => a.act.t === 'attack');
  assert.ok(bump.disabled && !forward.disabled);
  assert.match(bump.why, /벽 모서리.*기본 공격.*기술/);
  assert.ok(forward.label.includes(bump.why));
  assert.doesNotMatch(forward.label, /앞에 적 없음/);
  assert.deepEqual(forward.act, { t: 'attack' });
});

test('automation edits validate every field atomically and never alter defaults', () => {
  const rules = A.defaultRules();
  const edited = A.editRules(rules, { hp: { value: 25, actions: { travel: false } }, belly: { response: 'popup' } });
  assert.deepEqual(edited.hp.actions, { fight: true, explore: true, travel: false, rest: true });
  assert.equal(edited.belly.response, 'popup');
  for (const patch of [null, [], { unknown: {} }, JSON.parse('{"__proto__":{}}'),
    { hp: { actions: { wait: true } } }, { hp: { actions: { fight: 1 } } }, { status: { value: 0 } },
    { sleeper: { value: 0 } }, { hp: { value: 101 } }, { belly: { value: -1 } },
    { hp: { value: 0.5 } }, { hp: { value: '40' } }, { hp: { enabled: 'false' } },
    { hp: { value: 10 }, status: { response: 'ignore' } }]) assert.equal(A.editRules(rules, patch), null);
  assert.deepEqual(rules, A.defaultRules());
  assert.deepEqual(A.describeRules().map(r => r.id), Object.keys(rules));
});

test('HP switches use the actual command and preserve strict native combat cutoff', () => {
  const rules = A.defaultRules(), enemy = { id: 1 };
  const allowed = (hp, kind, foes = []) => !A.autoDecision(rules, safe({ hp, maxhp: 100, foes }), kind).why;
  for (const hp of [29, 30, 31, 39, 40, 41]) {
    assert.equal(allowed(hp, 'fight', [enemy]), hp > 40);
    assert.equal(allowed(hp, 'explore', [enemy]), hp > 40);
  }
  rules.hp.actions.fight = false;
  for (const hp of [29, 30, 31, 39, 40, 41]) {
    assert.equal(allowed(hp, 'fight', [enemy]), hp >= 30);
    assert.equal(allowed(hp, 'explore', [enemy]), hp >= 30);
    assert.equal(allowed(hp, 'explore'), hp > 40);
  }
  rules.hp.actions.rest = false;
  assert.equal(allowed(4, 'rest'), true);
  assert.equal(allowed(4, 'rest', [{ sleeping: true }]), false);
  assert.equal(allowed(3, 'travel'), false);
  rules.hp.actions.travel = false;
  assert.equal(allowed(3, 'travel'), true);
  rules.exploreFight.enabled = true;
  assert.equal(allowed(70, 'fight', [enemy]), true);
  assert.equal(allowed(70, 'explore', [enemy]), false);
});

test('damage and facing preferences are opt-in, without alert responses or per-action overrides', () => {
  const defaults = A.defaultRules();
  for (const id of ['ignoreStatusDamage', 'preferManualFacing']) {
    assert.deepEqual(defaults[id], { enabled: false });
    assert.deepEqual(A.describeRules().find(r => r.id === id).actions, id === 'preferManualFacing' ? ['skill'] : ['explore', 'travel', 'rest']);
    const edited = A.editRules(defaults, { [id]: { enabled: true } });
    assert.deepEqual(edited[id], { enabled: true });
    for (const patch of [{ enabled: 1 }, { response: 'popup' }, { actions: { fight: true } }])
      assert.equal(A.editRules(defaults, { [id]: patch }), null);
  }
  for (const id of ['ignorePoisonDamage', 'ignoreBurnDamage']) assert.equal(Object.hasOwn(defaults, id), false);
  assert.deepEqual(defaults, A.defaultRules());
});

test('Burn bypasses status alerts only for noncombat automatic turns', () => {
  const rules = A.defaultRules(), cur = safe({ status: 'brn' });
  const reasons = (kind, target) => A.autoDecision(rules, cur, kind, { target }).hits.map(h => h.id);
  assert.deepEqual(reasons('travel'), ['status']);
  rules.status.response = 'popup';
  rules.ignoreStatusDamage.enabled = true;
  for (const kind of ['explore', 'rest', 'travel']) assert.deepEqual(reasons(kind), []);
  for (const kind of ['explore', 'fight']) assert.deepEqual(reasons(kind, true), ['status']);
  assert.deepEqual(A.matches(rules, cur).map(h => h.response), ['popup']);
  cur.status = 'cnf';
  assert.deepEqual(reasons('explore'), ['status']);
});

test('nearby sleepers use Chebyshev distance and the proposed exploration tile', () => {
  const rules = A.defaultRules();
  const cur = safe({ foes: [{ id: 3, x: 6, y: 6, dist: 3, sleeping: true }] });
  const ids = step => A.matches(rules, cur, { step }).map(h => h.id);
  assert.deepEqual(ids({ fx: 4, fy: 4 }), ['sleeper']);
  assert.deepEqual(ids({ fx: 3, fy: 4 }), []);
  rules.sleeper.value = 1;
  assert.deepEqual(ids({ fx: 4, fy: 4 }), []);
  rules.sleeper.enabled = false;
  assert.deepEqual(ids({ fx: 5, fy: 5 }), []);
  assert.equal(rules.avoidSleep.enabled, true);
});

test('events combine with persistent rules, retain identities and clear independently', () => {
  const rules = A.defaultRules();
  rules.belly.value = 15;
  rules.enemy.response = 'popup';
  const base = safe({ effects: ['도발'], belly: 15.1 });
  const cur = safe({ effects: ['도발', '하품'], belly: 15, status: 'cnf', forced: true, foes: [{ id: 8 }] });
  const hits = A.matches(rules, cur, { base });
  assert.deepEqual(hits.map(h => h.id), ['status', 'forced', 'enemy', 'effect', 'belly']);
  assert.match(hits[0].why, /혼란/);
  assert.equal(hits[2].response, 'popup');
  const active = new Set(hits.map(h => h.key));
  assert.deepEqual(A.matches(rules, safe(), { active }), []);
  rules.status.enabled = false;
  const next = safe({ ...cur, foes: [{ id: 8 }, { id: 9 }] });
  const fresh = A.matches(rules, next, { base: cur, active }).filter(h => !active.has(h.key));
  assert.deepEqual(fresh.map(h => h.key), ['enemy/9']);
  assert.deepEqual(A.matches(rules, next, { base: next }).map(h => h.id), ['forced']);
});

test('only the acknowledgment for the visible alert is offered', () => {
  const s = snap({ idle: false, automation: { popup: { token: 7 } } });
  assert.deepEqual(A.stateJson(s).actions.map(a => a.act), [{ t: 'acknowledge', token: 7 }]);
  s.automation.deferred = true;
  assert.deepEqual(A.stateJson(s).actions, []);
});
