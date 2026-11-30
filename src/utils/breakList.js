import { differenceInMinutes } from 'date-fns';
import { formatHHmm, toTimeMs, parseShiftRange } from './time.js';

/**
 * Flatten every employee's scheduled breaks into a single chronologically
 * ordered list with live status ('done' | 'active' | 'upcoming' | 'planned').
 *
 * Pure function — testable in Node (see test_break_list.mjs).
 */
export const buildChronologicalBreaks = (schedule, employees, now = new Date(), planDate = null, todayKey = null) => {
    if (!Array.isArray(schedule) || !Array.isArray(employees)) return [];

    const empMap = new Map(employees.map(e => [e.id, e]));
    const isPastDay = Boolean(planDate && todayKey && planDate < todayKey);
    const isFutureDay = Boolean(planDate && todayKey && planDate > todayKey);
    const nowMs = now.getTime();

    const items = [];

    for (const entry of schedule) {
        const emp = empMap.get(entry.employeeId);
        if (!emp || !Array.isArray(entry.breaks)) continue;

        for (const brk of entry.breaks) {
            const startMs = toTimeMs(brk.startTime, now);
            const endMs = toTimeMs(brk.endTime, now);
            if (!startMs || !endMs) continue;

            let status;
            if (isPastDay) status = 'done';
            else if (isFutureDay) status = 'planned';
            else if (nowMs >= endMs) status = 'done';
            else if (nowMs >= startMs && nowMs < endMs) status = 'active';
            else status = 'upcoming';

            items.push({
                id: brk.id,
                employeeId: emp.id,
                employeeName: emp.name,
                avatarColor: emp.avatarColor || null,
                type: brk.type || 'paid',
                duration: brk.duration || Math.max(0, Math.round((endMs - startMs) / 60000)),
                startMs,
                endMs,
                startLabel: formatHHmm(brk.startTime),
                endLabel: formatHHmm(brk.endTime),
                status
            });
        }
    }

    items.sort((a, b) =>
        a.startMs - b.startMs
        || a.endMs - b.endMs
        || String(a.employeeName || '').localeCompare(String(b.employeeName || ''))
    );

    return items;
};

/**
 * Compute normalized vertical progress (0..1) along the chronological break list.
 * Each break row i occupies [i/N, (i+1)/N] with its milestone dot at (i + 0.5)/N,
 * so the progress bar smoothly advances from each break toward the next as time passes.
 *
 * Also returns `nextIndex` (first upcoming break, or -1) and `minutesUntilNext`.
 */
export const computeBreakProgress = (items, employees = [], now = new Date(), planDate = null, todayKey = null) => {
    const n = items.length;
    if (n === 0) {
        return { progress: 0, nextIndex: -1, minutesUntilNext: null, completedCount: 0, activeCount: 0 };
    }

    const completedCount = items.filter(i => i.status === 'done').length;
    const activeCount = items.filter(i => i.status === 'active').length;
    const nextIndex = items.findIndex(i => i.status === 'upcoming');
    const minutesUntilNext = nextIndex >= 0
        ? Math.max(0, Math.ceil((items[nextIndex].startMs - now.getTime()) / 60000))
        : null;

    if (planDate && todayKey && planDate < todayKey) {
        return { progress: 1, nextIndex: -1, minutesUntilNext: null, completedCount, activeCount };
    }
    if (planDate && todayKey && planDate > todayKey) {
        return { progress: 0, nextIndex: 0, minutesUntilNext: null, completedCount, activeCount };
    }

    const nowMs = now.getTime();
    const dotPos = (idx) => (idx + 0.5) / n;

    // 1. Before the first break: fill smoothly from earliest shift start (or 60m prior) to dot 0
    if (nowMs < items[0].startMs) {
        let earliestShiftMs = Infinity;
        for (const emp of employees || []) {
            const range = parseShiftRange(emp.startTime, emp.endTime, now);
            if (range && range.start.getTime() < items[0].startMs && range.start.getTime() < earliestShiftMs) {
                earliestShiftMs = range.start.getTime();
            }
        }
        const dayStartMs = Number.isFinite(earliestShiftMs)
            ? earliestShiftMs
            : items[0].startMs - 60 * 60000;
        const span = items[0].startMs - dayStartMs;
        const frac = span > 0 ? Math.max(0, Math.min(1, (nowMs - dayStartMs) / span)) : 0;
        return {
            progress: frac * dotPos(0),
            nextIndex,
            minutesUntilNext,
            completedCount,
            activeCount
        };
    }

    // 2. Find the last break whose startMs <= nowMs (groups simultaneous breaks naturally)
    let lastStartedIdx = 0;
    for (let i = 0; i < n; i++) {
        if (items[i].startMs <= nowMs) lastStartedIdx = i;
        else break;
    }

    // 3. At or after the final break's start
    if (lastStartedIdx === n - 1) {
        const last = items[n - 1];
        if (nowMs >= last.endMs) {
            return { progress: 1, nextIndex, minutesUntilNext, completedCount, activeCount };
        }
        const dur = last.endMs - last.startMs;
        const frac = dur > 0 ? Math.max(0, Math.min(1, (nowMs - last.startMs) / dur)) : 1;
        return {
            progress: dotPos(n - 1) + frac * (1 - dotPos(n - 1)),
            nextIndex,
            minutesUntilNext,
            completedCount,
            activeCount
        };
    }

    // 4. Between lastStartedIdx and lastStartedIdx + 1
    const prev = items[lastStartedIdx];
    const next = items[lastStartedIdx + 1];
    const span = next.startMs - prev.startMs;
    const frac = span > 0 ? Math.max(0, Math.min(1, (nowMs - prev.startMs) / span)) : 1;
    const progress = dotPos(lastStartedIdx) + frac * (dotPos(lastStartedIdx + 1) - dotPos(lastStartedIdx));

    return {
        progress: Math.max(0, Math.min(1, progress)),
        nextIndex,
        minutesUntilNext,
        completedCount,
        activeCount
    };
};

/** Format countdown minutes cleanly (e.g. "12m", "1h 15m", "now"). */
export const formatCountdown = (minutes) => {
    if (minutes === null || minutes === undefined) return '';
    if (minutes <= 0) return 'now';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `in ${m}m`;
    if (m === 0) return `in ${h}h`;
    return `in ${h}h ${m}m`;
};

// Re-export differenceInMinutes if callers need simple minute spans
export { differenceInMinutes };
