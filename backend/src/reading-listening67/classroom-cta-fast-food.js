import { createAutomaticClassroomCtaScan } from './classroom-cta-automatic.js';
import { findFastFoodHomeworkCode } from './classroom-cta-adapters.js';
import { createWritingCopyInspector } from './classroom-cta-writing-homework.js';

export function createFastFoodCtaAdapter({submit, readOnly, writeNotBefore, scopes, excludedCourseIds}) {
  return {
    name:'writing_fast_food', findCode:findFastFoodHomeworkCode, readOnly, writeNotBefore, scopes, excludedCourseIds,
    invalidScope:'CTA_FAST_FOOD_SCOPE_INVALID',
    async registerAssignment({courseId,courseWorkId,sourceVersion,readOnly}) {
      const receipt = await submit({operation:'register_fast_food',courseId,courseWorkId,sourceVersion,readOnly});
      if(!receipt?.assignmentId||readOnly&&(!Number.isSafeInteger(receipt.contentVersion)||receipt.contentVersion<1))
        throw Object.assign(Error('CTA_FAST_FOOD_REGISTRATION_UNVERIFIED'), {code:'CTA_FAST_FOOD_REGISTRATION_UNVERIFIED'});
      return receipt;
    },
    registerCopy: event => submit(event),
    inspectCopy: createWritingCopyInspector(submit),
  };
}

export function createClassroomFastFoodScan({submit,readOnly,writeNotBefore,scopes,excludedCourseIds,...options}) {
  return createAutomaticClassroomCtaScan({...options,
    adapters:[createFastFoodCtaAdapter({submit,readOnly,writeNotBefore,scopes,excludedCourseIds})],
  });
}
