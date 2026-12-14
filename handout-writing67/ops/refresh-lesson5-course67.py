"""Refresh the mounted Lesson 5 access snapshot without granting Handout access to mapping_db."""

import json
import os
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import tempfile

from k67_scope_changes import restrict_incomplete, roster


def refresh(root):
    sql = (root / 'lesson5-course67-roster.sql').read_bytes()
    raw = subprocess.check_output([
        'docker', 'exec', '-i', 'mapping-postgres', 'sh', '-c',
        'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d mapping_db',
    ], input=sql, timeout=25)
    snapshot = json.loads(raw)
    directory = root / 'data'
    destination = directory / 'roster.json'
    restrict_incomplete(snapshot, destination, True)
    observed, _ = roster(snapshot, datetime.now(timezone.utc).timestamp())
    if destination.exists():
        previous = json.loads(destination.read_bytes())
        if datetime.fromisoformat(previous['observedAt']).timestamp() > observed:
            raise ValueError('LESSON5_SOURCE_REGRESSED')
    if not destination.exists() or destination.read_bytes() != raw:
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as draft:
            temporary = Path(draft.name)
            try:
                draft.write(raw)
                draft.flush()
                os.fsync(draft.fileno())
                temporary.chmod(0o644)
                temporary.replace(destination)
            finally:
                temporary.unlink(missing_ok=True)
    print(json.dumps({'status': 'updated', 'sourceObservedAt': snapshot['observedAt'],
                      'classes': len(snapshot['classes']),
                      'emptyRosters': sum(not row['students'] for row in snapshot['classes'])}))


if __name__ == '__main__':
    try:
        refresh(Path(__file__).resolve().parent)
    except (KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError):
        raise SystemExit('LESSON5_ROSTER_REFRESH_FAILED') from None
