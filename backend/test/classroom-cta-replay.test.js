import {test} from 'node:test';

// Run the matched day with no outbound clients or production data.
test('CTA reacts to a late copy within the latency budget and halves Classroom requests on the matched day',async()=>{
  await import('../scripts/replay-k67-cta-cadence.mjs');
});
