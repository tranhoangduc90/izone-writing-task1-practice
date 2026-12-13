import assert from 'node:assert/strict';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClassroomReadOnlyClient, createGoogleDocsReadOnlyAuth } from '../src/reading-listening67/classroom-cta-google.js';

const account = 'secondary-cta@example.test';
const googleScope = 'https://www.googleapis.com/auth/';
const metadata = 'drive.metadata.readonly';
const documents = 'documents.readonly';
const classroom = ['classroom.courses.readonly', 'classroom.coursework.students.readonly',
  'classroom.student-submissions.students.readonly', 'classroom.rosters.readonly', 'classroom.profile.emails'];

async function grantFixture(t, initial) {
  const dir = await mkdtemp(join(tmpdir(), 'cta-fallback-fixture-'));
  const file = join(dir, 'credential.json');
  await writeFile(file, '{"clientId":"fixture","clientSecret":"fixture","refreshToken":"fixture"}');
  t.after(async () => {
    await unlink(file);
    await rmdir(dir);
  });
  const calls = [];
  let scopes = initial, providerEmail = account;
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const target = new URL(address);
    calls.push(target.hostname);
    if (target.hostname === 'oauth2.googleapis.com') {
      assert.equal(options.method, 'POST');
      return Response.json({ access_token: 'fixture-token', expires_in: 120,
        scope: scopes.map(scope => googleScope + scope).join(' ') });
    }
    assert.notEqual(options.method, 'POST');
    if (target.hostname === 'www.googleapis.com') return Response.json({ user: { emailAddress: providerEmail } });
    assert.equal(target.hostname, 'classroom.googleapis.com');
    return Response.json({ courses: [] });
  });
  return { file, calls, useScopes(value) { scopes = value; }, useEmail(value) { providerEmail = value; } };
}

test('the secondary Classroom reader checks every required scope before calling Classroom', async t => {
  const coverage = await grantFixture(t, [metadata, ...classroom.slice(0, -1)]);
  const get = createClassroomReadOnlyClient({ file: coverage.file, account, verifyFallbackScopes: true });
  await assert.rejects(get('courses'), { code: 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' });
  coverage.useScopes([metadata, ...classroom, 'drive.file']);
  await assert.rejects(get('courses'), { code: 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' });
  assert.deepEqual(coverage.calls, ['oauth2.googleapis.com', 'oauth2.googleapis.com']);
  coverage.useScopes([metadata, ...classroom]);
  coverage.useEmail('another-user@example.test');
  await assert.rejects(get('courses'), { code: 'CTA_GOOGLE_ACCOUNT_MISMATCH' });
  coverage.useEmail(account);
  assert.deepEqual(await get('courses'), { courses: [] });
  assert.equal(coverage.calls.filter(host => host === 'classroom.googleapis.com').length, 1);
});

test('the secondary Classroom reader accepts the canonical grant Google issues', async t => {
  const reported = classroom.filter(scope => scope !== 'classroom.coursework.students.readonly');
  const coverage = await grantFixture(t, [metadata, documents, ...reported]);
  const get = createClassroomReadOnlyClient({ file: coverage.file, account, verifyFallbackScopes: true });
  assert.deepEqual(await get('courses'), { courses: [] });
  assert.deepEqual(await get('courses/123/courseWork/456/studentSubmissions'), { courses: [] });
  assert.deepEqual(coverage.calls, [
    'oauth2.googleapis.com', 'www.googleapis.com', 'classroom.googleapis.com', 'classroom.googleapis.com',
  ]);
});

test('the secondary Docs reader rejects write grants and checks refreshed scopes again', async t => {
  let time = Date.parse('2026-12-06T01:00:00Z');
  t.mock.method(Date, 'now', () => time);
  const coverage = await grantFixture(t, [metadata]);
  const docs = createGoogleDocsReadOnlyAuth({ file: coverage.file, account });
  await assert.rejects(docs.getAccessToken(), { code: 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' });
  for (const scope of ['documents', 'drive', 'drive.file', 'classroom.rosters']) {
    coverage.useScopes([metadata, documents, scope]);
    await assert.rejects(docs.getAccessToken(), { code: 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' });
  }
  assert.equal(coverage.calls.every(host => host === 'oauth2.googleapis.com'), true);
  coverage.useScopes([metadata, documents, ...classroom]);
  const grants = await Promise.all([docs.getAccessToken(), docs.getAccessToken()]);
  assert.deepEqual(grants, [{ token: 'fixture-token' }, { token: 'fixture-token' }]);
  assert.equal(coverage.calls.filter(host => host === 'www.googleapis.com').length, 1);
  time += 60_001;
  coverage.useScopes([metadata, documents, 'drive']);
  await assert.rejects(docs.getAccessToken(), { code: 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' });
  assert.equal(coverage.calls.filter(host => host === 'www.googleapis.com').length, 1);
});

test('same-name sibling is checked using the actual guarded Classroom transport', async t => {
  const {emptyDuplicates}=await import('../src/reading-listening67/classroom-cta-activation.js');
  const auth=await grantFixture(t,[metadata,...classroom]);
  let nonempty=false, calls=0;
  const get=createClassroomReadOnlyClient({file:auth.file,account,verifyFallbackScopes:true,
    async fetcher(url,opts){
      const u=new URL(url);
      assert.equal(opts.method,'GET');
      const id=u.pathname.split('/')[3];
      if(u.pathname.endsWith('/teachers/me'))return Response.json({courseId:id,userId:'112'});
      if(u.pathname.endsWith('/students')){
        calls++;
        assert.deepEqual(Object.fromEntries(u.searchParams),{pageSize:'1',fields:'nextPageToken,students(courseId)'});
        return Response.json(nonempty?{students:[{courseId:id}]}:{});
      }
      if(u.pathname.endsWith('/courseWork'))return Response.json({});
      return Response.json({id,courseState:'ACTIVE',ownerId:'112'});
    }});
  const path='courses/23564/students';
  for(const params of [undefined,{}, {fields:'students(profile)',pageSize:'1'},
    {fields:'nextPageToken,students(courseId)',pageSize:'2'},
    {fields:'nextPageToken,students(courseId)',pageSize:'1',pageToken:'next'}])
    await assert.rejects(get(path,params),{code:'CTA_CLASSROOM_PATH_INVALID'});
  assert.equal(calls,0);
  const reader={readClassroom:get};
  const snap={classes:[{classCode:'IC009994',erpClassId:'69998'}]};
  const mapped=[{erpClassId:'69998',status:'approved',courseId:'23565',approvedCourseReferences:1}];
  const managed=new Map(['23565','23564'].map(courseId=>[courseId,
    {courseId,classroomName:'IC009994',readers:[reader]}]));
  const run=()=>emptyDuplicates(snap,mapped,managed,()=>{});
  assert.deepEqual([...(await run())],['23564']);
  nonempty=true;
  assert.equal((await run()).size,0);
  assert.equal(calls,2);
});
