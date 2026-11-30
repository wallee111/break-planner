import { addMinutes, differenceInMinutes, parse, format, isWithinInterval, roundToNearestMinutes } from 'date-fns';
import { roundToNearest15, parseShiftRange } from './time.js';

// ============================================================================
// Shared helpers (segments, rules, coverage matching)
// ============================================================================

/**
 * Normalize a coverage rule (supports both modern `roles[]` + `operator` and
 * legacy single `role`) and test whether an employee's active roles satisfy it.
 */
export const matchesCoverageRule = (empRoles, rule) => {
    const targetRoles = Array.isArray(rule.roles) && rule.roles.length > 0
        ? rule.roles
        : (rule.role ? [rule.role] : ['Any']);
    if (targetRoles.includes('Any')) return true;

    const roles = empRoles || [];
    const operator = rule.operator || 'OR';
    return operator === 'AND'
        ? targetRoles.every(r => roles.includes(r))
        : targetRoles.some(r => roles.includes(r));
};

/**
 * Return an employee's parsed working segments on `refDate`:
 *   [{ start: Date, end: Date, roles: string[], note?: string }]
 *
 * When an employee has multi-segment shifts (e.g. synced from When I Work's
 * global store feed), each segment keeps its exact time window and role.
 * Otherwise falls back to the single [startTime, endTime] shift with emp.roles.
 */
export const getEmployeeSegments = (emp, refDate = new Date()) => {
    if (Array.isArray(emp?.segments) && emp.segments.length > 0) {
        const parsed = [];
        let prevStart = null;
        for (const seg of emp.segments) {
            const range = parseShiftRange(seg.startTime, seg.endTime, refDate);
            if (!range) continue;
            let { start, end } = range;
            if (prevStart && start < prevStart) {
                start = addMinutes(start, 24 * 60);
                end = addMinutes(end, 24 * 60);
            }
            prevStart = start;
            const segRoles = seg.role ? [seg.role] : (emp.roles || []);
            parsed.push({ start, end, roles: segRoles, note: seg.note || '' });
        }
        if (parsed.length > 0) return parsed;
    }

    const range = parseShiftRange(emp?.startTime, emp?.endTime, refDate);
    if (!range) return [];
    return [{ start: range.start, end: range.end, roles: emp.roles || [], note: '' }];
};

/**
 * Merge adjacent/overlapping segments into contiguous working spans:
 *   [{ start: Date, end: Date }]
 * Off-duty gaps between split shifts remain separate spans so breaks are
 * never placed during unpaid gaps.
 */
export const getContiguousSpans = (segments) => {
    if (!segments || segments.length === 0) return [];
    const sorted = [...segments].sort((a, b) => a.start - b.start);
    const spans = [{ start: sorted[0].start, end: sorted[0].end }];
    for (let i = 1; i < sorted.length; i++) {
        const prev = spans[spans.length - 1];
        if (sorted[i].start <= prev.end) {
            if (sorted[i].end > prev.end) prev.end = sorted[i].end;
        } else {
            spans.push({ start: sorted[i].start, end: sorted[i].end });
        }
    }
    return spans;
};

/** Total worked minutes across all contiguous spans (excludes off-duty gaps). */
export const getTotalWorkedMinutes = (emp, refDate = new Date()) => {
    const spans = getContiguousSpans(getEmployeeSegments(emp, refDate));
    return spans.reduce((sum, sp) => sum + differenceInMinutes(sp.end, sp.start), 0);
};

// Helper to find applicable break rule with tolerance for float precision / tiny gaps
const findRule = (rules, durationHours) => {
    if (!Array.isArray(rules) || rules.length === 0) return null;
    let rule = rules.find(r => durationHours >= r.minHours && durationHours < r.maxHours);
    if (rule) return rule;
    rule = rules.find(r => durationHours >= (r.minHours - 0.1) && durationHours < (r.maxHours + 0.1));
    return rule || null;
};

// Generate all 15-minute slot start Dates in [start, end)
const generateSlots = (start, end) => {
    const slots = [];
    let current = start;
    while (current < end) {
        slots.push(current);
        current = addMinutes(current, 15);
    }
    return slots;
};

