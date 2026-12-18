// Text-mode town views use the game's own menus, mission descriptions and shop dialog.
'use strict';

const AgentTown = (() => {
  // Only a successful file replacement sets this one-use, tab-local marker.
  const importKey = 'pmd-agent-import';
  let loadedSave = null, loadedSummary = null;
  const signature = s => JSON.stringify([s.current, s.roster[s.current].lv, s.savedAt, s.day || 1, s.money || 0, s.bag?.length || 0]);
  function rememberImport(s) {
    try { sessionStorage.setItem(importKey, signature(s)); } catch { /* Storage may be unavailable. */ }
  }
  function checkImport(s) {
    try {
      const marker = sessionStorage.getItem(importKey);
      sessionStorage.removeItem(importKey);
      if (!s || !marker || marker !== signature(s)) return;
      const leader = s.roster[s.current], name = leader.nick || spName(s.current);
      loadedSummary = L(`세이브 불러오기 완료 · ${name} Lv${leader.lv} · ₽${s.money} · ${s.day}일째 · 가방 ${s.bag.length}칸 사용`,
        `Save loaded · ${name} Lv${leader.lv} · ₽${s.money} · Day ${s.day} · ${s.bag.length} bag slots used`);
      loadedSave = s;
    } catch { /* A failed import or inaccessible storage must not block startup. */ }
  }
  const imported = () => loadedSave === Game.save && document.querySelector('#title-screen.active') ? loadedSummary : null;

  function snapshot() {
    const s = Game.save;
    if (!s || !document.querySelector('#town-screen.active')) return null;
    const tabs = [...document.querySelectorAll('#town-tabs button[data-tab]')].map(b => ({
      tab: b.dataset.tab, label: b.textContent.trim(), active: b.classList.contains('on'), disabled: b.disabled,
    }));
    // The bulletin board is a section of the Missions tab.
    const missionsTab = tabs.find(t => t.tab === 'mission');
    if (missionsTab) tabs.push({ tab: 'board', label: L('게시판', 'Bulletin board'), disabled: missionsTab.disabled });
    return {
      tabs, blocked: UI.isOpen(), money: s.money, slots: s.bag.length, capacity: bagMax(),
      bag: AgentCore.groupItems(s.bag).map(({ id, n, slots }) => ({ id, name: ITEMS[id].n, n, slots })),
      missions: s.missions.accepted.map(m => ({
        dungeon: dungeonById(m.dungeon).n, floor: m.floor, objective: AgentCore.plain(Game.missionText(m)),
      })),
    };
  }

  function townHtml(town) {
    const buttons = town.tabs.map(t => {
      const action = esc(JSON.stringify({ t: 'town', tab: t.tab }));
      return `<button type="button" data-agent-act="${action}"${t.active ? ' aria-current="page"' : ''}${town.blocked || t.disabled ? ' disabled' : ''}>${esc(t.label)}</button>`;
    });
    const bag = town.bag.map(b => `${b.name} ×${b.n}`).join(' · ');
    const missions = town.missions.map(m => `<li>${esc(m.objective)}</li>`).join('');
    return `<nav>${buttons.join(' ')}</nav>
      <p>₽${esc(town.money)} · ${L('가방', 'Bag')} ${town.slots}/${esc(town.capacity)}<br>${esc(bag || L('비어 있음', 'Empty'))}</p>
      <h3>${L('진행 중인 임무', 'Active missions')}</h3><ul>${missions || `<li>${L('없음', 'None')}</li>`}</ul>`;
  }

  // Opt in only the native shop counter. Never copy arbitrary form fields.
  function counter(top) {
    return top?.opts.perUnit && top.box.querySelector('input.cnt-n[type="number"]');
  }
  function attachQuantity(top, modal) {
    const input = counter(top);
    if (!input || modal.human) return;
    const perUnit = top.opts.perUnit, valid = !!input.value && input.validity.valid;
    const unit = perUnit > 1 ? L('묶음', 'bundles') : L('개', 'items');
    // Keep the native prompt. Its counter row has dedicated mirror controls and output.
    const prompt = top.box.querySelector('.modal-body > p');
    if (prompt) modal.body = AgentCore.plain(prompt.textContent);
    const result = top.box.querySelector('.cnt-sum').textContent;
    modal.quantity = {
      n: input.value === '' ? null : input.valueAsNumber, min: +input.min, max: +input.max, perUnit, unit, valid,
      total: valid ? result : null, error: valid ? null : result,
    };
  }
  function quantityHtml(q) {
    if (!q) return '';
    const label = `${L('수량', 'Quantity')} (${q.min}–${q.max} ${q.unit})`;
    const result = q.valid ? `${L('합계', 'Total')} ${q.total}` : q.error;
    return `<label>${esc(label)} <input id="agent-quantity" type="number" required min="${q.min}" max="${q.max}" value="${q.n ?? ''}" aria-invalid="${!q.valid}"></label>
      <output for="agent-quantity">${esc(result)}</output>`;
  }
  function update(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function afterRender(panel, editing) {
    const field = panel.querySelector('#agent-quantity'), native = counter(UI.top());
    if (!field || !native) return;
    field.oninput = () => {
      if (native === counter(UI.top())) update(native, field.value);
    };
    if (editing) field.focus({ preventScroll: true });
  }
  function perform(act, v) {
    if (act.t === 'town') {
      const tab = v.town?.tabs.find(t => t.tab === act.tab);
      if (v.modal || !tab || tab.disabled) return { ok: false, why: L('열 수 없는 마을 메뉴다', 'Town menu unavailable') };
      const board = tab.tab === 'board';
      Game.setTab(board ? 'mission' : tab.tab);
      if (board) document.querySelector('#tab-content .ms-board-h')?.scrollIntoView({ block: 'start' });
      return { ok: true, why: tab.label };
    }
    const q = v.modal?.quantity;
    if (!q || !Number.isInteger(act.n) || act.n < q.min || act.n > q.max) {
      return { ok: false, why: L('잘못된 수량이다', 'Invalid quantity') };
    }
    update(counter(UI.top()), String(act.n));
    return { ok: true, why: L(`수량 변경 · ${act.n}${q.unit}`, `Quantity set · ${act.n} ${q.unit}`) };
  }
  return { rememberImport, checkImport, imported, snapshot, townHtml, attachQuantity, quantityHtml, afterRender, perform };
})();
