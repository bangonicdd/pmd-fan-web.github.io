// 구조 시각은 안내용이다. 구조 판정과 오래된 세이브의 시각 보정은 게임이 맡는다.
'use strict';

const AgentRescue = (() => {
  function notice(s) {
    if (!s || s.revived) return null;
    return L('구조를 기다리는 동안 탐험 중 보관된 아이템은 마을 가방과 따로 있어요. 이어서 탐험하면 마을 가방의 아이템은 모두 창고로 가고, 쓰러졌을 때의 가방이 복원돼요. 완료한 목표도 무사히 돌아올 때까지 진행 중으로 보일 수 있어요.',
      'While awaiting rescue, items kept for this run are separate from the town bag. Continue sends everything in your town bag to Storage and restores your run bag. Completed objectives may still appear active until you return successfully.');
  }

  // postSOS stamps the document ID at posting, which can be later than the original SOS.
  function letterExpired(s, now = Date.now()) {
    const stamp = /^(\d+)_/.exec(s.docId || s.id);
    return !!stamp && now >= Number(stamp[1]) + SOS_TTL_MS;
  }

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

  function confirmReturn() {
    UI.open({
      title: L('마을로 돌아갈까요?', 'Return to town?'),
      html: L('<p>마을로 돌아가면 이번 탐험이 끝납니다.</p>', '<p>Returning to town ends this expedition.</p>'),
      requireFreshChoice: true,
      choices: [
        { label: L('마을로 돌아간다', 'Return to town'), fn: () => Game.endRun('escape') },
        { label: L('탐험을 계속한다', 'Keep exploring'), def: true },
      ],
    });
  }

  return { status, record, notice, letterExpired, confirmReturn };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgentRescue;
