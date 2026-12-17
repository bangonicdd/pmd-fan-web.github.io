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
    map: { x0: 3, y0: 3, rows: ['wwwwwww', 'wfffffw', 'wfffffw', 'wfffffw', 'wwwwwww'] },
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
    bag: [{ slot: 0, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null }, { slot: 1, name: '돌멩이', n: 5, desc: '', use: null, held: false, holdBlock: null }],
    bagMax: 24, settings: { noBumpAttack: false },
  };
  return Object.assign(s, over);
}
const find = (acts, label) => acts.find(a => a.label.includes(label));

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
  assert.equal(lines[3], '#.@E..#');   // y=5: 나 (5,5), 적 (6,5)
  assert.equal(lines[4], '#i....#');   // y=6: 도구 (4,6)
  assert.equal(lines[5], '####z##');   // y=7: 잠든 적 (7,7)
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
  assert.deepEqual(find(acts, '던지기: 돌멩이 ×5 → 꼬렛').act, { t: 'throw', slot: 1, dir: 2 });
  assert.match(acts.find(a => a.act.t === 'stairs').label, /계단으로 이동 \(자동, 거리 4\)/);
  const hidden = A.actions(snap({ stairs: { hidden: true } })).find(a => a.act.t === 'stairs');
  assert.equal(hidden.disabled, true);
});

test('행동: 자동 탐색은 HP 40% 이하면 막히고, 휴식은 적이 보이면 막힌다', () => {
  const low = snap(); low.me = { ...low.me, hp: 16 };
  assert.match(A.actions(low).find(a => a.act.t === 'explore').why, /40% 이하/);
  assert.equal(A.actions(snap()).find(a => a.act.t === 'rest').why, '적이 보임');
  assert.match(A.autoBlock(low, 'explore'), /40% 이하/);
  assert.equal(A.autoBlock(low, 'rest'), null);
});

test('행동: 잠든 적만 있으면 자동 전투는 막힌다', () => {
  const s = snap(); s.mons = s.mons.filter(m => m.sleeping);
  assert.equal(A.actions(s).find(a => a.act.t === 'fight').why, '깨어 있는 적이 안 보임');
});

const safe = (over = {}) => ({ hp: 40, maxhp: 40, belly: 80, status: null, effects: [], foes: [], ...over });
test('안전 멈춤: HP 40% 이하', () => {
  assert.match(A.safetyStop(safe(), safe({ hp: 16 })), /HP 16\/40/);
  assert.equal(A.safetyStop(safe(), safe({ hp: 17 })), null);
  assert.equal(A.safetyStop(safe({ hp: 10 }), safe({ hp: 12 }), { kind: 'rest' }), null);   // 휴식은 HP가 낮아도 계속
});
test('안전 멈춤: 새 상태이상·새 효과', () => {
  assert.match(A.safetyStop(safe(), safe({ status: 'psn' })), /새 상태이상: 독/);
  assert.equal(A.safetyStop(safe({ status: 'psn' }), safe({ status: 'psn' })), null);
  assert.match(A.safetyStop(safe(), safe({ effects: ['도발'] })), /새 효과: 도발/);
});
test('안전 멈춤: 새 적, 가까워진 잠든 적', () => {
  const f = { id: 3, name: '모래두지', x: 9, y: 9, dist: 5, sleeping: false };
  assert.match(A.safetyStop(safe(), safe({ foes: [f] })), /새 적: 모래두지 \(9,9\)/);
  assert.equal(A.safetyStop(safe({ foes: [f] }), safe({ foes: [{ ...f, dist: 3 }] })), null);   // 이미 알던 적
  const z = { ...f, sleeping: true };
  assert.match(A.safetyStop(safe({ foes: [z] }), safe({ foes: [{ ...z, dist: 2 }] })), /가까이 잠든 적/);
  assert.equal(A.safetyStop(safe({ foes: [{ ...z, dist: 2 }] }), safe({ foes: [{ ...z, dist: 1 }] })), null);   // 시작할 때 이미 가까이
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
  assert.match(A.signal({ inDungeon: true, idle: false, auto: 'explore', turn: 3 }), /자동 행동\(explore\)/);
});

test('JSON: 고를 수 있는 행동만', () => {
  const j = A.stateJson(snap());
  assert.ok(j.actions.length > 0);
  assert.ok(j.actions.every(a => a.act && a.label));
  assert.ok(!j.actions.some(a => a.act.t === 'move' && a.act.dir === 4));
  JSON.parse(JSON.stringify(j));
});

test('행동: 같은 이름 도구가 둘이면 가방 번호를 붙여 구분한다', () => {
  const s = snap({ bag: [
    { slot: 0, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null },
    { slot: 1, name: '오렌열매', n: 1, desc: '', use: 'heal', held: false, holdBlock: null },
    { slot: 2, name: '사과', n: 1, desc: '', use: 'food', held: false, holdBlock: null },
  ] });
  const uses = A.actions(s).filter(a => a.act.t === 'use').map(a => a.label);
  assert.ok(uses.includes('사용: 오렌열매 (가방 1번)'));
  assert.ok(uses.includes('사용: 오렌열매 (가방 2번)'));
  assert.ok(uses.includes('사용: 사과'));
});
