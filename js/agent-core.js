// AI·텍스트 모드의 순수 함수 (fork: ?agent=1)
// 던전이 내보낸 상태 자료(Dungeon.agent.snapshot())를 글·행동 목록·턴 묶음·안전 멈춤 판단으로 바꾼다.
// DOM·게임 전역을 쓰지 않아 Node에서 그대로 시험할 수 있다 (window가 없으면 module.exports)
'use strict';

const AgentCore = (() => {
  // The game selects its language at load time. Standalone Node tests default to Korean.
  const tr = typeof L === 'function' ? L : ko => ko;
  // DIRS (js/defs.js) 순서: 0 남, 1 남동, 2 동, 3 북동, 4 북, 5 북서, 6 서, 7 남서 (y는 아래로 늘어난다)
  const DIR_NAMES = tr(['남', '남동', '동', '북동', '북', '북서', '서', '남서'],
    ['south', 'southeast', 'east', 'northeast', 'north', 'northwest', 'west', 'southwest']);
  const DIR_ARROWS = ['↓', '↘', '→', '↗', '↑', '↖', '←', '↙'];
  const STATUS = tr({ psn: '독', brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', cnf: '혼란' },
    { psn: 'Poisoned', brn: 'Burned', par: 'Paralyzed', slp: 'Asleep', frz: 'Frozen', cnf: 'Confused' });
  const SAFE_HP = 0.4;          // 자동 행동은 HP가 이 비율 이하면 멈춘다
  const SLEEP_NEAR = 2;         // 잠든 적이 이 거리 안으로 들어오면 멈춘다 (건드리지 않게)
  const HUNGRY = 10;            // 배고픔이 이 값 이하로 새로 내려가면 멈춘다
  const RANGE_NAMES = tr({ f: '앞 1칸', p: '직선', r: '주변 3칸', s: '자신' }, { f: 'Front 1', p: 'Line', r: 'Radius 3', s: 'Self' });

  const dirName = d => (d == null ? '' : DIR_NAMES[d]);
  const autoName = kind => tr({ explore: '탐색', fight: '전투', travel: '이동', rest: '휴식' }[kind] || kind, kind);
  // 상대 위치: dx>0 오른쪽(동), dy>0 아래(남)
  function relText(dx, dy) {
    if (!dx && !dy) return tr('같은 칸', 'same tile');
    const out = [];
    if (dx) out.push(`${dx > 0 ? tr('오른쪽', 'right') : tr('왼쪽', 'left')} ${Math.abs(dx)}`);
    if (dy) out.push(`${dy > 0 ? tr('아래', 'down') : tr('위', 'up')} ${Math.abs(dy)}`);
    return out.join(', ');
  }
  const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
  const hpText = c => `HP ${c.hp}/${c.maxhp}`;
  const turns = n => tr(`${n}턴`, `${n} ${n === 1 ? 'turn' : 'turns'}`);
  const statusText = c => c.status ? (c.statusName || STATUS[c.status] || c.status)
    + (c.statusT && c.statusT < 9999 ? ' ' + turns(c.statusT) : '') : '';
  const effectText = e => `${e.name} ${turns(e.turns)}`;
  const floorText = n => tr(`${n}층`, `${n}F`);
  const accountText = name => name ? `${name} ${tr('(로그인됨)', '(signed in)')}` : tr('로그인 안 함 (게스트)', 'Guest (signed out)');
  function expText(exp) {
    if (exp.disabled) return tr('경험치 없음', 'EXP disabled');
    if (exp.capped) return tr('최고 레벨', 'Max level');
    return `EXP ${exp.have}/${exp.need} → Lv${exp.nextLevel}`;
  }

  // ── 상태 ──
  function statusLines(s) {
    const me = s.me, none = tr('없음', 'None');
    const fx = [statusText(me), ...me.effects.map(effectText), me.bound ? `${tr('갇힘', 'Bound')} ${turns(me.bound)}` : ''].filter(Boolean);
    const stages = (me.stages || []).map(t => `${t.name} ${t.v > 0 ? '+' : ''}${t.v}`);
    return [
      `${tr('던전', 'Dungeon')}: ${s.dungeon.name} ${floorText(s.floor)}${s.dungeon.endless ? '' : ' / ' + floorText(s.dungeon.floors)}${s.hard ? tr(' (어려움)', ' (Hard)') : ''}`,
      tr(`턴: ${s.turn} (이 탐험 전체 ${s.turns})`, `Turn: ${s.turn} (${s.turns} this run)`),
      ...(s.lastAuto ? [`${tr('직전 자동 행동', 'Last auto action')}: ${autoName(s.lastAuto.kind)} · ${turns(s.lastAuto.turns)}`] : []),
      `${tr('나', 'You')}: ${me.name} Lv${me.lv}, ${tr('좌표', 'position')} (${me.x},${me.y}), ${tr('바라보는 쪽', 'facing')} ${dirName(me.dir)} ${DIR_ARROWS[me.dir]}`,
      `${hpText(me)} (${pct(me.hp, me.maxhp)}%), ${tr('배고픔', 'Belly')} ${me.belly}/${me.bellyMax}${me.exp ? ' · ' + expText(me.exp) : ''}`,
      ...(s.learnedMoves?.length ? [`${tr('새로 배운 기술', 'Newly learned')}: ${s.learnedMoves.join(', ')}`] : []),
      `${tr('상태', 'Status')}: ${fx.join(', ') || none}${stages.length ? tr(' · 능력 변화 ', ' · Stat changes ') + stages.join(', ') : ''}`,
      `${tr('지닌 물건', 'Held item')}: ${me.held || none} · ${tr('가방', 'Bag')} ${s.bag.length}/${s.bagMax}`,
      `${tr('돈', 'Money')}: ₽${s.money}${s.runMoney ? ` (${tr('이번 탐험', 'this run')} +${s.runMoney})` : ''}`,
      `${tr('날씨·필드', 'Weather and terrain')}: ${[s.weather || tr('맑음', 'Clear'), s.terrain].filter(Boolean).join(', ')}`,
      ...(s.party.length ? [`${tr('동료', 'Party')}: ${s.party.map(a => `${a.name} Lv${a.lv} ${a.fainted ? tr('쓰러짐', 'Fainted') : hpText(a)}`).join(' · ')}`] : []),
      `${tr('계정', 'Account')}: ${accountText(s.account)}`,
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
      `${tr('왼쪽 위 칸', 'Top left')} = (${x0},${y0}), ${tr('오른쪽 아래 칸', 'Bottom right')} = (${x0 + w - 1},${y0 + rows.length - 1})`,
      ...g.map((r, i) => `y=${String(y0 + i).padStart(2, '0')} |${r.join('').replaceAll(' ', '?')}|`),
      tr('기호: @ 나 · E 적 · z 잠든 적 · B 보스 · A 동료 · N 말 걸 상대 · i 도구 · $ 돈 · > 계단 · ^ 함정 · # 벽 · . 보이는 바닥 · , 와 본 바닥 · ~ 물/용암 · ? 모름',
        'Legend: @ you · E enemy · z sleeping enemy · B boss · A ally · N NPC · i item · $ money · > stairs · ^ trap · # wall · . visible floor · , explored floor · ~ water/lava · ? unknown'),
      stairsLine(s),
      `${tr('밝힌 지도 (벽 포함)', 'Map revealed (including walls)')}: ${s.map.coverage}%`,
    ];
  }
  function stairsLine(s) {
    if (!s.stairs) return tr('계단: 위치 모름 (이 층 지도는 새로 생김)', 'Stairs: unknown (new map)');
    if (s.stairs.hidden) return tr('계단: 보스를 쓰러뜨려야 나타남', 'Stairs: defeat the boss to reveal them');
    return `${tr('계단', 'Stairs')}: (${s.stairs.x},${s.stairs.y}), ${s.stairs.here ? tr('지금 계단 위', 'standing here') : distance(s.stairs)}`;
  }

  // ── 주변 ──
  const distance = m => `${tr('거리', 'distance')} ${m.dist}`;
  const targetName = m => `${m.name} E${m.id}`;
  function monLine(m) {
    const reach = ok => ok ? tr('닿음', 'in reach') : tr('닿지 않음', 'out of reach');
    const alignment = (m.aligned ?? m.inLine)
      ? `${tr('직선 위', 'Aligned')} ${dirName(m.dir)} (${tr('일반 직선 기술', 'standard line move')} ${reach(m.inLine)}, ${tr('던지기', 'throw')} ${reach(m.throwReach)})`
      : tr('직선 아님', 'Not aligned');
    const tags = [statusText(m), m.napping ? tr('낮잠 (건드리지 않으면 계속 잠)', 'Napping until disturbed') : '',
      m.outlaw ? tr('수배범', 'Outlaw') : '', alignment, m.canHitNow ? tr('지금 칠 수 있음', 'Can hit now') : '',
      ...m.effects.map(effectText)].filter(Boolean);
    return `${m.name} Lv${m.lv} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, ${distance(m)}, ${hpText(m)} · ${tags.join(' · ')}`;
  }
  function nearbyLines(s) {
    const out = [], boss = s.boss;
    if (boss) {
      const info = boss.seen ? monLine(boss) : `${boss.name} ${hpText(boss)} ${tr('(지금 보이지 않음)', '(out of sight)')}${boss.x == null ? '' : ` (${boss.x},${boss.y}) ${distance(boss)}`}`;
      out.push(`★ ${tr('보스', 'Boss')}: ${info} · E${boss.id}`);
    }
    const foes = s.mons.filter(m => m.hostile && !m.boss).sort((a, b) => a.dist - b.dist);
    out.push(foes.length ? `${tr('적', 'Enemies')} ${foes.length}:` : tr('보이는 적: 없음', 'No visible enemies'));
    foes.forEach(m => out.push(`  E${m.id} ${monLine(m)}`));
    const allies = s.mons.filter(m => m.ally), npcs = s.mons.filter(m => m.npc);
    if (allies.length) out.push(`${tr('동료', 'Allies')}: ${allies.map(m => `${m.name} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, ${hpText(m)}`).join(' · ')}`);
    if (npcs.length) out.push(`${tr('말 걸 상대', 'NPCs')}: ${npcs.map(m => `${m.name}${m.rescue ? tr(' (구조 대상)', ' (rescue target)') : m.shop ? tr(' (상점)', ' (shop)') : ''} (${m.x},${m.y}) ${distance(m)}`).join(' · ')}`);
    out.push(s.items.length ? `${tr('도구', 'Items')}: ${s.items.slice().sort((a, b) => a.dist - b.dist).map(i => `${i.money ? `₽${i.money}` : i.name}${i.n > 1 ? ` ×${i.n}` : ''}${i.price ? ` (${tr('상품', 'price')} ₽${i.price})` : ''} (${i.x},${i.y}) ${distance(i)}`).join(' · ')}` : tr('보이는 도구: 없음', 'No visible items'));
    if (s.traps.length) out.push(`${tr('아는 함정', 'Known traps')}: ${s.traps.map(t => `${t.name} (${t.x},${t.y}) ${distance(t)}`).join(' · ')}`);
    if (s.foot) out.push(`${tr('발밑', 'Underfoot')}: ${s.foot.name}${s.foot.n > 1 ? ` ×${s.foot.n}` : ''}`);
    return out;
  }

  // Group only the display. A drop moves a whole native slot, so keep a
  // representative slot for every distinct quantity the player can drop.
  function groupItems(bag) {
    const groups = new Map();
    bag.forEach((item, i) => {
      const key = item.id ?? item.name, slot = item.slot ?? i, n = item.n || 1;
      if (!groups.has(key)) groups.set(key, { ...item, slot, n: 0, slots: 0, drops: [] });
      const group = groups.get(key);
      group.n += n;
      group.slots++;
      if (!group.drops.some(d => d.n === n)) group.drops.push({ slot, n });
    });
    return [...groups.values()];
  }

  function itemHint(use) {
    if (use === 'escape') return tr('가방을 유지한 채 던전에서 탈출한다. 탈출하기 전에 적이 행동할 수 있다.',
      'Escape the dungeon and keep your bag. Enemies can act before you escape.');
    if (use === 'blast') return tr('사용하면 바라보는 방향으로 1칸 앞의 적에게 고정 피해 60을 준다(대각선 포함). 습기로 막을 수 있다. 던지면 폭발하지 않는다.',
      'Use to deal 60 fixed damage to the enemy 1 tile ahead in the direction you face, including diagonals. Damp blocks the blast. Throwing the seed causes no explosion.');
    return '';
  }

  // ── 할 수 있는 행동 ── { group, label, act, disabled, why }
  function actions(s, { groupItems: grouped = true } = {}) {
    const out = [], me = s.me, add = (group, label, act, why, picker) => out.push({ group, label, act, disabled: !!why, why: why || '', picker });
    if (!s.idle) {
      if (s.auto && !s.dead) add(tr('기타', 'Other'), tr('자동 행동 멈추기', 'Stop automatic play'), { t: 'stop' });
      return out;
    }
    const awake = s.mons.filter(m => m.hostile && !m.sleeping);
    for (const d of s.dirs) {
      const nm = dirName(d.dir), at = `(${d.x},${d.y})`, c = d.creature;
      const tail = [d.trap ? `${tr('⚠ 함정', '⚠ Trap')} ${d.trap}` : '', d.stairs ? tr('계단', 'Stairs') : ''].filter(Boolean).join(', ');
      let label = `${tr('이동', 'Move')} ${DIR_ARROWS[d.dir]} ${nm} ${at}${tail ? ` (${tail})` : ''}`, why = '';
      if (c && c.hostile) {
        label = `${tr('부딪혀 공격', 'Bump attack')} ${DIR_ARROWS[d.dir]} ${nm}: ${targetName(c)}${c.sleeping ? tr(' (잠든 적을 깨움)', ' (wakes a sleeper)') : ''}`;
        if (!d.diag) why = tr('벽 모서리라 대각선으로 닿지 않음', 'A wall corner blocks the attack');
        else if (s.settings.noBumpAttack) why = tr('설정상 이동으로는 공격하지 않음 (방향 공격을 쓴다)', 'Bump attacks disabled. Use a directed attack.');
      } else if (c && c.ally) label = `${tr('자리 바꾸기', 'Swap places')} ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (c && c.npc) label = `${tr('말 걸기', 'Talk')} ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (d.wall) why = tr('벽', 'Wall');
      else if (!d.diag) why = tr('벽 모서리라 대각선으로 못 감', 'A wall corner blocks the diagonal');
      else if (me.bound) why = `${tr('갇혀 있음', 'Bound')} (${turns(me.bound)})`;
      else if (!d.passable) why = d.liquid ? tr(`${d.liquid}라 못 들어감`, `Cannot enter ${d.liquid}`) : tr('못 감', 'Blocked');
      else if (c) why = tr(`${c.name}이(가) 막고 있음`, `Blocked by ${c.name}`);
      add(tr('이동', 'Move'), label, { t: 'move', dir: d.dir }, why);
    }
    const adj = s.dirs.filter(d => d.creature && d.creature.hostile && d.diag);
    const attack = tr('공격', 'Attack'), facing = dirName(me.dir);
    for (const d of adj) add(attack, `${attack} ${DIR_ARROWS[d.dir]} ${dirName(d.dir)}: ${targetName(d.creature)}${d.creature.sleeping ? tr(' (잠든 적을 깨움)', ' (wakes a sleeper)') : ''}`, { t: 'attack', dir: d.dir });
    const ahead = tr(`바라보는 쪽(${facing})으로 공격`, `Attack ahead (${facing})`);
    add(attack, ahead + (adj.some(d => d.dir === me.dir) ? '' : tr(' (앞에 적 없음)', ' (no enemy ahead)')), { t: 'attack' });
    for (const m of s.moves) {
      const base = `${m.name} [${m.type} ${m.rangeLabel || RANGE_NAMES[m.range] || m.range}${m.power ? `${tr(' 위력 ', ' power ')}${m.power}` : ''}, PP ${m.pp}/${m.max}]`;
      if (m.block) { add(tr('기술', 'Moves'), base, { t: 'skill', slot: m.slot }, m.block); continue; }
      if (m.range === 'r' || m.range === 's') {
        add(tr('기술', 'Moves'), `${base}${m.range === 'r' ? (m.targets.length ? ` → ${tr('닿는 적 ', 'in reach ')}${m.targets.map(targetName).join(', ')}` : tr(' (닿는 적 없음)', ' (no enemy in reach)')) : ''}`, { t: 'skill', slot: m.slot });
        continue;
      }
      for (const t of m.targets) add(tr('기술', 'Moves'), `${base} → ${targetName(t)} (${dirName(t.dir)}, ${distance(t)})`, { t: 'skill', slot: m.slot, dir: t.dir });
      if (!m.targets.length) add(tr('기술', 'Moves'), `${base} → ${tr('바라보는 쪽', 'Facing')} (${facing}) ${tr('(닿는 적 없음)', '(no enemy in reach)')}`, { t: 'skill', slot: m.slot, dir: me.dir });
    }
    const throwDirs = s.dirs.filter(d => d.throwHit && d.throwHit.hostile);
    const footBlock = s.foot ? tr('발밑에 이미 도구가 있음', 'There is already an item here') : s.stairs && s.stairs.here ? tr('계단 위에는 내려놓을 수 없음', 'Cannot drop on stairs') : '';
    const bag = grouped ? groupItems(s.bag) : s.bag;
    const items = tr('도구', 'Items');
    for (const b of bag) {
      const suffix = bag.some(other => other !== b && other.name === b.name && other.id !== b.id) ? ` [${b.id}]` : '';
      const nm = `${b.name}${suffix}${b.n > 1 ? ` ×${b.n}` : ''}`;
      const useBlock = me.status === 'slp' ? tr('잠들어 있음', 'Asleep') : '';
      const use = `${tr('사용', 'Use')}: ${nm}`;
      if (b.use === 'ppOne') s.moves.forEach(m => add(items, `${use} → ${m.name} PP ${m.pp}/${m.max}`, { t: 'use', slot: b.slot, move: m.slot }, useBlock));
      else if (b.use) add(items, use, { t: 'use', slot: b.slot }, useBlock);
      if (b.throwable) {
        const picker = `${tr('던지기', 'Throw')}: ${nm}`;
        for (const d of throwDirs) add(items, `${picker} → ${targetName(d.throwHit)} (${dirName(d.dir)})`, { t: 'throw', slot: b.slot, dir: d.dir }, useBlock, picker);
        if (!throwDirs.length) add(items, `${picker} → ${tr('바라보는 쪽', 'Facing')} (${facing}) ${tr('(보이는 대상 없음)', '(no visible target)')}`, { t: 'throw', slot: b.slot, dir: me.dir }, useBlock, picker);
      }
      if (b.held) add(items, `${tr('지니기', 'Hold')}: ${nm} ${tr('(턴 안 씀)', '(no turn)')}`, { t: 'hold', slot: b.slot }, b.holdBlock || '');
      for (const drop of b.drops || [b]) {
        const amount = b.slots > 1 ? tr(` 중 ${drop.n}개`, ` (drop ${drop.n})`) : '';
        add(items, `${tr('내려놓기', 'Drop')}: ${nm}${amount}`, { t: 'drop', slot: drop.slot }, footBlock);
      }
    }
    if (s.foot) add(items, `${tr('줍기', 'Pick up')}: ${s.foot.name}`, { t: 'pick' }, s.bag.length >= s.bagMax ? tr('가방이 가득 참', 'Bag full') : '');
    const st = s.stairs;
    const stairs = tr('계단', 'Stairs');
    const stairLabel = st?.here ? tr('계단 사용 (확인 창이 열림)', 'Use stairs (opens confirmation)')
      : st?.x != null ? tr(`계단으로 이동 (자동, 거리 ${st.dist})`, `Travel to stairs (auto, distance ${st.dist})`) : stairs;
    add(stairs, stairLabel, { t: 'stairs' },
      !st ? tr('아직 계단을 못 찾음', 'Stairs not found') : st.hidden ? tr('보스를 쓰러뜨려야 나타남', 'Defeat the boss to reveal the stairs') : st.here ? '' : autoBlock(s, 'travel'));
    add(tr('기타', 'Other'), tr('대기 (한 턴)', 'Wait one turn'), { t: 'wait', why: tr('직접 고름', 'manual') });
    add(tr('기타', 'Other'), awake.length ? tr('자동 탐색 → 깨어 있는 적이 있어 자동 전투 한 턴', 'Auto-explore → fight one turn against awake enemies') : tr('자동 탐색 (안전 멈춤 켬)', 'Auto-explore (safety stops on)'), { t: 'explore' }, autoBlock(s, 'explore'));
    add(tr('기타', 'Other'), tr('자동 전투 한 턴 (잠든 적 제외)', 'Auto-fight one turn (skip sleepers)'), { t: 'fight' }, autoBlock(s, 'fight'));
    add(tr('기타', 'Other'), tr('휴식 (HP가 돌아올 때까지 대기)', 'Rest until HP recovers'), { t: 'rest' }, autoBlock(s, 'rest'));
    s.dirs.forEach(d => add(tr('방향', 'Facing'), `${tr('방향만', 'Face')} ${DIR_ARROWS[d.dir]} ${dirName(d.dir)}${tr(' (턴 안 씀)', ' (no turn)')}`, { t: 'face', dir: d.dir }, d.dir === me.dir ? tr('이미 그쪽을 봄', 'Already facing this way') : ''));
    return out;
  }

  // ── 안전 멈춤 (자동 행동 중) ── base: 자동 행동을 시작할 때, cur: 지금. 멈출 이유 글, 없으면 null
  function safetyStop(base, cur) {
    if (!base || !cur) return null;
    if (cur.hp <= cur.maxhp * SAFE_HP) return `HP ${cur.hp}/${cur.maxhp} (${tr('40% 이하', '≤ 40%')})`;
    if (cur.status) {
      const label = cur.status !== base.status ? tr('새 상태이상', 'New condition') : tr('상태이상', 'Condition');
      return `${label}: ${STATUS[cur.status] || cur.status}${cur.status === 'psn' && !cur.foes.length ? tr(' (보이는 적 없음)', ' (no visible enemies)') : ''}`;
    }
    if (cur.forced) return tr('모으기·난동 중에는 직접 행동을 고른다', 'Choose manually while charging or rampaging');
    const newFx = cur.effects.filter(e => !base.effects.includes(e));
    if (newFx.length) return `${tr('새 효과:', 'New effect:')} ${newFx.join(', ')}`;
    const had = new Set(base.foes.map(f => f.id));
    const fresh = cur.foes.filter(f => !had.has(f.id));
    const position = f => `${f.name} (${f.x},${f.y}) E${f.id}${f.dx == null ? '' : ' ' + relText(f.dx, f.dy)}`;
    if (fresh.length) return `${tr('새 적:', 'New enemy:')} ${fresh.map(position).join(', ')}`;
    const sleepers = cur.foes.filter(f => f.sleeping && f.dist <= SLEEP_NEAR);
    if (sleepers.length) return `${tr('가까이 잠든 적', 'Nearby sleeper')}: ${sleepers.map(position).join(', ')} (${tr('깨우지 않으려고 멈춤', 'stopped to avoid waking')})`;
    if (cur.belly <= HUNGRY && base.belly > HUNGRY) return tr(`배고픔 ${Math.ceil(cur.belly)} (${HUNGRY} 이하)`, `Belly ${Math.ceil(cur.belly)} (≤ ${HUNGRY})`);
    return null;
  }
  // 자동 행동을 시작해도 되는지 (안 되면 이유)
  function autoBlock(s, kind) {
    const foes = s.mons.filter(m => m.hostile);
    const cur = { ...s.me, foes };
    const hazard = safetyStop(cur, cur);
    if (hazard) return hazard;
    if (kind === 'fight' && !foes.some(f => !f.sleeping)) return tr('깨어 있는 적이 안 보임', 'No awake enemy in sight');
    if (kind === 'travel' && foes.some(f => !f.sleeping)) return tr('적이 보임', 'Enemy in sight');
    if (kind === 'rest') {
      if (foes.length) return tr('적이 보임', 'Enemy in sight');
      if (cur.hp >= cur.maxhp) return tr('휴식할 필요 없음', 'Already at full HP');
      if (cur.belly <= 0) return tr('배가 고파서 쉴 수 없음', 'Too hungry to rest');
    }
    return null;
  }

  // ── 턴 묶음 ── 입력 전후 상태를 견주어 내 행동·적 행동·데미지·새 상태를 한데 모은다
  function bundleTitle({ label, turn }, modal) {
    return modal ? tr(`마지막 완료 턴 ${turn} · ${label}`, `Last completed turn ${turn} · ${label}`)
      : tr(`이번 턴 묶음: ${label} (턴 ${turn})`, `Result: ${label} (turn ${turn})`);
  }
  function bundle(before, after, entries) {
    const lines = entries.map(e => e.text);
    const sum = [];
    if (!before || !after) return { lines, summary: sum };
    if (after.floor !== before.floor) sum.push(`${tr('층 이동', 'Floor')}: ${floorText(before.floor)} → ${floorText(after.floor)} (${tr('새 지도, 계단 위치 모름', 'new map, stairs unknown')})`);
    const dh = after.me.hp - before.me.hp;
    if (dh) sum.push(`${tr('내 HP', 'Your HP')} ${before.me.hp} → ${after.me.hp} (${dh > 0 ? '+' : ''}${dh}), ${tr('남은 HP', 'HP left')} ${after.me.hp}/${after.me.maxhp}`);
    if (after.me.status !== before.me.status) sum.push(after.me.status ? `${tr('새 상태이상:', 'New condition:')} ${statusText(after.me)}` : `${tr('상태이상이 나음', 'Recovered')} (${STATUS[before.me.status] || before.me.status})`);
    const fxB = new Set(before.me.effects.map(e => e.name));
    for (const e of after.me.effects) if (!fxB.has(e.name)) sum.push(`${tr('새 효과:', 'New effect:')} ${effectText(e)}`);
    if (after.floor === before.floor) {
      const prev = new Map(before.mons.map(m => [m.id, m]));
      for (const m of after.mons) {
        const o = prev.get(m.id);
        if (!o) { if (m.hostile) sum.push(`${tr('새로 보인 적', 'Newly visible')}: ${targetName(m)} (${m.x},${m.y}), ${hpText(m)}${m.sleeping ? tr(', 잠듦', ', asleep') : ''}`); continue; }
        if (m.hp !== o.hp) sum.push(`${m.hostile ? `E${m.id} ` : ''}${m.name} HP ${o.hp} → ${m.hp} (${m.hp - o.hp > 0 ? '+' : ''}${m.hp - o.hp}), ${tr('남은 HP', 'HP left')} ${m.hp}/${m.maxhp}`);
        if (m.status !== o.status && m.status) sum.push(`${m.hostile ? targetName(m) : m.name}: ${statusText(m)}`);
        prev.delete(m.id);
      }
      for (const { defeated } of entries) {
        if (!defeated) continue;
        prev.delete(defeated.id);
        sum.push(`E${defeated.id} ${defeated.name}: ${tr('쓰러뜨림', 'Defeated')}`);
      }
      for (const o of prev.values()) if (o.hostile) sum.push(`E${o.id} ${o.name}: ${tr('보이지 않게 됨 (결과 불명)', 'no longer visible (outcome unknown)')}`);
    }
    if (after.money !== before.money) sum.push(`${tr('돈', 'Money')} ₽${before.money} → ₽${after.money}`);
    if (before.me.x !== after.me.x || before.me.y !== after.me.y) sum.push(`${tr('위치', 'Position')} (${after.me.x},${after.me.y}) · ${tr('턴', 'Turn')} ${after.turn}`);
    return { lines, summary: sum };
  }

  // ── 로그 ── entries: { text, turn, floor, n } (n은 전체에서 몇 번째인지). mark 번호부터가 '마지막 입력 이후'
  function logLines(entries, mark) {
    const out = [];
    let floor = null, marked = false;
    for (const e of entries) {
      if (e.floor !== floor) { out.push(`──── ${floorText(e.floor)} ────`); floor = e.floor; }
      if (!marked && mark != null && e.n >= mark) { out.push(tr('▼ 마지막 입력 이후', '▼ Since last input')); marked = true; }
      out.push(`[${tr('턴', 'Turn')} ${e.turn}] ${e.text}`);
    }
    return out;
  }
  // 로그 글에서 태그를 걷어낸다 (게임 로그는 보통 글이지만 혹시 모를 HTML)
  const plain = t => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

  // ── 사람 몫 ── 비밀번호·결제·다른 플레이어에게 가는 메시지(감사 편지·구조 게시판). 이유 글, 아니면 null
  const HUMAN_RULES = [
    [/비밀번호|password|로그인|계정 만들기|계정|sign in|account/i, tr('계정·비밀번호는 사람이 직접', 'Account or password')],
    [/결제|구매하기|payment|purchase/i, tr('결제는 사람이 직접', 'Payment')],
    [/감사 편지|감사 선물|감사 코드|thank-you/i, tr('다른 플레이어에게 가는 메시지 (감사 편지)', 'Message to another player (thank-you letter)')],
    [/구조 게시판|게시판에 올리|rescue board/i, tr('다른 플레이어에게 보이는 글 (구조 게시판)', 'Public post on the rescue board')],
    [/닉네임|nickname/i, tr('다른 플레이어에게 보이는 이름', 'Name visible to other players')],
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
    const dialog = tr('창 응답 대기 중 (아래 선택지를 고른다)', 'Waiting for a dialog choice');
    if (!st.inDungeon) return st.modal ? dialog : st.town ? tr('마을 메뉴 선택 대기 중', 'Choose a town menu') : tr('던전 밖: 게임 화면의 버튼을 쓴다', 'Outside the dungeon. Use the game controls.');
    if (st.dead) return tr('쓰러졌다 (창의 안내를 따른다)', 'Fainted. Follow the dialog.');
    const turn = `${tr('턴', 'Turn')} ${st.turn}`;
    if (st.modal) return `${turn}: ${dialog}`;
    if (st.auto) return tr(`${turn}: 자동 행동(${autoName(st.auto)}) 중… (멈추기로 끊을 수 있음)`, `${turn}: Auto (${st.auto}) running… Stop to interrupt.`);
    if (!st.idle) return tr(`${turn}: 처리 중… (지금 입력은 거절됨)`, `${turn}: Processing… Input unavailable.`);
    return tr(`${turn} 완료, 입력 대기 중`, `${turn} complete, waiting for input`);
  }

  // JSON (같은 상태): 지도 칸 줄은 그대로, 행동 목록은 고를 수 있는 것만
  function stateJson(s, acts) {
    return { ...s, actions: (acts || actions(s)).filter(a => !a.disabled).map(a => ({ label: a.label, act: a.act })) };
  }

  return { accountText, autoName, groupItems, itemHint, DIR_NAMES, DIR_ARROWS, SAFE_HP, SLEEP_NEAR, dirName, relText, statusLines, mapLines, stairsLine, nearbyLines, monLine, actions, safetyStop, autoBlock, bundleTitle, bundle, logLines, plain, humanOnly, humanChoice, signal, stateJson };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgentCore;
