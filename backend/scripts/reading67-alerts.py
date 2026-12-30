"""Dedicated host process. No Telegram credentials in the Reading service or database."""
import datetime as dt
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import UUID

LESSONS = {
    '67-reading-green-roofs': 'Green Roofs',
    '67-reading-the-desolenator': 'The Desolenator',
    '67-reading-materials-beyond-concrete-matching-information-nen-cap-1': 'Materials Matching Information',
    '67-reading-materials-to-take-us-beyond-concrete-matching-people': 'Materials Matching People',
    '67-reading-homework-butterflies-britain-tfng': 'Butterflies in Britain',
    '67-reading-athletes-and-stress': 'Athletes and Stress',
}
LABELS = {
    'technical': 'Cần đối soát kỹ thuật',
    'waiting': 'Cần đối chiếu bài',
    'missing': 'Thiếu căn cứ, xem lại nháp',
    'late-claim': 'Quá hạn nhận ca',
    'late-update': 'Đã đến hạn cập nhật',
    'document': 'Cần kiểm tra việc trả tài liệu',
    'transfer': 'Chờ tiếp nhận sau bàn giao',
}
VN = dt.timezone(dt.timedelta(hours=7))
SQL = Path(__file__).with_suffix('.sql')
TABLE = 'reading_listening67.web_review_alert'
DB = 'izone-reading67-materials-ic2304-db'


def require(ok):
    if not ok:
        raise ValueError('review-alert-contract')


def db(sql):
    cmd = ['/usr/bin/docker', 'exec', '-i', DB, 'sh', '-c',
           'psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"']
    result = subprocess.run(cmd, input="BEGIN; SET LOCAL statement_timeout='4s';\n" + sql + "\nCOMMIT;",
                            env={'PATH': '/usr/bin:/bin'}, text=True, capture_output=True, timeout=12)
    require(result.returncode == 0)
    return [json.loads(row) for row in result.stdout.splitlines() if row]


def message(record):
    attempt, event, code, claim, update = record
    require(str(UUID(attempt)) == attempt and code in LESSONS)
    kind = re.sub(r'^(waiting|transfer)-[1-9][0-9]*$', r'\1', event)
    require(kind in LABELS and (kind not in ('waiting', 'transfer') or event != kind))
    require(type(claim) is int and type(update) is int and 0 < claim < update)
    def label(t):
        return dt.datetime.fromtimestamp(t / 1000, tz=VN).strftime('%H:%M ngày %d/%m')
    return (f'Reading Homework · {LESSONS[code]}\n{LABELS[kind]}. '
            f'Hạn nhận {label(claim)}, cập nhật {label(update)} (giờ Việt Nam). '
            'Mở mục Ca cần đối chiếu trong trang giảng viên.')


def telegram():
    dest = os.environ['TELEGRAM_CHAT_ID']
    token = os.environ['TELEGRAM_BOT_TOKEN']
    require(dest.isascii() and dest.isdigit() and int(dest) > 0)
    require(hashlib.sha256(dest.encode()).hexdigest() == os.environ['READING_RECEIVER_SHA256'])
    require(re.fullmatch(r'[0-9]+:[a-zA-Z0-9_-]+', token))

    def call(method, **body):
        conn = http.client.HTTPSConnection('api.telegram.org', timeout=8)
        try:
            data = json.dumps(dict(chat_id=int(dest), **body)).encode()
            conn.request('POST', '/bot' + token + '/' + method, data, {'Content-Type': 'application/json'})
            response = conn.getresponse()
            value = json.loads(response.read(65536))
            require(response.status == 200 and value.get('ok') is True)
            return value['result']
        finally:
            conn.close()

    def valid(chat):
        require(chat['type'] == 'private' and str(chat['id']) == dest)
    valid(call('getChat'))

    def deliver(text):
        result = call('sendMessage', text=text, protect_content=True)
        valid(result['chat'])
        return result['message_id']
    return deliver


def dispatch(record, query, deliver):
    text = message(record)
    attempt, event = record[:2]
    # Only UUIDs and a closed set of event codes can reach this statement.
    where = f"attempt_id='{attempt}' AND event='{event}'"
    owned = query(f"UPDATE {TABLE} SET status='sending' WHERE {where} AND status='pending' RETURNING 1;")
    if owned != [1]:
        return False
    try:
        receipt = deliver(text)
        require(type(receipt) is int and receipt > 0)
    except Exception:
        query(f"UPDATE {TABLE} SET status='unknown' WHERE {where} AND status='sending';")
        return False
    require(query(f"UPDATE {TABLE} SET status='sent',receipt='{receipt}' WHERE {where} AND status='sending' RETURNING 1;") == [1])
    return True


def main():
    if sys.argv[1:] == ['--verify-private']:
        telegram()
        print('verified private destination, no notifications sent')
        return
    require(sys.argv[1:] == ['--poll'])
    with open('/run/reading67-alerts.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        rows = db(SQL.read_text(encoding='utf8'))
        if rows:
            deliver = telegram()
            for record in rows:
                if not dispatch(record, db, deliver):
                    break
        held = db(f"SELECT count(*) FROM {TABLE} WHERE status IN ('unknown','sending');")
        require(held == [0])


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        # Provider exception messages can include transport details. Never log them.
        print('reading-alert-check-required', type(exc).__name__, file=sys.stderr)
        sys.exit(1)
