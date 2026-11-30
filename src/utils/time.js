import { addMinutes, parse, format, roundToNearestMinutes } from 'date-fns';

const pad = (n) => String(n).padStart(2, '0');

/** Local YYYY-MM-DD for a Date (NOT toISOString, which is UTC). */
export const toLocalDateKey = (date = new Date()) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Round a Date to the nearest 15-minute increment. */
export const roundToNearest15 = (date) =>
    roundToNearestMinutes(date, { nearestTo: 15, roundingMethod: 'round' });

/** Parse an 'HH:mm' string onto a reference Date (default: today). */
export const parseHHmm = (timeStr, refDate = new Date()) => {
    if (!timeStr || typeof timeStr !== 'string') return null;
    const d = parse(timeStr, 'HH:mm', refDate);
    return isNaN(d.getTime()) ? null : d;
};

/** Safely format a Date or 'HH:mm' string as 'HH:mm'. */
export const formatHHmm = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (value instanceof Date && !isNaN(value.getTime())) return format(value, 'HH:mm');
    const d = new Date(value);
    return isNaN(d.getTime()) ? '' : format(d, 'HH:mm');
};

/** Convert a Date or 'HH:mm' string into epoch ms for sorting/comparison. */
export const toTimeMs = (value, refDate = new Date()) => {
    if (value instanceof Date) return isNaN(value.getTime()) ? 0 : value.getTime();
    if (typeof value === 'string') {
        const d = /^\d{1,2}:\d{2}$/.test(value) ? parse(value, 'HH:mm', refDate) : new Date(value);
        return isNaN(d.getTime()) ? 0 : d.getTime();
    }
    return 0;
};

/**
 * Parse a start/end 'HH:mm' pair into { start: Date, end: Date } on refDate,
 * rolling end into the next day if end < start (overnight shift).
 */
export const parseShiftRange = (startTime, endTime, refDate = new Date()) => {
    const start = parseHHmm(startTime, refDate);
    let end = parseHHmm(endTime, refDate);
    if (!start || !end) return null;
    if (end < start) end = addMinutes(end, 24 * 60);
    return { start, end };
};
