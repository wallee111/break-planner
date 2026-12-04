import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    INITIAL_EMPLOYEES, INITIAL_RULES, INITIAL_COVERAGE_RULES,
    INITIAL_ROLE_COLORS
} from '../utils/initialData';
import { INITIAL_ROSTER } from '../utils/rosterData';
import { DEFAULT_VIEW_RANGE } from '../utils/constants';
import { generateSchedule as genScheduleAlgo, validateSchedule as valScheduleAlgo } from '../utils/scheduler';
import { syncStoreFeedForDate, clearFeedCache } from '../services/wheniworkSync';
import { reviveSchedule, toLocalDateKey } from '../utils/scheduleSerialization';
import {
    createDraft, isDraftDirty, validateDraft,
    applyRoleOpsToEmployee, applyRoleOpsToRosterItem
} from '../utils/parameterDraft';
import * as api from '../services/plannerService';
import { useAuth } from './AuthContext';

const PlannerContext = createContext();

// eslint-disable-next-line react-refresh/only-export-components -- hook co-located with its provider
export const usePlanner = () => useContext(PlannerContext);

// Distinct palette used when auto-assigning colours to newly discovered roles
// or auto-discovered employees from a store's global When I Work feed.
const AUTO_COLOR_PALETTE = [
    '#34d399', // emerald
    '#818cf8', // indigo
    '#fbbf24', // amber
    '#38bdf8', // sky
    '#f472b6', // pink
    '#a78bfa', // violet
    '#fb923c', // orange
    '#2dd4bf', // teal
    '#f87171', // rose
    '#60a5fa', // blue
    '#a3e635', // lime
    '#94a3b8'  // slate
];

const pickNextColor = (usedColors) => {
    const used = new Set(usedColors.map(c => String(c || '').toLowerCase()));
    const unused = AUTO_COLOR_PALETTE.find(c => !used.has(c.toLowerCase()));
    return unused || AUTO_COLOR_PALETTE[usedColors.length % AUTO_COLOR_PALETTE.length];
};

const hashColor = (str) => {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return AUTO_COLOR_PALETTE[h % AUTO_COLOR_PALETTE.length];
};

// --- Helpers ---

const sortEmployeesByTime = (a, b) => {
    const timeA = a.startTime || '00:00';
    const timeB = b.startTime || '00:00';
    return timeA.localeCompare(timeB) || String(a.name || '').localeCompare(String(b.name || ''));
};

const normalizeEmployee = (e) => ({
    ...e,
    roles: Array.isArray(e.roles) ? e.roles.filter(Boolean) : [],
    startTime: e.start_time || e.startTime || '08:00',
    endTime: e.end_time || e.endTime || '17:00',
    avatarColor: e.avatar_color ?? e.avatarColor ?? null,
    segments: Array.isArray(e.segments) ? e.segments : null
});

const normalizeRosterItem = (r) => ({
    ...r,
    defaultRole: r.default_role || r.defaultRole || 'Staff',
    avatarColor: r.avatar_color ?? r.avatarColor ?? null
});

