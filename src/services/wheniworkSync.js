// ============================================================================
// When I Work global store calendar sync service
// ----------------------------------------------------------------------------
// Fetches a store's global When I Work ICS feed, parses it, discovers all
// employees & roles across the feed, and groups each day's multi-segment shifts
// per employee. Feed URLs contain private tokens — they are stored per store
// account in the database (settings.store_feed_url), never in code.
//
// CORS: When I Work's calendar endpoint sends no CORS headers, so in the
// browser fetchIcs() goes through the proxy `<base>/<calendarPath>`, where
// <base> is VITE_WIW_PROXY_URL (production: Supabase Edge Function `wiw-proxy`)
// or `/wiw-proxy` (dev: Vite proxy). Outside the browser (Node tests), it
// fetches directly.
// ============================================================================

import { parseIcs, parseShiftSummary, toLocalHHmm } from '../utils/ics.js';
import { toLocalDateKey } from '../utils/time.js';

const FEED_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let feedCache = null; // { url, fetchedAt, parsed }

/** Clear the in-memory feed cache (e.g. on sign-out or URL change). */
export const clearFeedCache = () => {
    feedCache = null;
};

/** webcal:// is an alias for https:// — normalize before fetching. */
export const normalizeFeedUrl = (url) => {
    const trimmed = String(url || '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('webcal://')) return 'https://' + trimmed.slice('webcal://'.length);
    return trimmed;
};

/**
 * Extract the safe relative calendar path from any WIW calendar URL shape:
 *   - Global store feed: "<hexToken>/<locationId>/global.ics"
 *   - Single-token feed: "<hexToken>.ics"
 * Returns null if the URL doesn't contain a valid hex feed token.
 */
export const extractCalendarPath = (url) => {
    const normalized = normalizeFeedUrl(url).split('?')[0];
    const globalMatch = /([0-9a-f]{32,64})\/([0-9]+)\/global\.ics$/i.exec(normalized);
    if (globalMatch) {
        return `${globalMatch[1]}/${globalMatch[2]}/global.ics`;
    }
    const tokenMatch = /([0-9a-f]{32,64})/i.exec(normalized);
    return tokenMatch ? `${tokenMatch[1]}.ics` : null;
};

/** Pull the private hex feed token out of any WIW calendar URL shape. */
export const extractFeedToken = (url) => {
    const normalized = normalizeFeedUrl(url).split('?')[0];
    const m = /([0-9a-f]{32,64})/i.exec(normalized);
    return m ? m[1] : null;
};

/**
 * When I Work answers unknown/revoked feed tokens with HTTP 200 and a plain
 * text body ("That calendar does not exist."), not a 404 — reject anything
 * that isn't actually an iCalendar document.
 */
export const assertIcsBody = (text) => {
    if (!/^\s*BEGIN:VCALENDAR/i.test(String(text || ''))) {
        const snippet = String(text || '').trim().slice(0, 60);
        throw new Error(`Calendar link not found or revoked${snippet ? ` ("${snippet}")` : ''} — re-copy it from When I Work`);
    }
    return text;
};

/**
 * Fetch the raw ICS text for a feed URL.
 * In Node (tests), fetches directly. In the browser, routes through the proxy
 * so CORS never blocks the request.
 */
export const fetchIcs = async (feedUrl) => {
    const url = normalizeFeedUrl(feedUrl);
    if (!url) throw new Error('No calendar feed URL provided');

    const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
    if (!inBrowser) {
        try {
            const res = await fetch(url);
            if (res.ok) return assertIcsBody(await res.text());
            if (res.status === 404) throw new Error('Feed not found — check the calendar link');
        } catch (e) {
            if (/not found|revoked/i.test(e.message)) throw e;
        }
    }

    const calendarPath = extractCalendarPath(url);
    if (!calendarPath) throw new Error('Unrecognized calendar link format');
    const proxyBase = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_WIW_PROXY_URL) || '/wiw-proxy';
    const res = await fetch(`${proxyBase}/${calendarPath}`);
    if (!res.ok) throw new Error(`Feed fetch failed (${res.status})`);
    return assertIcsBody(await res.text());
};

/**
 * Fetch and parse the store's global ICS feed, reusing a short-lived in-memory
 * cache when stepping between dates unless `forceRefresh` is true.
 */
export const fetchGlobalFeed = async (storeFeedUrl, { forceRefresh = false } = {}) => {
    const url = normalizeFeedUrl(storeFeedUrl);
    if (!url) throw new Error('No store calendar feed URL provided');

    const now = Date.now();
    if (!forceRefresh && feedCache && feedCache.url === url && (now - feedCache.fetchedAt) < FEED_CACHE_TTL_MS) {
        return feedCache.parsed;
    }

    const parsed = parseIcs(await fetchIcs(url));
    feedCache = { url, fetchedAt: now, parsed };
    return parsed;
};