const getTimeKey = (date) => format(date, 'yyyy-MM-dd HH:mm');

/**
 * Simple single-employee break calculator used when manually creating or
 * resizing a single shift on the timeline.
 */
export const calculateBreaks = (startTimeStr, endTimeStr, rules) => {
    const range = parseShiftRange(startTimeStr, endTimeStr);
    if (!range) return [];

    const { start, end } = range;
    const totalMinutes = differenceInMinutes(end, start);
    const durationHours = totalMinutes / 60;

    const rule = findRule(rules, durationHours);
    if (!rule) return [];

    const paidCount = rule.paidBreaks || 0;
    const unpaidCount = rule.unpaidBreaks || 0;
    const count = paidCount + unpaidCount;
    if (count === 0) return [];

    const segment = totalMinutes / (count + 1);
    const breaks = [];
    let breakIndex = 0;

    const paidDur = rule.paidDuration || 15;
    for (let i = 0; i < paidCount; i++) {
        breakIndex++;
        const breakStart = roundToNearest15(addMinutes(start, Math.round(segment * breakIndex)));
        if (isNaN(breakStart.getTime())) continue;
        breaks.push({
            id: crypto.randomUUID(),
            startTime: breakStart,
            endTime: addMinutes(breakStart, paidDur),
            duration: paidDur,
            type: 'paid'
        });
    }

    const unpaidDur = rule.unpaidDuration || 30;
    for (let i = 0; i < unpaidCount; i++) {
        breakIndex++;
        const breakStart = roundToNearest15(addMinutes(start, Math.round(segment * breakIndex)));
        if (isNaN(breakStart.getTime())) continue;
        breaks.push({
            id: crypto.randomUUID(),
            startTime: breakStart,
            endTime: addMinutes(breakStart, unpaidDur),
            duration: unpaidDur,
            type: 'meal'
        });
    }

    breaks.sort((a, b) => a.startTime - b.startTime);
    return breaks;
};

// ============================================================================
// Smart Coverage-Aware Scheduling
// ============================================================================

/**
 * Tracks who is actively working in each 15-minute slot and which role(s)
 * they hold during that exact slot. Supports multi-segment shifts, `Any`,
 * `OR`, and `AND` coverage rules with full parity against validateSchedule.
 */
class CoverageMap {
    constructor() {
        // timeKey -> Map<empId, string[]>
        this.slots = new Map();
    }

    addSegment(empId, start, end, roles = []) {
        for (const slot of generateSlots(start, end)) {
            const key = getTimeKey(slot);
            let active = this.slots.get(key);
            if (!active) {
                active = new Map();
                this.slots.set(key, active);
            }
            const existing = active.get(empId);
            active.set(empId, existing ? Array.from(new Set([...existing, ...roles])) : [...roles]);
        }
    }

    bookBreak(empId, start, end) {
        for (const slot of generateSlots(start, end)) {
            const active = this.slots.get(getTimeKey(slot));
            if (active) active.delete(empId);
        }
    }

    /**
     * Evaluate the coverage impact of `empId` taking a break over [start, end).
     * Returns { valid, ruleViolationScore, surplusScore }.
     */
    scoreBreak(empId, start, end, minStaffRules) {
        const slots = generateSlots(start, end);
        if (slots.length === 0) return { valid: false, ruleViolationScore: -Infinity, surplusScore: 0 };

        let ruleViolationScore = 0;
        let surplusScore = 0;

        for (const slot of slots) {
            const active = this.slots.get(getTimeKey(slot));
            if (!active || !active.has(empId)) {
                return { valid: false, ruleViolationScore: -Infinity, surplusScore: 0 };
            }
            const myRoles = active.get(empId);

            if (minStaffRules.length === 0) {
                surplusScore += active.size - 1;
                continue;
            }

            for (const rule of minStaffRules) {
                if (!matchesCoverageRule(myRoles, rule)) continue;

                let othersMatching = 0;
                for (const [otherId, otherRoles] of active.entries()) {
                    if (otherId !== empId && matchesCoverageRule(otherRoles, rule)) {
                        othersMatching++;
                    }
                }

                if (othersMatching < rule.count) {
                    ruleViolationScore -= 1000 + (rule.count - othersMatching) * 100;
                } else {
                    surplusScore += (othersMatching - rule.count);
                }
            }
        }

        // Normalize surplus per slot so longer/shorter checks stay comparable
        return {
            valid: true,
            ruleViolationScore,
            surplusScore: surplusScore / slots.length
        };
    }
}

