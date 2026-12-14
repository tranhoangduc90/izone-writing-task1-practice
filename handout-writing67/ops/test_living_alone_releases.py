"""Check the shared release consumer with synthetic snapshot and release data."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

path = Path(__file__).with_name("sync-q51-k67-term-releases.py")
spec = importlib.util.spec_from_file_location("release_sync", path)
syncer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(syncer)
names = ["IC905001", "IC905002", "IC905003"]
pairs = [(n, int(n[2:])) for n in names]
scope_digest = hashlib.sha256(json.dumps(pairs, separators=(",", ":")).encode()).hexdigest()


def report(opened, closed, missing):
    return dict(eligible=3, opened=opened, closed=closed, missing=missing, inserted=[])


class PracticeReleases(unittest.TestCase):
    def test_consumer_revisits_one_missing_profile_and_keeps_independent_manual_closures(self):
        source = dict(classes=[dict(class_code=n, class_id=i) for n, i in pairs], fresh=True, activeClasses=4)
        skills = report(names[1:], names[:1], [])
        living = report(names[:1], names[1:2], names[2:])
        with patch.object(syncer, "run", side_effect=[json.dumps(source), "", "", json.dumps(skills),
                                                    json.dumps(living)]) as run:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                syncer.sync(False, scope_digest, living=True)
            value = json.loads(out.getvalue())
            self.assertEqual(value["missing"], [])
            self.assertEqual(value["opened"], names[1:])
            self.assertEqual(value["closed"], names[:1])
            self.assertEqual(value["livingAlone"], living)
            self.assertEqual(value["pendingMapping"], 1)
            self.assertEqual(run.call_count, 5)
            self.assertIn("apply=false", run.call_args_list[-1].args[0])
            self.assertEqual(sum("mapping-postgres" in x.args[0] for x in run.call_args_list), 1)
            self.assertEqual(sum("PORTAL_SCORE_WRITE_ENABLED" in str(x.args[0]) for x in run.call_args_list), 2)

    def test_stale_or_changed_scope_stops_before_any_writes(self):
        source = dict(classes=[dict(class_code=n, class_id=i) for n, i in pairs], fresh=True, activeClasses=3)
        for fresh, digest in ((False, scope_digest), (True, "0" * 64)):
            with patch.object(syncer, "run", return_value=json.dumps({**source, "fresh": fresh})) as run:
                with self.assertRaises(ValueError):
                    syncer.sync(True, digest, living=True)
                self.assertEqual(run.call_count, 1)

    def test_incomplete_second_readback_cannot_be_acknowledged(self):
        source = dict(classes=[dict(class_code=n, class_id=i) for n, i in pairs], fresh=True, activeClasses=3)
        with patch.object(syncer, "run", side_effect=[json.dumps(source), "", "", json.dumps(report(names, [], [])),
                                                    json.dumps(report(names[:2], [], names[2:]))]):
            with self.assertRaisesRegex(ValueError, "LIVING_ALONE_RELEASE_READBACK_FAILED"):
                syncer.sync(True, scope_digest, living=True)


if __name__ == "__main__":
    unittest.main()
