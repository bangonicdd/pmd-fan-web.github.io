"""Turn the "Save as text" lines copied from the agent panel back into a save file.
Usage: python3 -I tools/agent_save_decode.py copied.txt out.json
Checks each line's 8-hex sum (prints the ones to re-read) and the SHA-256 of the whole save.
The output is the same file the game's Export save writes; load it with "Load save file"."""
import base64
import hashlib
import json
from pathlib import Path
import re
import sys
import zlib


def decode(text):
    headers = re.findall(r'PMDSAVE1 (raw|deflate-raw) bytes=(\d+) lines=(\d+) sha256=([0-9a-f]{64})\b', text)
    if len(headers) != 1:
        raise ValueError('Copy one complete PMDSAVE1 header')
    mode, size, count, want = headers[0]
    size, count = int(size), int(count)
    # Each full 400-character line holds 300 bytes. Allow for deflate overhead.
    if not 0 < count <= 112_000 or not 0 < size <= 32 * 1024 * 1024:
        raise ValueError('Invalid or oversized save header')
    parts, bad = {}, []
    for no, total, check, body in re.findall(r'(\d+)/(\d+) ([0-9a-f]{8}) ([A-Za-z0-9_-]+)', text):
        i = int(no)
        if not 1 <= i <= count or int(total) != count or i in parts:
            raise ValueError(f'Unexpected or duplicate line {no}/{total}')
        if len(body) > 400 or hashlib.sha256(body.encode()).hexdigest()[:8] != check:
            bad.append(i)
        parts[i] = body
    missing = [i for i in range(1, count + 1) if i not in parts]
    if bad or missing:
        raise ValueError(f'Re-read lines: bad {bad}, missing {missing}')
    body = ''.join(parts[i] for i in range(1, count + 1))
    raw = base64.urlsafe_b64decode(body + '=' * (-len(body) % 4))
    if mode == 'deflate-raw':
        stream = zlib.decompressobj(-15)
        raw = stream.decompress(raw, size + 1)
        if not stream.eof or stream.unused_data:
            raise ValueError('Invalid compressed save')
    if len(raw) != size or hashlib.sha256(raw).hexdigest() != want:
        raise ValueError('Whole-save check failed')
    return raw


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 -I tools/agent_save_decode.py copied.txt out.json')
    try:
        raw = decode(Path(sys.argv[1]).read_text(encoding='utf-8'))
        obj = json.loads(raw)
        s = obj['save']
        lead = s['roster'][str(s['current'])]
        if obj['game'] != 'pmd-web' or not s['current'] or not isinstance(lead, dict):
            raise ValueError('Invalid game or leader')
        Path(sys.argv[2]).write_bytes(raw)
    except (ValueError, KeyError, TypeError, zlib.error, OSError) as error:
        sys.exit(f'Cannot decode save: {error}')
    print(f"OK: {len(raw)} bytes, leader {s['current']} Lv{lead.get('lv')}, "
          f"day {s.get('day')}, money {s.get('money')}, run {'yes' if s.get('run') else 'no'}")
