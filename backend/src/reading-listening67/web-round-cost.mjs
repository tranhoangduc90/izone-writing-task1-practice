// Input is one job's persisted rounds and the matching gateway ledger.
// A gateway request may cover several targets and include several provider attempts.
export function summarizeRounds(rounds, requests) {
  const byOperation = new Map();
  for (const request of requests) {
    const key = request.operation_id;
    if (!key || byOperation.has(key)) throw Error('AMBIGUOUS_GATEWAY_OPERATION');
    byOperation.set(key, request);
  }
  const seen = new Map(), operations = new Set(), groups = [];
  const total = {requests:0, additional:0, unknown:0, unmatched:0, replays:0,
    input:0, output:0, missingUsage:0, estimatedCost:0, unpriced:0, groups};
  for (const round of rounds) {
    const {call_id, phase, status, metadata} = round;
    if (!call_id) throw Error('MISSING_CALL_ID');
    const meta = round.response?.gatewayMeta;
    const op = meta?.operation_id;
    const signature = JSON.stringify([phase, status, op, meta?.attempt_id]);
    if (seen.has(call_id)) {
      if (seen.get(call_id) !== signature) throw Error('CONFLICTING_CALL');
      continue;
    }
    seen.set(call_id, signature);
    if (status === 'unknown' || status === 'calling') { total.unknown++; continue; }
    const ledger = byOperation.get(op);
    if (!ledger || !meta.attempt_id || !ledger.attempts?.some(a => a.attempt_id === meta.attempt_id)) {
      total.unmatched++; continue;
    }
    if (operations.has(op)) { total.replays++; continue; }
    operations.add(op);
    total.requests++;
    if (phase !== 'initial' || round.round_no > 1) total.additional++;
    const valid = x => Number.isSafeInteger(x) && x >= 0;
    const input = valid(ledger.input_tokens) ? ledger.input_tokens : null;
    const output = valid(ledger.output_tokens) ? ledger.output_tokens : null;
    if (input === null || output === null) total.missingUsage++;
    total.input += input ?? 0;
    total.output += output ?? 0;
    const raw = ledger.estimated_cost;
    const cost = (typeof raw === 'number' || (typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw)))
      && Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Number(raw) : null;
    if (cost === null) total.unpriced++;
    else total.estimatedCost += cost;
    groups.push({phase, input, output, cost, attempts:ledger.attempts.length,
      targets:metadata?.targets ?? null, purpose:metadata?.purpose ?? phase});
  }
  return total;
}
