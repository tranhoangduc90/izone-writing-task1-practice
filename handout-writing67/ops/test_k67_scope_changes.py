import json
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import k67_scope_changes as scope


def signal(students=1, code='IC1299', run='r1', fresh=True, reliable=True):
    data = dict(classes=[[1, code, '91']], observed='2026-12-14', fresh=fresh, boot='test',
                activity=[students]*5, reliable=reliable)
    return (run+'\n'+json.dumps(data, indent=2)).encode()


class ChangeTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.path = Path(t.name)
        self.calls = []
        self.signal = signal()

    def run1(self, kind='handout', when=1000, *, receive=None, read=None, live=False, target='stable'):
        def capture(root, live, **extra):
            self.calls.append((kind, live))
            return dict(count=1, fingerprint=kind)
        return scope.consume(kind, self.path, self.path, live, clock=lambda: when,
                             read=read or (lambda _: self.signal), dispatch=receive or capture, target=lambda *_:target)

    def test_only_affected_consumer_and_restart(self):
        for mode in ('handout', 'q51'):
            self.assertEqual(self.run1(mode)['reason'], 'start')
            self.assertEqual(self.run1(mode)['reason'], 'idle')
        self.signal = signal(2)
        self.assertEqual(self.run1()['reason'], 'source')
        self.assertEqual(self.run1('q51')['reason'], 'idle')
        self.signal = signal(3, 'IC2001')
        for mode in ('handout', 'q51'):
            self.assertEqual(self.run1(mode)['reason'], 'classes')
        self.assertEqual(len(self.calls), 5)
        self.assertTrue(all(not x[1] for x in self.calls))
        self.assertEqual(self.run1('q51', live=True)['reason'], 'start')

    def test_transient_failure_and_source_changed_mid_read(self):
        with self.assertRaises(TimeoutError):
            self.run1(receive=lambda *_, **kw: (_ for _ in ()).throw(TimeoutError()))
        self.assertEqual(self.run1()['reason'], 'start')
        reads=iter([signal(2), signal(3)])
        with self.assertRaisesRegex(ValueError, 'CHANGED'):
            self.run1(read=lambda _: next(reads))
        self.signal=signal(3)
        self.assertEqual(self.run1()['reason'], 'source')
        self.assertEqual(self.run1()['reason'], 'idle')

    def test_lost_signal_recovers_without_replaying_older_scope(self):
        self.run1()
        self.assertEqual(self.run1(when=4600)['reason'], 'sweep')
        self.signal=signal(run='r2')
        self.assertEqual(self.run1(when=4602)['reason'], 'reconciled')
        self.signal=signal(run='r2', reliable=False)
        self.assertEqual(self.run1(when=4900)['reason'], 'counter_fallback')
        self.signal=signal(fresh=False)
        with self.assertRaisesRegex(ValueError, 'STALE'):
            self.run1()
        self.assertEqual(len(self.calls),4)

    def test_subject_choices_missing_or_closed_independently_of_skills(self):
        (self.path / 'subject-choices.enabled').touch()
        def status(missing=True, changed=False):
            return json.dumps(dict(eligible=3, pendingMapping=0, opened=['IC1','IC2'], closed=['IC3'], missing=[],
                subjectChoices=dict(eligible=3, opened=(['IC3'] if missing else ['IC1','IC3']) + (['IC2'] if changed else []),
                                 closed=[] if changed else ['IC2'], missing=['IC1'] if missing else [])))
        with patch.object(scope,'run',return_value=status()) as run:
            result = scope.q51(self.path,False)
            self.assertTrue(result['wouldUpdate'])
            self.assertEqual(result['subjectChoices'],dict(opened=1,closed=1,missing=1))
            self.assertEqual(run.call_count,1)
        with patch.object(scope,'run',side_effect=[status(),status(False),status(False)]) as run:
            result = scope.q51(self.path,True)
            self.assertEqual(result['closed'],1)
            self.assertEqual(result['subjectChoices'],dict(opened=2,closed=1,missing=0))
            self.assertEqual(['--apply' in x.args[0] for x in run.call_args_list],[False,True,False])
        with patch.object(scope,'run',side_effect=[status(),status(False),status(False,True)]):
            with self.assertRaisesRegex(ValueError,'READBACK'):
                scope.q51(self.path,True)
        with patch.object(scope,'run',return_value=json.dumps(dict(eligible=1,opened=['IC1'],closed=[],missing=[]))):
            with self.assertRaisesRegex(ValueError,'PROFILE_CHANGED'):
                scope.q51(self.path,True)

    def test_living_alone_missing_or_closed_independently_of_skills(self):
        (self.path / 'living-alone.enabled').touch()
        def status(missing=True, changed=False):
            return json.dumps(dict(eligible=3, pendingMapping=0, opened=['IC1','IC2'], closed=['IC3'], missing=[],
                livingAlone=dict(eligible=3, opened=(['IC3'] if missing else ['IC1','IC3']) + (['IC2'] if changed else []),
                                 closed=[] if changed else ['IC2'], missing=['IC1'] if missing else [])))
        with patch.object(scope,'run',return_value=status()) as run:
            result = scope.q51(self.path,False)
            self.assertTrue(result['wouldUpdate'])
            self.assertEqual(result['livingAlone'],dict(opened=1,closed=1,missing=1))
            self.assertEqual(run.call_count,1)
        with patch.object(scope,'run',side_effect=[status(),status(False),status(False)]) as run:
            result = scope.q51(self.path,True)
            self.assertEqual(result['closed'],1)
            self.assertEqual(result['livingAlone'],dict(opened=2,closed=1,missing=0))
            self.assertEqual(['--apply' in x.args[0] for x in run.call_args_list],[False,True,False])
        with patch.object(scope,'run',side_effect=[status(),status(False),status(False,True)]):
            with self.assertRaisesRegex(ValueError,'READBACK'):
                scope.q51(self.path,True)
        with patch.object(scope,'run',return_value=json.dumps(dict(eligible=1,opened=['IC1'],closed=[],missing=[]))):
            with self.assertRaisesRegex(ValueError,'PROFILE_CHANGED'):
                scope.q51(self.path,True)

    def test_living_alone_target_diff_and_disabled_legacy_fingerprint(self):
        with patch.object(scope,'run',return_value=json.dumps([['abc','old']])):
            self.assertEqual(scope.destination('q51',self.path),scope.digest(['abc','old']))
        (self.path / 'living-alone.enabled').touch()
        with patch.object(scope,'run',side_effect=[json.dumps([['abc','old'],['xyz','one']]),
                                                   json.dumps([['abc','old'],['xyz','two']])]):
            self.assertNotEqual(scope.destination('q51',self.path),scope.destination('q51',self.path))

    def test_no_apply_to_manually_closed(self):
        def result(missing):
            return json.dumps(dict(eligible=2, missing=missing, opened=['IC1'] if not missing else [],
                                   closed=['IC2'],pendingMapping=0))
        with patch.object(scope,'run',side_effect=[result([])]) as run:
            self.assertEqual(scope.q51(self.path,True)['closed'],1)
            self.assertNotIn('--apply',run.call_args.args[0])
        with patch.object(scope,'run',side_effect=[result(['IC1']),result([]),result([])]) as run:
            self.assertTrue(scope.q51(self.path,True)['wouldUpdate'])
            self.assertEqual([('--apply' in c.args[0]) for c in run.call_args_list],[False,True,False])

    def test_unstable_counts_do_not_advance(self):
        with self.assertRaisesRegex(ValueError, 'CHANGED'):
            self.run1(receive=lambda *_, **kw: dict(count=2))
        self.assertEqual(self.run1()['reason'], 'start')

    def test_reject_corrupt_destination_and_old_source_without_replacing_valid_file(self):
        import copy
        from datetime import datetime, timedelta, timezone
        path = self.path/'data'/'roster.json'
        path.parent.mkdir()
        (self.path/'lesson5-course67-roster.sql').write_text('SELECT 1')
        clock = datetime.now(timezone.utc)
        old = dict(course='67', membershipComplete=True, observedAt=(clock-timedelta(hours=2)).isoformat(),
                   classes=[dict(classRef='IC1299',className='IC1299',classroomCourseId='91',
                                 students=[dict(studentRef='ref',displayName='Student')])],
                   teachers=[dict(email='t@example.org',subject='3',classes=['IC1299'])])
        raw = json.dumps(old).encode()
        path.write_bytes(raw)
        initial = path.stat().st_ino
        def send(obj, live=True):
            with patch.object(scope, 'mapping', return_value=json.dumps(obj).encode()):
                return scope.handout(self.path, live)
        for op in (
            lambda a:a.update(observedAt=(clock-timedelta(hours=3)).isoformat()),
            lambda a:a.update(observedAt=(clock-timedelta(hours=37)).isoformat()),
            lambda a:a.update(observedAt=(clock+timedelta(hours=1)).isoformat()),
            lambda a:a.update(observedAt='2026-12-14'),
            lambda a:a.update(classes=[]),
            lambda a:a['classes'][0].update(classroomCourseId=None),
            lambda a:a['classes'][0].pop('students'),
            lambda a:a['classes'].append(a['classes'][0]),
            lambda a:a['teachers'][0].update(classes=['IC9']),
            lambda a:a['teachers'].append(a['teachers'][0]),
            lambda a:a['classes'][0]['students'].append(a['classes'][0]['students'][0]),
            lambda a:a.update(membershipComplete=False),
            lambda a:a.pop('membershipComplete'),
        ):
            bad = copy.deepcopy(old)
            op(bad)
            with self.assertRaises(ValueError):
                send(bad)
            self.assertEqual(path.read_bytes(),raw)
        same = dict(old, observedAt=clock.isoformat())
        self.assertFalse(send(same)['wouldUpdate'])
        self.assertEqual(path.stat().st_ino,initial)
        # A real withdrawal takes effect even before the next full sweep.
        revised = copy.deepcopy(same)
        revised['classes'][0]['students'] = []
        revised['teachers'] = []
        self.assertTrue(send(revised, False)['wouldUpdate'])
        self.assertEqual(path.read_bytes(),raw)
        self.assertTrue(send(revised)['wouldUpdate'])
        self.assertEqual(json.loads(path.read_bytes()),revised)
        self.assertNotEqual(path.stat().st_ino,initial)
        self.assertFalse(send(revised)['wouldUpdate'])
        # Refresh actual evidence well before the 36h reader limit.
        previous = dict(revised,observedAt=(clock-timedelta(hours=25)).isoformat())
        path.write_text(json.dumps(previous))
        self.assertTrue(send(revised)['wouldUpdate'])
        self.assertEqual(json.loads(path.read_bytes()),revised)

    def test_consumer_failure_and_lock_are_isolated(self):
        import fcntl
        with open(self.path/'handout-shadow.json.lock','a') as held:
            fcntl.flock(held,fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                self.run1()
            self.assertEqual(self.run1('q51')['reason'],'start')
        self.assertEqual(self.run1()['reason'],'start')

    def test_rediscover_on_class_or_release_change_without_overwriting_closed(self):
        self.run1('q51')
        self.signal = signal(900)
        self.assertEqual(self.run1('q51')['reason'],'idle')
        event = self.run1('q51',target='release-closed')
        self.assertEqual(event['reason'],'destination')
        self.assertEqual(self.run1('q51',target='release-closed')['reason'],'idle')
        self.signal = signal(1001,code='IC3002')
        self.assertEqual(self.run1('q51',target='release-closed')['reason'],'classes')
        self.assertEqual(self.run1('q51',target='release-closed')['reason'],'idle')

    def test_no_write_when_source_moves_before_mutation(self):
        reads = iter([signal(),signal(3)])
        calls = []
        def consumer(root, live, *, fence, **extra):
            fence()
            calls.append(live)
            return dict(count=1,fingerprint='abc')
        with self.assertRaisesRegex(ValueError, 'CHANGED'):
            self.run1(live=True, receive=consumer, read=lambda _:next(reads))
        self.assertFalse(calls)
        self.assertEqual(self.run1(live=True)['reason'],'start')

    def test_changing_release_during_delivery_is_not_silently_accepted(self):
        def data(closed):
            return json.dumps(dict(eligible=2, opened=['IC1','IC2'] if not closed else [],
                                   closed=closed, missing=[] if not closed else ['IC1'],pendingMapping=0))
        with patch.object(scope,'run',side_effect=[data(['IC2']),data([]),data([])]):
            with self.assertRaisesRegex(ValueError,'READBACK'):
                scope.q51(self.path,True)
        with patch.object(scope,'run',return_value=data([])) as called:
            self.assertFalse(scope.q51(self.path,True)['wouldUpdate'])
            self.assertNotIn('--apply',called.call_args.args[0])

    def test_deleted_cursor_and_failed_hourly_do_not_widen_access(self):
        self.assertEqual(self.run1()['reason'],'start')
        self.signal = signal(run='r1')
        self.assertEqual(self.run1(when=2850)['reason'],'idle')
        self.signal = signal(run='r1',fresh=False)
        with self.assertRaisesRegex(ValueError,'STALE'):
            self.run1(when=4600)
        self.signal = signal(run='r1')
        self.assertEqual(self.run1(when=4810)['reason'],'sweep')
        (self.path/'handout-shadow.json').unlink()
        self.assertEqual(self.run1(when=4811)['reason'],'start')
        self.assertEqual(self.run1(when=4811)['reason'],'idle')

    def test_missing_membership_never_renews_or_grants_and_still_revokes(self):
        from datetime import datetime, timedelta, timezone
        stamp = datetime.now(timezone.utc)
        student = lambda ref:dict(studentRef=ref, displayName=ref)
        def grant(ident):
            return dict(email=ident+'@example.org',subject=ident,classes=['IC1299'])
        def snapshot(time, names, teachers):
            return dict(course='67', observedAt=time.isoformat(), membershipComplete=True,
                        classes=[dict(classRef='IC1299',className='IC1299',classroomCourseId='91',
                                      students=[student(ref) for ref in names])],
                        teachers=[grant(person) for person in teachers])
        valid = snapshot(stamp-timedelta(hours=6), ['keep','old'], ['alice','bob'])
        partial = snapshot(stamp, ['unexpected'], ['bob','extra'])
        partial.update(membershipComplete=False, withdrawn=['old'])
        path=self.path/'data'/'roster.json'
        path.parent.mkdir()
        path.write_text(json.dumps(valid))
        (self.path/'lesson5-course67-roster.sql').write_text('SELECT 1')
        with patch.object(scope,'mapping',return_value=json.dumps(partial).encode()):
            for live in (False,True):
                with self.assertRaisesRegex(ValueError,'INCOMPLETE'):
                    scope.handout(self.path,live)
                saved=json.loads(path.read_text())
                self.assertEqual(saved['observedAt'],valid['observedAt'])
                self.assertNotIn('withdrawn',saved)
                self.assertEqual(saved['classes'][0]['students'],[student('keep')] if live else valid['classes'][0]['students'])
                self.assertEqual(saved['teachers'],[grant('bob')] if live else valid['teachers'])
            inode=path.stat().st_ino
            with self.assertRaisesRegex(ValueError,'INCOMPLETE'):
                scope.handout(self.path,True)
            self.assertEqual(path.stat().st_ino,inode)
        # Confirmed changes at the next complete observation can now be applied.
        full = snapshot(stamp,['keep','new'],['bob','extra'])
        with patch.object(scope,'mapping',return_value=json.dumps(full).encode()):
            self.assertTrue(scope.handout(self.path,True)['wouldUpdate'])
            self.assertEqual(json.loads(path.read_bytes()),full)

if __name__=='__main__':
    unittest.main()
