// 세이브를 글로 보여 주기 (fork, AI·텍스트 모드): 클라우드 브라우저에서 내려받은 파일은 밖으로 꺼낼 수 없어서,
// 에이전트가 화면 글(접근성 스냅샷)로 읽어 갈 수 있게 세이브 내보내기 파일과 같은 내용을 글로 보여 준다.
// Shows the save as text an agent can read from the page. A downloaded file never leaves a cloud browser.
// Format: base64url of deflate-raw of the same JSON exportSave() writes, in 400-character lines,
// each with an 8-hex check, plus a SHA-256 of the whole JSON. Base64url has no quotes, backslashes
// or runs of spaces, so a page snapshot cannot escape or collapse any of it.
// Decode with tools/agent_save_decode.py, then load the file with the title screen's "Load save file".
'use strict';

const AgentSave = (() => {
  const LINE = 400;
  const enc = new TextEncoder();
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const sha = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
  function b64url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function deflate(bytes) {
    // Some browsers implement CompressionStream but only support gzip and deflate.
    if (typeof CompressionStream !== 'function') return null;
    let stream;
    try { stream = new CompressionStream('deflate-raw'); } catch { return null; }
    const out = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }
  // DOM을 쓰지 않는 부분 (Node 시험용)
  async function encode(save, version, now = new Date()) {
    const json = JSON.stringify({ game: 'pmd-web', version, exported: now.toISOString(), save });
    const raw = enc.encode(json);
    // Match the decoder's maximum output size before creating the line list.
    if (raw.length > 32 * 1024 * 1024) throw new RangeError('Save exceeds 32 MiB');
    const zipped = await deflate(raw);
    const body = b64url(zipped || raw);
    const parts = [];
    for (let i = 0; i < body.length; i += LINE) parts.push(body.slice(i, i + LINE));
    const sums = await Promise.all(parts.map(async l => (await sha(enc.encode(l))).slice(0, 8)));
    const n = parts.length, w = String(n).length;
    return {
      header: `PMDSAVE1 ${zipped ? 'deflate-raw' : 'raw'} bytes=${raw.length} lines=${n} sha256=${await sha(raw)}`,
      lines: parts.map((l, i) => `${String(i + 1).padStart(w, '0')}/${n} ${sums[i]} ${l}`),
    };
  }
  // 패널 맨 아래에 붙인다. 패널은 내용이 바뀌면 innerHTML을 통째로 다시 그리므로 이 칸은 따로 들고 있다가
  // 다시 그린 뒤에 다시 붙인다 (agent.js render). 요청할 때만 보여서 평소 출력은 그대로 작다
  let node = null, owner = null;
  async function show(save, version, parent) {
    close();
    const now = new Date();
    const where = save.run
      ? L(`이어서 탐험하면 저장된 ${save.run.floor}층을 새 지도에서 다시 시작한다.`, `Continuing restarts saved floor ${save.run.floor} on a new map.`)
      : L('저장된 탐험 없음.', 'No suspended run.');
    const box = document.createElement('section');
    box.id = 'agent-save-text';
    box.setAttribute('aria-label', L('세이브 글', 'Save as text'));
    box.innerHTML = `<h2>${esc(L('세이브 글', 'Save as text'))}</h2>`
      + `<p>${esc(where)} ${L('만든 시각', 'Made')} ${esc(now.toLocaleString())}.</p>`
      + `<button type="button" id="agent-save-close">${L('세이브 글 닫기', 'Close save text')}</button>`
      + `<p role="status">${L('세이브 글을 만드는 중…', 'Preparing save text…')}</p>`;
    box.querySelector('#agent-save-close').onclick = close;
    node = box;
    owner = save;
    parent.appendChild(box);
    box.scrollIntoView({ block: 'nearest' });
    const status = box.querySelector('[role=status]');
    try {
      const t = await encode(save, version, now);
      if (node !== box) return; // Closed or replaced while encoding.
      box.insertAdjacentHTML('beforeend', `<p>${t.header}</p><ol>${t.lines.map(l => `<li>${l}</li>`).join('')}</ol><p>END PMDSAVE1</p>`);
      status.textContent = L('세이브 글 준비 완료', 'Save text ready');
    } catch {
      status.textContent = L('세이브 글을 만들지 못했다. 파일로 내보내기를 사용하세요.', 'Could not prepare save text. Use Export save instead.');
    }
  }
  function close() { node?.remove(); node = owner = null; }
  function restore(save, parent) {
    if (node && owner !== save) close();
    if (node) parent.appendChild(node);
  }
  return { encode, show, restore };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AgentSave;
