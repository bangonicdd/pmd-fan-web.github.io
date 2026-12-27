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
  const RANGE_NAMES = tr({ f: '앞 1칸', p: '직선', r: '주변 3칸', s: '자신' }, { f: 'Front 1', p: 'Line', r: 'Radius 3', s: 'Self' });

  const dirName = d => (d == null ? '' : DIR_NAMES[d]);
  const autoName = kind => tr({ explore: '탐색', fight: '전투', travel: '이동', rest: '휴식', skill: '기술' }[kind] || kind, kind);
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
  const statusHints = {
    slp: tr('잠든 동안 이동이나 기술을 시도하면 움직이지도 PP를 쓰지도 않고 한 턴이 지날 수 있습니다.',
      'While asleep, trying to walk or use a move can spend a turn without moving or using PP.'),
    cnf: tr('혼란 상태에서는 미리 보기에 대상이 있어도 기술이 다른 방향으로 나갈 수 있습니다. 빗나가도 PP를 씁니다.',
      'While confused, a move can go in a different direction even if the preview shows a target. A miss still costs PP.'),
    par: tr('마비는 즉시 적용됩니다. 나와 적 모두 행동할 때마다 25% 확률로 행동하지 못합니다. 마비된 적도 그 턴에 바로 공격할 수 있습니다.',
      'Paralysis starts immediately. You and enemies each have a 25% chance to lose an action. A newly paralyzed enemy can still attack this turn.'),
    psn: tr('독은 보통 두 턴마다 HP를 줄입니다. HP가 줄면 자동 탐색이나 휴식이 멈출 수 있습니다. 복슝열매나 리샘열매로 치료하거나 남은 턴이 지나면 낫습니다.',
      'Poison usually drains HP every two turns. HP loss can interrupt exploration or rest. Eat a Pecha Berry or Lum Berry to cure it, or wait for it to wear off.'),
  };
  const statusHint = condition => statusHints[condition] || '';
  const effectText = e => `${e.name} ${turns(e.turns)}`;
  const floorText = n => tr(`${n}층`, `${n}F`);
  const accountText = name => name ? `${name} ${tr('(로그인됨)', '(signed in)')}` : tr('로그인 안 함 (게스트)', 'Guest (signed out)');
  function expText(exp) {
    if (exp.disabled) return tr('경험치 없음', 'EXP disabled');
    if (exp.capped) return tr('최고 레벨', 'Max level');
    return `EXP ${exp.have}/${exp.need} → Lv${exp.nextLevel}`;
  }

  // ── 상태 ──
  function statusLines(s, format = line => line) {
    const me = s.me, none = tr('없음', 'None');
    const fx = [statusText(me), me.flinch ? tr('풀죽음', 'Flinch') : '', ...me.effects.map(effectText), me.bound ? `${tr('갇힘', 'Bound')} ${turns(me.bound)}` : ''].filter(Boolean);
    const stages = (me.stages || []).map(t => `${t.name} ${t.v > 0 ? '+' : ''}${t.v}`);
    const condition = `${tr('상태', 'Status')}: ${fx.join(', ') || none}${stages.length ? tr(' · 능력 변화 ', ' · Stat changes ') + stages.join(', ') : ''}`;
    return [
      `${tr('던전', 'Dungeon')}: ${s.dungeon.name} ${floorText(s.floor)}${s.dungeon.endless ? '' : ' / ' + floorText(s.dungeon.floors)}${s.hard ? tr(' (어려움)', ' (Hard)') : ''}`,
      tr(`턴: ${s.turn} (이 탐험 전체 ${s.turns})`, `Turn: ${s.turn} (${s.turns} this run)`),
      ...(s.lastAuto ? [`${tr('직전 자동 행동', 'Last auto action')}: ${autoName(s.lastAuto.kind)} · ${turns(s.lastAuto.turns)}`] : []),
      `${tr('나', 'You')}: ${me.name} Lv${me.lv}, ${tr('좌표', 'position')} (${me.x},${me.y}), ${tr('바라보는 쪽', 'facing')} ${dirName(me.dir)} ${DIR_ARROWS[me.dir]}`,
      `${hpText(me)} (${pct(me.hp, me.maxhp)}%), ${tr('배고픔', 'Belly')} ${me.belly}/${me.bellyMax}${me.exp ? ' · ' + expText(me.exp) : ''}`,
      ...(s.learnedMoves?.length ? [`${tr('새로 배운 기술', 'Newly learned')}: ${s.learnedMoves.join(', ')}`] : []),
      condition,
      ...(me.flinch ? [tr('풀죽음으로 도구를 사용하지 못한 채 한 턴이 지날 수 있습니다.',
        'Flinch can cost you a turn without using the item.')] : []),
      `${tr('지닌 물건', 'Held item')}: ${me.held || none} · ${tr('가방', 'Bag')} ${s.bag.length}/${s.bagMax}`,
      `${tr('돈', 'Money')}: ₽${s.money}${s.runMoney ? ` (${tr('이번 탐험', 'this run')} +${s.runMoney})` : ''}`,
      `${tr('날씨·필드', 'Weather and terrain')}: ${[s.weather || tr('맑음', 'Clear'), s.terrain].filter(Boolean).join(', ')}`,
      ...(s.party.length ? [`${tr('동료', 'Party')}: ${s.party.map(a => `${a.name} Lv${a.lv} ${a.fainted ? tr('쓰러짐', 'Fainted') : hpText(a)}`).join(' · ')}`] : []),
      `${tr('계정', 'Account')}: ${accountText(s.account)}`,
    ].map(line => format(line, line === condition ? statusHint(me.status) : ''));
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
    if (!s.stairs) return tr('새 지도, 계단 위치 모름', 'New map, stairs unknown');
    if (s.stairs.hidden) return tr('계단: 보스를 쓰러뜨려야 나타남', 'Stairs: defeat the boss to reveal them');
    return `${tr('계단', 'Stairs')}: (${s.stairs.x},${s.stairs.y}), ${s.stairs.here ? tr('지금 계단 위', 'standing here') : distance(s.stairs)}`;
  }

  // ── 주변 ──
  const distance = m => `${tr('거리', 'distance')} ${m.dist}`;
  const targetName = m => `${m.name} E${m.id}`;
  // Use the same visible target IDs as the action buttons. Line and throw
  // geometry alone say nothing about which of the leader's moves can reach.
  function attackReach(s, m) {
    const hits = [], blocked = [];
    const adjacent = m.dist === 1, corner = adjacent && !s.dirs[m.dir].diag;
    if (adjacent) (corner ? blocked : hits).push(tr('기본 공격', 'Basic attack'));
    for (const move of s.moves) {
      if (move.block || !move.power) continue;
      if (move.targets.some(t => t.id === m.id)) hits.push(move.name);
      else if (corner && move.range === 'f') blocked.push(move.name);
    }
    return { hits, blocked };
  }
  function monLine(m, info = {}, { hits = [], blocked = [] } = {}) {
    const reach = (ok, range) => {
      if (ok) return tr('닿음', 'in reach');
      if (m.dist > range) return tr('사거리 밖', 'beyond range');
      if (info.wall) return tr('벽에 막힘', 'blocked by a wall');
      return tr('닿지 않음', 'out of reach');
    };
    const alignment = (m.aligned ?? m.inLine)
      ? `${tr('내 공격 직선 위', 'On your attack line')} ${dirName(m.dir)} (${tr('일반 직선 기술', 'standard line move')} ${reach(m.inLine, info.lineRange)}, ${tr('던지기', 'throw')} ${reach(m.throwReach, info.throwRange)})`
      : tr('내 공격 직선 밖', 'Off your attack line');
    const tags = [statusText(m), m.napping && m.status !== 'slp' ? tr('잠듦', 'Sleep') : '',
      m.napping ? tr('낮잠 (건드리지 않으면 계속 잠)', 'Napping until disturbed') : '',
      m.outlaw ? tr('수배범', 'Outlaw') : '', alignment,
      hits.length ? `${tr('닿는 공격', 'Attacks in reach')} (${hits.join(', ')})` : '',
      blocked.length ? `${tr('벽 모서리에 막힘', 'Blocked by the corner')} (${blocked.join(', ')})` : '',
      ...m.effects.map(effectText)].filter(Boolean);
    return `${m.name} Lv${m.lv} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, ${distance(m)}, ${hpText(m)} · ${tags.join(' · ')}`;
  }
  function radarLines(radar) {
    if (!radar) return [];
    const { enemies, items } = radar;
    const pos = m => `(${m.x},${m.y})`;
    const item = i => (i.kind === 'money' ? '₽ ' : i.kind === 'quest' ? tr('의뢰품 ', 'Requested item ') : '') + pos(i);
    const none = tr('없음', 'None');
    return [
      tr('탐지구슬 · 시야 밖', 'Radar Orb · Out of sight'),
      `${tr('적', 'Enemies')} (${enemies.length}) · ${enemies.map(pos).join(' ') || none}`,
      `${tr('도구', 'Items')} (${items.length}) · ${items.map(item).join(' ') || none}`,
    ];
  }
  function nearbyLines(s, info = {}, format = line => line) {
    const out = [], boss = s.boss;
    const describe = m => monLine(m, info[m.id], attackReach(s, m));
    const add = (line, m) => out.push(format(line, [
      m && info[m.id]?.water ? tr('이 적은 지금 물 위를 건너고 있습니다.', 'This enemy is crossing water.') : '',
      statusHint(m?.status),
    ].filter(Boolean).join(' ')));
    if (boss) {
      const line = boss.seen ? describe(boss) : `${boss.name} ${hpText(boss)} ${tr('(지금 보이지 않음)', '(out of sight)')}${boss.x == null ? '' : ` (${boss.x},${boss.y}) ${distance(boss)}`}`;
      add(`★ ${tr('보스', 'Boss')}: ${line} · E${boss.id}`, boss.seen && boss);
    }
    const foes = s.mons.filter(m => m.hostile && !m.boss).sort((a, b) => a.dist - b.dist);
    add(foes.length ? `${tr('적', 'Enemies')} ${foes.length}:` : tr('보이는 적: 없음', 'No visible enemies'));
    foes.forEach(m => add(`  E${m.id} ${describe(m)}`, m));
    if (s.mons.some(m => m.hostile && !(m.aligned ?? m.inLine) && m.dist <= 3))
      add(tr('일부 범위 기술은 시야가 트여 있으면 직선 밖의 적도 3칸까지 맞힐 수 있습니다.',
        'Some area moves can reach off-line targets within 3 tiles with clear sight.'));
    const allies = s.mons.filter(m => m.ally), npcs = s.mons.filter(m => m.npc);
    if (allies.length) add(`${tr('동료', 'Allies')}: ${allies.map(m => `${m.name} (${m.x},${m.y}) ${relText(m.dx, m.dy)}, ${hpText(m)}`).join(' · ')}`);
    if (npcs.length) add(`${tr('말 걸 상대', 'NPCs')}: ${npcs.map(m => `${m.name}${m.rescue ? tr(' (구조 대상)', ' (rescue target)') : m.shop ? tr(' (상점)', ' (shop)') : ''} (${m.x},${m.y}) ${distance(m)}`).join(' · ')}`);
    add(s.items.length ? `${tr('도구', 'Items')}: ${s.items.slice().sort((a, b) => a.dist - b.dist).map(i => `${i.money ? `₽${i.money}` : i.name}${i.n > 1 ? ` ×${i.n}` : ''}${i.price ? ` (${tr('상품', 'price')} ₽${i.price})` : ''} (${i.x},${i.y}) ${distance(i)}`).join(' · ')}` : tr('보이는 도구: 없음', 'No visible items'));
    for (const line of radarLines(s.radar)) add(line);
    if (s.traps.length) add(`${tr('아는 함정', 'Known traps')}: ${s.traps.map(t => `${t.name} (${t.x},${t.y}) ${distance(t)}`).join(' · ')}`);
    if (s.foot) add(`${tr('발밑', 'Underfoot')}: ${s.foot.name}${s.foot.n > 1 ? ` ×${s.foot.n}` : ''}${s.foot.value != null ? ` (₽${s.foot.value})` : ''}${s.foot.desc ? ' · ' + s.foot.desc : ''}`);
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

  function bagCount(item, stack = item.stack) {
    const slots = item.slots || 1;
    return ` ×${item.n}` + (stack ? tr(` (${slots}칸)`, ` (${slots} ${slots === 1 ? 'slot' : 'slots'})`) : '');
  }

  function itemHint(use, id) {
    if (id === 'apple') return tr('사과는 보통 배고픔을 최대 50 채우며 최댓값을 넘지 않습니다. 30/100에서 먹으면 80/100이 됩니다. 먹보 특성이 있으면 최대 75를 채웁니다.',
      'An Apple normally restores up to 50 Belly, capped at the maximum. At 30/100, “Your belly is full!” means 80/100. With Gluttony it restores up to 75.');
    if (use === 'escape') return tr('가방을 유지한 채 던전에서 탈출한다. 탈출하기 전에 적이 행동할 수 있다.',
      'Escape the dungeon and keep your bag. Enemies can act before you escape.');
    if (use === 'blast') return tr('사용하면 바라보는 방향으로 1칸 앞의 적에게 고정 피해 60을 준다(대각선 포함). 습기로 막을 수 있다. 던지면 폭발하지 않는다.',
      'Use to deal 60 fixed damage to the enemy 1 tile ahead in the direction you face, including diagonals. Damp blocks the blast. Throwing the seed causes no explosion.');
    return '';
  }

  // ── 할 수 있는 행동 ── { group, label, act, disabled, why }
  function actions(s, { groupItems: grouped = true } = {}) {
    const out = [], me = s.me, add = (group, label, act, why, picker) => out.push({ group, label, act, disabled: !!why, why: why || '', picker });
    const auto = s.automation, group = tr('자동 행동 규칙', 'Automation rules');
    if (auto?.popup && !auto.deferred) {
      add(group, tr('직접 조작으로 돌아가기', 'Return to manual control'), { t: 'acknowledge', token: auto.popup.token });
      return out;
    }
    if (auto?.draft) {
      add(group, tr('적용', 'Apply'), { t: 'applyRules' });
      add(group, tr('취소', 'Cancel'), { t: 'cancelRules' });
      add(group, tr('기본값 복원', 'Restore defaults'), { t: 'resetRules' });
      return out;
    }
    if (auto?.canEdit) add(group, group, { t: 'rules' });
    if (!s.idle) {
      if (s.auto && !s.dead) add(tr('기타', 'Other'), tr('자동 행동 멈추기', 'Stop automatic play'), { t: 'stop' });
      return out;
    }
    const switching = auto?.decisions.explore.switching ?? s.mons.some(m => m.hostile && !m.sleeping);
    const corner = tr('벽 모서리에 막혀 기본 공격이 닿지 않습니다. 기술별 대상을 확인하세요.',
      'A wall corner blocks basic attacks. Check the move previews for targets.');
    for (const d of s.dirs) {
      const nm = dirName(d.dir), at = `(${d.x},${d.y})`, c = d.creature;
      const tail = [d.trap ? `${tr('⚠ 함정', '⚠ Trap')} ${d.trap}` : '', d.stairs ? tr('계단', 'Stairs') : ''].filter(Boolean).join(', ');
      let label = `${tr('이동', 'Move')} ${DIR_ARROWS[d.dir]} ${nm} ${at}${tail ? ` (${tail})` : ''}`, why = '';
      if (c && c.hostile) {
        label = `${tr('부딪혀 공격', 'Bump attack')} ${DIR_ARROWS[d.dir]} ${nm}: ${targetName(c)}${c.sleeping ? tr(' (잠든 적을 깨움)', ' (wakes a sleeper)') : ''}`;
        if (!d.diag) why = corner;
        else if (s.settings.noBumpAttack) why = tr('설정상 이동으로는 공격하지 않음 (방향 공격을 쓴다)', 'Bump attacks disabled. Use a directed attack.');
      } else if (c && c.ally) label = `${tr('자리 바꾸기', 'Swap places')} ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (c && c.npc) label = `${tr('말 걸기', 'Talk')} ${DIR_ARROWS[d.dir]} ${nm}: ${c.name}`;
      else if (d.wall) why = tr('벽', 'Wall');
      else if (me.bound) why = `${tr('갇혀 있음', 'Bound')} (${turns(me.bound)})`;
      else if (!d.passable) why = d.liquid ? tr(`${d.liquid}라 못 들어감`, `Cannot enter ${d.liquid}`) : tr('못 감', 'Blocked');
      else if (c) why = tr(`${c.name}이(가) 막고 있음`, `Blocked by ${c.name}`);
      if (!d.diag && !d.wall && !c?.hostile) why = tr('벽 모서리라 대각선으로 못 감', 'A wall corner blocks the diagonal');
      add(tr('이동', 'Move'), label, { t: 'move', dir: d.dir }, why);
    }
    const adj = s.dirs.filter(d => d.creature && d.creature.hostile && d.diag);
    const attack = tr('공격', 'Attack'), facing = dirName(me.dir);
    for (const d of adj) add(attack, `${attack} ${DIR_ARROWS[d.dir]} ${dirName(d.dir)}: ${targetName(d.creature)}${d.creature.sleeping ? tr(' (잠든 적을 깨움)', ' (wakes a sleeper)') : ''}`, { t: 'attack', dir: d.dir });
    const ahead = tr(`바라보는 쪽(${facing})으로 공격`, `Attack ahead (${facing})`);
    const front = s.dirs.find(d => d.dir === me.dir && d.creature?.hostile);
    add(attack, ahead + (!front ? tr(' (앞에 적 없음)', ' (no enemy ahead)') : front.diag ? '' : ` · ${corner}`), { t: 'attack' });
    for (const m of s.moves) {
      const empty = m.range !== 's' && !m.targets.length;
      const name = m.name + (empty ? tr(' · 보이는 대상 없음', ' · No visible target') : '');
      const stats = `[${m.type} ${m.rangeLabel || RANGE_NAMES[m.range] || m.range}${m.power ? `${tr(' 위력 ', ' power ')}${m.power}` : ''}, PP ${m.pp}/${m.max}]`;
      const base = `${name} ${stats}`;
      if (m.block) { add(tr('기술', 'Moves'), base, { t: 'skill', slot: m.slot }, m.block); continue; }
      if (empty) {
        const act = { t: 'skill', slot: m.slot };
        if (m.range !== 'r') act.dir = me.dir;
        const use = act.dir == null ? '' : tr(` · ${facing}쪽으로 사용`, ` · Use ${facing}`);
        add(tr('기술', 'Moves'), `${name}${use} · ${tr('보통 PP 1 소모', 'Normally costs 1 PP')} ${stats}`, act);
        continue;
      }
      if (m.range === 'r' || m.range === 's') {
        add(tr('기술', 'Moves'), `${base}${m.range === 'r' ? ` → ${tr('닿는 적 ', 'in reach ')}${m.targets.map(targetName).join(', ')}` : ''}`, { t: 'skill', slot: m.slot });
        continue;
      }
      for (const t of m.targets) add(tr('기술', 'Moves'), `${base} → ${targetName(t)} (${dirName(t.dir)}, ${distance(t)})`, { t: 'skill', slot: m.slot, dir: t.dir });
    }
    const throwDirs = s.dirs.filter(d => d.throwHit && d.throwHit.hostile);
    const footBlock = s.foot ? tr('발밑에 이미 도구가 있음', 'There is already an item here') : s.stairs && s.stairs.here ? tr('계단 위에는 내려놓을 수 없음', 'Cannot drop on stairs') : '';
    const bag = grouped ? groupItems(s.bag) : s.bag;
    const items = tr('도구', 'Items');
    const foot = s.foot;
    const underfoot = tr('발밑', 'Underfoot');
    if (foot) {
      const full = foot.fits === false || (foot.fits == null && s.bag.length >= s.bagMax);
      add(underfoot, `${tr('줍기', 'Pick up')}: ${foot.name}`, { t: 'pick' }, full ? tr('가방이 가득 참', 'Bag full') : '');
      const use = tr(`발밑의 ${foot.name} 사용`, `Use ${foot.name} underfoot`);
      const asleep = me.status === 'slp' ? tr('잠들어 있음', 'Asleep') : '';
      if (foot.use === 'ppOne') s.moves.forEach(m => add(underfoot, `${use} → ${m.name} PP ${m.pp}/${m.max}`, { t: 'useFoot', move: m.slot }, asleep));
      else if (foot.use) add(underfoot, use, { t: 'useFoot' }, asleep);
    }
    for (const b of bag) {
      const suffix = bag.some(other => other !== b && other.name === b.name && other.id !== b.id) ? ` [${b.id}]` : '';
      const nm = b.name + suffix + (b.n > 1 || b.stack ? bagCount(b) : '');
      const useBlock = me.status === 'slp' ? tr('잠들어 있음', 'Asleep') : '';
      const use = `${tr('사용', 'Use')}: ${nm}`;
      if (b.use === 'ppOne') s.moves.forEach(m => add(items, `${use} → ${m.name} PP ${m.pp}/${m.max}`, { t: 'use', slot: b.slot, move: m.slot }, useBlock));
      else if (b.use) add(items, use, { t: 'use', slot: b.slot }, useBlock);
      if (b.throwable) {
        const picker = `${tr('던지기', 'Throw')}: ${nm}`;
        for (const d of throwDirs) {
          const item = b.name + suffix, enemy = targetName(d.throwHit), dir = dirName(d.dir);
          const label = tr(`${item} 던지기 → ${enemy} (${dir})`, `Throw ${item} at ${enemy} (${dir})`);
          add(items, label, { t: 'throw', slot: b.slot, dir: d.dir }, useBlock, picker);
        }
        if (!throwDirs.length) add(items, `${picker} → ${tr('바라보는 쪽', 'Facing')} (${facing}) ${tr('(보이는 대상 없음)', '(no visible target)')}`, { t: 'throw', slot: b.slot, dir: me.dir }, useBlock, picker);
      }
      if (b.held) add(items, `${tr('지니기', 'Hold')}: ${nm} ${tr('(턴 안 씀)', '(no turn)')}`, { t: 'hold', slot: b.slot }, b.holdBlock || '');
      for (const drop of b.drops || [b]) {
        const amount = b.slots > 1 ? tr(` 중 ${drop.n}개`, ` (drop ${drop.n})`) : '';
        add(items, `${tr('내려놓기', 'Drop')}: ${nm}${amount}`, { t: 'drop', slot: drop.slot }, footBlock);
        if (foot && (foot.id == null || b.id !== foot.id)) {
          const give = b.name + suffix + (drop.n > 1 ? ` ×${drop.n}` : '');
          const take = foot.name + (foot.n > 1 ? ` ×${foot.n}` : '');
          add(underfoot, tr(`${give} 내려놓고 ${take} 줍기`, `Swap ${give} for ${take}`),
            { t: 'swap', slot: drop.slot }, '', tr(`발밑의 ${take} 교환`, `Swap for ${take} underfoot`));
        }
      }
    }
    const info = tr('정보', 'Information');
    add(info, tr('조사', 'Look'), { t: 'look' });
    add(info, tr('임무', 'Missions'), { t: 'missions' });
    if (s.pickingTile) add(info, tr('칸 조사', 'Inspect tile'), { t: 'inspect', x: me.x, y: me.y });
    const st = s.stairs;
    const stairs = tr('계단', 'Stairs');
    const stairLabel = st?.here ? tr('계단 사용 (확인 창이 열림)', 'Use stairs (opens confirmation)')
      : st?.x != null ? tr(`계단으로 이동 (자동, 거리 ${st.dist})`, `Travel to stairs (auto, distance ${st.dist})`) : stairs;
    add(stairs, stairLabel, { t: 'stairs' },
      !st ? tr('아직 계단을 못 찾음', 'Stairs not found') : st.hidden ? tr('보스를 쓰러뜨려야 나타남', 'Defeat the boss to reveal the stairs') : st.here ? '' : autoBlock(s, 'travel'));
    add(tr('기타', 'Other'), tr('대기 (한 턴)', 'Wait one turn'), { t: 'wait', why: tr('직접 고름', 'manual') });
    const client = auto?.decisions.explore.rescueId != null && s.mons.find(m => m.id === auto.decisions.explore.rescueId);
    if (client) {
      const detour = !s.dirs[client.dir].diag;
      const label = detour ? tr(`모서리를 돌아 ${client.name}에게 이동`, `Go around the corner to ${client.name}`)
        : tr(`${client.name} 구조`, `Rescue ${client.name}`);
      add(tr('기타', 'Other'), label, { t: 'explore', rescueId: client.id, detour });
    } else {
      const explore = s.stairs?.noted && s.stairs.dist <= 1 ? tr('계속 탐색', 'Keep exploring') : tr('자동 탐색', 'Auto-explore');
      add(tr('기타', 'Other'), switching ? tr('자동 탐색 → 자동 전투 한 턴', 'Auto-explore → fight one turn') : explore, { t: 'explore' }, autoBlock(s, 'explore'));
    }
    add(tr('기타', 'Other'), tr('자동 전투 한 턴', 'Auto-fight one turn'), { t: 'fight' }, autoBlock(s, 'fight'));
    add(tr('기타', 'Other'), tr('휴식 (HP가 돌아올 때까지 대기)', 'Rest until HP recovers'), { t: 'rest' }, autoBlock(s, 'rest'));
    if (auto) {
      for (const a of out.filter(a => a.disabled)) {
        const kind = a.act.t === 'stairs' ? 'travel' : a.act.t;
        const decision = auto.decisions[kind];
        if (decision?.pause && decision.why === a.why)
          add(group, autoName(kind) + tr(' · 알림 확인', ' · Show alert'), { t: 'reviewRules', kind });
      }
    }
    // A fresh direction command can also confirm the leader's current aim.
    const canReaim = auto?.rules?.preferManualFacing?.enabled;
    s.dirs.forEach(d => add(tr('방향', 'Facing'), `${tr('방향만', 'Face')} ${DIR_ARROWS[d.dir]} ${dirName(d.dir)}${tr(' (턴 안 씀)', ' (no turn)')}`, { t: 'face', dir: d.dir }, d.dir === me.dir && !canReaim ? tr('이미 그쪽을 봄', 'Already facing this way') : ''));
    return out;
  }

  // The editor, controller and dungeon use the same schema. Only the settings
  // are editable. Labels and supported actions always come from this page.
  const automatic = ['fight', 'explore', 'travel', 'rest'];
  const combat = ['fight', 'explore'];
  const noncombat = ['explore', 'travel', 'rest'];
  const ruleInfo = {
    hp: { label: tr('HP 비율 이하 (%)', 'HP at or below (%)'), min: 0, max: 100, value: 40 },
    status: { label: tr('상태이상 (마비와 독 제외)', 'Status condition (except Paralysis and Poison)') },
    ignoreStatusDamage: { label: tr('상태 피해 무시', 'Ignore status damage'), actions: noncombat, switchOnly: true,
      hint: tr('전투 외에는 화상 상태나 독·화상·씨뿌리기 피해로 멈추지 않습니다. HP는 계속 줄며 다른 피해나 HP 기준으로는 멈춥니다.',
        'Outside combat, continue while Burned and through damage from Poison, Burn and Leech Seed. HP still drops. Other hits and HP limits can still stop you.') },
    preferManualFacing: { label: tr('수동 방향 우선', 'Prefer manual facing'), actions: ['skill'], switchOnly: true,
      hint: tr('Shift + 방향키로 방향을 정하면 이번 턴에 기술이 그쪽의 보이는 적에게 닿을 때만 그 방향을 유지합니다.',
        'After Shift + direction, keep that aim for this turn if the move can reach a visible enemy there.') },
    forced: { label: tr('모으기 또는 난동 중', 'Charging or rampaging') },
    sleeper: { label: tr('잠든 적과의 거리 이하 (대각선 포함, 탐색 다음 칸도 확인)', 'Sleeper within tiles (including diagonals and the next exploration step)'), min: 1, max: 99, value: 2 },
    exploreFight: { label: tr('자동 탐색이 전투로 전환될 때', 'Explore would start a fight'), actions: ['explore'] },
    rescueOnExplore: { label: tr('다음 자동 탐색으로 구조', 'Rescue on next Explore'), actions: ['explore'], switchOnly: true,
      hint: tr('구조 대상 옆에서 탐색이 멈추면 다시 눌러 구조합니다. 건너뛰려면 직접 다른 칸으로 이동하세요.',
        'When Explore stops beside a client, press again to rescue. Step away manually to skip.') },
    fullBag: { label: tr('가방이 가득 차서 못 주운 도구 · 최소 가격 (₽)', 'Bag full on pickup · minimum price (₽)'), min: 0, max: 999999, value: 0, actions: ['explore', 'travel'] },
    enemy: { label: tr('새로 보이는 적', 'Enemy enters sight') },
    effect: { label: tr('새 시간제 효과', 'New timed effect') },
    belly: { label: tr('배고픔이 기준 이하로 떨어질 때', 'Belly drops to or below'), min: 0, max: 100, value: 10 },
    avoidSleep: { label: tr('잠든 적 공격 제외 (동시 피격 포함)', 'Avoid hitting sleepers, including collateral hits') },
    avoidForced: { label: tr('지연·모으기·난동 기술 제외', 'Exclude delayed, charging and rampage moves'), actions: combat },
  };
  function defaultRules() {
    return Object.fromEntries(Object.entries(ruleInfo).map(([id, info]) => {
      if (info.switchOnly) return [id, { enabled: id === 'rescueOnExplore' }];
      const rule = { enabled: id !== 'exploreFight', response: 'stop' };
      if (info.value != null) rule.value = info.value;
      if (id === 'hp' || id === 'fullBag') rule.actions = Object.fromEntries((info.actions || automatic).map(k => [k, true]));
      if (id === 'fullBag') Object.assign(rule, { swapIds: [], keepOne: true, skipKnownTraps: false });
      return [id, rule];
    }));
  }
  const record = x => x && typeof x === 'object' && !Array.isArray(x);
  function editRules(current, changes, catalog = {}) {
    if (!record(changes)) return null;
    const next = structuredClone(current);
    for (const [id, patch] of Object.entries(changes)) {
      if (!Object.hasOwn(ruleInfo, id) || !record(patch)) return null;
      const rule = next[id], info = ruleInfo[id];
      for (const [key, value] of Object.entries(patch)) {
        if (!Object.hasOwn(rule, key)) return null;
        if (key === 'actions') {
          if (!record(value)) return null;
          for (const [kind, on] of Object.entries(value)) {
            if (!Object.hasOwn(rule.actions, kind) || typeof on !== 'boolean') return null;
            rule.actions[kind] = on;
          }
          continue;
        }
        if (key === 'swapIds') {
          if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && id !== 'quest' && Object.hasOwn(catalog, id))) return null;
          rule.swapIds = [...new Set(value)];
          continue;
        }
        if (typeof rule[key] === 'boolean' && typeof value !== 'boolean') return null;
        if (key === 'response' && !['stop', 'popup'].includes(value)) return null;
        if (key === 'value' && (!Number.isInteger(value) || value < info.min || value > info.max)) return null;
        rule[key] = value;
      }
    }
    return next;
  }
  function describeRules() {
    return Object.entries(ruleInfo).map(([id, info]) => ({
      id, label: info.label, hint: info.hint, min: info.min, max: info.max, actions: [...(info.actions || automatic)],
    }));
  }

  // Compare catalog entries consistently, including dungeon-only goods.
  const itemValue = item => Math.max(item.price || 0, item.dgPrice || 0);
  function swapSlot(rule, incoming, bag, catalog) {
    if (!rule.swapIds.length || !rule.enabled) return -1;
    let best = -1, limit = itemValue(catalog[incoming.id]);
    if (limit < rule.value || (incoming.n > 1 && !catalog[incoming.id].stack)) return -1;
    bag.forEach(({ id, n }, slot) => {
      if (!rule.swapIds.includes(id) || n > 1 || id === incoming.id) return;
      if (rule.keepOne && !bag.some((other, i) => i !== slot && other.id === id)) return;
      const value = itemValue(catalog[id]);
      if (value < limit) { best = slot; limit = value; }
    });
    return best;
  }

  // A key identifies a continuing condition, independent of its changing text.
  // Edge events only persist across commands after a popup has fired.
  function matches(rules, cur, { base, kind, switching, step, filters = [], active = new Set() } = {}) {
    const out = [];
    const add = (id, why, detail = '') => {
      if (rules[id].enabled) out.push({ id, key: id + '/' + detail, why, response: rules[id].response });
    };
    const hp = rules.hp;
    if ((kind ? hp.actions[kind] : Object.values(hp.actions).some(Boolean)) && cur.hp * 100 <= cur.maxhp * hp.value)
      add('hp', `HP ${cur.hp}/${cur.maxhp} (${tr(hp.value + '% 이하', '≤ ' + hp.value + '%')})`);
    const ignoreBurn = cur.status === 'brn' && rules.ignoreStatusDamage.enabled && noncombat.includes(kind);
    if (cur.status && cur.status !== 'par' && cur.status !== 'psn' && !ignoreBurn) {
      const label = base && cur.status !== base.status ? tr('새 상태이상', 'New condition') : tr('상태이상', 'Condition');
      add('status', `${label}: ${STATUS[cur.status] || cur.status}`, cur.status);
    }
    if (cur.forced) add('forced', cur.forcedName || ruleInfo.forced.label, cur.forcedName);
    if (switching) add('exploreFight', ruleInfo.exploreFight.label);
    for (const f of cur.foes) {
      const pos = `${f.name} (${f.x},${f.y}) E${f.id}${f.dx == null ? '' : ' ' + relText(f.dx, f.dy)}`;
      if (active.has('enemy/' + f.id) || (base && !base.foes.some(b => b.id === f.id)))
        add('enemy', tr('새 적: ', 'New enemy: ') + pos, f.id);
      if (f.sleeping && (f.dist <= rules.sleeper.value || (step && Math.max(Math.abs(f.x - step.fx), Math.abs(f.y - step.fy)) <= rules.sleeper.value)))
        add('sleeper', tr('가까이 잠든 적: ', 'Nearby sleeper: ') + pos + (f.dist > rules.sleeper.value ? tr(' (다음 칸)', ' (next step)') : ''), f.id);
    }
    for (const fx of cur.effects || []) {
      if (active.has('effect/' + fx) || (base && !base.effects.includes(fx))) add('effect', tr('새 효과: ', 'New effect: ') + fx, fx);
    }
    const limit = rules.belly.value;
    if (cur.belly <= limit && (base?.belly > limit || active.has('belly/')))
      add('belly', tr(`배고픔 ${Math.ceil(cur.belly)} (${limit} 이하)`, `Belly ${Math.ceil(cur.belly)} (≤ ${limit})`));
    for (const id of filters) add(id, ruleInfo[id].label + tr(' — 안전한 행동 없음', ' — no safe action'));
    return out;
  }
  const reasons = hits => hits.map(h => h.why).join(' · ');
  function safetyStop(base, cur) {
    return base && cur ? reasons(matches(defaultRules(), cur, { base })) || null : null;
  }
  function autoDecision(rules, cur, kind, { target, filters = [], noPlan, step, active, unsafeHit, fightLimit = 0.3 } = {}) {
    const canFight = target ?? cur.foes.some(f => !rules.avoidSleep.enabled || !f.sleeping);
    const switching = kind === 'explore' && canFight;
    const fight = switching || kind === 'fight';
    const excluded = new Set(fight ? filters : []);
    if (unsafeHit) excluded.add('avoidSleep');
    const hits = matches(rules, cur, { kind: fight ? 'fight' : kind, switching, step, filters: excluded, active });
    let native = '';
    if (fight && !canFight && rules.avoidSleep.enabled && !cur.foes.some(f => !f.sleeping))
      native = tr('깨어 있는 적이 안 보임', 'No awake enemy in sight');
    else if (fight && !canFight) native = tr('상대할 수 있는 적이 안 보임', 'No eligible enemy in sight');
    else if (fight && cur.hp < cur.maxhp * fightLimit) native = tr('자동 전투 불가 (HP 30% 미만)', 'Cannot auto-fight below 30% HP');
    else if (fight && noPlan) native = tr('할 수 있는 전투 행동 없음', 'No combat action available');
    else if (kind === 'travel' && canFight) native = tr('적이 보임', 'Enemy in sight');
    else if (kind === 'rest') {
      if (cur.foes.length) native = tr('적이 보임', 'Enemy in sight');
      else if (cur.hp >= cur.maxhp && !cur.status) native = tr('휴식할 필요 없음', 'Already at full HP');
      else if (cur.belly <= 0) native = tr('배가 고파서 쉴 수 없음', 'Too hungry to rest');
    }
    return { switching, hits, why: reasons(hits) || native };
  }
  function autoBlock(s, kind) {
    if (s.automation) return s.automation.decisions[kind].why;
    return autoDecision(defaultRules(), { ...s.me, foes: s.mons.filter(m => m.hostile) }, kind).why;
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
  function logLines(entries, mark, format = line => line) {
    const out = [];
    let floor = null, marked = false;
    for (const e of entries) {
      if (e.newMap || e.floor !== floor) { out.push(format(`──── ${floorText(e.floor)} ────`)); floor = e.floor; }
      if (!marked && mark != null && e.n >= mark) { out.push(format(tr('▼ 마지막 입력 이후', '▼ Since last input'))); marked = true; }
      out.push(format(`[${tr('턴', 'Turn')} ${e.turn}] ${e.text}`, e.hint));
    }
    return out;
  }
  // 로그 글에서 태그를 걷어낸다 (게임 로그는 보통 글이지만 혹시 모를 HTML)
  const plain = t => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

  // ── 사람 몫 ── 비밀번호·결제·다른 플레이어에게 가는 메시지(감사 편지·구조 게시판). 이유 글, 아니면 null
  const HUMAN_RULES = [
    [/비밀번호|password|로그인|로그아웃|가입하기|계정|\b(?:sign[ -]?(?:in|up|out)|log[ -]?(?:in|out)|accounts?)\b/i, tr('계정·비밀번호는 사람이 직접', 'Account or password')],
    [/결제|구매하기|payment|purchase|checkout|^pay(?: now| later)?$/i, tr('결제는 사람이 직접', 'Payment')],
    [/감사 편지|감사 선물|감사 코드|thank-you/i, tr('다른 플레이어에게 가는 메시지 (감사 편지)', 'Message to another player (thank-you letter)')],
    [/구조 게시판|게시판에 올리|rescue board/i, tr('다른 플레이어에게 보이는 글 (구조 게시판)', 'Public post on the rescue board')],
    [/닉네임|nickname/i, tr('다른 플레이어에게 보이는 이름', 'Name visible to other players')],
  ];
  function humanOnly(title, body, labels = []) {
    // A recipient's name in the body must not override the dialog's purpose.
    for (const text of [plain(title), plain(body), ...labels.map(plain)])
      for (const [re, why] of HUMAN_RULES) if (re.test(text)) return why;
    return null;
  }
  // 사람 몫 창에서 '보내기·올리기' 쪽 선택지 (나중에·그만두기·돌아가기는 아님)
  // Match whole dismissals only. "Pay later" and "Cancel account" are actions.
  const humanChoice = label => !/^(?:나중에(?: \(사람이 임무 탭에서 보내기\))?|그만둔다|그만두기|돌아가기|취소|닫기|건너뛰기|아니요|later(?: \(a person sends it from the Missions tab\))?|cancel|back|close|skip|no)$/i.test(plain(label).replace(/^⏭\s*/, ''));

  // 입력 대기 신호
  function signal(st) {
    const dialog = tr('창 응답 대기 중 (아래 선택지를 고른다)', 'Waiting for a dialog choice');
    if (!st.inDungeon) return st.modal ? dialog : st.town ? tr('마을 메뉴 선택 대기 중', 'Choose a town menu') : tr('던전 밖: 게임 화면의 버튼을 쓴다', 'Outside the dungeon. Use the game controls.');
    if (st.dead) return tr('쓰러졌다 (창의 안내를 따른다)', 'Fainted. Follow the dialog.');
    const turn = `${tr('턴', 'Turn')} ${st.turn}`;
    if (st.modal) return `${turn}: ${dialog}`;
    if (st.snap?.automation?.popup) return tr('자동 행동 규칙 알림 확인 필요', 'Automation paused. Acknowledge the alert.');
    if (st.snap?.automation?.draft) return tr('자동 행동 규칙 편집 중', 'Editing automation rules');
    if (st.auto) return tr(`${turn}: 자동 행동(${autoName(st.auto)}) 중… (멈추기로 끊을 수 있음)`, `${turn}: Auto (${st.auto}) running… Stop to interrupt.`);
    if (!st.idle) return tr(`${turn}: 처리 중… (지금 입력은 거절됨)`, `${turn}: Processing… Input unavailable.`);
    return tr(`${turn} 완료, 입력 대기 중`, `${turn} complete, waiting for input`);
  }

  // JSON (같은 상태): 지도 칸 줄은 그대로, 행동 목록은 고를 수 있는 것만
  function stateJson(s, acts) {
    return { ...s, actions: (acts || actions(s)).filter(a => !a.disabled).map(a => ({ label: a.label, act: a.act })) };
  }

  return { accountText, autoName, groupItems, bagCount, itemHint, itemValue, swapSlot, DIR_NAMES, DIR_ARROWS, defaultRules, describeRules, editRules, matches, reasons, autoDecision, dirName, relText, statusLines, mapLines, stairsLine, radarLines, nearbyLines, attackReach, monLine, actions, safetyStop, autoBlock, bundleTitle, bundle, logLines, plain, humanOnly, humanChoice, signal, stateJson };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgentCore;