/** Map a worked-minute offset (0..totalWorkedMinutes) to a clock Date in spans. */
const workedOffsetToDate = (spans, offsetMinutes) => {
    let remaining = offsetMinutes;
    for (const sp of spans) {
        const len = differenceInMinutes(sp.end, sp.start);
        if (remaining <= len) return addMinutes(sp.start, remaining);
        remaining -= len;
    }
    return spans[spans.length - 1].end;
};

/**
 * Find the best 15-minute start time for a break within candidate windows,
 * avoiding gaps/overlaps with existing breaks and maximizing coverage score.
 */
const findBestBreakStart = ({
    empId,
    spans,
    targetAnchor,
    zoneRadius,
    durationMinutes,
    coverageMap,
    existingBreaks,
    minGap,
    minStaffRules
}) => {
    const evaluateCandidates = (useZoneWindow, enforceMinGap) => {
        let bestStart = null;
        let bestScore = -Infinity;
        let bestDist = Infinity;

        for (const sp of spans) {
            const spanMins = differenceInMinutes(sp.end, sp.start);
            if (spanMins < durationMinutes) continue;

            // Keep 30m padding from span edges when the span is long enough
            const pad = spanMins >= durationMinutes + 60 ? 30 : 0;
            let winStart = addMinutes(sp.start, pad);
            let winEnd = addMinutes(sp.end, -pad);

            if (useZoneWindow) {
                const zStart = addMinutes(targetAnchor, -zoneRadius);
                const zEnd = addMinutes(targetAnchor, zoneRadius);
                if (zStart > winStart) winStart = zStart;
                if (zEnd < winEnd) winEnd = zEnd;
                if (differenceInMinutes(winEnd, winStart) < durationMinutes) continue;
            }

            let current = roundToNearestMinutes(winStart, { nearestTo: 15 });
            if (current < winStart) current = addMinutes(current, 15);
            const lastPossibleStart = addMinutes(winEnd, -durationMinutes);

            while (current <= lastPossibleStart) {
                const breakEnd = addMinutes(current, durationMinutes);

                const conflictsExisting = existingBreaks.some(b => {
                    if (current >= b.endTime) return enforceMinGap && differenceInMinutes(current, b.endTime) < minGap;
                    if (breakEnd <= b.startTime) return enforceMinGap && differenceInMinutes(b.startTime, breakEnd) < minGap;
                    return true; // Direct overlap is always disallowed
                });

                if (!conflictsExisting) {
                    const { valid, ruleViolationScore, surplusScore } = coverageMap.scoreBreak(
                        empId,
                        current,
                        breakEnd,
                        minStaffRules
                    );
                    if (valid) {
                        const totalScore = ruleViolationScore + surplusScore;
                        const dist = Math.abs(differenceInMinutes(current, targetAnchor));
                        if (totalScore > bestScore || (totalScore === bestScore && dist < bestDist)) {
                            bestScore = totalScore;
                            bestDist = dist;
                            bestStart = current;
                        }
                    }
                }

                current = addMinutes(current, 15);
            }
        }

        return bestStart;
    };

    // 1. Ideal: inside anchor's zone window with full minGap
    // 2. Fallback: anywhere in valid working spans with full minGap
    // 3. Final fallback: anywhere in valid working spans without overlap
    return (
        evaluateCandidates(true, true)
        || evaluateCandidates(false, true)
        || evaluateCandidates(false, false)
        || roundToNearest15(spans[0].start)
    );
};

