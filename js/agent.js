// AI·텍스트 모드 화면 (fork): ?agent=1 이거나 처음 화면의 'AI·텍스트 모드' 버튼으로 켠다 (자동 감지는 하지 않는다)
// 한 화면에 다섯 칸: 상태 · 지도 · 주변 · 할 수 있는 행동 · 로그 (+ 입력 대기 신호, 턴 묶음, 사건 목록, JSON)
// 판정은 Dungeon.agent (게임 함수), 글로 옮기기는 AgentCore (js/agent-core.js)
'use strict';

const AgentView = (() => {
  const params = new URLSearchParams(location.search);
  const on = params.get('agent') === '1';
  window.AGENT_MODE = on;
  const EVENTS_KEY = 'pmd-agent-events', EVENTS_MAX = 200;

  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fullLog = [];
  let logN = 0, logMark = 0, logRun = null, logFloor = null;
  let eventN = 0, eventMark = 0;
  // Commit a boundary only for accepted input. A command can log events
  // synchronously, or generate many turns before the next input.
  const boundary = () => ({ run: logRun, log: logN, events: eventN });
  function markInput(mark = boundary()) {
    logMark = mark.run === logRun ? mark.log : 0;
    eventMark = mark.events;
  }
  let lastBundle = null, lastResult = '', renderKey = '', panel = null;
  let learnedMoves = [], bundleHints = [];

  // ── 처음 화면 버튼 (보통 화면에도 하나 생긴다) ──
  function titleButton() {
    const box = document.querySelector('#title-screen .title-box');
    if (!box || box.querySelector('[data-agent-toggle]')) return;
    const b = document.createElement('button');
    b.className = 'btn sm ghost agent-toggle'; b.dataset.agentToggle = '1';
    b.textContent = on ? L('보통 화면으로', 'Standard view') : L('AI·텍스트 모드', 'AI text mode');
    b.title = on ? L('그림과 연출이 있는 보통 화면으로 돌아갑니다', 'Return to the standard view with graphics and animations') : L('AI가 읽기 쉬운 글 화면으로 다시 엽니다 (주소에 ?agent=1)', 'Reopen in AI text mode (?agent=1)');
    b.onclick = () => { const u = new URL(location.href); if (on) u.searchParams.delete('agent'); else u.searchParams.set('agent', '1'); location.href = u.toString(); };
    box.prepend(b);
  }

  // ── 사건 목록: 자리를 비운 사이 일어난 구조·편지·임무 완료 (창 제목·알림을 시각과 함께 남긴다) ──
  const EVENT_RE = /구조|감사|편지|선물|임무|의뢰|보답|도착|완료|rescue|thank|mission|gift|reward/i;
  function loadEvents() { try { return JSON.parse(localStorage.getItem(EVENTS_KEY) || '[]'); } catch (e) { return []; } }
  function addEvent(kind, text, extra) {
    text = AgentCore.plain(text).slice(0, 300);
    if (!text || (!extra?.reward && !EVENT_RE.test(text))) return;
    const list = loadEvents();
    list.push({ at: Date.now(), kind, text, ...extra });
    while (list.length > EVENTS_MAX) list.shift();
    try { localStorage.setItem(EVENTS_KEY, JSON.stringify(list)); eventN++; } catch (e) { /* 저장 공간이 없으면 이번 접속 동안만 */ }
  }
  function hookUi() {
    const open = UI.open, toast = UI.toast;
    UI.open = opts => { try { addEvent(L('창', 'Dialog'), `${opts.title || ''} ${opts.html || ''}`); } catch (e) { /* 기록 실패는 게임을 막지 않는다 */ } return open(opts); };
    // The reward may be credited several dialogs or seconds before its notice.
    UI.onAgentReward = (reward, text) => { try { addEvent(L('보상', 'Reward'), text, { reward }); } catch (e) { /* 위와 같다 */ } };
    UI.toast = (text, opts) => { try { if (!opts?.agentRecorded) addEvent(L('알림', 'Notice'), text); } catch (e) { /* 위와 같다 */ } return toast(text); };
  }
  const timeText = at => new Date(at).toLocaleString(L('ko-KR', 'en-US'), { hour12: false });

  // ── 상태 읽기 ──
  const D = () => Dungeon.agent;
  const BTN_MAX = 80;   // 창 안의 버튼 (포켓몬 고르기 격자 등)은 이만큼까지 옮겨 보여 준다
  const bodyButtons = top => (top ? [...top.box.querySelectorAll('.modal-body button, .agent-starters .pk')].filter(b => !b.hidden && b.style.display !== 'none') : []);
  function dialogChoices(choices, snap) {
    // Only collapse the mirrored bag. Native choice indices also include
    // underfoot, held-item and sorting commands, which have no bag slot.
    const isBag = on && snap && choices.some(c => c.bagSlot != null);
    const items = isBag && new Map(AgentCore.groupItems(snap.bag).map(b => [b.slot, b]));
    const rows = [];
    choices.forEach((c, i) => {
      let label = AgentCore.plain(c.label);
      if (items && c.bagSlot != null) {
        const item = items.get(c.bagSlot);
        if (!item) return;
        label = label.replace(/ ×\d+$/, '') + AgentCore.bagCount(item);
      }
      rows.push({ i, label, sub: AgentCore.plain(c.sub || ''), disabled: !!c.disabled, human: c.human });
    });
    return rows;
  }
  function readDialog(top, snap) {
    const buttons = bodyButtons(top);
    // The one-time gift has more than 80 stones. List each once as a named choice.
    const shown = top.opts.megaGift ? buttons : buttons.slice(0, BTN_MAX);
    const body = top.box.querySelector(top.opts.megaGift ? '.modal-body > p' : '.modal-body');
    const label = b => top.opts.megaGift ? b.innerText.replace(/\n/g, ' · ') : b.textContent;
    const modal = {
      title: AgentCore.plain(top.box.querySelector('.modal-title')?.textContent || ''),
      body: AgentCore.plain(body?.innerText || body?.textContent || ''),
      choices: dialogChoices(top.opts.choices || [], snap),
      cancel: top.opts.cancel !== false,
      buttons: shown.map((b, k) => ({
        k, label: AgentCore.plain(b.dataset.agentLabel || label(b) || b.title || b.getAttribute('aria-label') || '') || L('(이름 없는 버튼)', '(unnamed button)'),
        human: b.hasAttribute('data-agent-human') || undefined, disabled: !!b.disabled,
      })),
      moreButtons: buttons.length - shown.length,
    };
    // Never inspect field values. Apply the same decision to JSON, mirrors and shortcuts.
    const controls = [...modal.choices, ...modal.buttons];
    const labels = controls.map(c => c.label);
    if (top.box.querySelector('input[type=password]')) labels.push('password');
    if (top.box.querySelector('[autocomplete^="cc-"]')) labels.push('payment');
    modal.human = AgentCore.humanOnly(modal.title, modal.body, labels);
    for (const c of controls) {
      c.human = c.human ?? (!!modal.human && AgentCore.humanChoice(c.label));
      if (c.human) c.disabled = true;
    }
    return modal;
  }
  function view() {
    const top = UI.top(), snap = Dungeon.floor ? D().snapshot() : null;
    if (snap) snap.learnedMoves = [...learnedMoves];
    const modal = top ? readDialog(top, snap) : null;
    const town = on && !snap ? AgentTown.snapshot() : null;
    const imported = on ? AgentTown.imported() : null;
    const rescue = on ? AgentRescue.status(Game.save?.sos) : null;
    if (modal && on) AgentTown.attachQuantity(top, modal);
    return { snap, modal, town, imported, rescue, inDungeon: !!snap, idle: snap ? snap.idle : !modal, turn: snap ? snap.turn : 0, auto: snap ? snap.auto : null, dead: snap ? snap.dead : false };
  }
  const screenName = () => (document.querySelector('.screen.active')?.id || '').replace('-screen', '') || '?';
  const SCREENS = L({ title: '처음 화면', town: '마을', dungeon: '던전', starter: '파트너 고르기' },
    { title: 'Title', town: 'Town', dungeon: 'Dungeon', starter: 'Choose a partner' });

  // ── 입력 ──
  const answered = L('창에 답했다', 'Answered the dialog');
  const canShowSave = () => on && Game.save && !Dungeon.floor &&
    document.querySelector('#town-screen.active:not([inert]) #tab-content [data-act="save-text"]');
  const humanReason = m => L(`사람 확인 필요${m.human ? ': ' + m.human : ''}. 사람이 게임 창에서 직접 고른다`,
    `Human confirmation required${m.human ? ': ' + m.human : ''}. Choose in the game window.`);
  function perform(act) {
    if (!act || typeof act.t !== 'string') return reject(L('잘못된 행동', 'Invalid action'));
    if ((act.t === 'choose' && !Number.isInteger(act.i)) || (act.t === 'click' && !Number.isInteger(act.k))) return reject(L('잘못된 선택 번호', 'Invalid choice number'));
    const v = view();
    const mark = boundary();
    const auto = v.snap?.automation;
    if (act.t === 'saveText') {
      if (!canShowSave()) return reject(L('마을의 정보 탭에서 세이브를 글로 볼 수 있다', 'Open Info in Town to show save text'));
      if (!globalThis.crypto?.subtle) return reject(L('세이브 글은 HTTPS 또는 localhost에서 사용할 수 있다', 'Save text requires HTTPS or localhost'));
      AgentSave.show(Game.save, GAME_VERSION, panel);
      return done(L('세이브 글을 요청했다', 'Requested save text'));
    }
    if (['rules', 'reviewRules', 'editRules', 'applyRules', 'resetRules', 'cancelRules', 'acknowledge'].includes(act.t)) {
      const result = D().ruleAction(act);
      return result.ok ? done(L('턴을 쓰지 않았다', 'No turn spent')) : reject(result.why);
    }
    if (auto?.draft || (auto?.popup && !auto.deferred))
      return reject(auto.popup?.why || L('자동 행동 규칙 편집 중', 'Editing automation rules'));
    if (act.t === 'town' || act.t === 'quantity') {
      const result = AgentTown.perform(act, v);
      if (result.ok) markInput(mark);
      return result.ok ? done(result.why) : reject(result.why);
    }
    if (act.t === 'click') {   // 창 안의 버튼 (선택지 목록이 아닌 것)
      if (!v.modal) return reject(L('열린 창이 없다', 'No open dialog'));
      const b = bodyButtons(UI.top())[act.k], c = v.modal.buttons[act.k];
      if (!b || !c) return reject(L('없는 버튼이다', 'No such button'));
      if (c.human) return reject(humanReason(v.modal));
      if (b.disabled) return reject(L('누를 수 없는 버튼이다', 'Button unavailable'));
      markInput(mark);
      b.click();
      return done(L('창 안의 버튼을 눌렀다', 'Pressed a dialog button'));
    }
    if (act.t === 'choose' || act.t === 'cancel') {
      if (!v.modal) return reject(L('열린 창이 없다', 'No open dialog'));
      if (act.t === 'choose') {
        const c = v.modal.choices.find(choice => choice.i === act.i);
        if (!c) return reject(L('없는 선택지다', 'No such choice'));
        if (c.human) return reject(humanReason(v.modal));
        if (c.disabled) return reject(`${L('고를 수 없는 선택지다', 'Choice unavailable')}${c.sub ? ` (${c.sub})` : ''}`);
      }
      if (act.t === 'cancel' && !v.modal.cancel) return reject(L('닫을 수 없는 창이다', 'Cannot close this dialog'));
      const ok = act.t === 'choose' ? UI.chooseTop(act.i) : UI.cancelTop();
      if (!ok) return reject(L('창이 받아들이지 않았다', 'Dialog input rejected'));
      return done(answered);
    }
    if (!v.inDungeon) return reject(L('던전 밖이다 (게임 화면의 버튼을 쓴다)', 'Outside the dungeon. Use the game controls.'));
    if (act.t !== 'stop' && !v.idle) {
      if (v.modal) return reject(L('창이 열려 있다 (창의 선택지를 먼저 고른다)', 'Choose a dialog option first'));
      if (v.auto) return reject(L(`자동 행동(${AgentCore.autoName(v.auto)}) 중이다 (멈추기를 먼저)`, `Automatic play (${v.auto}) running. Stop it first.`));
      return reject(L('앞 행동을 처리하는 중이다', 'Still processing the previous action'));
    }
    const previous = lastBundle;
    const r = D().perform(act);
    if (!r.ok) return reject(r.why);
    if (act.t !== 'stop') markInput(mark);
    if (r.why) return done(r.why);
    if (r.noTurn) return done(L('턴을 쓰지 않았다', 'No turn spent'));
    return done(lastBundle && lastBundle !== previous ? turnResult() : L('받아들였다', 'Accepted'));
  }
  function turnLabel(s, action) {
    const { t, slot, mode, dir } = action;
    if (t === 'wait') return `${L('대기', 'Wait')} (${action.why || AgentCore.autoName(s.auto) || L('직접 고름', 'manual')})`;
    if (t === 'move') return `${s.dirs[dir]?.creature?.hostile ? L('부딪혀 공격', 'Bump attack') : L('이동', 'Move')} ${AgentCore.dirName(dir)}`;
    if (t === 'skill') return s.moves[slot]?.name || L('기술', 'Move');
    if (t === 'attack') return `${L('공격', 'Attack')} ${AgentCore.dirName(s.me.dir)}`;
    if (t === 'foot' && s.foot) {
      if (mode === 'swap') return L(`${s.bag[slot].name} → ${s.foot.name} 교환`, `Swap ${s.bag[slot].name} for ${s.foot.name}`);
      if (mode === 'use') return L(`발밑의 ${s.foot.name} 사용`, `Use ${s.foot.name} underfoot`);
      if (mode === 'pick') return L(`${s.foot.name} 줍기`, `Pick up ${s.foot.name}`);
    }
    if (t === 'item') {
      const hit = mode === 'throw' && s.dirs[s.me.dir]?.throwHit;
      if (hit?.hostile) {
        const target = `${hit.name} E${hit.id}`, name = s.bag[slot]?.name;
        return L(`${name} 던지기 → ${target}`, `Throw ${name} at ${target}`);
      }
      const verb = L({ use: '사용', throw: '던지기', drop: '내려놓기' }, { use: 'Use', throw: 'Throw', drop: 'Drop' });
      return `${verb[mode] || mode} ${s.bag[slot]?.name || ''}`;
    }
    return mode || t;
  }
  function recordTurn(before, action, autoKind) {
    const mark = boundary();
    const start = fullLog.length, attempt = turnLabel(before, action);
    const previousMoves = learnedMoves.length;
    return (after, blockedBy) => {
      if (!before.auto) markInput(mark);
      // A one-turn automatic fight also has no active sequence in before.auto.
      if (!autoKind) panel.querySelector('#agent-full-log')?.removeAttribute('open');
      // Replacement choices arrive between turns. Keep them until another turn completes.
      learnedMoves = learnedMoves.slice(previousMoves);
      // The native counter advances partway through resolution. Stamp the
      // entire group only after the last status effect has been applied.
      const entries = fullLog.splice(start);
      logN = start;
      const result = AgentCore.bundle(before, after, entries);
      if (!result.summary.length) result.summary.push(`(${after.me.x},${after.me.y}) · HP ${after.me.hp}/${after.me.maxhp}`);
      let label = attempt;
      if (blockedBy) {
        const reason = L({ par: '마비', flinch: '풀죽음', slp: '잠듦', frz: '얼음', recharge: '반동', truant: '게으름' },
          { par: 'Paralysis', flinch: 'Flinch', slp: 'Sleep', frz: 'Freeze', recharge: 'Recharge', truant: 'Truant' })[blockedBy];
        label = L(`행동 불가 (${reason}) · 한 턴 소모`, `Couldn't act (${reason}) · turn spent`);
      }
      lastBundle = { label, turn: after.turn, floor: after.floor, ...result };
      bundleHints = entries.map(e => e.hint);
      const stamp = (text, hint) => fullLog.push({ text, hint, turn: after.turn, floor: after.floor, n: logN++ });
      stamp(`${before.me.name} · ${attempt}`);
      for (const e of entries) stamp(e.text, e.hint);
      for (const text of result.summary) stamp(text);
      if (!after.auto) requestRefresh();
    };
  }
  function reject(why) { lastResult = `${L('거절', 'Rejected')}: ${why}`; renderKey = ''; render(true); return { ok: false, why }; }
  function done(msg) { lastResult = msg; renderKey = ''; render(true); return { ok: true, why: msg }; }
  function turnResult() { return `${L('받아들였다', 'Accepted')} · ${lastBundle.label}`; }
  function recordKey(key, { turn, auto, result, why }) {
    if (why) result = `${L('거절', 'Rejected')}: ${AgentCore.plain(why)}`;
    else if (auto) result = L(`${AgentCore.autoName(auto)} 시작`, `Started ${AgentCore.autoName(auto)}`);
    else if (turn != null) result = turnResult();
    lastResult = `${key} · ${result}`;
    requestRefresh();
  }

  // ── 그리기 ──
  const block = (id, title, inner) => `<section class="agent-block" id="agent-${id}"><h2>${esc(title)}</h2>${inner}</section>`;
  const pre = (lines, hints) => `<pre>${lines.map((line, i) => hintLine(line, hints?.[i])).join('\n')}</pre>`;
  const hintLine = (line, hint) => hint
    ? `<span role="group" title="${esc(hint)}" aria-description="${esc(hint)}">${esc(line)}</span>`
    : esc(line);
  const nearbyHtml = (s, info) => `<pre>${AgentCore.nearbyLines(s, info, hintLine).join('\n')}</pre>`;
  // Keep open pickers by item ID and focus by item and enemy ID across turns.
  const openThrows = new Set();
  let focusedThrow = null;
  function actButtons(acts, s) {
    const groups = [], pickers = new Map();
    for (const id of openThrows) if (!s.bag.some(b => b.id === id)) openThrows.delete(id);
    for (const a of acts) {
      if (a.picker) {
        if (pickers.has(a.picker)) { pickers.get(a.picker).push(a); continue; }
        pickers.set(a.picker, [a]);
      }
      let g = groups.find(x => x.name === a.group);
      if (!g) groups.push(g = { name: a.group, list: [] });
      g.list.push(a);
    }
    function button(a) {
      const item = a.act.t === 'use' ? s.bag[a.act.slot] : a.act.t === 'useFoot' ? s.foot : null;
      let hint = item && AgentCore.itemHint(item.use, item.id);
      if (a.act.t === 'move' && a.disabled) hint = a.why;
      if (a.act.t === 'wait') hint = s.mons.some(m => m.hostile)
        ? L('한 턴 기다리는 동안 주변의 적이 행동할 수 있습니다.', 'Nearby enemies may act while you wait one turn.')
        : L('한 턴 기다립니다.', 'Wait one turn.');
      const tooltip = hint ? ` title="${esc(hint)}" aria-description="${esc(hint)}"` : '';
      const name = a.picker ? ` aria-label="${esc(a.label)}"` : '';
      const hit = a.act.t === 'throw' && s.dirs[a.act.dir].throwHit;
      const target = hit?.hostile ? ` data-throw-target="${hit.id}"` : '';
      return `<button type="button" data-agent-act="${esc(JSON.stringify(a.act))}"${name}${target}${tooltip}${a.disabled ? ' disabled' : ''}>${esc(a.label)}</button>${a.disabled ? ` <span class="why">${L('못 함', 'Unavailable')}: ${esc(a.why)}</span>` : ''}`;
    }
    function row(a) {
      if (a.act.t === 'inspect') return `<li><form id="agent-inspect">
        <label>X <input name="x" type="number" min="0" required value="${a.act.x}"></label>
        <label>Y <input name="y" type="number" min="0" required value="${a.act.y}"></label>
        <button type="submit">${esc(a.label)}</button></form></li>`;
      if (!a.picker) return `<li>${button(a)}</li>`;
      const id = a.act.t === 'throw' && s.bag[a.act.slot].id;
      const attrs = id ? ` data-throw-id="${esc(id)}"${openThrows.has(id) ? ' open' : ''}` : '';
      return `<li><details${attrs}><summary>${esc(a.picker)}</summary>${pickers.get(a.picker).map(button).join(' ')}</details></li>`;
    }
    return groups.map(g => `<div class="agent-group"><h3>${esc(g.name)}</h3><ul>${g.list.map(row).join('')}</ul></div>`).join('');
  }
  const expandedDialogs = new WeakSet();
  const BODY_LIMIT = 5000;
  function modalBody(body) {
    if (!body) return '';
    // Count complete characters even when the body includes emoji.
    if (body.length > BODY_LIMIT && !expandedDialogs.has(UI.top())) {
      const chars = Array.from(body);
      if (chars.length > BODY_LIMIT) return `<pre>${esc(chars.slice(0, BODY_LIMIT).join(''))}</pre>
        <button type="button" data-agent-expand>${L('전체 보기', 'Show full text')}</button>`;
    }
    return `<pre>${esc(body)}</pre>`;
  }
  function modalBlock(m) {
    const button = (c, act) => {
      const hint = c.human ? ` <span class="human">${L('사람 확인 필요', 'Human confirmation required')}</span>`
        : c.disabled ? ` <span class="why">${L('고를 수 없음', 'Unavailable')}</span>` : '';
      return `<li><button type="button" data-agent-act="${esc(JSON.stringify(act))}"${c.disabled ? ' disabled' : ''}>${esc(c.label)}</button>${c.sub ? ` <span class="why">${esc(c.sub)}</span>` : ''}${hint}</li>`;
    };
    const choices = m.choices.map(c => button(c, { t: 'choose', i: c.i })).join('');
    const buttons = m.buttons.map(c => button(c, { t: 'click', k: c.k })).join('');
    const close = m.cancel ? `<li><button type="button" data-agent-act='{"t":"cancel"}'>${L('창 닫기 (그만두기·나중에)', 'Close dialog (cancel or defer)')}</button></li>` : '';
    const more = m.moreButtons ? L(` (앞의 ${BTN_MAX}개, 나머지 ${m.moreButtons}개는 게임 창에서)`,
      ` (first ${BTN_MAX}, ${m.moreButtons} more in the game window)`) : '';
    return `<div class="agent-modal">${m.human ? `<p class="human">⚠ ${esc(humanReason(m))}</p>` : ''}
      <p><b>${L('열린 창', 'Dialog')}: ${esc(m.title || L('(제목 없음)', '(untitled)'))}</b></p>
      ${modalBody(m.body)}${AgentTown.quantityHtml(m.quantity)}
      <ul>${choices}${close}</ul>${buttons ? `<h3>${L('창 안의 버튼', 'Dialog buttons')}${more}</h3><ul>${buttons}</ul>` : ''}</div>`;
  }
  function eventList(list) {
    return `<ul class="agent-events">${list.reverse().map(e => `<li><time>${esc(timeText(e.at))}</time> [${esc(e.kind)}] ${esc(e.text)}</li>`).join('')}</ul>`;
  }
  // Keep the long histories out of both the DOM and accessibility snapshots
  // until requested. Preserve the reader's selection across passive redraws.
  function history(id, title, content) {
    const open = panel.querySelector('#' + id)?.open;
    return `<details id="${id}" data-history${open ? ' open' : ''}><summary>${title}</summary>${open ? content() : ''}</details>`;
  }
  const logHtml = (entries, mark) => `<pre>${AgentCore.logLines(entries, mark, hintLine).join('\n')}</pre>`;
  const allTurns = () => logHtml(fullLog, logMark);
  const allEvents = () => eventList(loadEvents());
  function logBlock() {
    const entries = fullLog.slice(logMark);
    return block('log', L('5. 마지막 입력 이후 로그', '5. Log since last input'),
      (entries.length ? logHtml(entries) : '') + history('agent-full-log', L('전체 탐험 로그', 'Full run log'), allTurns));
  }
  function eventsBlock() {
    const fresh = eventN > eventMark ? eventList(loadEvents().slice(eventMark - eventN)) : '';
    return block('events', L('새 사건', 'New events'), fresh +
      history('agent-all-events', L('사건 기록 (최근 200개)', 'Event history (last 200)'), allEvents));
  }
  // Keep the native <dialog> outside the refreshed panel. A status update
  // must not move focus or replace a numeric field while it is being edited.
  let ruleDialog = null, dialogKey = '';
  const ruleTitle = L('자동 행동 규칙', 'Automation rules');
  const ruleButton = (t, label) => `<button type="button" data-rule="${t}">${esc(label)}</button>`;
  function swapForm(rule, choices) {
    const options = choices.map(({ id, name, value }) =>
      `<label><input type="checkbox" data-swap-id="${esc(id)}"${rule.swapIds.includes(id) ? ' checked' : ''}> ${esc(name)} (₽${value})</label>`);
    return `<p>${L('기준 미만은 지나갑니다. 아래에서 선택한 도구 중 가장 싼 것보다 비쌀 때만 한 턴을 써서 자동 교환합니다. 여러 개가 겹친 칸은 제외합니다. 선택하지 않거나 교환할 수 없으면 위의 대응을 따릅니다.',
      'Pass items below the minimum. Select items below to allow automatic swaps. Each swap costs one turn and trades the cheapest eligible item for a more expensive one. Stacks of two or more are protected. If no swap is possible, the response above applies.')}</p>
      <div role="group" aria-label="${L('자동 교환 허용', 'Allow auto-swap')}">${L('내려놓아도 되는 도구', 'May leave behind')} · ${options.join(' · ') || L('가방이 비었습니다', 'Bag empty')}</div>
      <label><input type="checkbox" data-key="keepOne"${rule.keepOne ? ' checked' : ''}> ${L('종류별로 한 개는 남기기', 'Keep one of each')}</label>`;
  }
  function ruleForm(auto) {
    const check = (key, label, on) => `<label><input type="checkbox" data-key="${key}"${on ? ' checked' : ''}> ${esc(label)}</label>`;
    const fields = auto.definitions.map(({ id, label, hint, min, max, actions }) => {
      const rule = auto.draft[id];
      const number = min == null ? '' : `<input type="number" required data-key="value" min="${min}" max="${max}" value="${rule.value}" aria-label="${esc(label)}">`;
      const targets = actions.map(k => rule.actions ? check(k, AgentCore.autoName(k), rule.actions[k]) : AgentCore.autoName(k)).join(' · ');
      if (!rule.response) return `<fieldset data-id="${id}">
        ${check('enabled', label, rule.enabled)}
        <div>${esc(hint)}</div>
        <div>${L('적용 대상', 'Applies to')} · ${targets}</div></fieldset>`;
      return `<fieldset data-id="${id}"><legend>${esc(label)}</legend>
        ${check('enabled', L('사용', 'Enabled'), rule.enabled)} ${number}
        <label>${L('대응', 'Response')} <select data-key="response">
          <option value="stop">${L('자동 행동 멈추기', 'Stop automatic play')}</option>
          <option value="popup"${rule.response === 'popup' ? ' selected' : ''}>${L('일시 정지 및 알림 표시', 'Pause and show a popup')}</option>
        </select></label><div>${L('적용 대상', 'Applies to')} · ${targets}</div>
        ${id === 'fullBag' ? check('skipKnownTraps', L('아는 함정 위 도구 건너뛰기', 'Skip items on known traps'), rule.skipKnownTraps)
          + L(' (탐색만)', ' (Explore only)') + swapForm(rule, auto.swapChoices) : ''}</fieldset>`;
    });
    return `<p>${L('새로고침하면 기본값으로 돌아갑니다. 알림은 직접 조작도 멈춥니다. 기술 필터는 안전한 행동이 없을 때만 멈춥니다.',
      'Reloading restores defaults. Popups also pause manual input. Move filters stop play only when no safe action remains.')}</p>
      ${fields.join('')}<footer>${ruleButton('applyRules', L('적용', 'Apply'))}
      ${ruleButton('cancelRules', L('취소', 'Cancel'))} ${ruleButton('resetRules', L('기본값 복원', 'Restore defaults'))}</footer>`;
  }
  function ruleValues() {
    const changes = {};
    for (const field of ruleDialog.querySelectorAll('fieldset')) {
      const patch = changes[field.dataset.id] = {};
      if (field.dataset.id === 'fullBag') patch.swapIds = [...field.querySelectorAll('[data-swap-id]:checked')].map(input => input.dataset.swapId);
      for (const input of field.querySelectorAll('[data-key]')) {
        const key = input.dataset.key;
        if (key === 'value') patch.value = input.valueAsNumber;
        else if (key === 'response') patch.response = input.value;
        else if (key === 'enabled' || key === 'keepOne' || key === 'skipKnownTraps') patch[key] = input.checked;
        else {
          patch.actions = patch.actions ?? {};
          patch.actions[key] = input.checked;
        }
      }
    }
    return changes;
  }
  function showRules(auto, acts) {
    const alert = auto && !auto.deferred && auto.popup;
    const key = alert ? 'alert' + alert.token : auto?.draft ? JSON.stringify(auto.draft) : '';
    if (key === dialogKey) return;
    dialogKey = key;
    if (ruleDialog) { ruleDialog.close(); ruleDialog.remove(); ruleDialog = null; }
    if (!key) return;
    const box = ruleDialog = document.createElement('dialog');
    box.id = 'agent-rules';
    box.setAttribute('aria-labelledby', 'agent-rule-title');
    if (alert) {
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-describedby', 'agent-rule-reasons');
    }
    box.innerHTML = `<h2 tabindex="-1" id="agent-rule-title">${ruleTitle}</h2>` + (alert
      ? `<ul id="agent-rule-reasons">${alert.hits.map(h => `<li>${esc(h.why)}</li>`).join('')}</ul>
        ${lastBundle ? pre([AgentCore.bundleTitle(lastBundle, true), ...lastBundle.lines, ...lastBundle.summary]) : ''}
        ${ruleButton('acknowledge', acts[0].label)}` : ruleForm(auto));
    box.querySelector('h2').insertAdjacentHTML('afterend', shortcutPanel({ rules: alert ? 'alert' : 'edit' }));
    box.oncancel = e => {
      e.preventDefault();
      if (!alert) perform({ t: 'cancelRules' });
    };
    box.onkeydown = e => {
      e.stopPropagation();
      if (alert && (e.key === 'Enter' || e.repeat && e.key === ' ')) e.preventDefault();
    };
    if (!alert) box.oninput = () => {
      const changes = ruleValues();
      const result = D().ruleAction({ t: 'editRules', changes });
      if (result.ok) dialogKey = JSON.stringify(result.draft);
    };
    box.onclick = e => {
      const button = e.target.closest('[data-rule]');
      if (!button || box !== ruleDialog || !box.contains(button)) return;
      const t = button.dataset.rule;
      if (t === 'applyRules') {
        for (const field of box.querySelectorAll('input[type=number]')) if (!field.reportValidity()) return;
        perform({ t, changes: ruleValues() });
      } else {
        if (t === 'resetRules') dialogKey = 'reset';
        perform(alert ? { t, token: alert.token } : { t });
      }
    };
    document.body.append(box);
    box.showModal();
    box.querySelector('h2').focus();
  }
  let refreshTimer;
  function requestRefresh(delay = 0) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => render(false), delay);
  }
  // Match onKeyDown and UI.key. Tab is reserved for navigation here even
  // though it is a default Fight key in the standard view.
  function shortcutPanel(v) {
    if (!v.modal && (v.snap?.automation.draft || v.snap?.automation.popup)) return '';
    const lines = [L('Tab / Shift+Tab = 초점 이동', 'Tab / Shift+Tab = move focus')];
    const focus = L('Enter / Space = 초점을 둔 버튼 누르기', 'Enter / Space = activate a focused button');
    let title = L('키보드 단축키', 'Keyboard shortcuts');
    const context = v.snap && D().shortcutContext();
    const bindings = v.snap && Object.entries(keyActionMap(Game.save.settings.keys || {}));
    const keys = id => [...new Set(bindings.filter(([code, action]) => action === id && code !== 'Tab')
      .map(([code]) => keyLabel(code)))].join(' / ');
    if (v.rules === 'alert') {
      lines.push(L('Space = 초점을 둔 확인 버튼 누르기', 'Space = acknowledge on the focused button'));
    } else if (v.rules === 'edit') {
      lines.push(focus, L('Esc = 편집 취소', 'Esc = cancel editing'));
    } else if (v.modal) {
      lines.push(focus);
      if (v.modal.cancel) lines.push(L('Esc = 창 닫기', 'Esc = close dialog'));
      if (context?.close && keys(context.close))
        lines.push(keys(context.close) + L(' = 이 키로 연 창 닫기', ' = close the window opened with this shortcut'));
      if (v.modal.cancel) lines.push(L('X / Backspace = 입력 칸 밖에서 닫기', 'X / Backspace = close outside form fields'));
      if (v.modal.choices.length) {
        lines.push(L('↑ / W / 숫자패드 8 · ↓ / S / 숫자패드 2 = 게임 창의 선택 표시 이동',
          '↑ / W / Numpad 8 · ↓ / S / Numpad 2 = move the native highlight'));
        const n = Math.min(9, UI.top().items.length);
        if (n && !v.modal.human) lines.push((n === 1 ? '1' : '1–' + n) +
          L(' = 게임 창의 해당 선택지 (0.3초 뒤, 입력 칸 밖에서)', ' = native choice by position (after 0.3 s, outside form fields)'));
      }
    } else if (!v.snap) {
      lines.push(focus);
    } else if (context.bigMap || v.auto) {
      lines.push(context.bigMap ? L('게임 키 = 큰 지도 닫기', 'Game key = close the large map')
        : L('게임 키 = 자동 행동 멈추기', 'Game key = stop automatic play'));
    } else if (v.idle) {
      const attack = L('바라보는 방향으로 기본 공격', 'basic attack in the facing direction');
      if (bindings.some(([code, id]) => code === 'Enter' && id === 'attack')) title += ' · Enter = ' + attack;
      lines.push(L('패널에 초점이 있을 때 Enter / Space는 게임 단축키로 쓰이지 않습니다.',
        'With focus in the panel, Enter and Space stay with the focused control.'));
      for (const [id, label] of KEY_ACTIONS) {
        const names = keys(id);
        if (names) lines.push(names + ' = ' + (id === 'attack' ? attack : label));
      }
      lines.push(L('방향 키 두 개 = 대각선 이동', 'Two directions = move diagonally'),
        L('Shift + 기술 키 = 기술 정보', 'Shift + move key = move details'), L('> = 계단', '> = stairs'));
    }
    // Native dialogs reserve Enter and Space for buttons and form fields.
    // A disclosure before the alert button would also intercept the first Tab.
    if (v.rules || v.modal) return `<div class="agent-shortcuts">${pre(lines)}</div>`;
    return `<details class="agent-shortcuts"><summary>${esc(title)}</summary>${pre(lines)}</details>`;
  }
  let renderedTop = null, renderedSave = null, focusedTown = '';
  function rescueHint(s) {
    const adjacent = s.mons.filter(m => m.rescue && m.dist === 1);
    const explore = s.automation.decisions.explore;
    const client = adjacent.find(m => m.id === explore.rescueId);
    const npc = client || adjacent.find(m => s.dirs[m.dir].diag) || adjacent[0];
    if (!npc) return '';
    const dir = AgentCore.dirName(npc.dir);
    const key = keysOf('auto', Game.save.settings.keys || {}).find(code => code !== 'Tab');
    const move = s.dirs[npc.dir].diag
      ? L(`${dir}쪽으로 이동해 ${npc.name} 구조`, `Move ${dir} to rescue ${npc.name}`)
      : L(`${dir}쪽 ${npc.name} 구조 · 벽 모서리를 돌아가세요`, `${npc.name} is ${dir} · Go around the corner to rescue`);
    if (client && key) return move + (s.dirs[npc.dir].diag
      ? L(` · ${keyLabel(key)}: 구조`, ` · ${keyLabel(key)}: rescue`)
      : L(` · ${keyLabel(key)}: 우회`, ` · ${keyLabel(key)}: go around`));
    return key && npc.rescueNoted && !explore.switching && !explore.why
      ? move + L(` · ${keyLabel(key)}로 계속 탐색`, ` · ${keyLabel(key)} to keep exploring`) : move;
  }
  function render(force) {
    if (!panel) return;
    const v = view();
    // Turn effects resolve synchronously, but native animation timing and
    // queued prompts still guard input. Refresh at the deadline, then let
    // the native logic tick handle any pending prompt before showing actions.
    if (v.snap && !v.idle && !v.dead && !v.auto && !v.modal &&
        !v.snap.automation.draft && !v.snap.automation.popup)
      requestRefresh(D().remainingMs() || 16);
    AgentRescue.record(v.rescue, loadEvents, addEvent);
    const shortcuts = shortcutPanel(v);
    const nearby = v.snap && D().nearbyInfo(v.snap.mons);
    const key = JSON.stringify([v.snap, nearby, v.modal, v.town, v.imported, v.rescue, logN, logMark, eventN, eventMark, shortcuts, lastResult, screenName()]);
    if (!force && key === renderKey && renderedTop === UI.top() && renderedSave === Game.save) return;
    renderedTop = UI.top();
    renderedSave = Game.save;
    renderKey = key;
    AgentTown.announce(v.town, v.modal?.quantity);
    const rescueLines = v.rescue ? [v.rescue.text] : [];
    const newDialog = v.modal && !panel.classList.contains('has-dialog');
    const pickingTile = v.snap?.pickingTile && !panel.querySelector('#agent-inspect');
    panel.classList.toggle('has-dialog', !!v.modal);
    panel.classList.toggle('full', v.inDungeon && !v.modal);
    const hint = v.snap && v.idle && !v.modal && rescueHint(v.snap);
    const sig = AgentCore.signal(v) + (v.snap ? ` · HP ${v.snap.me.hp}/${v.snap.me.maxhp}` : '') + (hint ? ` · ${hint}` : '');
    const parts = [`<div class="agent-signal" role="status" aria-live="polite">${esc(sig)}${lastResult ? ` · ${L('마지막 입력', 'Last input')}: ${esc(lastResult)}` : ''}</div>`];
    parts.push(shortcuts);
    if (v.inDungeon) {
      const s = v.snap, acts = AgentCore.actions(s);
      const status = [...AgentCore.statusLines(s, hintLine), ...rescueLines.map(esc)];
      parts.push(block('status', L('1. 상태', '1. Status'), `<pre>${status.join('\n')}</pre>`));
      const [bounds, ...rows] = AgentCore.mapLines(s);
      const legend = rows.splice(s.map.rows.length);
      parts.push(block('map', L('2. 지도 (시야 안)', '2. Map (visible area)'), pre([bounds]) +
        '<ul role="list">' + rows.map(row => `<li>${pre([row])}</li>`).join('') + '</ul>' + pre(legend)));
      parts.push(block('nearby', L('3. 주변', '3. Nearby'), nearbyHtml(s, nearby)));
      let actHtml;
      if (v.modal) actHtml = modalBlock(v.modal);
      else if (s.automation.popup || s.automation.draft) actHtml = `<p>${esc(s.automation.popup?.why || ruleTitle)}</p>`;
      else if (v.auto || v.idle) actHtml = actButtons(acts, s);
      else actHtml = `<p>${L('처리 중이다. 지금 누르면 거절된다.', 'Processing. Input unavailable.')}</p>`;
      parts.push(block('actions', L('4. 할 수 있는 행동', '4. Actions'), actHtml));
      if (lastBundle) parts.push(block('bundle', AgentCore.bundleTitle(lastBundle, v.modal),
        pre([...lastBundle.lines.map(t => `· ${t}`), ...(lastBundle.summary.length ? [L('요약:', 'Summary:'), ...lastBundle.summary.map(t => `  ${t}`)] : [])], bundleHints)));
      parts.push(logBlock());
      parts.push(eventsBlock());
      parts.push(`<details class="agent-block" id="agent-json"><summary>${L('JSON (같은 상태)', 'JSON (same state)')}</summary><pre>${esc(JSON.stringify(stateJson(v, acts), null, 1))}</pre></details>`);
    } else {
      const account = typeof Online !== 'undefined' && Online.enabled() && Online.loggedIn() ? Online.name() : null;
      const status = [`${L('화면', 'Screen')}: ${SCREENS[screenName()] || screenName()}`,
        `${L('계정', 'Account')}: ${AgentCore.accountText(account)}`, v.imported, ...rescueLines];
      if (!v.town) status.push(L('게임 화면의 버튼을 쓴다. 던전에 들어가면 이 칸이 다섯 칸 화면으로 바뀐다.',
        'Use the game controls. The five dungeon sections appear when you enter a dungeon.'));
      parts.push(block('status', L('상태', 'Status'), pre(status.filter(Boolean))));
      if (v.modal) parts.push(block('actions', L('열린 창', 'Dialog'), modalBlock(v.modal)));
      if (v.town) parts.push(block('town', L('마을', 'Town'), AgentTown.townHtml(v.town)));
      parts.push(eventsBlock());
    }
    const scroll = panel.scrollTop, editing = document.activeElement?.id === 'agent-quantity';
    // The buttons disappear while the turn resolves. Match by item and
    // visible enemy, since both the bag slot and direction can change.
    const active = document.activeElement;
    if (!v.snap || v.modal || v.auto || v.dead || v.snap.automation.popup || v.snap.automation.draft) focusedThrow = null;
    else if (active.dataset.throwTarget) {
      focusedThrow = { item: active.closest('details').dataset.throwId, target: active.dataset.throwTarget };
    } else if (active !== document.body) focusedThrow = null;
    if (document.activeElement?.closest('#agent-town')) focusedTown = document.activeElement.id;
    else if (!v.town || (!v.modal && document.activeElement !== document.body && !document.activeElement?.closest('#agent-actions'))) focusedTown = '';
    const showKeys = panel.querySelector('.agent-shortcuts')?.open;
    panel.innerHTML = parts.join('');
    AgentSave.restore(canShowSave() ? Game.save : null, panel);
    if (showKeys && shortcuts && !v.modal) panel.querySelector('.agent-shortcuts').open = true;
    showRules(v.snap?.automation, v.snap?.automation?.popup ? AgentCore.actions(v.snap) : []);
    AgentTown.afterRender(panel, editing);
    if (focusedThrow && v.idle) {
      const buttons = panel.querySelectorAll('details[open][data-throw-id] button[data-throw-target]:enabled');
      [...buttons].find(b => b.dataset.throwTarget === focusedThrow.target &&
        b.closest('details').dataset.throwId === focusedThrow.item)?.focus({ preventScroll: true });
      focusedThrow = null;
    }
    if (!v.modal && focusedTown) {
      document.getElementById(focusedTown)?.focus({ preventScroll: true });
      focusedTown = '';
    }
    panel.scrollTop = scroll;
    if (newDialog) panel.querySelector('#agent-actions')?.scrollIntoView({ block: 'nearest' });
    if (pickingTile) panel.querySelector('#agent-inspect input')?.focus();
    const lg = panel.querySelector('#agent-log pre'); if (lg) lg.scrollTop = lg.scrollHeight;   // 로그는 맨 아래(최근)부터
  }

  // Keep native event delegation and item indices intact. Only the current
  // page is exposed to the accessibility tree, even after a town refresh.
  const townPages = new Map();
  function pageTown(root, tab) {
    const selector = tab === 'ach' ? '.ach-list > .ach' : '.row:has(button[data-act="buy"],button[data-act="buyback"],button[data-act="sell"])';
    const rows = [...root.querySelectorAll(selector)];
    const size = 10, count = Math.ceil(rows.length / size);
    if (count <= 1) return;
    const nav = document.createElement('nav');
    nav.innerHTML = `<button class="btn sm" type="button" data-page="prev">${L('이전', 'Previous')}</button>
      <span></span> <button class="btn sm" type="button" data-page="next">${L('다음', 'Next')}</button>`;
    const [prev, next] = nav.querySelectorAll('button');
    const show = (n, button) => {
      townPages.set(tab, n);
      rows.forEach((row, i) => { row.style.display = Math.floor(i / size) === n ? '' : 'none'; });
      prev.disabled = n === 0;
      next.disabled = n === count - 1;
      nav.querySelector('span').textContent = `${n + 1} / ${count}`;
      if (button?.disabled) (button === prev ? next : prev).focus({ preventScroll: true });
    };
    prev.onclick = () => show(townPages.get(tab) - 1, prev);
    next.onclick = () => show(townPages.get(tab) + 1, next);
    show(Math.min(townPages.get(tab) || 0, count - 1));
    nav.querySelector('span').setAttribute('role', 'status');
    root.prepend(nav);
  }

  function start() {
    titleButton();
    if (!on) return;
    document.body.classList.add('agent-mode');
    hookUi();
    panel = document.createElement('main');
    panel.id = 'agent-panel'; panel.setAttribute('aria-label', L('AI·텍스트 모드', 'AI text mode'));
    document.body.appendChild(panel);
    panel.addEventListener('toggle', e => {
      const box = e.target;
      if (!panel.contains(box)) return;
      if (box.dataset.throwId) {
        if (box.open) openThrows.add(box.dataset.throwId);
        else openThrows.delete(box.dataset.throwId);
        return;
      }
      if (!box.matches('[data-history]')) return;
      if (!box.open) box.querySelector('summary').nextElementSibling?.remove();
      else if (box.childElementCount === 1)
        box.insertAdjacentHTML('beforeend', box.id === 'agent-full-log' ? allTurns() : allEvents());
    }, true);
    // Retire the mirrored choices before a keyboard user reopens the same bag.
    UI.onAgentChoice = () => { markInput(); lastResult = answered; requestRefresh(); };
    UI.agentChoiceAllowed = (top, i) => !readDialog(top).choices[i].human;
    // Inert prevents pointer and keyboard activation. Scripted click() can
    // still reach a covered Buy button or a lower dialog.
    window.addEventListener('click', e => {
      if (!e.target.closest?.('.screen[inert], .modal-back[inert]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    panel.addEventListener('submit', e => {
      if (e.target.id !== 'agent-inspect') return;
      e.preventDefault();
      const { x, y } = e.target.elements;
      perform({ t: 'inspect', x: x.valueAsNumber, y: y.valueAsNumber });
    });
    panel.addEventListener('click', e => {
      if (e.target.hasAttribute('data-agent-expand') && renderedTop && renderedTop === UI.top()) {
        expandedDialogs.add(renderedTop);
        const body = e.target.previousElementSibling;
        body.textContent = view().modal.body;
        body.tabIndex = -1;
        body.focus({ preventScroll: true });
        e.target.remove();
        return;
      }
      const b = e.target.closest('[data-agent-act]'); if (!b || !panel.contains(b)) return;
      e.preventDefault(); e.stopPropagation();
      if (renderedTop !== UI.top()) { render(true); return; }
      let act; try { act = JSON.parse(b.dataset.agentAct); } catch (err) { return; }
      perform(act);
    });
    // Require a fresh press across alerts, departures and throw picker redraws.
    const pressed = new Set(), held = new Set();
    Dungeon.agent.setTurnHook(recordTurn);
    Dungeon.agent.setInputHooks(markInput, requestRefresh, recordKey);
    Dungeon.agent.setLogHook((e, detail) => {
      if (logRun !== Dungeon.run) {
        for (const code of pressed) held.add(code);
        fullLog.length = logN = logMark = 0;
        logRun = Dungeon.run;
        lastBundle = null;
      }
      if (logFloor !== Dungeon.floor) {
        logFloor = Dungeon.floor;
        lastBundle = null;
        openThrows.clear();
        focusedThrow = null;
        learnedMoves = [];
        const st = logFloor.stairs;
        const known = st && !logFloor.stairsHidden && logFloor.explored[st.y * logFloor.w + st.x];
        const text = known ? `${L('새 지도, 계단', 'New map, stairs')} (${st.x},${st.y})` : L('새 지도, 계단 위치 모름', 'New map, stairs unknown');
        fullLog.push({ text, turn: 0, floor: e.floor, newMap: true, n: logN++ });
      }
      if (detail?.learned) learnedMoves.push(detail.learned);
      fullLog.push({ text: AgentCore.plain(e.text), turn: e.turn, floor: e.floor, n: logN++, defeated: detail?.defeated, hint: detail?.hint });
    });
    document.addEventListener('focusin', e => {
      if (ruleDialog?.contains(e.target)) for (const code of pressed) held.add(code);
    });
    window.addEventListener('keydown', e => {
      if (!e.repeat) { pressed.add(e.code); held.delete(e.code); }
      const activate = ['Enter', 'NumpadEnter', 'Space'].includes(e.code);
      if (ruleDialog || (activate && e.target?.closest?.('[data-throw-id] button'))) held.add(e.code);
      if (e.repeat && held.has(e.code) && (!ruleDialog || activate)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    window.addEventListener('keyup', e => { pressed.delete(e.code); held.delete(e.code); }, true);
    setInterval(() => render(false), 120);
    render(true);
  }

  // 스크립트로 쓰는 쪽을 위한 같은 기능: AgentMode.state() / AgentMode.act({...}) / AgentMode.text()
  function stateJson(v, acts) {
    const state = { inDungeon: v.inDungeon, signal: AgentCore.signal(v), modal: v.modal, rescue: v.rescue };
    return v.inDungeon ? { ...state, lastBundle, ...AgentCore.stateJson(v.snap, acts) }
      : { ...state, screen: screenName(), town: v.town, imported: v.imported };
  }
  const api = {
    get on() { return on; },
    state: () => stateJson(view()),
    act: a => (on ? perform(a) : { ok: false, why: L('AI·텍스트 모드가 꺼져 있다 (?agent=1 또는 첫 화면 버튼으로 켠다)', 'AI text mode is off. Enable it on the title screen or with ?agent=1.') }),
    saveText: async () => canShowSave() ? AgentSave.encode(Game.save, GAME_VERSION) : null,
    text() { return panel ? panel.innerText + (ruleDialog ? '\n' + ruleDialog.innerText : '') : ''; },
    events: loadEvents,
  };
  window.AgentMode = api;
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start); else start();
  return { ...api, pageTown, refresh: () => render(false) };
})();
