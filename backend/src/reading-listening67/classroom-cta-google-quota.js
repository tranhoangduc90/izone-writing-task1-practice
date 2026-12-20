import { createHash } from 'node:crypto';
import { classroomRequestInfo } from './classroom-cta-cadence.js';
import { googleRetryAfterAt } from './classroom-cta-google.js';

const windowMs = 60_000;
const state = 'reading_listening67.cta_google_quota_state';
const retry = 'reading_listening67.cta_google_quota_retry';
const id = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const tag = value => createHash('sha256').update(value).digest('hex').slice(0, 24);
const millis = value => value === null || value === undefined ? 0 : new Date(value).getTime();

export function ctaGoogleIdentity(credential, verifiedEmail) {
  const clientId = credential.client_id ?? credential.clientId;
  const project = /^([0-9]+)-[A-Za-z0-9_]+\.apps\.googleusercontent\.com$/.exec(clientId ?? '')?.[1];
  if (!project || credential.quota_project_id || typeof verifiedEmail !== 'string' || !verifiedEmail.includes('@')) {
    throw Error('CTA_GOOGLE_QUOTA_IDENTITY_UNVERIFIED');
  }
  return { project, account: tag(verifiedEmail.toLowerCase()) };
}

function dimensions(url, method) {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw Error('CTA_GOOGLE_DESTINATION_INVALID');
  }
  const api = url.hostname === 'docs.googleapis.com' ? 'docs'
    : url.hostname === 'classroom.googleapis.com' ? 'classroom'
    : url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/drive/') ? 'drive'
    : null;
  if (!api) throw Error('CTA_GOOGLE_DESTINATION_INVALID');
  return { api, operation: method === 'GET' ? 'read' : 'write' };
}

export function ctaGoogleScopes({ project, account, api, operation }) {
  const apiScope = [project, api].join(':');
  const projectScope = [apiScope, operation].join(':');
  const accountScope = [projectScope, account].join(':');
  return { apiScope, projectScope, accountScope };
}

