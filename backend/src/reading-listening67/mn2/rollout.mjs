// Bật theo lớp trong cấu hình bài. Tắt bằng courses: [], không xóa khối này:
// học viên đã bắt đầu bản mới vẫn cần nó để làm tiếp.
import {code,legacyVersion} from './lesson.mjs';
import {checkTable} from './checks.mjs';
import {isClassroomHomeworkScope} from '../web-classroom-homework-source.js';
export function rollout({config,content}){
 const plan=config.matchingNames;
 if(!plan)return null;
 const allowed=new Set(config.allowedClassIds.map(String));
 if(content.code!==code||content.version!==legacyVersion||!config.homework?.enabled)throw Error('MN2_CONFIG');
 if(!Array.isArray(plan.courses)||plan.courses.some(v=>typeof v!=='string'||!allowed.has(v)&&!isClassroomHomeworkScope(v)))throw Error('MN2_COURSES');
 if(!['review','gateway'].includes(plan.mode))throw Error('MN2_AI_NOT_READY');
 return {courses:[...new Set(plan.courses)],gateway:null,maxParallel:plan.maxParallel??8};
}
export async function assertReady(db){await db.query(`SELECT id,attempt_id,carry,deadline_at FROM ${checkTable} LIMIT 0`)}
