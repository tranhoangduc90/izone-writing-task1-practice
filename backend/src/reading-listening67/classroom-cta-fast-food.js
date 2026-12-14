import { createAutomaticClassroomCtaScan } from './classroom-cta-automatic.js';
import { legacyFastFoodPolicy } from './classroom-cta-writing-homework.js';

export const createFastFoodCtaAdapter=legacyFastFoodPolicy;

export function createClassroomFastFoodScan({submit,readOnly,writeNotBefore,scopes,excludedCourseIds,...options}) {
  return createAutomaticClassroomCtaScan({...options,
    adapters:[createFastFoodCtaAdapter({submit,readOnly,writeNotBefore,scopes,excludedCourseIds})],
  });
}
