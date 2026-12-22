"""Consume committed scope changes with independent cursors for Lesson 5 and Q51.

Table counters are hints, never authority. Read the current approved classes and
the actual consumer data before dispatch. An hourly successful reconciliation,
a restart, or a stale cursor forces validation even if a hint was lost.
"""
import argparse
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
from datetime import datetime, timezone

# Do not depend on the audit log: only certain database actors are audited.
# Never read student data under the launcher role.
SIGNAL = """
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='7s';
SELECT coalesce((SELECT run_id::text FROM mapping_sync_service.runs
  WHERE cohort='67' AND action='reconcile' AND status='verified' AND checked_at IS NOT NULL
  ORDER BY checked_at DESC,run_id DESC LIMIT 1),'unknown');
SET LOCAL ROLE mapping_app;
WITH scope AS (SELECT * FROM mapping.k67_cta_classes),
changes AS (SELECT relid, n_tup_ins, n_tup_upd, n_tup_del
 FROM pg_stat_all_tables WHERE schemaname='mapping' AND relname IN (
 'student_mapping_review','erp_class_membership_snapshot','reviewer_account',
 'reviewer_class_access','reviewer_class_assignment'))
SELECT json_build_object(
 'classes',(SELECT json_agg(json_build_array(class_id,class_code,course_id) ORDER BY class_id) FROM scope),
 'fresh', (SELECT bool_and(membership_observed_at IS NOT NULL AND membership_observed_at
             BETWEEN now()-interval '36 hours' AND now()) FROM scope),
 'observed', (SELECT min(membership_observed_at) FROM scope),
 'activity', (SELECT json_agg(changes ORDER BY relid) FROM changes),
 'reliable', current_setting('track_counts')='on', 'boot',pg_postmaster_start_time());
ROLLBACK;
"""


def run(command, data=None, timeout=30):
    return subprocess.check_output(command, input=data, timeout=timeout)


def mapping(sql):
    return run(['docker', 'exec', '-i', 'mapping-postgres', 'sh', '-ec',
                'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d mapping_db'], sql)


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def version(kind, raw):
    run_id, value = raw.decode().strip().split('\n', 1)
    source = json.loads(value)
    if not isinstance(source.get('classes'),list) or not source['classes'] or source.get('fresh') is not True:
        raise ValueError('K67_SCOPE_EMPTY_OR_STALE')
    rows = source['classes']
    if (any(not isinstance(r, list) or len(r) != 3 or type(r[0]) is not int or r[0] < 1
            or not valid(r[1]) or not re.fullmatch(r'IC[0-9]+', r[1])
            or not valid(r[2]) or not re.fullmatch(r'[1-9][0-9]{0,17}', r[2]) for r in rows)
            or any(len(set(col)) != len(rows) for col in zip(*rows))):
        raise ValueError('K67_SCOPE_INVALID')
    active = source.get('activity') or []
    reliable = source.get('reliable') and len(active) == 5
    keys = [rows, source['boot']]
    if kind == 'handout':
        keys.extend([active, source['observed']])
    releases = sorted((r[1],r[0]) for r in rows)
    return dict(classes=digest(rows), signal=digest(keys), run=run_id, size=len(rows),
                names=digest(sorted(r[1] for r in rows)), releaseScope=digest(releases),
                pairs=digest(sorted((r[1],r[2]) for r in rows)), reliable=bool(reliable) or kind == 'q51')


def reason(kind, before, current, now):
    if not before or before.get('kind') != kind:
        return 'start'
    if before.get('run') != current['run']:
        return 'reconciled'
    if before.get('classes') != current['classes']:
        return 'classes'
    if before.get('destination') != current.get('destination'):
        return 'destination'
    if not 0 <= now - before['checked'] < 3600:
        return 'sweep'
    if not current['reliable'] and now - before['checked'] >= 180:
        return 'counter_fallback'
    if current['signal'] != before.get('signal'):
        return 'source'
    return 'idle'


