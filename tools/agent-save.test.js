'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, mkdtempSync, rmSync, rmdirSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { runInNewContext } = require('node:vm');
const os = require('node:os');
const path = require('node:path');

const source = readFileSync(require.resolve('../js/agent-save.js'), 'utf8');
const decoder = path.resolve(__dirname, 'agent_save_decode.py');
const base = { TextEncoder, crypto, Blob, Response, btoa, Promise, Uint8Array, String, JSON, Date, L: (ko, en) => en };
const load = (stream = CompressionStream) => runInNewContext(source + '\nAgentSave;', { ...base, CompressionStream: stream });
const save = {
  current: 447, roster: { 447: { lv: 11, exp: 300, moves: [98, 364] } }, money: 1973, day: 5,
  teamName: 'Team "AI  봇" \\ test', bag: Array.from({ length: 40 }, (_, i) => ({ id: 'oran' + i, n: 1 })),
  run: { dungeon: 'beach', floor: 6, bag: [{ id: 'gravel', n: 1 }], p: { sp: 447, lv: 11, hp: 24 } },
};

function decode(text) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agent-save-'));
  const input = path.join(dir, 'in.txt'), output = path.join(dir, 'out.json');
  try {
    writeFileSync(input, text);
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const said = execFileSync(python, ['-I', decoder, input, output], { encoding: 'utf8', stdio: 'pipe' });
    return { said, file: JSON.parse(readFileSync(output, 'utf8')) };
  } finally {
    rmSync(input, { force: true });
    rmSync(output, { force: true });
    rmdirSync(dir);
  }
}
const asSnapshot = t => ['- paragraph: ' + t.header, '- list:', ...t.lines.map(l => '  - listitem: ' + l)].join('\n');

for (const zip of [true, false]) {
  test(`${zip ? 'compressed' : 'uncompressed'} text decodes to the export file`, async () => {
    const t = await load(zip ? CompressionStream : null).encode(save, '1.15', new Date(0));
    assert.match(t.header, new RegExp(`^PMDSAVE1 ${zip ? 'deflate-raw' : 'raw'} bytes=\\d+ lines=${t.lines.length} sha256=[0-9a-f]{64}$`));
    for (const l of t.lines) assert.match(l, /^\d+\/\d+ [0-9a-f]{8} [A-Za-z0-9_-]{1,400}$/);
    const { said, file } = decode(asSnapshot(t));
    assert.match(said, /^OK: .* leader 447 Lv11, day 5, money 1973, run yes/);
    assert.deepEqual(file, { game: 'pmd-web', version: '1.15', exported: '1970-01-01T00:00:00.000Z', save });
  });
}

test('unsupported deflate-raw falls back to raw text', async () => {
  function Unsupported() { throw new TypeError('Unsupported format'); }
  const t = await load(Unsupported).encode(save, '1.15');
  assert.match(t.header, /^PMDSAVE1 raw /);
  assert.deepEqual(decode(asSnapshot(t)).file.save, save);
});

test('a changed or missing line is named, not loaded', async () => {
  const t = await load(null).encode(save, '1.15');
  const bad = { ...t, lines: t.lines.map((l, i) => (i === 0 ? l.slice(0, -1) + (l.endsWith('A') ? 'B' : 'A') : l)) };
  assert.throws(() => decode(asSnapshot(bad)), /Re-read lines: bad \[1\], missing \[\]/);
  assert.throws(() => decode(asSnapshot({ ...t, lines: t.lines.slice(1) })), /missing \[1\]/);
});

test('decoder rejects mixed snapshots, inconsistent numbering and a wrong whole-save digest', async () => {
  const t = await load().encode(save, '1.15');
  const text = asSnapshot(t);
  assert.throws(() => decode(text + '\n' + text), /one complete PMDSAVE1 header/);
  assert.throws(() => decode(text + '\n' + t.lines[0]), /duplicate line/);
  assert.throws(() => decode(text.replace(/\/(\d+) /, '/0 ')), /Unexpected/);
  assert.throws(() => decode(text.replace(/sha256=\w+/, 'sha256=' + '0'.repeat(64))), /Whole-save check failed/);
});
