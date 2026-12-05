import {createClassroomMappingAuthority} from './classroom-mapping-authority.js';

export function createPracticeMappingAuthority({pool}) {
  const authority = createClassroomMappingAuthority({pool,errorCode:'CTA_PRACTICE_MAPPING_UNAVAILABLE'});
  return async input => typeof input.email==='string' && input.email
    ? authority.learner(input) : {state:'review'};
}