export const generateSchedule = (employees, rules, coverageRules = []) => {
    const refDate = new Date();
    const coverageMap = new CoverageMap();
    const minStaffRules = (coverageRules || []).filter(r => r.type === 'min_staff');

    // Pre-parse segments & spans once per employee
    const enriched = (employees || []).map(emp => {
        const segments = getEmployeeSegments(emp, refDate);
        const spans = getContiguousSpans(segments);
        const totalWorkedMinutes = spans.reduce((sum, sp) => sum + differenceInMinutes(sp.end, sp.start), 0);
        const earliestStart = spans.length > 0 ? spans[0].start.getTime() : Infinity;
        return { emp, segments, spans, totalWorkedMinutes, earliestStart };
    });

    // Store-agnostic ordering: earliest start time first, then longer shifts first
    enriched.sort((a, b) => {
        if (a.earliestStart !== b.earliestStart) return a.earliestStart - b.earliestStart;
        if (b.totalWorkedMinutes !== a.totalWorkedMinutes) return b.totalWorkedMinutes - a.totalWorkedMinutes;
        return String(a.emp.name || '').localeCompare(String(b.emp.name || ''));
    });

    // Populate initial coverage across every employee's actual working segments
    for (const { emp, segments } of enriched) {
        for (const seg of segments) {
            coverageMap.addSegment(emp.id, seg.start, seg.end, seg.roles);
        }
    }

    return enriched.map(({ emp, spans, totalWorkedMinutes }) => {
        if (spans.length === 0 || totalWorkedMinutes <= 0) {
            return { employeeId: emp.id, employeeName: emp.name, breaks: [] };
        }

        const shiftDurationHours = totalWorkedMinutes / 60;
        const rule = findRule(rules, shiftDurationHours);
        if (!rule) {
            return { employeeId: emp.id, employeeName: emp.name, breaks: [] };
        }

        const breaksToSchedule = [];
        for (let i = 0; i < (rule.unpaidBreaks || 0); i++) {
            breaksToSchedule.push({ type: 'meal', duration: rule.unpaidDuration || 30 });
        }
        for (let i = 0; i < (rule.paidBreaks || 0); i++) {
            breaksToSchedule.push({ type: 'paid', duration: rule.paidDuration || 15 });
        }

        if (breaksToSchedule.length === 0) {
            return { employeeId: emp.id, employeeName: emp.name, breaks: [] };
        }

        // Compute evenly spaced anchors across total worked minutes
        const totalBreaks = breaksToSchedule.length;
        const shiftMidPoint = workedOffsetToDate(spans, totalWorkedMinutes / 2);
        const anchors = [];
        for (let i = 1; i <= totalBreaks; i++) {
            anchors.push(workedOffsetToDate(spans, totalWorkedMinutes * (i / (totalBreaks + 1))));
        }

        // Schedule largest breaks (meals) first
        breaksToSchedule.sort((a, b) => b.duration - a.duration);

        const myBreaks = [];
        const zoneRadius = totalWorkedMinutes * 0.15;
        const MIN_GAP_MINUTES = 60;

        for (const brk of breaksToSchedule) {
            let bestAnchorIdx = -1;
            if (brk.type === 'meal') {
                let minD = Infinity;
                anchors.forEach((anc, idx) => {
                    if (anc === null) return;
                    const d = Math.abs(differenceInMinutes(anc, shiftMidPoint));
                    if (d < minD) { minD = d; bestAnchorIdx = idx; }
                });
            } else {
                bestAnchorIdx = anchors.findIndex(a => a !== null);
            }

            const targetAnchor = bestAnchorIdx !== -1 ? anchors[bestAnchorIdx] : shiftMidPoint;
            if (bestAnchorIdx !== -1) anchors[bestAnchorIdx] = null;

            const bestStart = findBestBreakStart({
                empId: emp.id,
                spans,
                targetAnchor,
                zoneRadius,
                durationMinutes: brk.duration,
                coverageMap,
                existingBreaks: myBreaks,
                minGap: MIN_GAP_MINUTES,
                minStaffRules
            });
            const bestEnd = addMinutes(bestStart, brk.duration);

            coverageMap.bookBreak(emp.id, bestStart, bestEnd);

            myBreaks.push({
                id: crypto.randomUUID(),
                startTime: bestStart,
                endTime: bestEnd,
                duration: brk.duration,
                type: brk.type
            });
        }

        myBreaks.sort((a, b) => a.startTime - b.startTime);

        return {
            employeeId: emp.id,
            employeeName: emp.name,
            breaks: myBreaks
        };
    });
};

