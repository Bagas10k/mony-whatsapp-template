import fcntl
import hashlib
import os
from pathlib import Path
import sys
import tempfile

path, expected, kind = sys.argv[1:]
value = sys.stdin.buffer.read().decode('utf-8')
p = Path(path)
fd = os.open(str(p) + '.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
with os.fdopen(fd, 'r+') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    old = p.read_bytes() if p.exists() else b''
    if hashlib.sha256(old).hexdigest() != expected:
        sys.exit(3)
    if kind == 'memory':
        entries = old.decode().strip().split('\n§\n') if old.strip() else []
        index = int(value)
        if not 0 <= index < len(entries):
            sys.exit(3)
        del entries[index]
        result = '\n§\n'.join(entries)
    else:
        result = value
    fd, name = tempfile.mkstemp(dir=p.parent, prefix='.' + p.name)
    try:
        with os.fdopen(fd, 'wb') as output:
            output.write(result.encode('utf-8'))
            output.flush()
            os.fsync(output.fileno())
        os.replace(name, p)
    finally:
        Path(name).unlink(missing_ok=True)