/**
 * Discover every employee and role across an entire parsed global feed.
 * Each discovered employee gets their most frequently scheduled role as
 * `defaultRole`. Pure — testable in Node.
 *
 * @returns {{ employees: Array<{ name: string, defaultRole: string }>, roles: string[] }}
 */
export const discoverFromEvents = (events) => {
    const empRoleCounts = new Map(); // lowerName -> { name, counts: Map<role, number> }
    const roles = new Set();

    for (const ev of events || []) {
        const { employeeName, role } = parseShiftSummary(ev.summary);
        if (role) roles.add(role);
        if (!employeeName) continue;

        const key = employeeName.toLowerCase();
        if (!empRoleCounts.has(key)) {
            empRoleCounts.set(key, { name: employeeName, counts: new Map() });
        }
        if (role) {
            const entry = empRoleCounts.get(key);
            entry.counts.set(role, (entry.counts.get(role) || 0) + 1);
        }
    }

    const employees = Array.from(empRoleCounts.values())
        .map(({ name, counts }) => {
            let defaultRole = null;
            let best = -1;
            for (const [role, count] of counts.entries()) {
                if (count > best) {
                    best = count;
                    defaultRole = role;
                }
            }
            return { name, defaultRole: defaultRole || 'Staff' };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    return {
        employees,
        roles: Array.from(roles).sort((a, b) => a.localeCompare(b))
    };
};

/**
 * Group a store global feed's events for a single local calendar day into one
 * daily shift record per employee, preserving every role segment in order.
 *
 * Falls back to matching against `roster` (by name in summary/description) for
 * non-standard summaries that don't embed the name in `<Name> (Shift as ...)`.
 *
 * @returns {{
 *   shifts: Array<{
 *     name: string,
 *     startTime: string,
 *     endTime: string,
 *     roles: string[],
 *     segments: Array<{ startTime: string, endTime: string, role: string, note: string }>
 *   }>,
 *   unmatched: number
 * }}
 */
export const groupStoreShiftsForDate = (events, dateStr, roster = []) => {
    const target = String(dateStr);
    const byPerson = new Map(); // lowerName -> { name, items: [{ start, end, startTime, endTime, role, note }] }
    let unmatched = 0;

    for (const ev of events || []) {
        if (!ev.start || !ev.end || toLocalDateKey(ev.start) !== target) continue;

        const parsed = parseShiftSummary(ev.summary);
        let name = parsed.employeeName;
        let role = parsed.role;

        // Fallback: match against existing roster if summary didn't include a name
        if (!name && roster.length > 0) {
            const haystack = `${ev.summary || ''} ${ev.description || ''}`.toLowerCase();
            const match = roster.find(r =>
                r.name && r.name.trim().length > 1 && haystack.includes(r.name.trim().toLowerCase())
            );
            if (match) {
                name = match.name.trim();
                if (!role) role = match.defaultRole || null;
            }
        }

        if (!name) {
            unmatched++;
            continue;
        }

        const key = name.toLowerCase();
        if (!byPerson.has(key)) {
            byPerson.set(key, { name, items: [] });
        }

        byPerson.get(key).items.push({
            start: ev.start,
            end: ev.end,
            startTime: toLocalHHmm(ev.start),
            endTime: toLocalHHmm(ev.end),
            role: role || 'Staff',
            note: (ev.description || '').trim()
        });
    }

    const shifts = [];
    for (const { name, items } of byPerson.values()) {
        items.sort((a, b) => a.start - b.start);

        const roles = [];
        for (const item of items) {
            if (item.role && !roles.includes(item.role)) roles.push(item.role);
        }

        const earliest = items[0];
        const latest = items.reduce((best, cur) => (cur.end > best.end ? cur : best), items[0]);

        shifts.push({
            name,
            startTime: earliest.startTime,
            endTime: latest.endTime,
            roles,
            segments: items.map(({ startTime, endTime, role, note }) => ({
                startTime,
                endTime,
                role,
                ...(note ? { note } : {})
            }))
        });
    }

    shifts.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name));
    return { shifts, unmatched };
};

/**
 * Fetch the global store feed (cached unless forceRefresh=true) and return:
 *   - calendarName: string | null
 *   - shifts: grouped multi-segment shifts for `dateStr`
 *   - unmatched: count of events on `dateStr` that had no attributable employee
 *   - discovered: { employees, roles } across the entire feed
 */
export const syncStoreFeedForDate = async (storeFeedUrl, dateStr, { roster = [], forceRefresh = false } = {}) => {
    const { calendarName, events } = await fetchGlobalFeed(storeFeedUrl, { forceRefresh });
    const { shifts, unmatched } = groupStoreShiftsForDate(events, dateStr, roster);
    const discovered = discoverFromEvents(events);
    return { calendarName, shifts, unmatched, discovered };
};
