"""Prepare two reviewed, isolated service overlays. No live writes or official test changes."""
import argparse
from pathlib import Path
import hashlib
import json


def prepare(root, out):
    api = Path("apps/api/dist-q51-enrollment/modules/term-test")
    contracts = Path("packages/contracts/dist/term-test/attempt.js")
    scorer = api / "lab/q51-writing-scorer.js"
    service = (root / api / "term-test.service.js").read_text()
    if "isQ51PersonalRelease(s.release_id)" not in service or "async getPracticeRoundOne" not in service:
        raise ValueError("WRONG_PRACTICE_API")
    edits = {
        contracts: [("^writing-practice-q51-class-", "^writing-practice-(?:q51|q25)-class-")],
        scorer: [
            ("^writing-practice-q51-class-", "^writing-practice-(?:q51|q25)-class-"),
            ("contentVersionId !== Q51_CONTENT_VERSION ||", """contentVersionId !== (scope.releaseId.startsWith('writing-practice-q25-class-')
              ? 'writing-practice-q25-v1' : Q51_CONTENT_VERSION) ||"""),
        ],
    }
    manifest = {}
    for path, changes in edits.items():
        raw = (root / path).read_bytes()
        source = raw.decode()
        if path == scorer and ("portalWriting ||" not in source or "Q51_GATEWAY_PRODUCT" not in source):
            raise ValueError("PRACTICE_ISOLATION_MISSING")
        for old, new in changes:
            if source.count(old) != 1:
                raise ValueError("PRACTICE_PROFILE_SOURCE_CHANGED")
            source = source.replace(old, new)
        target = out / path
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists() and target.read_text() != source:
            raise ValueError("PRACTICE_OVERLAY_EXISTS")
        target.write_text(source)
        manifest[str(path)] = {"base": hashlib.sha256(raw).hexdigest(),
                               "next": hashlib.sha256(target.read_bytes()).hexdigest()}
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("runtime", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    print(json.dumps(prepare(args.runtime.resolve(), args.out.resolve()), indent=2))
