// AI·텍스트 모드의 순수 함수 (fork: ?agent=1)
// 던전이 내보낸 상태 자료(Dungeon.agent.snapshot())를 글·행동 목록·턴 묶음·안전 멈춤 판단으로 바꾼다.
// DOM·게임 전역을 쓰지 않아 Node에서 그대로 시험할 수 있다 (window가 없으면 module.exports)
'use strict';

const AgentCore = (() => {
  // DIRS (js/defs.js) 순서: 0 남, 1 남동, 2 동, 3 북동, 4 북, 5 북서, 6 서, 7 남서 (y는 아래로 늘어난다)
  const DIR_NAMES = ['남', '남동', '동', '북동', '북', '북서', '서', '남서'];
  const DIR_ARROWS = ['↓', '↘', '→', '↗', '↑', '↖', '←', '↙'];
  const STATUS_KO = { psn: '독', brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', cnf: '혼란' };
  const SAFE_HP = 0.4;          // 자동 행동은 HP가 이 비율 이하면 멈춘다
  const SLEEP_NEAR = 2;         // 잠든 적이 이 거리 안으로 들어오면 멈춘다 (건드리지 않게)
  const HUNGRY = 10;            // 배고픔이 이 값 이하로 새로 내려가면 멈춘다
  const RANGE_NAMES = { f: '앞 1칸', p: '직선', r: '주변 3칸', s: '자신' };

  const dirName = d => (d == null ? '' : DIR_NAMES[d]);
  // 상대 위치: dx>0 오른쪽(동), dy>0 아래(남)
  function relText(dx, dy) {
    if (!dx && !dy) return '같은 칸';
    const out = [];
    if (dx) out.push(`${dx > 0 ? '오른쪽' : '왼쪽'} ${Math.abs(dx)}`);
    if (dy) out.push(`${dy > 0 ? '아래' : '위'} ${Math.abs(dy)}`);
    return out.join(', ');
  }
  const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
  const hpText = c => `HP ${c.hp}/${c.maxhp}`;
  const statusText = c => (c.status ? `${c.statusName || STATUS_KO[c.status] || c.status}${c.statusT && c.statusT < 9999 ? ` ${c.statusT}턴` : ''}` : '');

  // ── 상태 ──
  function statusLines(s) {
    const me = s.me;
    const fx = [me.statusName || (me.status && STATUS_KO[me.status]) ? statusText(me) : null, ...me.effects.map(e => `${e.name} ${e.turns}턴`), me.bound ? `갇힘 ${me.bound}턴` : null].filter(Boolean);
    return [
      `던전: ${s.dungeon.name} ${s.floor}층${s.dungeon.endless ? '' : ` / ${s.dungeon.floors}층`}${s.hard ? ' (어려움)' : ''}`,
      `턴: ${s.turn} (이 탐험 전체 ${s.turns})`,
      `나: ${me.name} Lv${me.lv}, 좌표 (${me.x},${me.y}), 바라보는 쪽 ${dirName(me.dir)} ${DIR_ARROWS[me.dir]}`,
      `HP ${me.hp}/${me.maxhp} (${pct(me.hp, me.maxhp)}%), 배고픔 ${me.belly}/${me.bellyMax}`,
      `상태: ${fx.length ? fx.join(', ') : '없음'}${me.stages && me.stages.length ? ` · 능력 변화 ${me.stages.map(t => `${t.name} ${t.v > 0 ? '+' : ''}${t.v}`).join(', ')}` : ''}`,
      `지닌 물건: ${me.held || '없음'} · 가방 ${s.bag.length}/${s.bagMax}`,
      `돈: ₽${s.money}${s.runMoney ? ` (이번 탐험 +${s.runMoney})` : ''}`,
      ...(s.weather || s.terrain ? [`날씨·필드: ${[s.weather, s.terrain].filter(Boolean).join(', ')}`] : []),
      ...(s.party.length ? [`동료: ${s.party.map(a => `${a.name} Lv${a.lv} ${a.fainted ? '쓰러짐' : `HP ${a.hp}/${a.maxhp}`}`).join(' · ')}`] : []),
      `계정: ${s.account ? `${s.account} (로그인됨)` : '로그인 안 함 (게스트)'}`,
    ];
  }

  // ── 지도 ── 칸 코드 u 모름 / w 벽 / f 보이는 바닥 / e 와 본 바닥 / l 웅덩이
  const CELL = { u: ' ', w: '#', f: '.', e: ',', l: '~' };
  function mapLines(s) {
    const { x0, y0, rows } = s.map;
    const g = rows.map(r => r.split('').map(c => CELL[c] ?? '?'));
    const put = (x, y, ch) => { const r = g[y - y0]; if (r && x - x0 >= 0 && x - x0 < r.length) r[x - x0] = ch; };
    for (const t of s.traps) put(t.x, t.y, '^');
    if (s.stairs && s.stairs.x != null) put(s.stairs.x, s.stairs.y, '>');
    for (const i of s.items) put(i.x, i.y, i.money ? '$' : 'i');
    for (const m of s.mons) put(m.x, m.y, m.boss ? 'B' : m.ally ? 'A' : m.npc ? 'N' : m.sleeping ? 'z' : 'E');
    put(s.me.x, s.me.y, '@');
    const w = rows[0] ? rows[0].length : 0;
    return [
      `왼쪽 위 칸 = (${x0},${y0}), 오른쪽 아래 칸 = (${x0 + w - 1},${y0 + rows.length - 1})`,
      ...g.map(r => r.join('')),
      '기호: @ 나 · E 적 · z 잠든 적 · B 보스 · A 동료 · N 말 걸 상대 · i 도구 · $ 돈 · > 계단 · ^ 함정 · # 벽 · . 보이는 바닥 · , 와 본 바닥 · ~ 물/용암 · 빈칸 모름',
      stairsLine(s),
    ];
  }
  function stairsLine(s) {
    if (!s.stairs) return '계단: 위치 모름 (이 층 지도는 새로 생김)';
    if (s.stairs.hidden) return '계단: 보스를 쓰러뜨려야 나타남';
    return `계단: (${s.stairs.x},${s.stairs.y}), ${s.stairs.here ? '지금 계단 위' : `거리 ${s.stairs.dist}`}`;
  }

  // ── 주변 ──
  function monLine(m) {
    const tags = [statusText(m), m.napping ? '낮잠 (건드리지 않으면 계속 잠)' : '', m.outlaw ? '수배범' : '', m.inLine ? `직선 위 ${dirName(m.dir)} (원거리 기술·던지기 닿음)` : '직선 아님', m.canHitNow ? '지금 칠 수 있음' : '',
      ...m.effects.map(e => `${e.name} ${e.turns}턴`)].filter(Boolean);
    return `${m.name} Lv${m.lv} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, 거리 ${m.dist}, ${hpText(m)}${tags.length ? ' · ' + tags.join(' · ') : ''}`;
  }
  function nearbyLines(s) {
    const out = [];
    if (s.boss) out.push(`★ 보스: ${s.boss.seen ? monLine(s.boss) : `${s.boss.name} ${hpText(s.boss)} (지금 보이지 않음)`}`);
    const foes = s.mons.filter(m => m.hostile && !m.boss).sort((a, b) => a.dist - b.dist);
    out.push(foes.length ? `적 ${foes.length}:` : '보이는 적: 없음');
    foes.forEach((m, k) => out.push(`  E${k + 1} ${monLine(m)}`));
    const allies = s.mons.filter(m => m.ally), npcs = s.mons.filter(m => m.npc);
    if (allies.length) out.push(`동료: ${allies.map(m => `${m.name} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, ${hpText(m)}`).join(' · ')}`);
    if (npcs.length) out.push(`말 걸 상대: ${npcs.map(m => `${m.name}${m.rescue ? ' (구조 대상)' : m.shop ? ' (상점)' : ''} (${m.x},${m.y}) 거리 ${m.dist}`).join(' · ')}`);
    out.push(s.items.length ? `도구: ${s.items.slice().sort((a, b) => a.dist - b.dist).map(i => `${i.money ? `₽${i.money}` : i.name}${i.n > 1 ? ` ×${i.n}` : ''}${i.price ? ` (상품 ₽${i.price})` : ''} (${i.x},${i.y}) 거리 ${i.dist}`).join(' · ')}` : '보이는 도구: 없음');
    if (s.traps.length) out.push(`아는 함정: ${s.traps.map(t => `${t.name} (${t.x},${t.y}) 거리 ${t.dist}`).join(' · ')}`);
    if (s.foot) out.push(`발밑: ${s.foot.name}${s.foot.n > 1 ? ` ×${s.foot.n}` : ''}`);
    return out;
  }

  // ── 할 수 있는 행동 ── { group, label, act, disabled, why }
  function actions(s) {
    const out = [], me = s.me, add = (group, label, act, why) => out.push({ group, label, act, disabled: !!why, why: why || '' });
    const hostiles = s.mons.filter(m => m.hostile), awake = hostiles.filter(m => !m.sleeping), lowHp = me.hp <= me.maxhp * SAFE_HP;
    for (const d of s.dirs) {
      const nm = dirName(d.dir), at = `(${d.x},${d.y})`, c = d.creature;
      const tail = [d.trap ? `⚠ 함정 ${d.trap}` : '', d.stairs ? '계단' : ''].filter(Boolean).join(', ');
      let label = `이동 ${DIR_ARROWS[d.dir]} ${nm} ${at}${tail ? ` (${tail})` : ''}`, why = '';
      if (c && c.hostile) {
        label = `부딪혀 공격 ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}${c.sleeping ? ' (잠든 적을 깨움)' : ''}`;
        if (!d.diag) why = '벽 모서리라 대각선으로 닿지 않음';
        else if (s.settings.noBumpAttack) why = '설정상 이동으로는 공격하지 않음 (방향 공격을 쓴다)';
      } else if (c && c.ally) label = `자리 바꾸기 ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (c && c.npc) label = `말 걸기 ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (d.wall) why = '벽';
      else if (!d.diag) why = '벽 모서리라 대각선으로 못 감';
      else if (me.bound) why = `갇혀 있음 (${me.bound}턴)`;
      else if (!d.passable) why = d.liquid ? `${d.liquid}라 못 들어감` : '못 감';
      else if (c) why = `${c.name}이(가) 막고 있음`;
      add('이동', label, { t: 'move', dir: d.dir }, why);
    }
    const adj = s.dirs.filter(d => d.creature && d.creature.hostile && d.diag);
    for (const d of adj) add('공격', `공격 ${DIR_ARROWS[d.dir]} ${dirName(d.dir)}: ${d.creature.name}${d.creature.sleeping ? ' (잠든 적을 깨움)' : ''}`, { t: 'attack', dir: d.dir });
    add('공격', `바라보는 쪽(${dirName(me.dir)})으로 공격${adj.some(d => d.dir === me.dir) ? '' : ' (앞에 적 없음)'}`, { t: 'attack' });
    for (const m of s.moves) {
      const base = `${m.name} [${m.type} ${RANGE_NAMES[m.range] || m.range}${m.power ? ` 위력 ${m.power}` : ''}, PP ${m.pp}/${m.max}]`;
      if (m.block) { add('기술', base, { t: 'skill', slot: m.slot }, m.block); continue; }
      if (m.range === 'r' || m.range === 's') {
        add('기술', `${base}${m.range === 'r' ? (m.targets.length ? ` → 닿는 적 ${m.targets.map(t => t.name).join(', ')}` : ' (닿는 적 없음)') : ''}`, { t: 'skill', slot: m.slot });
        continue;
      }
      for (const t of m.targets) add('기술', `${base} → ${t.name} (${dirName(t.dir)}, 거리 ${t.dist})`, { t: 'skill', slot: m.slot, dir: t.dir });
      if (!m.targets.length) add('기술', `${base} → 바라보는 쪽(${dirName(me.dir)}) (닿는 적 없음)`, { t: 'skill', slot: m.slot, dir: me.dir });
    }
    const throwDirs = s.dirs.filter(d => d.throwHit && d.throwHit.hostile);
    const footBlock = s.foot ? '발밑에 이미 도구가 있음' : s.stairs && s.stairs.here ? '계단 위에는 내려놓을 수 없음' : '';
    const nameCount = {};
    for (const b of s.bag) nameCount[b.name] = (nameCount[b.name] || 0) + 1;
    for (const b of s.bag) {
      const nm = `${b.name}${b.n > 1 ? ` ×${b.n}` : ''}${nameCount[b.name] > 1 ? ` (가방 ${b.slot + 1}번)` : ''}`;
      if (b.use === 'ppOne') s.moves.forEach(m => add('도구', `사용: ${nm} → ${m.name} PP ${m.pp}/${m.max}`, { t: 'use', slot: b.slot, move: m.slot }));
      else if (b.use) add('도구', `사용: ${nm}`, { t: 'use', slot: b.slot });
      for (const d of throwDirs) add('도구', `던지기: ${nm} → ${d.throwHit.name} (${dirName(d.dir)})`, { t: 'throw', slot: b.slot, dir: d.dir });
      if (!b.use && !throwDirs.length) add('도구', `던지기: ${nm} → 바라보는 쪽(${dirName(me.dir)}) (맞을 적 없음)`, { t: 'throw', slot: b.slot, dir: me.dir });
      if (b.held) add('도구', `지니기: ${nm} (턴 안 씀)`, { t: 'hold', slot: b.slot }, b.holdBlock || '');
      add('도구', `내려놓기: ${nm}`, { t: 'drop', slot: b.slot }, footBlock);
    }
    if (s.foot) add('도구', `줍기: ${s.foot.name}`, { t: 'pick' }, s.bag.length >= s.bagMax ? '가방이 가득 참' : '');
    const st = s.stairs;
    add('계단', st && st.here ? '계단 사용 (확인 창이 열림)' : st && st.x != null ? `계단으로 이동 (자동, 거리 ${st.dist})` : '계단', { t: 'stairs' },
      !st ? '아직 계단을 못 찾음' : st.hidden ? '보스를 쓰러뜨려야 나타남' : '');
    add('기타', '대기 (한 턴)', { t: 'wait', why: '직접 고름' });
    add('기타', awake.length ? '자동 탐색 → 깨어 있는 적이 있어 자동 전투 한 턴' : '자동 탐색 (안전 멈춤 켬)', { t: 'explore' }, lowHp ? `HP ${pct(me.hp, me.maxhp)}% (40% 이하)라 자동으로 움직이지 않음` : '');
    add('기타', '자동 전투 한 턴 (잠든 적 제외)', { t: 'fight' }, !awake.length ? '깨어 있는 적이 안 보임' : me.hp < me.maxhp * 0.3 ? 'HP가 너무 낮음 (직접 고른다)' : '');
    add('기타', '휴식 (HP·상태가 돌아올 때까지 대기)', { t: 'rest' }, hostiles.length ? '적이 보임' : me.hp >= me.maxhp && !me.status ? '휴식할 필요 없음' : me.belly <= 0 ? '배가 고파서 쉴 수 없음' : '');
    s.dirs.forEach(d => add('방향', `방향만 ${DIR_ARROWS[d.dir]} ${dirName(d.dir)} (턴 안 씀)`, { t: 'face', dir: d.dir }, d.dir === me.dir ? '이미 그쪽을 봄' : ''));
    return out;
  }

  // ── 안전 멈춤 (자동 행동 중) ── base: 자동 행동을 시작할 때, cur: 지금. 멈출 이유 글, 없으면 null
  function safetyStop(base, cur, opts = {}) {
    if (!base || !cur) return null;
    if (opts.kind !== 'rest' && cur.hp <= cur.maxhp * SAFE_HP) return `HP ${cur.hp}/${cur.maxhp} (40% 이하)`;
    if (cur.status && cur.status !== base.status) return `새 상태이상: ${STATUS_KO[cur.status] || cur.status}`;
    const newFx = cur.effects.filter(e => !base.effects.includes(e));
    if (newFx.length) return `새 효과: ${newFx.join(', ')}`;
    const had = new Set(base.foes.map(f => f.id));
    const fresh = cur.foes.filter(f => !had.has(f.id));
    if (fresh.length) return `새 적: ${fresh.map(f => `${f.name} (${f.x},${f.y})`).join(', ')}`;
    const nearBefore = new Set(base.foes.filter(f => f.sleeping && f.dist <= SLEEP_NEAR).map(f => f.id));
    const sleepers = cur.foes.filter(f => f.sleeping && f.dist <= SLEEP_NEAR && !nearBefore.has(f.id));
    if (sleepers.length) return `가까이 잠든 적: ${sleepers.map(f => `${f.name} (${f.x},${f.y})`).join(', ')} (깨우지 않으려고 멈춤)`;
    if (cur.belly <= HUNGRY && base.belly > HUNGRY) return `배고픔 ${Math.ceil(cur.belly)} (${HUNGRY} 이하)`;
    return null;
  }
  // 자동 행동을 시작해도 되는지 (안 되면 이유)
  function autoBlock(s, kind) {
    if (kind !== 'rest' && s.me.hp <= s.me.maxhp * SAFE_HP) return `HP ${pct(s.me.hp, s.me.maxhp)}% (40% 이하)라 자동으로 움직이지 않음`;
    return null;
  }

  // ── 턴 묶음 ── 입력 전후 상태를 견주어 내 행동·적 행동·데미지·새 상태를 한데 모은다
  function bundle(before, after, entries) {
    const lines = entries.map(e => e.text);
    const sum = [];
    if (!before || !after) return { lines, summary: sum };
    if (after.floor !== before.floor) sum.push(`층 이동: ${before.floor}층 → ${after.floor}층 (새 지도, 계단 위치 모름)`);
    const dh = after.me.hp - before.me.hp;
    if (dh) sum.push(`내 HP ${before.me.hp} → ${after.me.hp} (${dh > 0 ? '+' : ''}${dh}), 남은 HP ${after.me.hp}/${after.me.maxhp}`);
    if (after.me.status !== before.me.status) sum.push(after.me.status ? `새 상태이상: ${statusText(after.me)}` : `상태이상이 나음 (${STATUS_KO[before.me.status] || before.me.status})`);
    const fxB = new Set(before.me.effects.map(e => e.name));
    for (const e of after.me.effects) if (!fxB.has(e.name)) sum.push(`새 효과: ${e.name} ${e.turns}턴`);
    if (after.floor === before.floor) {
      const prev = new Map(before.mons.map(m => [m.id, m]));
      for (const m of after.mons) {
        const o = prev.get(m.id);
        if (!o) { if (m.hostile) sum.push(`새로 보인 적: ${m.name} (${m.x},${m.y}), ${hpText(m)}${m.sleeping ? ', 잠듦' : ''}`); continue; }
        if (m.hp !== o.hp) sum.push(`${m.name} HP ${o.hp} → ${m.hp} (${m.hp - o.hp > 0 ? '+' : ''}${m.hp - o.hp}), 남은 HP ${m.hp}/${m.maxhp}`);
        if (m.status !== o.status && m.status) sum.push(`${m.name}: ${statusText(m)}`);
        prev.delete(m.id);
      }
      for (const o of prev.values()) if (o.hostile) sum.push(`${o.name}: 보이지 않게 됨 (쓰러졌거나 시야 밖)`);
    }
    if (after.money !== before.money || after.runMoney !== before.runMoney) sum.push(`돈 ₽${before.money + before.runMoney} → ₽${after.money + after.runMoney}`);
    return { lines, summary: sum };
  }

  // ── 로그 ── entries: { text, turn, floor, n } (n은 전체에서 몇 번째인지). mark 번호부터가 '마지막 입력 이후'
  function logLines(entries, mark) {
    const out = [];
    let floor = null, marked = false;
    for (const e of entries) {
      if (e.floor !== floor) { out.push(`──── ${e.floor}층 ────`); floor = e.floor; }
      if (!marked && mark != null && e.n >= mark) { out.push('▼ 마지막 입력 이후'); marked = true; }
      out.push(`[턴 ${e.turn}] ${e.text}`);
    }
    return out;
  }
  // 로그 글에서 태그를 걷어낸다 (게임 로그는 보통 글이지만 혹시 모를 HTML)
  const plain = t => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

  // ── 사람 몫 ── 비밀번호·결제·다른 플레이어에게 가는 메시지(감사 편지·구조 게시판). 이유 글, 아니면 null
  const HUMAN_RULES = [
    [/비밀번호|password|로그인|계정 만들기|계정|sign in|account/i, '계정·비밀번호는 사람이 직접'],
    [/결제|구매하기|payment|purchase/i, '결제는 사람이 직접'],
    [/감사 편지|감사 선물|감사 코드|thank-you/i, '다른 플레이어에게 가는 메시지 (감사 편지)'],
    [/구조 게시판|게시판에 올리|rescue board/i, '다른 플레이어에게 보이는 글 (구조 게시판)'],
    [/닉네임|nickname/i, '다른 플레이어에게 보이는 이름'],
  ];
  function humanOnly(title, body) {
    const t = `${plain(title)} ${plain(body)}`;
    for (const [re, why] of HUMAN_RULES) if (re.test(t)) return why;
    return null;
  }
  // 사람 몫 창에서 '보내기·올리기' 쪽 선택지 (나중에·그만두기·돌아가기는 아님)
  const humanChoice = label => !/나중|그만|돌아|취소|닫|later|cancel|back/i.test(plain(label));

  // 입력 대기 신호
  function signal(st) {
    if (!st.inDungeon) return st.modal ? '창 응답 대기 중 (아래 선택지를 고른다)' : '던전 밖: 게임 화면의 버튼을 쓴다';
    if (st.dead) return '쓰러졌다 (창의 안내를 따른다)';
    if (st.modal) return `턴 ${st.turn}: 창 응답 대기 중 (아래 선택지를 고른다)`;
    if (st.auto) return `턴 ${st.turn}: 자동 행동(${st.auto}) 중… (멈추기로 끊을 수 있음)`;
    if (!st.idle) return `턴 ${st.turn}: 처리 중… (지금 입력은 거절됨)`;
    return `턴 ${st.turn} 완료, 입력 대기 중`;
  }

  // JSON (같은 상태): 지도 칸 줄은 그대로, 행동 목록은 고를 수 있는 것만
  function stateJson(s, acts) {
    return { ...s, actions: (acts || actions(s)).filter(a => !a.disabled).map(a => ({ label: a.label, act: a.act })) };
  }

  return { DIR_NAMES, DIR_ARROWS, SAFE_HP, SLEEP_NEAR, dirName, relText, statusLines, mapLines, stairsLine, nearbyLines, monLine, actions, safetyStop, autoBlock, bundle, logLines, plain, humanOnly, humanChoice, signal, stateJson };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgentCore;