function providerLimit(error) {
  const reasons = (Array.isArray(error?.errors) ? error.errors : []).map(item => item?.reason);
  const quota = (Array.isArray(error?.details) ? error.details : []).find(item =>
    item?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo' && item.reason === 'RATE_LIMIT_EXCEEDED');
  const quotaLimit = quota?.metadata?.quota_limit ?? '';
  const byAccount = reasons.includes('userRateLimitExceeded') || /per.?user/i.test(quotaLimit);
  const byOperation = byAccount || /(?:read|write)(?:requests|calls|quota)/i.test(quotaLimit);
  const explicit = byAccount || reasons.some(reason => ['rateLimitExceeded', 'quotaExceeded'].includes(reason))
    || quota !== undefined || error?.status === 'RESOURCE_EXHAUSTED';
  return { explicit, byAccount, byOperation };
}

function waitError(code, retryAt, providerStatus) {
  return Object.assign(Error(code), { code, status: 503, retryAt, scopedGoogleQuota: true,
    ...(providerStatus !== undefined ? { providerStatus } : {}) });
}

// With no limits supplied, only a previously recorded Google cooldown can defer a request.
export function createCtaGoogleFetch({ identity, quota, limits = {}, priority = () => false,
  log = () => {}, fetcher = fetch, clock = Date.now, random = Math.random, fallbackWaitMs = 180_000,
  observeWrite, enforce = true, product, accountLabel, flow = () => 'unclassified', softPercent = 100, context = () => ({}) }) {
  const backoff = new Map();
  return async (address, options = {}, attempt = 0) => {
    const url = new URL(address);
    const method = (options.method ?? 'GET').toUpperCase();
    const { api, operation } = dimensions(url, method);
    const group = { ...identity, api, operation };
    const { apiScope, projectScope, accountScope } = ctaGoogleScopes(group);
    const metadata = { stage: 'google', product: api === 'classroom' ? product ?? url.hostname : url.hostname, method, api, operation,
      ...(accountLabel ? { account: accountLabel } : {}), quotaProject: identity.project, quotaAccount: identity.account, flow: flow() };
    const classroom = api==='classroom';
    if(classroom)Object.assign(metadata,classroomRequestInfo(url),context(),{retry:Number.isSafeInteger(attempt)?attempt:0});
    const bucketLimits = limits[api]?.[operation] ?? {};
    const buckets = [
      { ...bucketLimits.project, key: projectScope },
      { ...(bucketLimits.accounts?.[identity.account] ?? bucketLimits.account), key: accountScope },
    ].filter(item => item.limit !== undefined);
    const guarded = typeof enforce === 'function' ? enforce(api) : enforce;
    const admitted = guarded
      ? await quota.admit({ scopes: [apiScope, projectScope, accountScope], buckets, foreground: priority(metadata),
        ...(classroom && softPercent<100 ? {softPercent} : {}) })
      : {};
    if(admitted.budgetPct!==undefined)metadata.budgetPct=admitted.budgetPct;
    if (admitted.retryAt) {
      log({ ...metadata, quotaOutcome: admitted.outcome, ...(admitted.scope?{quotaScope:admitted.scope}:{}) });
      const jitter=admitted.outcome==='background_limit'?Math.ceil(5000*random()):0;
      throw waitError('CTA_GOOGLE_QUOTA_DEFERRED', admitted.retryAt+jitter);
    }
    const startedAt = clock();
    const elapsed = () => Math.max(0, clock() - startedAt);
    let response;
    try {
      if(api==='docs'&&operation==='write'&&!options.signal?.aborted)observeWrite?.(group,priority(metadata));
      response = await fetcher(address, { ...options, redirect: 'error' });
    } catch (error) {
      log({ ...metadata, quotaOutcome: 'transport_error', elapsedMs: elapsed() });
      throw error;
    }
    const elapsedMs = elapsed();
    let provider = {};
    if ([403, 429].includes(response.status)) {
      provider = providerLimit((await response.clone().json().catch(() => ({})))?.error);
    }
    if (response.status === 429 || provider.explicit) {
      const key = provider.byAccount ? accountScope : provider.byOperation ? projectScope : apiScope;
      const now = clock();
      const retry = googleRetryAfterAt(response.headers.get('Retry-After'), now);
      let until;
      if(classroom && softPercent<100){
        // Parallel replies in one burst share a step. The database retains the
        // longest pause on restart. Never shorten a provider Retry-After.
        const previous=backoff.get(key);
        const step=!previous || now-previous.until>30*windowMs?0:
          now<previous.until?previous.step:Math.min(previous.step+1,5);
        const delay=Math.min(15*windowMs,fallbackWaitMs*2**step);
        until=Math.max(retry||0,now+delay+Math.floor(random()*Math.min(delay/5,30_000)));
        backoff.set(key,{step,until});
      }else until=retry??(now + fallbackWaitMs + Math.floor(random() * 5_000));
      const code = api === 'docs' ? 'DOC_HTTP_429'
        : api === 'classroom' ? 'CTA_CLASSROOM_GET_429' : 'CTA_TEMPLATE_HTTP_429';
      log({ ...metadata, quotaOutcome: 'google_quota', providerStatus: response.status, elapsedMs,
        quotaScope: provider.byAccount ? 'account' : provider.byOperation ? 'operation' : 'api' });
      if (!guarded) return response;
      try {
        await quota.pause(key, until);
      } catch (error) {
        // Retain the whole-slot pause if the database cannot persist the narrower pause.
        throw Object.assign(Error(code, { cause: error }), { code, status: 429,
          retryAfter: new Date(until).toUTCString() });
      }
      throw waitError(code, until, response.status);
    }
    log({ ...metadata, quotaOutcome: 'sent', providerStatus: response.status, elapsedMs });
    return response;
  };
}

export function createCtaGoogleQuotaStore({ pool }) {
  async function cooldown(query, scopes) {
    const { rows } = await query(
      `SELECT max(blocked_until) AS blocked_until FROM ${state}
       WHERE scope_key=ANY($1::text[]) AND blocked_until > clock_timestamp()`, [scopes]);
    const retryAt = millis(rows[0]?.blocked_until);
    return retryAt ? { retryAt, outcome: 'cooling_down' } : {};
  }

  async function admit({ scopes, buckets = [], foreground = false, softPercent=100 }) {
    if(!Number.isInteger(softPercent)||softPercent<1||softPercent>100)throw Error('CTA_GOOGLE_QUOTA_POLICY_INVALID');
    if (!buckets.length) return cooldown(pool.query.bind(pool), scopes);
    if (buckets.some(({ limit, reserved = 0 }) =>
      !Number.isSafeInteger(limit) || limit < 1 || limit > 10_000 ||
      !Number.isSafeInteger(reserved) || reserved < 0 || reserved >= limit)) {
      throw Error('CTA_GOOGLE_QUOTA_POLICY_INVALID');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const keys = [...new Set(scopes)].sort();
      await client.query(
        `INSERT INTO ${state}(scope_key) SELECT key FROM unnest($1::text[]) AS input(key)
         ORDER BY key ON CONFLICT DO NOTHING`, [keys]);
      const { rows } = await client.query(
        `SELECT scope_key, blocked_until, requests_ms, background_ms FROM ${state}
         WHERE scope_key=ANY($1::text[]) ORDER BY scope_key FOR UPDATE`, [keys]);
      const clock = await client.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms");
      const now = Number(clock.rows[0].now_ms);
      const retryAt = Math.max(...rows.map(row => millis(row.blocked_until)));
      if (retryAt > now) {
        await client.query('ROLLBACK');
        return { retryAt, outcome: 'cooling_down' };
      }
      const byKey = new Map(rows.map(row => [row.scope_key, row]));
      const recent = entries => entries.map(Number).filter(value => value > now - windowMs);
      const prepared = buckets.map(({ key, limit, reserved = 0 }) => {
        const row = byKey.get(key);
        const requests = recent(row.requests_ms);
        const background = recent(row.background_ms);
        const limitWait = requests.length < limit ? 0 : requests[requests.length - limit] + windowMs;
        const backgroundLimit = limit - reserved;
        const backgroundWait = foreground || background.length < backgroundLimit
          ? 0 : background[background.length - backgroundLimit] + windowMs;
        // Both foreground and background count towards the soft threshold.
        const softLimit=Math.ceil(limit*softPercent/100);
        const shed=foreground||requests.length<softLimit?0:requests[requests.length-softLimit]+windowMs;
        return {key,requests,background,limit,shed,waitUntil:Math.max(limitWait,backgroundWait,shed)};
      });
      const waitUntil = Math.max(...prepared.map(item => item.waitUntil));
      const peak=Math.max(...prepared.map(item=>item.requests.length*100/item.limit));
      const usage=softPercent<100?{budgetPct:Math.floor(peak)}:{};
      if (waitUntil > now) {
        await client.query('ROLLBACK');
        const limited=prepared.findIndex(item=>item.waitUntil===waitUntil);
        return {retryAt:waitUntil,outcome:softPercent<100&&prepared[limited].shed===waitUntil?'background_limit':'internal_limit',
          ...usage,...(softPercent<100?{scope:limited===0?'project':'account'}:{})};
      }
      for (const { key, requests, background } of prepared) {
        requests.push(now);
        if (!foreground) background.push(now);
        await client.query(`UPDATE ${state} SET requests_ms=$2, background_ms=$3 WHERE scope_key=$1`,
          [key, requests, background]);
      }
      await client.query('COMMIT');
      return usage;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    admit,
    async writingUntil(scope='background') {
      const wait = await cooldown(pool.query.bind(pool), ['internal:writing:'+(scope==='docs_write'?'docs_write':'background')]);
      return wait.retryAt ?? 0;
    },
    async pauseWriting(until,scope='background') {
      await this.pause('internal:writing:'+(scope==='docs_write'?'docs_write':'background'), until);
    },
    async ready() {
      await pool.query(`SELECT scope_key FROM ${state} LIMIT 0`);
      await pool.query(`SELECT course_id FROM ${retry} LIMIT 0`);
    },
    async pause(key, until) {
      await pool.query(`INSERT INTO ${state} AS quota(scope_key,blocked_until) VALUES($1,$2)
        ON CONFLICT(scope_key) DO UPDATE SET blocked_until=greatest(quota.blocked_until,EXCLUDED.blocked_until)`,
      [key, new Date(until)]);
    },
    async postpone(courseId, courseWorkId, until) {
      if (!id(courseId) || (courseWorkId !== null && !id(courseWorkId))) throw Error('CTA_GOOGLE_RETRY_TARGET_INVALID');
      await pool.query(`INSERT INTO ${retry} AS deferred(course_id,coursework_id,next_at) VALUES($1,$2,$3)
        ON CONFLICT(course_id,coursework_id) DO UPDATE SET next_at=greatest(deferred.next_at,EXCLUDED.next_at)`,
      [courseId, courseWorkId ?? '', new Date(until)]);
    },
    async due(courseIds=null) {
      // Never let old/out-of-scope work exhaust the page of eligible retries.
      if(courseIds!==null&&(!Array.isArray(courseIds)||!courseIds.every(id)))throw Error('CTA_GOOGLE_RETRY_TARGET_INVALID');
      const { rows } = await pool.query(`SELECT course_id,coursework_id FROM ${retry}
        WHERE next_at<=clock_timestamp() AND ($1::text[] IS NULL OR course_id=ANY($1::text[]))
        ORDER BY next_at,course_id,coursework_id LIMIT 128`,[courseIds]);
      return rows.map(row => ({ courseId: row.course_id, courseWorkId: row.coursework_id || null }));
    },
    async settle(courseId, courseWorkId) {
      await pool.query(`DELETE FROM ${retry} WHERE course_id=$1 AND coursework_id=$2 AND next_at<=clock_timestamp()`,
        [courseId, courseWorkId ?? '']);
    },
  };
}