export const PlannerProvider = ({ children }) => {
    const { user, loading: authLoading } = useAuth();

    // --- State ---
    const [employees, setEmployees] = useState(INITIAL_EMPLOYEES);
    const [roster, setRoster] = useState(INITIAL_ROSTER);
    const [schedule, setSchedule] = useState([]);
    const [planDate, setPlanDate] = useState(() => toLocalDateKey());

    // Settings
    const [rules, setRules] = useState(INITIAL_RULES);
    const [coverageRules, setCoverageRules] = useState(INITIAL_COVERAGE_RULES);
    const [roleColors, setRoleColors] = useState(INITIAL_ROLE_COLORS);
    const [storeFeedUrl, setStoreFeedUrl] = useState('');
    const [viewRange, setViewRange] = useState(DEFAULT_VIEW_RANGE);

    // Meta
    const [activityLog, setActivityLog] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isDayLoading, setIsDayLoading] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [loadedDate, setLoadedDate] = useState(null);
    const [scheduleConflict, setScheduleConflict] = useState(null);
    const dayLoadSeq = useRef(0);
    const lastRefreshAtRef = useRef(0);
    const inFlightSavesRef = useRef(0);
    const scheduleConflictRef = useRef(null);
    const paramsDirtyRef = useRef(false);

    useEffect(() => { scheduleConflictRef.current = scheduleConflict; }, [scheduleConflict]);

    // Coverage validation — DERIVED from current state, never stored.
    const validationErrors = useMemo(
        () => valScheduleAlgo(schedule, employees, coverageRules),
        [schedule, employees, coverageRules]
    );

    // --- Logging ---

    const addToLog = useCallback((message, type = 'info') => {
        setActivityLog(prev => [{
            id: crypto.randomUUID(),
            timestamp: new Date(),
            message,
            type
        }, ...prev]);
    }, []);

    // --- Data Loading ---

    useEffect(() => {
        if (authLoading) return;

        const loadData = async () => {
            if (!user) {
                clearFeedCache();
                api.clearScheduleCache();
                setScheduleConflict(null);
                setEmployees(INITIAL_EMPLOYEES);
                setIsLoading(false);
                return;
            }

            setIsLoading(true);
            try {
                const [dbRoster, dbSettings] = await Promise.all([
                    api.fetchRoster(),
                    api.fetchSettings()
                ]);

                setRoster(dbRoster?.length > 0 ? dbRoster.map(normalizeRosterItem) : []);

                if (dbSettings) {
                    if (Array.isArray(dbSettings.break_rules)) setRules(dbSettings.break_rules);
                    if (Array.isArray(dbSettings.coverage_rules)) setCoverageRules(dbSettings.coverage_rules);
                    if (dbSettings.view_range) setViewRange(dbSettings.view_range);
                    if (dbSettings.role_colors && Object.keys(dbSettings.role_colors).length > 0) {
                        setRoleColors(dbSettings.role_colors);
                    }
                    if (dbSettings.store_feed_url !== undefined) {
                        setStoreFeedUrl(dbSettings.store_feed_url || '');
                    }
                }
            } catch (err) {
                console.error('Data load failed:', err);
                addToLog('Failed to load cloud data', 'error');
            } finally {
                setIsLoading(false);
            }
        };

        loadData();
    }, [user, authLoading, addToLog]);

    const applySettingsRow = useCallback((dbSettings) => {
        if (!dbSettings) return;
        if (Array.isArray(dbSettings.break_rules)) setRules(dbSettings.break_rules);
        if (Array.isArray(dbSettings.coverage_rules)) setCoverageRules(dbSettings.coverage_rules);
        if (dbSettings.view_range) setViewRange(dbSettings.view_range);
        if (dbSettings.role_colors && Object.keys(dbSettings.role_colors).length > 0) {
            setRoleColors(dbSettings.role_colors);
        }
        if (dbSettings.store_feed_url !== undefined) {
            setStoreFeedUrl(dbSettings.store_feed_url || '');
        }
    }, []);

    // --- Day loading: the selected date's team + saved break plan ---
    const loadDayData = useCallback(async (targetDate, { silent = false, includeShared = false } = {}) => {
        const seq = ++dayLoadSeq.current;
        if (silent) {
            setIsRefreshing(true);
        } else {
            setIsDayLoading(true);
            setIsRefreshing(true);
        }
        try {
            const requests = [
                api.fetchEmployees(targetDate),
                api.fetchScheduleForDate(targetDate)
            ];
            if (includeShared) {
                requests.push(api.fetchRoster(), api.fetchSettings());
            }

            const [dbEmployees, dbSchedule, dbRoster, dbSettings] = await Promise.all(requests);
            if (seq !== dayLoadSeq.current) return false;

            setEmployees((dbEmployees || []).map(normalizeEmployee).sort(sortEmployeesByTime));
            setSchedule(dbSchedule ? reviveSchedule(dbSchedule) : []);
            setLoadedDate(targetDate);
            lastRefreshAtRef.current = Date.now();

            if (includeShared) {
                setRoster(dbRoster?.length > 0 ? dbRoster.map(normalizeRosterItem) : []);
                if (!paramsDirtyRef.current) {
                    applySettingsRow(dbSettings);
                }
            }
            return true;
        } catch (err) {
            if (seq !== dayLoadSeq.current) return false;
            console.error('Day load failed:', err);
            if (!silent) {
                addToLog(`Failed to load the schedule for ${targetDate}`, 'error');
            }
            return false;
        } finally {
            if (seq === dayLoadSeq.current) {
                if (!silent) setIsDayLoading(false);
                setIsRefreshing(false);
            }
        }
    }, [addToLog, applySettingsRow]);

    useEffect(() => {
        if (authLoading || !user) return;
        setScheduleConflict(null);
        loadDayData(planDate, { silent: false, includeShared: false });
    }, [user, authLoading, planDate, loadDayData]);

    const refreshCurrentDay = useCallback(async ({ silent = false } = {}) => {
        if (authLoading || !user) return false;
        if (silent) {
            if (scheduleConflictRef.current || inFlightSavesRef.current > 0) return false;
            if (Date.now() - lastRefreshAtRef.current < 5000) return false;
        } else {
            setScheduleConflict(null);
        }
        return loadDayData(planDate, { silent, includeShared: true });
    }, [authLoading, user, planDate, loadDayData]);

    // Refresh when the browser tab returns to the foreground so another device's edits appear
    useEffect(() => {
        if (authLoading || !user) return;

        const handleVisible = () => {
            if (document.visibilityState === 'visible') {
                refreshCurrentDay({ silent: true });
            }
        };
        const handleFocus = () => {
            refreshCurrentDay({ silent: true });
        };

        document.addEventListener('visibilitychange', handleVisible);
        window.addEventListener('focus', handleFocus);
        return () => {
            document.removeEventListener('visibilitychange', handleVisible);
            window.removeEventListener('focus', handleFocus);
        };
    }, [authLoading, user, refreshCurrentDay]);

    // --- Actions: Schedule ---

    const persistSchedule = useCallback(async (targetDate, nextSchedule, options = {}) => {
        inFlightSavesRef.current += 1;
        try {
            const result = await api.saveSchedule(targetDate, nextSchedule, options);
            if (result?.status === 'conflict') {
                setScheduleConflict({
                    date: targetDate,
                    localSchedule: nextSchedule,
                    remoteUpdatedAt: result.latest?.updatedAt ?? null
                });
                addToLog('Schedule was updated on another device — choose to load latest or keep your version', 'warning');
            } else if (result?.status === 'saved') {
                setScheduleConflict(prev => (prev?.date === targetDate ? null : prev));
            }
            return result;
        } finally {
            inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
        }
    }, [addToLog]);

    const updateSchedule = useCallback(async (newSchedule, logAction = null) => {
        setSchedule(newSchedule);
        if (logAction) addToLog(logAction, 'action');
        return persistSchedule(planDate, newSchedule);
    }, [planDate, addToLog, persistSchedule]);

    const resolveConflictLoadLatest = useCallback(async () => {
        setScheduleConflict(null);
        await loadDayData(planDate, { silent: false, includeShared: true });
        addToLog('Loaded latest schedule from another device', 'info');
    }, [planDate, loadDayData, addToLog]);

    const resolveConflictKeepMine = useCallback(async () => {
        const conflict = scheduleConflictRef.current;
        if (!conflict) return true;
        const result = await persistSchedule(conflict.date, conflict.localSchedule, { force: true });
        if (result?.status === 'saved') {
            setScheduleConflict(null);
            addToLog('Saved your version of the schedule', 'success');
            return true;
        }
        return false;
    }, [persistSchedule, addToLog]);

    const generateSchedule = useCallback(() => {
        const newSchedule = genScheduleAlgo(employees, rules, coverageRules);
        updateSchedule(newSchedule, 'Generated Schedule');
    }, [employees, rules, coverageRules, updateSchedule]);

    // --- Actions: Employees ---

    const addEmployee = async (empData) => {
        const isString = typeof empData === 'string';
        const name = isString ? empData : empData.name;
        const rolesList = isString
            ? []
            : (Array.isArray(empData.roles) && empData.roles.length > 0
                ? empData.roles.filter(Boolean)
                : (empData.default_role ? [empData.default_role] : []));
        const startTime = isString ? '08:00' : (empData.startTime || '08:00');
        const endTime = isString ? '17:00' : (empData.endTime || '17:00');
        const avatarColor = isString ? null : (empData.avatarColor ?? null);
        const segments = isString ? null : (empData.segments ?? null);

        const tempId = crypto.randomUUID();
        const newEmp = {
            id: tempId,
            name,
            roles: rolesList,
            default_role: rolesList[0] || null,
            startTime,
            endTime,
            avatarColor,
            segments
        };

        setEmployees(prev => [...prev, newEmp].sort(sortEmployeesByTime));

        const saved = await api.createEmployee({
            name,
            roles: rolesList,
            startTime,
            endTime,
            avatarColor,
            segments,
            planDate
        });

        if (saved) {
            const finalEmp = normalizeEmployee({ ...saved, startTime, endTime, avatarColor, segments });
            setEmployees(prev => prev.map(e => e.id === tempId ? finalEmp : e).sort(sortEmployeesByTime));
            addToLog(`Added ${name} to team`, 'success');
            return finalEmp;
        } else {
            setEmployees(prev => prev.filter(e => e.id !== tempId));
            addToLog(`Failed to save ${name}`, 'error');
            return null;
        }
    };

    const updateEmployee = async (id, updates) => {
        setEmployees(prev => prev.map(e => e.id === id ? { ...e, ...updates } : e));
        await api.updateEmployee(id, updates);
        addToLog('Updated employee', 'success');
    };

    const removeEmployee = async (id) => {
        setEmployees(prev => prev.filter(e => e.id !== id));
        const nextSchedule = schedule.filter(s => s.employeeId !== id);
        if (nextSchedule.length !== schedule.length) {
            setSchedule(nextSchedule);
            persistSchedule(planDate, nextSchedule);
        }
        await api.deleteEmployee(id);
        addToLog('Removed employee', 'warning');
    };

    // --- Actions: Roster ---

    const addToRoster = async (employee) => {
        const tempId = crypto.randomUUID();
        const avatarColor = employee.avatarColor || hashColor(employee.name || '');
        const newRosterItem = { ...employee, id: tempId, avatarColor };

        setRoster(prev => [...prev, newRosterItem]);

        const saved = await api.addToRoster({ ...employee, avatarColor });
        if (saved) {
            const normalized = normalizeRosterItem(saved);
            setRoster(prev => prev.map(r => r.id === tempId ? normalized : r));
            addToLog(`Added ${employee.name} to Roster`, 'success');
            return normalized;
        } else {
            setRoster(prev => prev.filter(r => r.id !== tempId));
            addToLog('Failed to save to roster', 'error');
            return null;
        }
    };

    const updateRosterEmployee = async (id, updates) => {
        const currentRosterItem = roster.find(r => r.id === id);
        const nameToMatch = currentRosterItem?.name;

        setRoster(prev => prev.map(r => r.id === id ? { ...r, ...updates } : r));

        // Propagate name / color edits to the currently loaded day's team
        if (nameToMatch) {
            const activeMatches = employees.filter(e => e.name === nameToMatch);
            if (activeMatches.length > 0) {
                setEmployees(prev => prev.map(e => {
                    if (e.name !== nameToMatch) return e;
                    return {
                        ...e,
                        avatarColor: updates.avatarColor !== undefined ? updates.avatarColor : e.avatarColor,
                        name: updates.name || e.name,
                        default_role: updates.defaultRole || e.default_role
                    };
                }));

                await Promise.all(activeMatches.map(match =>
                    api.updateEmployee(match.id, {
                        ...(updates.avatarColor !== undefined ? { avatarColor: updates.avatarColor } : {}),
                        ...(updates.name ? { name: updates.name } : {})
                    })
                ));
            }
        }

        const saved = await api.updateRosterEmployee(id, updates);
        addToLog('Updated roster', 'success');
        return saved;
    };

    const deleteFromRoster = async (id) => {
        setRoster(prev => prev.filter(r => r.id !== id));
        await api.deleteFromRoster(id);
        addToLog('Removed from roster', 'warning');
    };

    // --- Actions: When I Work Global Store Feed Sync ---

    const updateStoreFeedUrl = async (url) => {
        clearFeedCache();
        setStoreFeedUrl(url);
        if (user) return await api.updateSettings({ store_feed_url: url });
        return true;
    };

    /**
     * Pull the store's global When I Work calendar for `dateStr`:
     *   1. Auto-discover any new roles across the feed → register in roleColors.
     *   2. Auto-discover any new employees across the feed → add to roster.
     *   3. Group multi-segment shifts per employee for `dateStr`, add/update
     *      the day's team with full shift spans + role segments.
     *   4. Auto-generate breaks for synced employees (using total worked hours
     *      and coverage rules across the full day's team).
     */
    const syncFromWhenIWork = async (dateStr, { forceRefresh = false } = {}) => {
        if (!storeFeedUrl) {
            const msg = 'Set your Store Global Feed link on the Employees tab first.';
            addToLog(msg, 'warning');
            return { added: 0, updated: 0, newRoster: 0, newRoles: 0, unmatched: 0, errors: [msg] };
        }

        addToLog(`Syncing When I Work for ${dateStr}`, 'action');

        let feedResult;
        try {
            feedResult = await syncStoreFeedForDate(storeFeedUrl, dateStr, { roster, forceRefresh });
        } catch (e) {
            const errMsg = e.message || String(e);
            addToLog(`When I Work sync failed: ${errMsg}`, 'error');
            return { added: 0, updated: 0, newRoster: 0, newRoles: 0, unmatched: 0, errors: [errMsg] };
        }

        const { shifts, unmatched, discovered } = feedResult;

        // 1. Auto-register any newly discovered roles in a single settings write
        const nextRoleColors = { ...roleColors };
        let newRoles = 0;
        const allSeenRoles = new Set([
            ...discovered.roles,
            ...shifts.flatMap(s => s.roles)
        ]);
        for (const role of allSeenRoles) {
            if (role && !(role in nextRoleColors)) {
                nextRoleColors[role] = pickNextColor(Object.values(nextRoleColors));
                newRoles++;
            }
        }
        if (newRoles > 0) {
            setRoleColors(nextRoleColors);
            if (user) await api.updateSettings({ role_colors: nextRoleColors });
        }

        // 2. Auto-add any newly discovered employees to the master roster
        const rosterByLowerName = new Map(roster.map(r => [r.name.trim().toLowerCase(), r]));
        let newRoster = 0;
        for (const disc of discovered.employees) {
            const key = disc.name.trim().toLowerCase();
            if (!rosterByLowerName.has(key)) {
                const created = await addToRoster({
                    name: disc.name,
                    defaultRole: disc.defaultRole,
                    avatarColor: hashColor(disc.name)
                });
                if (created) {
                    rosterByLowerName.set(key, created);
                    newRoster++;
                }
            }
        }

        // 3. Apply each working employee's grouped multi-segment shift to today's team
        const syncedIds = new Set();
        const finalTeamById = new Map(employees.map(e => [e.id, e]));
        let added = 0;
        let updated = 0;

        for (const shift of shifts) {
            const key = shift.name.trim().toLowerCase();
            const rosterEntry = rosterByLowerName.get(key);
            const avatarColor = rosterEntry?.avatarColor || hashColor(shift.name);
            const existing = Array.from(finalTeamById.values()).find(
                e => e.name.trim().toLowerCase() === key
            );

            if (existing) {
                const updates = {
                    roles: shift.roles,
                    startTime: shift.startTime,
                    endTime: shift.endTime,
                    segments: shift.segments,
                    avatarColor: existing.avatarColor || avatarColor
                };
                await updateEmployee(existing.id, updates);
                finalTeamById.set(existing.id, { ...existing, ...updates });
                syncedIds.add(existing.id);
                updated++;
            } else {
                const created = await addEmployee({
                    name: shift.name,
                    roles: shift.roles,
                    startTime: shift.startTime,
                    endTime: shift.endTime,
                    segments: shift.segments,
                    avatarColor
                });
                if (created) {
                    finalTeamById.set(created.id, created);
                    syncedIds.add(created.id);
                    added++;
                }
            }
        }

        // 4. Generate breaks across the full day team so coverage is accurate,
        //    and merge entries for synced employees (preserving manual edits for others).
        if (syncedIds.size > 0) {
            const fullTeam = Array.from(finalTeamById.values());
            const genEntries = genScheduleAlgo(fullTeam, rules, coverageRules);
            const merged = [...schedule];
            for (const entry of genEntries) {
                if (!syncedIds.has(entry.employeeId)) continue;
                const idx = merged.findIndex(s => s.employeeId === entry.employeeId);
                if (idx >= 0) merged[idx] = entry;
                else merged.push(entry);
            }
            await updateSchedule(merged, 'Auto-scheduled synced shifts');
        }

        const parts = [`${added} added`, `${updated} updated`];
        if (newRoster > 0) parts.push(`${newRoster} new roster`);
        if (newRoles > 0) parts.push(`${newRoles} new roles`);
        if (unmatched > 0) parts.push(`${unmatched} unmatched`);
        addToLog(`When I Work sync (${dateStr}): ${parts.join(', ')}`, 'success');

        return { added, updated, newRoster, newRoles, unmatched, errors: [] };
    };

    // --- Parameters draft (Save / Discard) ---
    const [paramDraft, setParamDraft] = useState(null);
    const savedParams = useMemo(
        () => ({ rules, coverageRules, roleColors }),
        [rules, coverageRules, roleColors]
    );
    const paramsDirty = isDraftDirty(paramDraft, savedParams);
    useEffect(() => { paramsDirtyRef.current = paramsDirty; }, [paramsDirty]);
    const paramsView = paramsDirty ? paramDraft : savedParams;
    const paramsError = paramsDirty ? validateDraft(paramDraft) : null;

    const editParams = useCallback((fn) => {
        setParamDraft(prev => fn(prev && isDraftDirty(prev, savedParams) ? prev : createDraft(savedParams)));
    }, [savedParams]);

    const discardParams = useCallback(() => setParamDraft(null), []);

    /**
     * Save the draft: write settings, then apply & persist any role renames or
     * deletes to both the day's team and the master roster in Supabase.
     */
    const saveParams = async () => {
        if (!paramDraft) return true;
        if (validateDraft(paramDraft)) return false;
        const { rules: r, coverageRules: c, roleColors: rc, roleOps } = paramDraft;

        if (user) {
            const savedRow = await api.updateSettings({ break_rules: r, coverage_rules: c, role_colors: rc });
            const confirmed = savedRow && !isDraftDirty(
                { rules: savedRow.break_rules, coverageRules: savedRow.coverage_rules, roleColors: savedRow.role_colors },
                { rules: r, coverageRules: c, roleColors: rc }
            );
            if (!confirmed) {
                addToLog('Failed to save parameters', 'error');
                return false;
            }
        }

        setRules(r);
        setCoverageRules(c);
        setRoleColors(rc);

        if (roleOps.length > 0) {
            const nextEmployees = employees.map(e => applyRoleOpsToEmployee(e, roleOps));
            const nextRoster = roster.map(item => applyRoleOpsToRosterItem(item, roleOps));
            setEmployees(nextEmployees);
            setRoster(nextRoster);

            if (user) {
                // Persist role renames/deletes to DB rows that actually changed
                const empWrites = nextEmployees
                    .filter((e, i) => JSON.stringify(e.roles) !== JSON.stringify(employees[i].roles)
                        || JSON.stringify(e.segments) !== JSON.stringify(employees[i].segments))
                    .map(e => api.updateEmployee(e.id, {
                        roles: e.roles,
                        ...(e.segments !== undefined ? { segments: e.segments } : {})
                    }));
                const rosterWrites = nextRoster
                    .filter((item, i) => item.defaultRole !== roster[i].defaultRole)
                    .map(item => api.updateRosterEmployee(item.id, { defaultRole: item.defaultRole }));

                await Promise.all([...empWrites, ...rosterWrites]);
            }
        }

        setParamDraft(null);
        addToLog('Saved parameters', 'success');
        return true;
    };

    const value = {
        employees,
        addEmployee,
        updateEmployee,
        removeEmployee,
        rules,
        coverageRules,
        viewRange,
        schedule,
        updateSchedule,
        generateSchedule,
        planDate,
        setPlanDate,
        validationErrors,
        roster,
        addToRoster,
        updateRosterEmployee,
        deleteFromRoster,
        syncFromWhenIWork,
        storeFeedUrl,
        updateStoreFeedUrl,
        roleColors,
        activityLog,
        isLoading,
        isDayLoading,
        isRefreshing,
        refreshCurrentDay,
        loadedDate,
        scheduleConflict,
        resolveConflictLoadLatest,
        resolveConflictKeepMine,
        paramsView,
        paramsDirty,
        paramsError,
        editParams,
        saveParams,
        discardParams
    };

    return (
        <PlannerContext.Provider value={value}>
            {children}
        </PlannerContext.Provider>
    );
};
