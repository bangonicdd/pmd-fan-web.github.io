// AI·텍스트 모드 화면 (fork): ?agent=1 이거나 처음 화면의 'AI·텍스트 모드' 버튼으로 켠다 (자동 감지는 하지 않는다)
// 한 화면에 다섯 칸: 상태 · 지도 · 주변 · 할 수 있는 행동 · 로그 (+ 입력 대기 신호, 턴 묶음, 사건 목록, JSON)
// 판정은 Dungeon.agent (게임 함수), 글로 옮기기는 AgentCore (js/agent-core.js)
'use strict';

const AgentView = (() => {
  const params = new URLSearchParams(location.search);
  const on = params.get('agent') === '1';
  window.AGENT_MODE = on;
  const EVENTS_KEY = 'pmd-agent-events', EVENTS_MAX = 200;
  const LOG_MAX = 3000;
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fullLog = [];          // 이번 접속 동안의 로그 전부 (게임 로그는 300줄만 남는다)
  let logN = 0, logMark = 0;   // logMark: 마지막 입력 때의 로그 번호
  let pending = null;          // 입력 뒤 턴이 끝나기를 기다리는 중: { before, mark, label }
  let lastBundle = null, lastResult = '', renderKey = '', panel = null;

  // ── 처음 화면 버튼 (보통 화면에도 하나 생긴다) ──
  function titleButton() {
    const box = document.querySelector('#title-screen .title-box');
    if (!box || box.querySelector('[data-agent-toggle]')) return;
    const b = document.createElement('button');
    b.className = 'btn sm ghost agent-toggle'; b.dataset.agentToggle = '1';
    b.textContent = on ? '보통 화면으로' : 'AI·텍스트 모드';
    b.title = on ? '그림과 연출이 있는 보통 화면으로 돌아갑니다' : 'AI가 읽기 쉬운 글 화면으로 다시 엽니다 (주소에 ?agent=1)';
    b.onclick = () => { const u = new URL(location.href); if (on) u.searchParams.delete('agent'); else u.searchParams.set('agent', '1'); location.href = u.toString(); };
    box.prepend(b);
  }

  // ── 사건 목록: 자리를 비운 사이 일어난 구조·편지·임무 완료 (창 제목·알림을 시각과 함께 남긴다) ──
  const EVENT_RE = /구조|감사|편지|선물|임무|의뢰|보답|도착|완료|rescue|thank|mission|gift|reward/i;
  function loadEvents() { try { return JSON.parse(localStorage.getItem(EVENTS_KEY) || '[]'); } catch (e) { return []; } }
  function addEvent(kind, text) {
    text = AgentCore.plain(text).slice(0, 300);
    if (!text || !EVENT_RE.test(text)) return;
    const list = loadEvents();
    list.push({ at: Date.now(), kind, text });
    while (list.length > EVENTS_MAX) list.shift();
    try { localStorage.setItem(EVENTS_KEY, JSON.stringify(list)); } catch (e) { /* 저장 공간이 없으면 이번 접속 동안만 */ }
  }
  function hookUi() {
    const open = UI.open, toast = UI.toast;
    UI.open = opts => { try { addEvent('창', `${opts.title || ''} ${opts.html || ''}`); } catch (e) { /* 기록 실패는 게임을 막지 않는다 */ } return open(opts); };
    UI.toast = text => { try { addEvent('알림', text); } catch (e) { /* 위와 같다 */ } return toast(text); };
  }
  const timeText = at => new Date(at).toLocaleString('ko-KR', { hour12: false });

  // ── 상태 읽기 ──
  const D = () => Dungeon.agent;
  const BTN_MAX = 80;   // 창 안의 버튼 (포켓몬 고르기 격자 등)은 이만큼까지 옮겨 보여 준다
  const bodyButtons = top => (top ? [...top.box.querySelectorAll('.modal-body button')].filter(b => b.style.display !== 'none') : []);
  function view() {
    const top = UI.top(), snap = Dungeon.floor ? D().snapshot() : null;
    const modal = top ? {
      title: AgentCore.plain(top.box.querySelector('.modal-title')?.textContent || ''),
      body: AgentCore.plain(top.box.querySelector('.modal-body')?.innerText || top.box.querySelector('.modal-body')?.textContent || ''),
      choices: (top.opts.choices || []).map((c, i) => ({ i, label: AgentCore.plain(c.label), sub: AgentCore.plain(c.sub || ''), disabled: !!c.disabled })),
      cancel: top.opts.cancel !== false,
      buttons: bodyButtons(top).slice(0, BTN_MAX).map((b, k) => ({ k, label: AgentCore.plain(b.textContent || b.title || b.getAttribute('aria-label') || '') || '(이름 없는 버튼)', disabled: !!b.disabled })),
      moreButtons: Math.max(0, bodyButtons(top).length - BTN_MAX),
    } : null;
    if (modal) modal.human = AgentCore.humanOnly(modal.title, `${modal.body} ${modal.choices.map(c => c.label).join(' ')}`);
    return { snap, modal, inDungeon: !!snap, idle: snap ? snap.idle : !modal, turn: snap ? snap.turn : 0, auto: snap ? snap.auto : null, dead: snap ? snap.dead : false };
  }
  const screenName = () => (document.querySelector('.screen.active')?.id || '').replace('-screen', '') || '?';
  const SCREEN_KO = { title: '처음 화면', town: '마을', dungeon: '던전', starter: '파트너 고르기' };

  // ── 입력 ──
  function perform(act) {
    const v = view();
    if (act.t === 'click') {   // 창 안의 버튼 (선택지 목록이 아닌 것)
      if (!v.modal) return reject('열린 창이 없다');
      const b = bodyButtons(UI.top())[act.k], c = v.modal.buttons[act.k];
      if (!b || !c) return reject('없는 버튼이다');
      if (b.disabled) return reject('누를 수 없는 버튼이다');
      if (v.modal.human && AgentCore.humanChoice(c.label)) return reject(`사람 확인 필요: ${v.modal.human}. 사람이 게임 창에서 직접 누른다`);
      begin(`창 버튼: ${c.label}`, v);
      b.click();
      return done('창 안의 버튼을 눌렀다');
    }
    if (act.t === 'choose' || act.t === 'cancel') {
      if (!v.modal) return reject('열린 창이 없다');
      if (act.t === 'choose') {
        const c = v.modal.choices[act.i];
        if (!c) return reject('없는 선택지다');
        if (c.disabled) return reject(`고를 수 없는 선택지다${c.sub ? ` (${c.sub})` : ''}`);
        if (v.modal.human && AgentCore.humanChoice(c.label)) return reject(`사람 확인 필요: ${v.modal.human}. 사람이 게임 창에서 직접 고른다`);
      }
      begin(act.t === 'choose' ? `창 선택: ${v.modal.choices[act.i].label}` : '창 닫기', v);
      const ok = act.t === 'choose' ? UI.chooseTop(act.i) : UI.cancelTop();
      if (!ok) { pending = null; return reject('창이 받아들이지 않았다'); }
      return done('창에 답했다');
    }
    if (!v.inDungeon) return reject('던전 밖이다 (게임 화면의 버튼을 쓴다)');
    if (act.t !== 'stop' && !v.idle) return reject(v.modal ? '창이 열려 있다 (창의 선택지를 먼저 고른다)' : v.auto ? `자동 행동(${v.auto}) 중이다 (멈추기를 먼저)` : '앞 행동을 처리하는 중이다');
    if (act.t === 'explore' || act.t === 'rest' || act.t === 'fight') { const why = AgentCore.autoBlock(v.snap, act.t); if (why) return reject(why); }
    begin(labelOf(act, v.snap), v);
    const r = D().perform(act);
    if (!r.ok) { pending = null; return reject(r.why); }
    return done(r.noTurn ? '턴을 쓰지 않았다' : '받아들였다');
  }
  function labelOf(act, s) { const a = AgentCore.actions(s).find(x => JSON.stringify(x.act) === JSON.stringify(act)); return a ? a.label : JSON.stringify(act); }
  function begin(label, v) { if (pending) render(true); pending = { before: v.snap, mark: logN, label }; logMark = logN; }
  function reject(why) { lastResult = `거절: ${why}`; renderKey = ''; render(true); return { ok: false, why }; }
  function done(msg) { lastResult = msg; renderKey = ''; render(true); return { ok: true, why: msg }; }

  // ── 그리기 ──
  const block = (id, title, inner) => `<section class="agent-block" id="agent-${id}"><h2>${esc(title)}</h2>${inner}</section>`;
  const pre = lines => `<pre>${esc(lines.join('\n'))}</pre>`;
  function actButtons(acts) {
    const groups = [];
    for (const a of acts) { let g = groups.find(x => x.name === a.group); if (!g) groups.push(g = { name: a.group, list: [] }); g.list.push(a); }
    return groups.map(g => `<div class="agent-group"><h3>${esc(g.name)}</h3><ul>${g.list.map(a => `<li><button type="button" data-agent-act="${esc(JSON.stringify(a.act))}"${a.disabled ? ' disabled' : ''}>${esc(a.label)}</button>${a.disabled ? ` <span class="why">못 함: ${esc(a.why)}</span>` : ''}</li>`).join('')}</ul></div>`).join('');
  }
  function modalBlock(m) {
    const choices = m.choices.map(c => {
      const human = m.human && AgentCore.humanChoice(c.label);
      return `<li><button type="button" data-agent-act="${esc(JSON.stringify({ t: 'choose', i: c.i }))}"${c.disabled || human ? ' disabled' : ''}>${esc(c.label)}</button>${c.sub ? ` <span class="why">${esc(c.sub)}</span>` : ''}${human ? ' <span class="human">사람 확인 필요</span>' : c.disabled ? ' <span class="why">고를 수 없음</span>' : ''}</li>`;
    }).join('');
    const buttons = m.buttons.map(c => {
      const human = m.human && AgentCore.humanChoice(c.label);
      return `<li><button type="button" data-agent-act="${esc(JSON.stringify({ t: 'click', k: c.k }))}"${c.disabled || human ? ' disabled' : ''}>${esc(c.label)}</button>${human ? ' <span class="human">사람 확인 필요</span>' : ''}</li>`;
    }).join('');
    return `<div class="agent-modal">${m.human ? `<p class="human">⚠ 사람 확인 필요: ${esc(m.human)}. AI는 건너뛰거나 나중으로 미룬다.</p>` : ''}<p><b>열린 창: ${esc(m.title || '(제목 없음)')}</b></p>${m.body ? `<pre>${esc(m.body.slice(0, 1500))}</pre>` : ''}`
      + `<ul>${choices}${m.cancel ? `<li><button type="button" data-agent-act="${esc(JSON.stringify({ t: 'cancel' }))}">창 닫기 (그만두기·나중에)</button></li>` : ''}</ul>`
      + (buttons ? `<h3>창 안의 버튼${m.moreButtons ? ` (앞의 ${BTN_MAX}개, 나머지 ${m.moreButtons}개는 게임 창에서)` : ''}</h3><ul>${buttons}</ul>` : '') + '</div>';
  }
  function eventsBlock() {
    const list = loadEvents().slice(-30).reverse();
    return block('events', '사건 목록 (구조·편지·임무, 최근 30개)', list.length ? `<ul class="agent-events">${list.map(e => `<li><time>${esc(timeText(e.at))}</time> [${esc(e.kind)}] ${esc(e.text)}</li>`).join('')}</ul>` : '<p>아직 없음</p>');
  }
  function render(force) {
    if (!panel) return;
    const v = view();
    const key = JSON.stringify([v.inDungeon, v.turn, v.idle, v.auto, v.dead, v.modal && [v.modal.title, v.modal.body.length, v.modal.choices.length, v.modal.buttons.length], logN, lastResult, screenName(), v.snap && [v.snap.floor, v.snap.me.hp, v.snap.me.x, v.snap.me.y, v.snap.me.dir, v.snap.bag.length]]);
    if (!force && key === renderKey) return;
    renderKey = key;
    // 입력 뒤 처리가 끝났으면 턴 묶음을 만든다
    if (pending && v.idle && !v.modal) {
      lastBundle = { label: pending.label, turn: v.turn, ...AgentCore.bundle(pending.before, v.snap, fullLog.filter(e => e.n >= pending.mark)) };
      pending = null;
    }
    panel.classList.toggle('full', v.inDungeon);
    const sig = AgentCore.signal(v);
    const parts = [`<div class="agent-signal" role="status" aria-live="polite">${esc(sig)}${lastResult ? ` · 마지막 입력: ${esc(lastResult)}` : ''}</div>`];
    if (v.inDungeon) {
      const s = v.snap, acts = AgentCore.actions(s);
      parts.push(block('status', '1. 상태', pre(AgentCore.statusLines(s))));
      parts.push(block('map', '2. 지도 (시야 안)', pre(AgentCore.mapLines(s))));
      parts.push(block('nearby', '3. 주변', pre(AgentCore.nearbyLines(s))));
      let actHtml;
      if (v.modal) actHtml = modalBlock(v.modal);
      else if (v.auto) actHtml = `<p>자동 행동(${esc(v.auto)}) 중이다. 안전 멈춤: HP 40% 이하, 새 상태이상, 새 적, 가까운 잠든 적.</p><button type="button" data-agent-act='{"t":"stop"}'>자동 행동 멈추기</button>`;
      else if (!v.idle) actHtml = '<p>처리 중이다. 지금 누르면 거절된다.</p>';
      else actHtml = actButtons(acts);
      parts.push(block('actions', '4. 할 수 있는 행동', actHtml));
      if (lastBundle) parts.push(block('bundle', `이번 턴 묶음: ${lastBundle.label} (턴 ${lastBundle.turn})`, pre([...lastBundle.lines.map(t => `· ${t}`), ...(lastBundle.summary.length ? ['요약:', ...lastBundle.summary.map(t => `  ${t}`)] : [])])));
      parts.push(block('log', '5. 로그 (전부, 턴 번호 · ▼ 아래가 마지막 입력 이후)', pre(AgentCore.logLines(fullLog, logMark))));
      parts.push(eventsBlock());
      parts.push(`<details class="agent-block" id="agent-json"><summary>JSON (같은 상태)</summary><pre>${esc(JSON.stringify({ signal: sig, modal: v.modal, ...AgentCore.stateJson(s, acts) }, null, 1))}</pre></details>`);
    } else {
      parts.push(block('status', '상태', pre([`화면: ${SCREEN_KO[screenName()] || screenName()}`, `계정: ${typeof Online !== 'undefined' && Online.enabled() && Online.loggedIn() ? `${Online.name()} (로그인됨)` : '로그인 안 함 (게스트)'}`, '던전 밖에서는 게임 화면의 버튼을 그대로 쓴다. 던전에 들어가면 이 칸이 다섯 칸 화면으로 바뀐다.'])));
      if (v.modal) parts.push(block('actions', '열린 창', modalBlock(v.modal)));
      parts.push(eventsBlock());
    }
    const scroll = panel.scrollTop;
    panel.innerHTML = parts.join('');
    panel.scrollTop = scroll;
    const lg = panel.querySelector('#agent-log pre'); if (lg) lg.scrollTop = lg.scrollHeight;   // 로그는 맨 아래(최근)부터
  }

  function start() {
    titleButton();
    if (!on) return;
    document.body.classList.add('agent-mode');
    hookUi();
    panel = document.createElement('main');
    panel.id = 'agent-panel'; panel.setAttribute('aria-label', 'AI·텍스트 모드');
    document.body.appendChild(panel);
    panel.addEventListener('click', e => {
      const b = e.target.closest('[data-agent-act]'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      let act; try { act = JSON.parse(b.dataset.agentAct); } catch (err) { return; }
      perform(act);
    });
    Dungeon.agent.setLogHook(e => {
      fullLog.push({ text: AgentCore.plain(e.text), turn: e.turn, floor: e.floor, n: logN++ });
      if (fullLog.length > LOG_MAX) fullLog.shift();
    });
    Dungeon.agent.setAutoGuard(a => AgentCore.safetyStop(a.agentBase, Dungeon.agent.safety(), { kind: a.kind }));
    setInterval(() => render(false), 120);
    render(true);
  }

  // 스크립트로 쓰는 쪽을 위한 같은 기능: AgentMode.state() / AgentMode.act({...}) / AgentMode.text()
  const api = {
    get on() { return on; },
    state() { const v = view(); return v.inDungeon ? { inDungeon: true, signal: AgentCore.signal(v), modal: v.modal, ...AgentCore.stateJson(v.snap) } : { inDungeon: false, signal: AgentCore.signal(v), screen: screenName(), modal: v.modal }; },
    act: a => (on ? perform(a) : { ok: false, why: 'AI·텍스트 모드가 꺼져 있다 (?agent=1 또는 첫 화면 버튼으로 켠다)' }),
    text() { return panel ? panel.innerText : ''; },
    events: loadEvents,
  };
  window.AgentMode = api;
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start); else start();
  return api;
})();
