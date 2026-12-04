import { addMinutes, differenceInMinutes, parse } from 'date-fns';
import { toTimeMs } from './time.js';

const toDate = (v) => (v instanceof Date ? v : parse(v, 'HH:mm', new Date()));

/**
 * Given a break being dragged to [snappedStart, snappedEnd], find an adjacent
 * (edge-touching, non-overlapping) break in `empBreaks` to merge with.
 *
 * Returns `{ target, side, mergedStart, mergedEnd }` where `side` is the side
 * of the target on which the dragged break sits ('left' or 'right'), or `null`.
 */
export const findAdjacentMergeTarget = (empBreaks, draggedBreakId, snappedStart, duration, dragDeltaX = 0) => {
  if (!Array.isArray(empBreaks) || !snappedStart || isNaN(snappedStart.getTime())) {
    return null;
  }

  const snappedEnd = addMinutes(snappedStart, duration);
  const candidates = [];

  for (const other of empBreaks) {
    if (!other || other.id === draggedBreakId) continue;
    const otherStart = toDate(other.startTime);
    const otherEnd = toDate(other.endTime);
    if (isNaN(otherStart.getTime()) || isNaN(otherEnd.getTime())) continue;

    // Dragged break sits immediately to the right of `other` (otherEnd === snappedStart)
    if (differenceInMinutes(snappedStart, otherEnd) === 0) {
      candidates.push({
        target: other,
        side: 'right',
        mergedStart: otherStart,
        mergedEnd: snappedEnd
      });
    } else if (differenceInMinutes(otherStart, snappedEnd) === 0) {
      // Dragged break sits immediately to the left of `other` (snappedEnd === otherStart)
      candidates.push({
        target: other,
        side: 'left',
        mergedStart: snappedStart,
        mergedEnd: otherEnd
      });
    }
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // If sandwiched between two breaks, prefer the neighbor in the direction of drag
  if (dragDeltaX < 0) {
    return candidates.find(c => c.side === 'right') || candidates[0];
  }
  return candidates.find(c => c.side === 'left') || candidates[0];
};

/**
 * Shift a break (and any nested subBreaks) to a new start time.
 */
export const shiftBreakTo = (brk, newStartTime) => {
  const oldStart = toDate(brk.startTime);
  const deltaMins = differenceInMinutes(newStartTime, oldStart);
  const shifted = {
    ...brk,
    startTime: newStartTime,
    endTime: addMinutes(newStartTime, brk.duration)
  };
  if (Array.isArray(brk.subBreaks) && brk.subBreaks.length > 0 && deltaMins !== 0) {
    shifted.subBreaks = brk.subBreaks.map(sub => ({
      ...sub,
      startTime: addMinutes(toDate(sub.startTime), deltaMins),
      endTime: addMinutes(toDate(sub.endTime), deltaMins)
    }));
  }
  return shifted;
};

/**
 * Combine two breaks into a single merged break, preserving subBreaks in time order.
 */
export const combineBreaks = (break1, break2, id = `merged-${Date.now()}`) => {
  const parts = [
    ...(break1.subBreaks || [break1]),
    ...(break2.subBreaks || [break2])
  ].sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));

  const startDate = toDate(parts[0].startTime);
  const totalDuration = parts.reduce((acc, b) => acc + b.duration, 0);
  const endDate = addMinutes(startDate, totalDuration);

  return {
    id,
    type: 'merged',
    startTime: startDate,
    endTime: endDate,
    duration: totalDuration,
    subBreaks: parts
  };
};