def destination(kind, root):
    if kind == 'handout':
        try:
            stat = (root / 'data' / 'roster.json').stat()
            return digest([stat.st_ino, stat.st_mtime_ns, stat.st_size])
        except FileNotFoundError:
            return 'missing'
    # Only a fingerprint comes back from the isolated release database.
    # Do not acquire the release lock, provision classes or check every student.
    include_living = (root / 'living-alone.enabled').is_file()
    include_subject = (root / 'subject-choices.enabled').is_file()
    # Preserve the old Skills-only signal until the sibling is installed. One
    # database query fingerprints both exercises, with no per-student reads.
    query = b"""
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
WITH profiles(key) AS (VALUES ('q51')""" + (b", ('q25')" if include_living else b"") + (b", ('subject-choices')" if include_subject else b"") + b""")
SELECT json_agg(json_build_array(
 (SELECT xmin::text FROM term_test.content_version WHERE id='writing-practice-'||p.key||'-v1'),
 (SELECT md5(jsonb_agg(jsonb_build_array(id,class_code,portal_class_id,is_open,is_class_started)
              ORDER BY id)::text) FROM term_test.release
  WHERE content_version_id='writing-practice-'||p.key||'-v1'
     OR id LIKE ('writing-practice-'||p.key||'-class-%'))) ORDER BY CASE p.key WHEN 'q51' THEN 1 WHEN 'q25' THEN 2 ELSE 3 END)
FROM profiles AS p;
ROLLBACK;
"""
    state = run(['docker', 'exec', '-i', 'izone-q51-practice-postgres-1', 'psql', '-XqAt',
                 '-v', 'ON_ERROR_STOP=1', '-U', 'q51_practice', '-d', 'writing_practice_q51'], query, timeout=12)
    values = json.loads(state)
    if not values or not values[0][0]:
        raise ValueError('Q51_CONTENT_MISSING')
    if include_living and (len(values) < 2 or not values[1][0]):
        raise ValueError('LIVING_ALONE_CONTENT_MISSING')
    if include_subject and (len(values) != 2 + int(include_living) or not values[-1][0]):
        raise ValueError('SUBJECT_CHOICES_CONTENT_MISSING')
    return digest(values if include_living or include_subject else values[0])


def valid(value):
    return isinstance(value, str) and bool(value.strip())


def roster(data, now):
    """Validate the full candidate before publishing any part of it."""
    if (not isinstance(data, dict) or data.get('course') != '67'
            or not isinstance(data.get('classes'), list) or not data['classes']
            or not isinstance(data.get('teachers'), list)
            or data.get('membershipComplete') is not True
            or not valid(data.get('observedAt'))):
        raise ValueError('LESSON5_ROSTER_INVALID_OR_STALE')
    observed = datetime.fromisoformat(data['observedAt'])
    if not observed.tzinfo or not 0 <= now-observed.timestamp() <= 129600:
        raise ValueError('LESSON5_ROSTER_INVALID_OR_STALE')
    pairs, subjects, emails = {}, set(), set()
    for c in data['classes']:
        if not isinstance(c, dict):
            raise ValueError('LESSON5_CLASS_INVALID')
        name, cid = c.get('classRef'), c.get('classroomCourseId')
        if (not valid(name) or not re.fullmatch(r'IC[0-9]+', name)
                or not valid(c.get('className')) or not valid(cid) or not re.fullmatch(r'[1-9][0-9]{0,17}', cid)
                or name in pairs or cid in pairs.values() or not isinstance(c.get('students'), list)):
            raise ValueError('LESSON5_CLASS_INVALID')
        pairs[name] = cid
        seen = set()
        for person in c['students']:
            if (not isinstance(person, dict) or not valid(person.get('studentRef'))
                    or not valid(person.get('displayName')) or person['studentRef'] in seen):
                raise ValueError('LESSON5_STUDENT_INVALID')
            seen.add(person['studentRef'])
    for grant in data['teachers']:
        if not isinstance(grant, dict):
            raise ValueError('LESSON5_TEACHER_INVALID')
        email, subject, refs = grant.get('email'), grant.get('subject'), grant.get('classes')
        if (not valid(email) or email != email.lower() or email in emails
                or not valid(subject) or subject in subjects or not isinstance(refs, list) or not refs
                or any(not valid(c) or c not in pairs for c in refs) or len(set(refs)) != len(refs)):
            raise ValueError('LESSON5_TEACHER_INVALID')
        emails.add(email)
        subjects.add(subject)
    return observed.timestamp(), digest(sorted(pairs.items()))


