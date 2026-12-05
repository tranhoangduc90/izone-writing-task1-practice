import { createHash } from 'node:crypto';
import { classroomSourceKey, createClassroomCtaDiscovery, createClassroomCtaInventory } from './classroom-cta-discovery.js';
import { findFastFoodHomeworkCode } from './classroom-cta-adapters.js';

const fastFood = 'hw-writing-67-fast-food';
const id = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const errorCode = error => /^[A-Z0-9_]{1,100}$/.test(error?.code || '') ? error.code : 'CTA_FAST_FOOD_UNKNOWN';
const throttled = code => /(?:RATE_LIMITED|_429)$/.test(code);

export function createClassroomFastFoodScan({ get, fallbackGet, docs, submit, readOnly = true, scopes = [], excludedCourseIds = [],
  maxCourses = 12, maxAssignments = 12, maxCopies = 4, log = () => {}, clock = Date.now }) {
  if ((fallbackGet !== undefined && typeof fallbackGet !== 'function') ||
    ![maxCourses, maxAssignments, maxCopies].every(limit => Number.isSafeInteger(limit) && limit > 0) ||
    typeof readOnly !== 'boolean' || !Array.isArray(scopes) || !Array.isArray(excludedCourseIds) ||
    !excludedCourseIds.every(id) || new Set(excludedCourseIds).size !== excludedCourseIds.length ||
    !scopes.every(scope => id(scope?.courseId) && id(scope.courseWorkId) && !excludedCourseIds.includes(scope.courseId))) {
    throw Error('CTA_FAST_FOOD_SCOPE_INVALID');
  }
  const readers = [get, fallbackGet].filter(Boolean).map((accountGet, accountIndex) => ({
    accountIndex,
    inventory: createClassroomCtaInventory({ get: accountGet }),
    discover: createClassroomCtaDiscovery({ get: accountGet }),
  }));
  const excluded = new Set(excludedCourseIds), wanted = new Map();
  for (const scope of scopes) {
    if (!wanted.has(scope.courseId)) wanted.set(scope.courseId, new Set());
    wanted.get(scope.courseId).add(scope.courseWorkId);
  }
  const offset = new Map(), templates = new Map(), copyOffsets = new Map();
  let lastCourseId;
  let knownCourses;
  const newCourses = new Set();
  const emit = (stage, runId, details) => log({ stage, runId, product: 'writing_fast_food', ...details });

  async function hasFastFoodTemplate(ids) {
    let matches = 0;
    for (const id of ids) {
      let memo = templates.get(id);
      if (!memo || memo.until <= clock()) {
        const doc = await docs.read(id);
        if (doc?.documentId !== id || !doc.revisionId) throw Object.assign(Error('CTA_DOC_IDENTITY_MISMATCH'), { code: 'CTA_DOC_IDENTITY_MISMATCH' });
        memo = { code: findFastFoodHomeworkCode(doc), until: clock() + 15 * 60_000 };
        if (templates.size >= 512) templates.delete(templates.keys().next().value);
        templates.set(id, memo);
      }
      if (memo.code === fastFood) matches++;
    }
    if (matches > 1) throw Object.assign(Error('CTA_TEMPLATE_AMBIGUOUS'), { code: 'CTA_TEMPLATE_AMBIGUOUS' });
    return matches === 1;
  }

  return async ({ runId }) => {
    const started = clock();
    const result = { status: 'done', courses: 0, assignments: 0, created: 0, verified: 0, pending: 0, deferred: 0, readOnly };
    const managed = new Map();
    for (const reader of readers) {
      try {
        const observed = [];
        for await (const course of reader.inventory.managedCourses()) {
          if (!excluded.has(course.courseId) && (!wanted.size || wanted.has(course.courseId))) observed.push(course);
        }
        // Commit an account's inventory only after completing all of its pages.
        for (const course of observed) {
          const entry = managed.get(course.courseId);
          if (entry) entry.readers.push(reader);
          else managed.set(course.courseId, { ...course, readers: [reader] });
        }
      } catch (error) {
        const errorId = errorCode(error);
        result.status = 'partial';
        emit('automatic_classroom_inventory', runId, { accountIndex: reader.accountIndex, errorCode: errorId });
        if (throttled(errorId)) break;
      }
    }
    if (result.status === 'done') {
      if (knownCourses) {
        for (const courseId of managed.keys()) {
          if (!knownCourses.has(courseId)) newCourses.add(courseId);
        }
        for (const courseId of newCourses) {
          if (!managed.has(courseId)) newCourses.delete(courseId);
        }
      }
      knownCourses = new Set(managed.keys());
    }
    const courses = [...managed.values()].sort((a, b) => a.courseId.localeCompare(b.courseId));
    const anchor = courses.findIndex(course => course.courseId === lastCourseId) + 1;
    const rotation = courses.slice(anchor).concat(courses.slice(0, anchor));
    // Reserve part of the scan for ordinary rotation when many courses open at once.
    const priority = [...newCourses].flatMap(courseId => managed.has(courseId) ? [managed.get(courseId)] : [])
      .slice(0, Math.floor(maxCourses / 2));
    const selectedCourses = [...new Set([...priority, ...rotation])].slice(0, maxCourses);
    scan: for (const course of selectedCourses) {
      if (!newCourses.delete(course.courseId) || !priority.includes(course)) lastCourseId = course.courseId;
      result.courses++;
      let discover, work;
      for (const [index, reader] of course.readers.entries()) {
        try {
          const all = [];
          for await (const item of reader.inventory.copyAssignments(course.courseId)) {
            if (!wanted.size || wanted.get(course.courseId)?.has(item.courseworkId)) all.push(item);
          }
          const cursor = (offset.get(course.courseId) ?? 0) % Math.max(1, all.length);
          work = all.slice(cursor).concat(all.slice(0, cursor)).slice(0, maxAssignments);
          offset.set(course.courseId, cursor + work.length);
          discover = reader.discover;
          break;
        } catch (error) {
          const errorId = errorCode(error);
          emit('automatic_classroom_course', runId, {
            courseId: course.courseId, accountIndex: reader.accountIndex, errorCode: errorId,
          });
          if (['CTA_CLASSROOM_GET_403', 'CTA_CLASSROOM_GET_404'].includes(errorId) && index + 1 < course.readers.length) continue;
          result.status = 'partial';
          if (throttled(errorId)) break scan;
          break;
        }
      }
      if (!work) continue;
      for (const item of work) {
        const { courseId, courseworkId, sourceVersion, templateIds } = item;
        const scope = { courseId, courseWorkId: courseworkId };
        try {
          if (!await hasFastFoodTemplate(templateIds)) continue;
          result.assignments++;
          const receipt = await submit({ operation: 'register_fast_food', ...scope, sourceVersion, readOnly });
          if (receipt?.ok !== true || !['registered', 'eligible'].includes(receipt.status)
            || typeof receipt.className !== 'string' || !receipt.className || !receipt.assignmentId) {
            throw Object.assign(Error('CTA_FAST_FOOD_REGISTRATION_UNVERIFIED'), { code: 'CTA_FAST_FOOD_REGISTRATION_UNVERIFIED' });
          }
          if (receipt.created) result.created++;
          const native = await discover({ ...scope, shared: true, classroomName: course.classroomName, classCode: receipt.className });
          const copies = native.sources.filter(source => !templateIds.includes(source.documentId))
            .sort((left, right) => classroomSourceKey(left).localeCompare(classroomSourceKey(right)));
          const key = JSON.stringify([courseId, courseworkId]);
          const cursor = (copyOffsets.get(key) ?? 0) % Math.max(1, copies.length);
          const batch = readOnly ? [] : copies.slice(cursor).concat(copies.slice(0, cursor)).slice(0, maxCopies);
          if (!readOnly) result.deferred += copies.length - batch.length;
          for (const [index, source] of batch.entries()) {
            const { documentId, classroom } = source;
            const sourceTag = createHash('sha256').update(classroomSourceKey(source)).digest('hex').slice(0, 24);
            // Advance per copy so a limited or conflicted document cannot starve the rest of the class.
            copyOffsets.delete(key);
            if (copyOffsets.size >= 2048) copyOffsets.delete(copyOffsets.keys().next().value);
            copyOffsets.set(key, cursor + index + 1);
            try {
              const proof = await submit({ doc_id: documentId, classroom_course_id: courseId, coursework_id: courseworkId,
                submission_id: classroom.submissionId, student_id: classroom.studentId, class_name: classroom.classCode });
              if (proof?.documentId !== documentId || !['pending', 'verified'].includes(proof.status)) {
                throw Object.assign(Error('CTA_FAST_FOOD_DOC_RECEIPT_UNVERIFIED'), { code: 'CTA_FAST_FOOD_DOC_RECEIPT_UNVERIFIED' });
              }
              result[proof.status]++;
              emit('automatic_classroom_copy', runId, { ...scope, sourceTag, status: proof.status });
            } catch (error) {
              const errorId = errorCode(error);
              if (errorId === 'CTA_PENDING') result.pending++;
              else {
                result.status = 'partial';
                emit('automatic_classroom_copy', runId, { ...scope, sourceTag, errorCode: errorId });
                if (throttled(errorId)) break scan;
              }
            }
          }
          emit('automatic_classroom_assignment', runId, { ...scope, status: receipt.status, created: receipt.created,
            copyCount: copies.length, attemptedCopies: batch.length, readOnly });
        } catch (error) {
          const errorId = errorCode(error);
          result.status = 'partial';
          emit('automatic_classroom_assignment', runId, { ...scope, errorCode: errorId, readOnly });
          if (throttled(errorId)) break scan;
        }
      }
    }
    emit('automatic_classroom_scan', runId, { ...result, elapsedMs: clock() - started });
    return result;
  };
}
