import { readFileSync } from 'node:fs';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const googleScope = 'https://www.googleapis.com/auth/';
const metadataScope = googleScope + 'drive.metadata.readonly';
const submissionReadScope = googleScope + 'classroom.student-submissions.students.readonly';
const profileEmailScope = googleScope + 'classroom.profile.emails';
const classroomScopes = [
  googleScope + 'classroom.courses.readonly', submissionReadScope,
  googleScope + 'classroom.rosters.readonly', profileEmailScope,
];
const docsScope = googleScope + 'documents.readonly';
const allowedFallbackScopes = new Set([
  // Google may return only the submission scope when the two read scopes are requested together.
  ...classroomScopes, googleScope + 'classroom.coursework.students.readonly', docsScope, metadataScope,
  'openid', googleScope + 'userinfo.email', googleScope + 'userinfo.profile',
]);

function requireReadScopes(grantScope, purpose) {
  const scopes = new Set(String(grantScope || '').split(/\s+/).filter(Boolean));
  if (purpose) {
    const required = purpose === 'docs' ? [docsScope, metadataScope] : [...classroomScopes, metadataScope];
    if (required.every(scope => scopes.has(scope)) && [...scopes].every(scope => allowedFallbackScopes.has(scope))) return;
  } else if (scopes.has(submissionReadScope) &&
      [...scopes].every(scope => !scope.includes('/auth/classroom.') || scope.endsWith('.readonly') || scope === profileEmailScope)) {
    return;
  }
  const code = purpose ? 'CTA_GOOGLE_FALLBACK_READ_SCOPE_REQUIRED' : 'CTA_GOOGLE_READ_SCOPE_REQUIRED';
  throw Object.assign(Error(code), { code });
}

export function googleRetryAfterAt(value, now = Date.now()) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const header = value.trim();
  const time = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(new Date(time).getTime()) && time > now ? time : undefined;
}

function googleHttpError(code, response) {
  return Object.assign(Error(code), { code, status: response.status,
    retryAfter: response.headers.get('Retry-After') });
}

async function credentials(file, expectedAccount, purpose, fetchIdentity = fetch) {
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: config.client_id || config.clientId,
      client_secret: config.client_secret || config.clientSecret,
      refresh_token: config.refresh_token || config.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw googleHttpError('CTA_GOOGLE_AUTH_' + response.status, response);
  const grant = await response.json();
  requireReadScopes(grant.scope, purpose);
  if (purpose && (typeof grant.access_token !== 'string' || !grant.access_token ||
      !Number.isFinite(grant.expires_in) || grant.expires_in <= 60)) {
    throw Object.assign(Error('CTA_GOOGLE_FALLBACK_GRANT_INVALID'), { code: 'CTA_GOOGLE_FALLBACK_GRANT_INVALID' });
  }
  const headers = { authorization: 'Bearer ' + grant.access_token };
  const identity = await fetchIdentity('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers, signal: AbortSignal.timeout(10_000),
  });
  if (identity.status === 429) throw googleHttpError('CTA_GOOGLE_IDENTITY_429', identity);
  if (!identity.ok || (await identity.json()).user?.emailAddress !== expectedAccount) {
    const code = 'CTA_GOOGLE_ACCOUNT_MISMATCH';
    throw Object.assign(Error(code), { code });
  }
  return { token: grant.access_token, headers, validUntil: Date.now() + Math.max(0, Number(grant.expires_in || 0) - 60) * 1000 };
}

export function createGoogleDocsReadOnlyAuth({ file, account, fetchIdentity = fetch }) {
  let grant, pending;
  return { async getAccessToken() {
    if (!grant || Date.now() >= grant.validUntil) {
      pending ??= credentials(file, account, 'docs', fetchIdentity).finally(() => { pending = undefined; });
      grant = await pending;
    }
    return { token: grant.token };
  } };
}

export function createClassroomReadOnlyClient({ file, account, verifyFallbackScopes = false, fetcher = fetch, fetchIdentity = fetch, onRequest = () => {} }) {
  let grant;
  return async (path, params) => {
    // For an unassigned same-name sibling we only need presence, never the roster.
    const presence=/^courses\/[1-9][0-9]{0,19}\/students$/.test(path)&&params?.pageSize==='1'&&
      params.fields==='nextPageToken,students(courseId)'&&Object.keys(params).length===2;
    if (!presence&&!/^courses(?:\/[0-9]+(?:\/students\/[0-9]+|\/teachers\/(?:me|[1-9][0-9]{0,39})|\/courseWork(?:\/[0-9]+(?:\/studentSubmissions(?:\/[A-Za-z0-9_-]{1,200})?)?)?)?)?$/.test(path)) {
      throw Object.assign(Error('CTA_CLASSROOM_PATH_INVALID'), { code: 'CTA_CLASSROOM_PATH_INVALID' });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!grant || Date.now() >= grant.validUntil) grant = await credentials(file, account, verifyFallbackScopes ? 'classroom' : undefined, fetchIdentity);
      onRequest();
      const response = await fetcher('https://classroom.googleapis.com/v1/' + path + '?' + new URLSearchParams(params), {
        method: 'GET', headers: grant.headers, signal: AbortSignal.timeout(15_000),
      }, attempt);
      if (response.ok) return response.json();
      const now = Date.now();
      const retryDelay = (googleRetryAfterAt(response.headers.get('Retry-After'), now) ?? now) - now;
      if (response.status === 401) grant = null;
      if ((![401, 429].includes(response.status) && response.status < 500) || attempt === 2 || retryDelay > 30_000) {
        const code = 'CTA_CLASSROOM_GET_' + response.status;
        throw googleHttpError(code, response);
      }
      await delay(Math.max(500 * 2 ** attempt, retryDelay));
    }
  };
}