def content_key(data):
    return digest({k: v for k, v in data.items() if k not in ('observedAt', 'membershipComplete', 'withdrawn')})


def restrict_incomplete(data, path, live, fence=None):
    """Keep the previous expiry and grants, less proven revocations.

    A failed refresh never advances the cursor. A class with no source rows
    is not evidence that every student has left. Withdrawal evidence and
    teacher assignments come from the same snapshot as the class pairs.
    """
    if data.get('membershipComplete') is not False:
        return
    now = datetime.now(timezone.utc).timestamp()
    invalid = 'LESSON5_ROSTER_INCOMPLETE'
    drops = data.get('withdrawn')
    if not isinstance(drops, list) or not all(valid(x) for x in drops) or not path.is_file():
        raise ValueError(invalid)
    before = path.read_bytes()
    old = json.loads(before)
    older, _ = roster(dict(old, membershipComplete=old.get('membershipComplete', True)), now)
    current, _ = roster(dict(data, membershipComplete=True), now)
    if current < older:
        raise ValueError('LESSON5_SOURCE_REGRESSED')
    pairs = {row['classRef']: row['classroomCourseId'] for row in data['classes']}
    keep = [row for row in old['classes'] if pairs.get(row['classRef']) == row['classroomCourseId']]
    if not keep:
        raise ValueError(invalid)
    denied = set(drops)
    for row in keep:
        row['students'] = [s for s in row['students'] if s['studentRef'] not in denied]
    allowed = {c['classRef'] for c in keep}
    fresh = {(t['email'], t['subject']): set(t['classes']) for t in data['teachers']}
    for person in old['teachers']:
        refs = fresh.get((person['email'], person['subject']), set())
        person['classes'] = [c for c in person['classes'] if c in refs and c in allowed]
    old['classes'] = keep
    old['teachers'] = [t for t in old['teachers'] if t['classes']]
    if live and old != json.loads(before):
        if fence:
            fence()
        if path.read_bytes() != before:
            raise ValueError('LESSON5_TARGET_CHANGED')
        atomic(path, old, mode=0o644)
        if json.loads(path.read_bytes()) != old:
            raise ValueError('LESSON5_READBACK_CHANGED')
    raise ValueError(invalid)


def handout(root, live, *, fence=None, scope=None):
    raw = mapping((root / 'lesson5-course67-roster.sql').read_bytes())
    data = json.loads(raw)
    if isinstance(data, dict):
        restrict_incomplete(data, root / 'data' / 'roster.json', live, fence)
        data.pop('withdrawn', None)
    now = datetime.now(timezone.utc).timestamp()
    observed, pairs = roster(data, now)
    if scope and pairs != scope['pairs']:
        raise ValueError('LESSON5_SCOPE_CHANGED')
    path = root / 'data' / 'roster.json'
    old = path.read_bytes() if path.exists() else None
    key = content_key(data)
    changed, refresh = True, False
    if old is not None:
        saved = json.loads(old)
        previous = datetime.fromisoformat(saved['observedAt'])
        if not previous.tzinfo or previous.timestamp() > observed:
            raise ValueError('LESSON5_SOURCE_REGRESSED')
        changed = key != content_key(saved)
        # Renew with real evidence only, leaving 12h for retries. A revision
        # of the data itself, especially a revocation, is never delayed.
        refresh = (not changed and now-previous.timestamp() >= 86400
                   and previous.timestamp() < observed)
    if live and (changed or refresh):
        if fence:
            fence()
        if (path.read_bytes() if path.exists() else None) != old:
            raise ValueError('LESSON5_TARGET_CHANGED')
        atomic(path, data, mode=0o644)
        if json.loads(path.read_bytes()) != data:
            raise ValueError('LESSON5_READBACK_CHANGED')
    return dict(wouldUpdate=changed or refresh, renew=refresh, count=len(data['classes']),
                fingerprint=key, students=sum(len(c['students']) for c in data['classes']),
                teachers=len(data['teachers']), ageSec=int(now-observed))