// ============================================================================
// Validation
// ============================================================================

const toBreakDate = (value, ref) => {
    if (value instanceof Date) return value;
    if (typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value)) return parse(value, 'HH:mm', ref);
    return new Date(value);
};

const isOnBreak = (time, breaks) => {
    return (breaks || []).some(b => {
        const start = toBreakDate(b.startTime, time);
        const end = toBreakDate(b.endTime, time);
        if (isNaN(start) || isNaN(end) || end <= start) return false;
        return isWithinInterval(time, { start, end: addMinutes(end, -1) });
    });
};

export const validateSchedule = (schedule, employees, coverageRules) => {
    const warnings = [];
    if (!schedule || schedule.length === 0 || !employees || employees.length === 0) return warnings;

    const minStaffRules = (coverageRules || []).filter(r => r.type === 'min_staff');
    if (minStaffRules.length === 0) return warnings;

    const refDate = new Date();
    let minStart = new Date(8640000000000000);
    let maxEnd = new Date(-8640000000000000);

    // Pre-parse segments once per employee (handles multi-segment & overnight shifts)
    const empSegmentsMap = new Map();
    for (const emp of employees) {
        const segments = getEmployeeSegments(emp, refDate);
        empSegmentsMap.set(emp.id, segments);
        for (const seg of segments) {
            if (seg.start < minStart) minStart = seg.start;
            if (seg.end > maxEnd) maxEnd = seg.end;
        }
    }

    if (minStart >= maxEnd) return warnings;

    let currentTime = minStart;
    while (currentTime < maxEnd) {
        const scheduledRolesList = [];
        const activeRolesList = [];

        for (const schedItem of schedule) {
            const segments = empSegmentsMap.get(schedItem.employeeId);
            if (!segments || segments.length === 0) continue;

            // Collect active role(s) for this exact 15-minute slot
            const slotRoles = [];
            for (const seg of segments) {
                if (currentTime >= seg.start && currentTime < seg.end) {
                    for (const r of seg.roles) {
                        if (!slotRoles.includes(r)) slotRoles.push(r);
                    }
                }
            }

            if (slotRoles.length > 0) {
                scheduledRolesList.push(slotRoles);
                if (!isOnBreak(currentTime, schedItem.breaks)) {
                    activeRolesList.push(slotRoles);
                }
            }
        }

        for (const rule of minStaffRules) {
            const targetRoles = Array.isArray(rule.roles) && rule.roles.length > 0
                ? rule.roles
                : (rule.role ? [rule.role] : ['Any']);
            const operator = rule.operator || 'OR';

            const currentCount = activeRolesList.filter(roles => matchesCoverageRule(roles, rule)).length;

            if (currentCount < rule.count) {
                const scheduledCount = scheduledRolesList.filter(roles => matchesCoverageRule(roles, rule)).length;
                const timeStr = format(currentTime, 'HH:mm');

                let roleLabel = targetRoles.join(operator === 'AND' ? ' & ' : ' / ');
                if (targetRoles.length > 3) roleLabel = `${targetRoles.length} Roles`;

                const kind = scheduledCount < rule.count ? 'staffing' : 'break';

                warnings.push({
                    time: timeStr,
                    kind,
                    message: kind === 'staffing'
                        ? `Understaffed: ${scheduledCount} [${roleLabel}] scheduled, needs ${rule.count}`
                        : `Break conflict: ${currentCount} [${roleLabel}] on the floor, needs ${rule.count}`
                });
            }
        }

        currentTime = addMinutes(currentTime, 15);
    }

    return warnings;
};
