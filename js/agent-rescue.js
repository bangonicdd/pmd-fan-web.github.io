// 구조 시각은 안내용이다. 구조 판정과 오래된 세이브의 시각 보정은 게임이 맡는다.
'use strict';

const AgentRescue = (() => {
  function localTime(at) {
    const date = new Date(at);
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
      + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function status(s, now = Date.now()) {
    if (!s || s.revived) return null;
    // Match sosCreated's legacy board timestamp without triggering persist() from a read.
    const created = s.created || Number(String(s.docId).split('_')[0]);
    if (!Number.isFinite(created) || created <= 0) return null;
    const deadline = created + SOS_AUTO_MS;
    const minutesLeft = Math.max(0, Math.ceil((deadline - now) / 60000));
    const held = !!s.takenAt && s.takenAt > now - SOS_HOLD_MS;
    const eligible = !held && now >= deadline;
    const time = localTime(deadline);
    const event = L(`${SOS_AUTO_NAME} 자동 구조 가능 시각 (현지) ${time} · 다른 탐험대가 구조 중이면 연기`,
      `${SOS_AUTO_NAME} rescue window opens at ${time} local time, unless another team is on the way`);
    const lines = [event];
    if (minutesLeft) lines.push(L(`${minutesLeft}분 남음`, `${minutesLeft} min left`));
    if (held) lines.push(L('다른 탐험대가 구조 중', 'Another team is on the way'));
    if (eligible) lines.push(L('자동 구조 가능 · 마을에서 창을 닫고 확인 대기', 'Eligible for rescue · close dialogs in town and wait for confirmation'));
    return { deadline, minutesLeft, held, eligible, text: lines.join(' · '), event };
  }

  let recorded;
  function record(rescue, loadEvents, addEvent) {
    if (!rescue || recorded === rescue.deadline) return;
    recorded = rescue.deadline;
    if (!loadEvents().some(e => e.deadline === recorded)) {
      addEvent(L('구조', 'Rescue'), rescue.event, { deadline: recorded });
    }
  }

  return { status, record };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgentRescue;
