// Fixtures for pagination, locking, scheduling and existing adapter contracts
// supply their own synthetic catalog. Production and cohort integration tests
// use the real reader and require an explicit, fresh set of approved pairs.
import {createAutomaticClassroomCtaScan as createScan} from '../src/reading-listening67/classroom-cta-automatic.js';
import {createClassroomFastFoodScan as createLegacyScan} from '../src/reading-listening67/classroom-cta-fast-food.js';
export {createFastFoodCtaAdapter} from '../src/reading-listening67/classroom-cta-fast-food.js';

export const readFixtureScope=async()=>({
  unavailable:[],classify:()=>'approved',allows:()=>true,async revalidate(){},
});
export const createAutomaticClassroomCtaScan=options=>createScan({readScope:readFixtureScope,...options});
export const createClassroomFastFoodScan=options=>createLegacyScan({readScope:readFixtureScope,...options});
