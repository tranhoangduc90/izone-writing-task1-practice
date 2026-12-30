// The direct gateway returns the requested model and the actual route separately.
// It does not attest a Gemini thinking level. Do not fabricate one.
const sol = 'gpt-6.2-sol';
const direct = 'openai';
const mismatch = 'GRADER_PROVIDER_CHANGED';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const validId = value => typeof value === 'string' && uuid.test(value);

export function approvedProvider(response, requested, legacyValid) {
  const m = response?.gatewayMeta;
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  if ((m.provider === 'google' || !('provider' in m)) && !('requested_gemini_model' in m)) {
    return legacyValid && m.fallback_used !== true && m.dispatcher_worker !== direct;
  }
  if (!Array.isArray(m.attempts) || m.attempts.length !== 1) return false;
  const [attempt] = m.attempts;
  return requested === 'gemini-3.6-flash' && m.requested_gemini_model === requested &&
    m.provider === direct && m.dispatcher_worker === direct && m.fallback_used === false &&
    !('fallback_provider' in m || 'fallback_model' in m || 'model_id' in m || 'worker' in m || 'thinking_level' in m) &&
    m.model === sol && response.modelVersion === sol && m.output_kind === 'plain' &&
    validId(m.operation_id) && validId(m.attempt_id) && m.operation_id !== m.attempt_id &&
    typeof m.operation_key === 'string' && m.operation_key.startsWith('gateway:') &&
    validId(m.operation_key.slice(8)) && attempt?.status === 'success' &&
    attempt.provider === direct && attempt.model === sol && attempt.attempt_id === m.attempt_id;
}

export function providerMismatch(error) {
  return error?.code === mismatch || error?.message === mismatch;
}

// Only a response rejected before parsing can be replayed. A partial audit stays locked.
export function replayProviderFailure(state) {
  return state?.phase === 'repair' && providerMismatch(state.lastRepairError) &&
    !state.aiValue && !state.value && !state.targetRetries &&
    !Object.keys(state.approved || {}).length && state.issues?.length === 1 &&
    state.issues[0].targetId === null;
}
