"""Open missing releases in the isolated Q51 database for verified active K67 classes."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

MAPPING_QUERY = """
BEGIN READ ONLY;
SET LOCAL ROLE mapping_app;
SET LOCAL statement_timeout = '10s';
WITH verified AS (
    SELECT class_id, class_code, membership_observed_at
    FROM mapping.k67_cta_classes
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


def sync(apply, expected_scope=None, *, living=False):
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

    pairs = sorted((row['class_code'], row['class_id']) for row in classes)
    encoded = json.dumps(pairs, separators=(',', ':')).encode()
    if expected_scope is not None and hashlib.sha256(encoded).hexdigest() != expected_scope:
        raise ValueError('Q51_SCOPE_CHANGED')

    for container in ("izone-q51-practice-api-1", "izone-q51-practice-grader-1"):
        run(["docker", "exec", container, "sh", "-ec",
             'test "$PORTAL_SCORE_WRITE_ENABLED" = false'])

    def release(filename, params=()):
        sql = Path(__file__).with_name(filename).read_text(encoding="utf-8")
        result = run([
            "docker", "exec", "-i", "izone-q51-practice-postgres-1",
            "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "scope=" + json.dumps(classes),
            "-v", "apply=" + str(apply).lower(), *params,
            "-U", "q51_practice", "-d", "writing_practice_q51",
        ], sql)
        return json.loads(result.splitlines()[-1])

    readback = release("q51-k67-term-releases.sql")
    # Same upstream snapshot and consumer, no second schedule or extra roster query.
    if living or Path(__file__).with_name("living-alone.enabled").is_file():
        expected = Path(__file__).with_name("living-alone-content-v1.json").read_text(encoding="utf-8")
        readback["livingAlone"] = release("living-alone-k67-term-releases.sql", ("-v", "expected=" + expected))
        second = readback["livingAlone"]
        names = second["opened"] + second["closed"] + second["missing"]
        if sorted(names) != [name for name, _ in pairs] or (apply and second["missing"]):
            raise ValueError("LIVING_ALONE_RELEASE_READBACK_FAILED")
    if Path(__file__).with_name("subject-choices.enabled").is_file():
        expected = Path(__file__).with_name("subject-choices-content-v1.json").read_text(encoding="utf-8")
        readback["subjectChoices"] = release("subject-choices-k67-term-releases.sql", ("-v", "expected=" + expected))
        subjects = readback["subjectChoices"]
        names = subjects["opened"] + subjects["closed"] + subjects["missing"]
        if sorted(names) != [name for name, _ in pairs] or (apply and subjects["missing"]):
            raise ValueError("SUBJECT_CHOICES_RELEASE_READBACK_FAILED")
    readback.update(mode="apply" if apply else "preview", activeK67=scope["activeClasses"],
                    pendingMapping=scope["activeClasses"] - len(classes))
    print(json.dumps(readback))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expected-scope")
    parser.add_argument("--with-living-alone", action="store_true")
    args = parser.parse_args()
    sync(args.apply, args.expected_scope, living=args.with_living_alone)