def q51(root, live, *, fence=None, scope=None):
    cmd = ['python3', '-B', str(root / 'sync-q51-k67-term-releases.py')]
    if scope:
        cmd.extend(['--expected-scope', scope['releaseScope']])

    include_living = (root / 'living-alone.enabled').is_file()
    include_subject = (root / 'subject-choices.enabled').is_file()

    def profiles(data):
        return [data] + ([data['livingAlone']] if include_living else []) + ([data['subjectChoices']] if include_subject else [])

    def sync(perform=False):
        data = json.loads(run(cmd + (['--apply'] if perform else []), timeout=55))
        if ('livingAlone' in data) != include_living or ('subjectChoices' in data) != include_subject:
            raise ValueError('PRACTICE_PROFILE_CHANGED')
        expected = None
        for item in profiles(data):
            names = item['opened'] + item['closed'] + item['missing']
            if (not names or len(names) != item['eligible'] or len(names) != len(set(names))
                    or (scope and digest(sorted(names)) != scope['names'])
                    or (expected is not None and expected != set(names))):
                raise ValueError('Q51_SCOPE_CHANGED')
            expected = set(names)
        return data

    result = sync()
    change = any(item['missing'] for item in profiles(result))
    if change and live:
        if fence:
            fence()
        closed = [d['closed'] for d in profiles(result)]
        saved = sync(True)
        result = sync()
        if any(d['missing'] or d['closed'] != closed[i]
               for state in (saved, result) for i, d in enumerate(profiles(state))):
            raise ValueError('Q51_RELEASE_READBACK_FAILED')
    states = [[d['opened'], d['closed']] for d in profiles(result)]
    summary = dict(wouldUpdate=change, count=result['eligible'], blocked=result['pendingMapping'],
                   closed=len(result['closed']), fingerprint=digest(states if include_living or include_subject else states[0]))
    if include_subject:
        summary['subjectChoices'] = {k: len(result['subjectChoices'][k]) for k in ('opened','closed','missing')}
    if include_living:
        summary['livingAlone'] = {k: len(result['livingAlone'][k]) for k in ('opened','closed','missing')}
    return summary


def atomic(path, data, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', delete=False) as f:
        try:
            json.dump(data, f, sort_keys=True)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
            f.close()
            os.replace(f.name, path)
            fd = os.open(path.parent, os.O_DIRECTORY | os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        finally:
            Path(f.name).unlink(missing_ok=True)


def consume(kind, root, cursor, live=False, *, clock=None, read=mapping, dispatch=None, target=destination):
    dispatch = dispatch or {'handout': handout, 'q51': q51}[kind]
    mode = 'apply' if live else 'shadow'
    path = cursor / (kind + '-' + mode + '.json')
    with open(str(path) + '.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        at = int(clock() if clock else datetime.now(timezone.utc).timestamp())

        def observe():
            return dict(version(kind, read(SIGNAL.encode())), destination=target(kind, root))

        current = observe()

        def fence():
            if observe() != current:
                raise ValueError('K67_SIGNAL_CHANGED_BEFORE_DELIVERY')

        before = json.loads(path.read_text()) if path.exists() else {}
        why = reason(kind, before, current, at)
        event = dict(mode=mode, kind=kind, at=at, reason=why, count=current['size'])
        if why == 'idle':
            return dict(event, fingerprint=before['fingerprint'])
        result = dispatch(root, live, fence=fence, scope=current)
        end = observe()
        expected = dict(current)
        if live and result.get('wouldUpdate'):
            expected['destination'] = end['destination']
        if result['count'] != current['size'] or end != expected:
            raise ValueError('K67_SIGNAL_CHANGED_DURING_DELIVERY')
        atomic(path, dict(end, kind=kind, checked=at, fingerprint=result['fingerprint']))
        return dict(event, **result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('kind', choices=['q51', 'handout'])
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--shadow-dir', type=Path)
    args = parser.parse_args()
    if args.apply == bool(args.shadow_dir):
        parser.error('use exactly one of --apply or --shadow-dir')
    here = Path(__file__).resolve().parent
    try:
        print(json.dumps(consume(args.kind, here, args.shadow_dir or here, args.apply)))
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        message = str(error)
        code = message if re.fullmatch('[A-Z0-9_]{5,64}', message) else type(error).__name__
        raise SystemExit(f'K67_SCOPE_DELIVERY_FAILED {args.kind} {code}') from None
