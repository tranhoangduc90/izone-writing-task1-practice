"""Open missing releases in the isolated Q51 database for verified active K67 classes."""

import argparse
import json
from pathlib import Path
import re
import subprocess

MAPPING_QUERY = """
BEGIN READ ONLY;
SET LOCAL ROLE mapping_app;
SET LOCAL statement_timeout = '10s';
WITH verified AS (
    SELECT scope.class_id, scope.class_code, scope.membership_observed_at
    FROM mapping.course67_matching_scope scope
    JOIN mapping.classroom_course_mapping class_map
      ON class_map.erp_course_class_id = scope.class_id AND class_map.status = 'approved'
    WHERE scope.active AND scope.course_key='67' AND scope.source_key='erp:course:5'
      AND class_map.classroom_course_id ~ '^[1-9][0-9]{0,17}$'
      AND upper(btrim(class_map.erp_class_name_snapshot))=upper(btrim(scope.class_code))
      AND (SELECT count(*) FROM mapping.classroom_course_mapping other
           WHERE other.erp_course_class_id = scope.class_id AND other.status = 'approved') = 1
      AND (SELECT count(*) FROM mapping.classroom_course_mapping other
           WHERE other.classroom_course_id = class_map.classroom_course_id AND other.status = 'approved') = 1
)
SELECT json_build_object(
    'classes', coalesce(json_agg(json_build_object('class_id', class_id, 'class_code', class_code)
                          ORDER BY class_code), '[]'::json),
    'fresh', coalesce(bool_and(membership_observed_at IS NOT NULL
      AND membership_observed_at BETWEEN now() - interval '36 hours' AND now()), false),
    'activeClasses', (SELECT count(*) FROM mapping.course67_matching_scope WHERE active)
)
FROM verified;
ROLLBACK;
"""


def run(command, data=None):
    return subprocess.check_output(command, input=data, encoding="utf-8", timeout=30).strip()


def sync(apply):
    scope = json.loads(run([
        "docker", "exec", "-i", "mapping-postgres", "sh", "-ec",
        'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d mapping_db',
    ], MAPPING_QUERY))
    classes = scope["classes"]
    if not scope["fresh"] or not classes or any(
        type(row["class_id"]) is not int or row["class_id"] < 1
        or not re.fullmatch(r"IC[0-9]+", row["class_code"]) for row in classes
    ):
        raise ValueError("Q51_K67_ROSTER_INVALID_OR_STALE")

    for container in ("izone-q51-practice-api-1", "izone-q51-practice-grader-1"):
        run(["docker", "exec", container, "sh", "-ec",
             'test "$PORTAL_SCORE_WRITE_ENABLED" = false'])

    sql = Path(__file__).with_name("q51-k67-term-releases.sql").read_text(encoding="utf-8")
    result = run([
        "docker", "exec", "-i", "izone-q51-practice-postgres-1",
        "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "scope=" + json.dumps(classes),
        "-v", "apply=" + str(apply).lower(), "-U", "q51_practice", "-d", "writing_practice_q51",
    ], sql)
    readback = json.loads(result.splitlines()[-1])
    readback.update(mode="apply" if apply else "preview", activeK67=scope["activeClasses"],
                    pendingMapping=scope["activeClasses"] - len(classes))
    print(json.dumps(readback))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    sync(parser.parse_args().apply)
