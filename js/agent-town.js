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

  const groupedBag = bag => AgentCore.groupItems(bag).map(({ id, n, slots }) => ({ id, name: ITEMS[id].n, n, slots }));
  const itemText = b => b.name + AgentCore.bagCount(b, ITEMS[b.id].stack);
  const bagText = items => items.map(itemText).join(' · ') || L('비어 있음', 'Empty');

  // The rescue decision takes place in Town, before the run has been saved as an SOS.
  function faintBags(run) {
    const s = Game.save;
    const line = (label, lv, bag) => `<p><b>${label} · Lv${esc(lv)}</b> · ${L('가방', 'Bag')} ${bag.length}/${esc(bagMax())} · ${esc(bagText(groupedBag(bag)))}</p>`;
    return line(L('쓰러졌을 때', 'Fainted run'), run.p.lv, run.bag) +
      line(L('마을', 'Town'), s.roster[s.current].lv, s.bag);
  }

  function snapshot() {
    const s = Game.save;
    if (!s || !document.querySelector('#town-screen.active')) return null;
    const tabs = [...document.querySelectorAll('#town-tabs button[data-tab]')].map(b => ({
      tab: b.dataset.tab, label: b.textContent.trim(), active: b.classList.contains('on'), disabled: b.disabled,
    }));
    // The bulletin board is a section of the Missions tab.
    const missionsTab = tabs.find(t => t.tab === 'mission');
    if (missionsTab) tabs.push({ tab: 'board', label: L('게시판', 'Bulletin board'), disabled: missionsTab.disabled });
    if (s.sos?.revived) tabs.push({ tab: 'continue', label: L('이어서 탐험', 'Continue'), disabled: false });
    if (Game.canChooseMegaGift()) tabs.push({ tab: 'megaGift', label: L('메가스톤 선택권', 'Mega Stone choice'), disabled: false });
    for (const menu of tabs) menu.id = 'agent-town-' + menu.tab;
    return {
      tabs, blocked: UI.isOpen(), money: s.money, slots: s.bag.length, capacity: bagMax(),
      rescueNotice: s.sos ? AgentRescue.notice(s.sos) : null,
      bag: groupedBag(s.bag),
      missions: s.missions.accepted.map(m => ({
        dungeon: dungeonById(m.dungeon).n, floor: m.floor, objective: AgentCore.plain(Game.missionText(m)),
      })),
    };
  }

  function townHtml(town) {
    const buttons = town.tabs.map(t => {
      const action = esc(JSON.stringify({ t: 'town', tab: t.tab }));
      return `<button type="button" id="${esc(t.id)}" data-agent-act="${action}"${t.active ? ' aria-current="page"' : ''}${town.blocked || t.disabled ? ' disabled' : ''}>${esc(t.label)}</button>`;
    });
    const missions = town.missions.map(m => `<li>${esc(m.objective)}</li>`).join('');
    return `<nav>${buttons.join(' ')}</nav>
      ${town.rescueNotice ? `<p>${esc(town.rescueNotice)}</p>` : ''}
      <p>₽${esc(town.money)} · ${L('가방', 'Bag')} ${town.slots}/${esc(town.capacity)}<br>${esc(bagText(town.bag))}</p>
      <h3>${L('진행 중인 임무', 'Active missions')}</h3><ul>${missions || `<li>${L('없음', 'None')}</li>`}</ul>`;
  }

  // Keep the native portrait grid clickable. Its text equivalent in the panel
  // provides the single set of keyboard and screen-reader choices.
  function starterPicker(box) {
    const grid = box.querySelector('#pk-grid');
    grid.classList.add('agent-starters');
    grid.setAttribute('aria-hidden', 'true');
    const search = box.querySelector('#pk-q');
    search.setAttribute('aria-label', search.placeholder);
    for (const select of box.querySelectorAll('.picker-bar select')) {
      select.setAttribute('aria-label', select.options[0].text);
    }
    const nav = document.createElement('nav');
    nav.innerHTML = `<button type="button" class="btn sm">${L('이전', 'Previous')}</button>
      <span role="status"></span> <button type="button" class="btn sm">${L('다음', 'Next')}</button>`;
    grid.before(nav);
    const [prev, next] = nav.querySelectorAll('button');
    const status = nav.querySelector('span');
    const size = 20;
    let matches = [], page = 0;
    function show(n) {
      page = n;
      const count = Math.ceil(matches.length / size);
      prev.disabled = page === 0;
      next.disabled = page + 1 >= count;
      status.textContent = count ? L(`${matches.length}마리 · ${page + 1} / ${count}쪽`, `${matches.length} matches · Page ${page + 1} / ${count}`)
        : L('검색 결과 없음', 'No matches');
      matches.forEach((tile, i) => {
        const visible = Math.floor(i / size) === page;
        tile.style.display = visible ? '' : 'none';
        if (!visible || tile.dataset.agentLabel) return;
        const d = DATA.species[tile.dataset.id];
        const [hp, atk, def, spa, spd, spe] = d.b;
        tile.dataset.agentLabel = `${d.n} · ${d.t.map(typeName).join('/')} · ` +
          L(`종족값 HP ${hp} / 공 ${atk} / 방 ${def} / 특공 ${spa} / 특방 ${spd} / 스피드 ${spe}`,
            `Base stats HP ${hp} / Atk ${atk} / Def ${def} / SpA ${spa} / SpD ${spd} / Spe ${spe}`);
      });
      grid.scrollTop = 0;
      AgentView.refresh();
    }
    prev.onclick = () => show(page - 1);
    next.onclick = () => show(page + 1);
    return {
      filter() {
        matches = [...grid.children].filter(tile => tile.style.display !== 'none');
        show(0);
      },
      // Random still draws from every match across all pages.
      matches: () => matches,
    };
  }

  // Bag and buyback actions use indices. Preserve each row's identity before
  // a transaction can leave an unrelated item at the same index.
  const rowItems = new WeakMap();
  function restoreFocus(root, previous) {
    for (const b of root.querySelectorAll('[data-act=deposit], [data-act=discard], [data-act=sell], [data-act=buyback]')) {
      const rows = b.dataset.act === 'buyback' ? Game.save.soldLog : Game.save.bag;
      rowItems.set(b, rows[b.dataset.arg]);
    }
    if (!previous) return;
    const { act, arg, page, dexitem } = previous.dataset;
    const controls = [...root.querySelectorAll('button:enabled, select:enabled')].filter(b => b.getClientRects().length);
    const match = controls.find(b =>
      (act && b.dataset.act === act && (rowItems.has(previous) ? rowItems.get(b) === rowItems.get(previous) : b.dataset.arg === arg)) ||
      (page && b.dataset.page === page) || (dexitem && b.dataset.dexitem === dexitem) ||
      (previous.id && b.id === previous.id) ||
      (previous.matches('.store-filter, .mission-sort') && b.className === previous.className));
    // Only paging controls can safely hand focus to their counterpart.
    const fallback = page && controls.find(b => b.dataset.page);
    (match || fallback || document.querySelector('#town-tabs .on'))?.focus({ preventScroll: true });
  }

  // This live region survives both the panel and native tab redraws. Publish
  // one difference per update, including when a stack grows in the same slot.
  let live, previousTown, previousQuantity;
  function announce(town, quantity) {
    const before = previousTown, oldQuantity = previousQuantity;
    previousTown = town;
    previousQuantity = quantity;
    if (!town) {
      live?.remove();
      live = null;
      return;
    }
    if (!live) {
      live = document.createElement('div');
      live.id = 'agent-town-updates';
      live.setAttribute('role', 'status');
      live.setAttribute('aria-atomic', 'true');
      live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
      document.body.appendChild(live);
      return;
    }
    const changes = [];
    if (before.money !== town.money) changes.push(`₽${town.money}`);
    if (before.slots !== town.slots || before.capacity !== town.capacity)
      changes.push(`${L('가방', 'Bag')} ${town.slots}/${town.capacity}`);
    const counts = new Map(before.bag.map(item => [item.id, item.n]));
    for (const item of town.bag) {
      if (counts.get(item.id) !== item.n) changes.push(itemText(item));
      counts.delete(item.id);
    }
    for (const id of counts.keys()) changes.push(`${ITEMS[id].n} ×0`);
    if (before.missions.length !== town.missions.length)
      changes.push(`${L('진행 중인 임무', 'Active missions')} ${town.missions.length}`);
    if (quantity && oldQuantity && (quantity.total !== oldQuantity.total || quantity.error !== oldQuantity.error))
      changes.push(quantity.error || `${L('합계', 'Total')} ${quantity.total}`);
    if (changes.length) live.textContent = changes.join(' · ');
  }

  // Opt in only the native shop and withdrawal counters. Never copy arbitrary form fields.
  function counter(top) {
    return top?.opts.perUnit && top.box.querySelector('input.cnt-n[type="number"]');
  }
  // Only a focused counter can submit its own OK. Never activate the highlighted choice.
  function bindQuantity(top, field) {
    field.onkeydown = e => {
      if (!['Enter', 'NumpadEnter'].includes(e.code) || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      if (e.repeat || performance.now() - top.t0 < 300 || top !== UI.top() || field !== document.activeElement) return;
      const input = counter(top);
      if (!input?.value || !input.validity.valid || !field.validity.valid || field.valueAsNumber !== input.valueAsNumber || top.items[0].disabled) return;
      UI.chooseTop(0);
    };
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
      <output for="agent-quantity" aria-live="off">${esc(result)}</output>`;
  }
  function update(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function afterRender(panel, editing) {
    const field = panel.querySelector('#agent-quantity'), native = counter(UI.top());
    if (!field || !native) return;
    bindQuantity(UI.top(), field);
    field.oninput = () => {
      if (native === counter(UI.top())) update(native, field.value);
    };
    if (editing) field.focus({ preventScroll: true });
  }
  function perform(act, v) {
    if (act.t === 'town') {
      const tab = v.town?.tabs.find(t => t.tab === act.tab);
      if (v.modal || !tab || tab.disabled) return { ok: false, why: L('열 수 없는 마을 메뉴다', 'Town menu unavailable') };
      if (tab.tab === 'continue') return Game.continueRescue()
        ? { ok: true, why: tab.label } : { ok: false, why: L('이어서 탐험할 수 없다', 'Cannot continue this run') };
      if (tab.tab === 'megaGift') return Game.megaGiftDialog()
        ? { ok: true, why: tab.label } : { ok: false, why: L('메가스톤을 고를 수 없다', 'Mega Stone choice unavailable') };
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
  return { rememberImport, checkImport, imported, snapshot, townHtml, faintBags, restoreFocus, announce, starterPicker, bindQuantity, attachQuantity, quantityHtml, afterRender, perform };
})();
