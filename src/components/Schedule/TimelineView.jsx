import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { parse, format, addMinutes, addDays, differenceInMinutes, setHours, setMinutes, startOfDay } from 'date-fns';
import { Play, AlertTriangle, Plus, RefreshCw, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

import { calculateBreaks, getEmployeeSegments, getTotalWorkedMinutes } from '../../utils/scheduler';
import { toLocalDateKey } from '../../utils/scheduleSerialization';
import { roundToNearest15, toTimeMs, parseShiftRange, formatHHmm } from '../../utils/time';
import { findAdjacentMergeTarget, shiftBreakTo, combineBreaks } from '../../utils/breakMerge';
import { usePlanner } from '../../context/PlannerContext';
import { Button } from '../ui/Button';
import { LaborChart } from './LaborChart';
import { SIDEBAR_WIDTH, DRAG_TYPES } from '../../utils/constants';
import {
  BreakTimelineList,
  Crosshair,
  CurrentTimeIndicator,
  BreakGuideLine,
  TimelineHeader,
  TimelineRow,
  ValidationOverlay
} from './components';

export const TimelineView = ({ onNavigate }) => {
  const {
    employees,
    schedule,
    generateSchedule,
    updateSchedule,
    validationErrors,
    roleColors,
    activityLog,
    removeEmployee,
    addEmployee,
    roster,
    updateEmployee,
    rules,
    coverageRules,
    viewRange,
    syncFromWhenIWork,
    storeFeedUrl,
    planDate,
    setPlanDate,
    isLoading,
    isDayLoading,
    loadedDate
  } = usePlanner();

  // Refs for event handlers to read fresh state without tearing down listeners
  const containerRef = useRef(null);
  const crosshairRef = useRef(null);
  const addMenuRef = useRef(null);
  const dragStateRef = useRef(null);
  const scheduleRef = useRef(schedule);
  const employeesRef = useRef(employees);
  const rulesRef = useRef(rules);

  useEffect(() => { scheduleRef.current = schedule; }, [schedule]);
  useEffect(() => { employeesRef.current = employees; }, [employees]);
  useEffect(() => { rulesRef.current = rules; }, [rules]);

  // Local UI state
  const [dragState, setDragState] = useState(null);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [hoveredBreakId, setHoveredBreakId] = useState(null);
  const [sortByTime, setSortByTime] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [swapCandidate, setSwapCandidate] = useState(null);
  const [containerWidth, setContainerWidth] = useState(1000);
  const [selectedBreak, setSelectedBreak] = useState(null);
  const [hoveredShiftEmpId, setHoveredShiftEmpId] = useState(null);
  const [armedMergePreview, setArmedMergePreview] = useState(null);
  const mergePreviewRef = useRef(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState(null);

  const todayKey = toLocalDateKey();
  const isToday = planDate === todayKey;
  const planDateObj = parse(planDate, 'yyyy-MM-dd', new Date());
  const planDateLabel = format(planDateObj, 'EEE, MMM d');
  const dateLocked = isSyncing || isDayLoading;

  const hasFeeds = Boolean(storeFeedUrl);
  const autoSyncedDates = useRef(new Set());

  // Dismissed warnings (reset whenever the user navigates to a different day)
  const [dismissedWarnings, setDismissedWarnings] = useState(() => new Set());
  const warningKey = (w) => `${w.time}|${w.message}`;
  const visibleErrors = useMemo(
    () => validationErrors.filter(w => !dismissedWarnings.has(`${w.time}|${w.message}`)),
    [validationErrors, dismissedWarnings]
  );
  const dismissedCount = validationErrors.length - visibleErrors.length;
  const breakConflictCount = visibleErrors.filter(w => w.kind === 'break').length;
  const staffingGapCount = visibleErrors.length - breakConflictCount;
  const dismissWarning = (w) => setDismissedWarnings(prev => new Set(prev).add(warningKey(w)));
  const dismissAllWarnings = () => setDismissedWarnings(new Set(validationErrors.map(warningKey)));
  const restoreWarnings = () => setDismissedWarnings(new Set());

  const goToDate = useCallback((key) => {
    if (!key || dateLocked) return;
    setSyncStatus(null);
    setSelectedBreak(null);
    setHoveredShiftEmpId(null);
    setDismissedWarnings(new Set());
    setPlanDate(key);
  }, [dateLocked, setPlanDate]);
  const shiftDate = (days) => goToDate(toLocalDateKey(addDays(planDateObj, days)));

  useEffect(() => { dragStateRef.current = dragState; }, [dragState]);

  // Auto-fit timeline bounds so early/late shifts (e.g. closing at 23:00) are never clipped
  const { startHour, endHour } = useMemo(() => {
    let s = viewRange.start;
    let e = viewRange.end;
    const refDate = new Date();
    const dayStart = startOfDay(refDate);

    for (const emp of employees) {
      for (const seg of getEmployeeSegments(emp, refDate)) {
        const segStartH = differenceInMinutes(seg.start, dayStart) / 60;
        const segEndH = differenceInMinutes(seg.end, dayStart) / 60;
        if (segStartH < s) s = Math.floor(segStartH);
        if (segEndH > e) e = Math.ceil(segEndH);
      }
    }
    return {
      startHour: Math.max(0, s),
      endHour: Math.min(28, Math.max(s + 1, e))
    };
  }, [employees, viewRange]);

  const boundsRef = useRef({ startHour, endHour });
  useEffect(() => { boundsRef.current = { startHour, endHour }; }, [startHour, endHour]);

  const totalHours = Math.max(1, endHour - startHour);
  const timelineWidth = Math.max(100, containerWidth - SIDEBAR_WIDTH);
  const hourWidth = timelineWidth / totalHours;
  const minWidth = hourWidth / 60;

  const hours = useMemo(
    () => Array.from({ length: totalHours + 1 }, (_, i) => startHour + i),
    [totalHours, startHour]
  );

  const displayedEmployees = useMemo(() => {
    if (!sortByTime) return employees;
    return [...employees].sort((a, b) => {
      if (!a.startTime) return 1;
      if (!b.startTime) return -1;
      const tA = parse(a.startTime, 'HH:mm', new Date());
      const tB = parse(b.startTime, 'HH:mm', new Date());
      const vA = isNaN(tA.getTime()) ? Infinity : tA.getTime();
      const vB = isNaN(tB.getTime()) ? Infinity : tB.getTime();
      return vA - vB;
    });
  }, [employees, sortByTime]);

  const availableEmployees = useMemo(
    () => roster.filter(r => !employees.some(e => e.name.toLowerCase() === r.name.toLowerCase())),
    [roster, employees]
  );

  // Only the roles actively scheduled on the current day (for the legend bar)
  const scheduledRoles = useMemo(() => {
    const set = new Set();
    for (const emp of employees) {
      if (Array.isArray(emp.segments) && emp.segments.length > 0) {
        for (const seg of emp.segments) {
          if (seg.role) set.add(seg.role);
        }
      } else {
        for (const role of emp.roles || []) {
          if (role) set.add(role);
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const getLeftPos = useCallback((timeStr) => {
    const date = typeof timeStr === 'string' ? parse(timeStr, 'HH:mm', new Date()) : timeStr;
    const hrs = date.getHours() + date.getMinutes() / 60;
    let h = hrs;
    if (h < startHour) h += 24;
    return (h - startHour) * hourWidth;
  }, [startHour, hourWidth]);

  // Live current-time indicator & break queue progress timer
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Container resize observer
  useEffect(() => {
    if (!containerRef.current) return;

    const updateWidth = () => {
      if (containerRef.current) {
        setContainerWidth(containerRef.current.clientWidth);
      }
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(containerRef.current);
    window.addEventListener('resize', updateWidth);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, []);

  // Close add menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target)) {
        setIsAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Keyboard navigation for selected break (clamped to employee shift bounds)
  useEffect(() => {
    if (!selectedBreak) return;

    const handleKeyDown = (e) => {
      const { empId, breakId } = selectedBreak;
      const currentSchedule = scheduleRef.current;
      const empScheduleIndex = currentSchedule.findIndex(s => s.employeeId === empId);
      if (empScheduleIndex === -1) return;

      const empBreaks = currentSchedule[empScheduleIndex].breaks;
      const breakIndex = empBreaks.findIndex(b => b.id === breakId);
      if (breakIndex === -1) return;

      const brk = empBreaks[breakIndex];

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const delta = e.key === 'ArrowLeft' ? -15 : 15;
        let newStartTime = addMinutes(brk.startTime, delta);

        // Clamp within employee's shift boundaries
        const emp = employeesRef.current.find(x => x.id === empId);
        const range = emp ? parseShiftRange(emp.startTime, emp.endTime) : null;
        if (range) {
          const latestStart = addMinutes(range.end, -brk.duration);
          if (newStartTime < range.start) newStartTime = range.start;
          if (newStartTime > latestStart) newStartTime = latestStart;
        }
        if (newStartTime.getTime() === toTimeMs(brk.startTime)) return;

        const newEndTime = addMinutes(newStartTime, brk.duration);
        const newSchedule = [...currentSchedule];
        const newEmpBreaks = [...empBreaks];
        newEmpBreaks[breakIndex] = {
          ...brk,
          startTime: newStartTime,
          endTime: newEndTime
        };
        newEmpBreaks.sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));
        newSchedule[empScheduleIndex] = {
          ...newSchedule[empScheduleIndex],
          breaks: newEmpBreaks
        };
        updateSchedule(newSchedule, `Moved Break ${e.key === 'ArrowLeft' ? '←' : '→'}`);
      }

      if (e.key === 'Escape') {
        setSelectedBreak(null);
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const direction = e.shiftKey ? -1 : 1;
        const newIndex = breakIndex + direction;

        if (newIndex >= 0 && newIndex < empBreaks.length) {
          setSelectedBreak({ empId, breakId: empBreaks[newIndex].id });
        } else {
          const empIndex = displayedEmployees.findIndex(emp => emp.id === empId);
          const nextEmpIndex = empIndex + direction;

          if (nextEmpIndex >= 0 && nextEmpIndex < displayedEmployees.length) {
            const nextEmp = displayedEmployees[nextEmpIndex];
            const nextEmpSchedule = currentSchedule.find(s => s.employeeId === nextEmp.id);
            if (nextEmpSchedule && nextEmpSchedule.breaks.length > 0) {
              const targetBreak = direction > 0
                ? nextEmpSchedule.breaks[0]
                : nextEmpSchedule.breaks[nextEmpSchedule.breaks.length - 1];
              setSelectedBreak({ empId: nextEmp.id, breakId: targetBreak.id });
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBreak, displayedEmployees, updateSchedule]);

  // ==========================================================================
  // DRAG HANDLERS
  // ==========================================================================

  const handleCreateMouseDown = useCallback((e, empId, existingSchedule) => {
    if (existingSchedule) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const localMinWidth = rect.width / (totalHours * 60);
    const relativeX = e.clientX - rect.left;
    const clickMinutes = relativeX / localMinWidth;
    const startTime = addMinutes(setHours(setMinutes(startOfDay(new Date()), 0), startHour), clickMinutes);
    let snappedStart = roundToNearest15(startTime);

    const minDate = setHours(setMinutes(startOfDay(new Date()), 0), startHour);
    const maxDate = addMinutes(startOfDay(new Date()), endHour * 60);

    if (snappedStart < minDate) snappedStart = minDate;
    if (snappedStart >= maxDate) snappedStart = addMinutes(maxDate, -15);

    setDragState({
      type: DRAG_TYPES.CREATE_SHIFT,
      empId,
      startX: e.clientX,
      currentX: e.clientX,
      startTime: snappedStart,
      tempEndTime: addMinutes(snappedStart, 60),
      minWidth: localMinWidth
    });
  }, [totalHours, startHour, endHour]);

  const handleBreakMouseDown = useCallback((e, brk, empId, shiftStart, shiftEnd) => {
    e.preventDefault();
    e.stopPropagation();
    setDragState({
      type: DRAG_TYPES.MOVE_BREAK,
      breakId: brk.id,
      empId,
      initialX: e.clientX,
      currentX: e.clientX,
      originalStartTime: brk.startTime instanceof Date ? brk.startTime : parse(brk.startTime, 'HH:mm', new Date()),
      duration: brk.duration,
      shiftStart,
      shiftEnd,
      minWidth
    });
  }, [minWidth]);

  const handleShiftMoveStart = useCallback((e, empId, start, end) => {
    e.preventDefault();
    e.stopPropagation();
    setDragState({
      type: DRAG_TYPES.MOVE_SHIFT,
      empId,
      startX: e.clientX,
      currentX: e.clientX,
      originalStart: start,
      originalEnd: end,
      minWidth
    });
  }, [minWidth]);

  const handleShiftResizeStart = useCallback((e, empId, edge, start, end) => {
    e.preventDefault();
    e.stopPropagation();
    setDragState({
      type: edge === 'START' ? DRAG_TYPES.RESIZE_START : DRAG_TYPES.RESIZE_END,
      empId,
      startX: e.clientX,
      currentX: e.clientX,
      originalStart: start,
      originalEnd: end,
      minWidth
    });
  }, [minWidth]);

  // Detect when a dragged break is held adjacent to another break for 200ms
  const activeMergeCandidate = useMemo(() => {
    if (dragState?.type !== DRAG_TYPES.MOVE_BREAK) return null;
    const dragMinWidth = dragState.minWidth || minWidth;
    const dX = dragState.currentX - dragState.initialX;
    let snappedStart = roundToNearest15(addMinutes(dragState.originalStartTime, dX / dragMinWidth));
    if (dragState.shiftStart && snappedStart < dragState.shiftStart) snappedStart = dragState.shiftStart;
    if (dragState.shiftEnd) {
      const latestStart = addMinutes(dragState.shiftEnd, -dragState.duration);
      if (snappedStart > latestStart) snappedStart = latestStart;
    }

    const empSchedule = schedule.find(s => s.employeeId === dragState.empId);
    const match = findAdjacentMergeTarget(
      empSchedule?.breaks,
      dragState.breakId,
      snappedStart,
      dragState.duration,
      dX
    );
    if (!match) return null;

    return {
      key: `${dragState.empId}:${dragState.breakId}:${match.target.id}:${snappedStart.getTime()}`,
      empId: dragState.empId,
      draggedBreakId: dragState.breakId,
      targetBreakId: match.target.id,
      draggedStart: snappedStart,
      mergedStart: match.mergedStart,
      mergedEnd: match.mergedEnd,
      side: match.side
    };
  }, [dragState, minWidth, schedule]);

  useEffect(() => {
    if (!activeMergeCandidate) return;
    const timer = setTimeout(() => {
      setArmedMergePreview(activeMergeCandidate);
    }, 200);
    return () => clearTimeout(timer);
  }, [activeMergeCandidate]);

  const mergePreview = (
    armedMergePreview &&
    activeMergeCandidate &&
    armedMergePreview.key === activeMergeCandidate.key
  ) ? armedMergePreview : null;

  useEffect(() => {
    mergePreviewRef.current = mergePreview;
  }, [mergePreview]);

  // Attach global drag listeners ONLY while a drag is active (never re-attached per pixel)
  const isDragging = Boolean(dragState);
  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;

      const { endHour: endHourVal } = boundsRef.current;
      const maxDate = addMinutes(startOfDay(new Date()), endHourVal * 60);
      const dragMinWidth = currentDrag.minWidth || minWidth;

      if (currentDrag.type === DRAG_TYPES.CREATE_SHIFT) {
        const diffPx = e.clientX - currentDrag.startX;
        const diffMins = diffPx / dragMinWidth;
        const rawEnd = addMinutes(currentDrag.startTime, diffMins);
        let newEnd = roundToNearest15(rawEnd);
        if (newEnd > maxDate) newEnd = maxDate;
        if (differenceInMinutes(newEnd, currentDrag.startTime) < 15) {
          newEnd = addMinutes(currentDrag.startTime, 15);
          if (newEnd > maxDate) newEnd = maxDate;
        }
        setDragState(prev => (prev ? { ...prev, currentX: e.clientX, tempEndTime: newEnd } : null));
      } else {
        setDragState(prev => (prev ? { ...prev, currentX: e.clientX } : null));
      }
    };

    const handleMouseUp = (e) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;
      const fmt = (d) => format(d, 'HH:mm');

      const { startHour: startHourVal, endHour: endHourVal } = boundsRef.current;
      const minDate = addMinutes(startOfDay(new Date()), startHourVal * 60);
      const maxDate = addMinutes(startOfDay(new Date()), endHourVal * 60);
      const dragMinWidth = currentDrag.minWidth || minWidth;

      if (currentDrag.type === DRAG_TYPES.CREATE_SHIFT) {
        const { startTime, tempEndTime, empId } = currentDrag;
        if (!isNaN(startTime.getTime()) && !isNaN(tempEndTime.getTime()) && tempEndTime > startTime && tempEndTime <= maxDate) {
          const breaks = calculateBreaks(fmt(startTime), fmt(tempEndTime), rulesRef.current);
          updateEmployee(empId, { startTime: fmt(startTime), endTime: fmt(tempEndTime), segments: null });
          const newSched = [...scheduleRef.current];
          const idx = newSched.findIndex(s => s.employeeId === empId);
          if (idx >= 0) newSched[idx] = { ...newSched[idx], breaks };
          else newSched.push({ employeeId: empId, breaks });
          updateSchedule(newSched, 'Created Shift');
        }
      } else if (currentDrag.type === DRAG_TYPES.MOVE_SHIFT) {
        const diffPx = e.clientX - currentDrag.startX;
        const diffMins = diffPx / dragMinWidth;
        let newStart = roundToNearest15(addMinutes(currentDrag.originalStart, diffMins));
        const duration = differenceInMinutes(currentDrag.originalEnd, currentDrag.originalStart);
        let newEnd = addMinutes(newStart, duration);

        if (newStart < minDate) {
          newStart = minDate;
          newEnd = addMinutes(newStart, duration);
        }
        if (newEnd > maxDate) {
          newEnd = maxDate;
          newStart = addMinutes(newEnd, -duration);
        }

        if (!isNaN(newStart.getTime()) && !isNaN(newEnd.getTime())
          && newStart >= minDate && newEnd <= maxDate
          && newStart.getTime() !== currentDrag.originalStart.getTime()) {
          const shiftDelta = differenceInMinutes(newStart, currentDrag.originalStart);
          // Shift any segments by the same delta so multi-segment structure stays intact
          const emp = employeesRef.current.find(x => x.id === currentDrag.empId);
          const shiftedSegments = Array.isArray(emp?.segments)
            ? emp.segments.map(seg => {
                const r = parseShiftRange(seg.startTime, seg.endTime);
                if (!r) return seg;
                return {
                  ...seg,
                  startTime: fmt(addMinutes(r.start, shiftDelta)),
                  endTime: fmt(addMinutes(r.end, shiftDelta))
                };
              })
            : null;
          updateEmployee(currentDrag.empId, {
            startTime: fmt(newStart),
            endTime: fmt(newEnd),
            ...(shiftedSegments ? { segments: shiftedSegments } : {})
          });

          // Shift existing breaks by the same delta to preserve manual edits
          const newSched = [...scheduleRef.current];
          const idx = newSched.findIndex(s => s.employeeId === currentDrag.empId);
          if (idx >= 0) {
            const shiftedBreaks = (newSched[idx].breaks || []).map(b => ({
              ...b,
              startTime: addMinutes(b.startTime, shiftDelta),
              endTime: addMinutes(b.endTime, shiftDelta)
            }));
            newSched[idx] = { ...newSched[idx], breaks: shiftedBreaks };
            updateSchedule(newSched, 'Moved Shift');
          }
        }
      } else if (currentDrag.type === DRAG_TYPES.RESIZE_START) {
        const diffPx = e.clientX - currentDrag.startX;
        let newStart = roundToNearest15(addMinutes(currentDrag.originalStart, diffPx / dragMinWidth));
        if (newStart < minDate) newStart = minDate;

        if (!isNaN(newStart.getTime()) && newStart < currentDrag.originalEnd && newStart.getTime() !== currentDrag.originalStart.getTime()) {
          const breaks = calculateBreaks(fmt(newStart), fmt(currentDrag.originalEnd), rulesRef.current);
          updateEmployee(currentDrag.empId, { startTime: fmt(newStart), endTime: fmt(currentDrag.originalEnd), segments: null });
          const newSched = [...scheduleRef.current];
          const idx = newSched.findIndex(s => s.employeeId === currentDrag.empId);
          if (idx >= 0) newSched[idx] = { ...newSched[idx], breaks };
          updateSchedule(newSched, 'Resized Shift Start');
        }
      } else if (currentDrag.type === DRAG_TYPES.RESIZE_END) {
        const diffPx = e.clientX - currentDrag.startX;
        let newEnd = roundToNearest15(addMinutes(currentDrag.originalEnd, diffPx / dragMinWidth));
        if (newEnd > maxDate) newEnd = maxDate;

        if (!isNaN(newEnd.getTime()) && newEnd > currentDrag.originalStart && newEnd.getTime() !== currentDrag.originalEnd.getTime()) {
          const breaks = calculateBreaks(fmt(currentDrag.originalStart), fmt(newEnd), rulesRef.current);
          updateEmployee(currentDrag.empId, { startTime: fmt(currentDrag.originalStart), endTime: fmt(newEnd), segments: null });
          const newSched = [...scheduleRef.current];
          const idx = newSched.findIndex(s => s.employeeId === currentDrag.empId);
          if (idx >= 0) newSched[idx] = { ...newSched[idx], breaks };
          updateSchedule(newSched, 'Resized Shift End');
        }
      } else if (currentDrag.type === DRAG_TYPES.MOVE_BREAK) {
        const armedMerge = mergePreviewRef.current;

        if (
          armedMerge &&
          armedMerge.empId === currentDrag.empId &&
          armedMerge.draggedBreakId === currentDrag.breakId
        ) {
          const currentSchedule = scheduleRef.current;
          const empScheduleIndex = currentSchedule.findIndex(s => s.employeeId === currentDrag.empId);
          if (empScheduleIndex !== -1) {
            const newSchedule = [...currentSchedule];
            const empBreaks = [...newSchedule[empScheduleIndex].breaks];
            const draggedBreak = empBreaks.find(b => b.id === armedMerge.draggedBreakId);
            const targetBreak = empBreaks.find(b => b.id === armedMerge.targetBreakId);

            if (draggedBreak && targetBreak) {
              const movedDragged = shiftBreakTo(draggedBreak, armedMerge.draggedStart);
              const mergedBreak = combineBreaks(movedDragged, targetBreak);
              const updatedBreaks = empBreaks.filter(
                b => b.id !== draggedBreak.id && b.id !== targetBreak.id
              );
              updatedBreaks.push(mergedBreak);
              updatedBreaks.sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));
              newSchedule[empScheduleIndex] = { ...newSchedule[empScheduleIndex], breaks: updatedBreaks };
              updateSchedule(newSchedule, 'Merged Breaks');
            }
          }
        } else {
          const dX = e.clientX - currentDrag.initialX;
          let newStartTime = roundToNearest15(addMinutes(currentDrag.originalStartTime, dX / dragMinWidth));

          // Clamp break strictly within the employee's shift boundaries
          if (currentDrag.shiftStart && newStartTime < currentDrag.shiftStart) {
            newStartTime = currentDrag.shiftStart;
          }
          if (currentDrag.shiftEnd) {
            const latestStart = addMinutes(currentDrag.shiftEnd, -currentDrag.duration);
            if (newStartTime > latestStart) newStartTime = latestStart;
          }

          if (!isNaN(newStartTime.getTime()) && newStartTime.getTime() !== currentDrag.originalStartTime.getTime()) {
            const currentSchedule = scheduleRef.current;
            const empScheduleIndex = currentSchedule.findIndex(s => s.employeeId === currentDrag.empId);
            if (empScheduleIndex !== -1) {
              const newSchedule = [...currentSchedule];
              const empBreaks = [...newSchedule[empScheduleIndex].breaks];
              const bIdx = empBreaks.findIndex(b => b.id === currentDrag.breakId);

              if (bIdx !== -1) {
                const targetBreakIndex = empBreaks.findIndex(b =>
                  b.id !== currentDrag.breakId &&
                  Math.abs(differenceInMinutes(b.startTime, newStartTime)) < 15
                );

                if (targetBreakIndex !== -1) {
                  const targetBreak = empBreaks[targetBreakIndex];
                  const originalStart = currentDrag.originalStartTime;

                  empBreaks[bIdx] = shiftBreakTo(empBreaks[bIdx], targetBreak.startTime);
                  empBreaks[targetBreakIndex] = shiftBreakTo(targetBreak, originalStart);
                } else {
                  empBreaks[bIdx] = shiftBreakTo(empBreaks[bIdx], newStartTime);
                }

                empBreaks.sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));
                newSchedule[empScheduleIndex] = { ...newSchedule[empScheduleIndex], breaks: empBreaks };
                updateSchedule(newSchedule, targetBreakIndex !== -1 ? 'Swapped Breaks' : 'Moved Break');
              }
            }
          }
        }
      }

      setArmedMergePreview(null);
      setDragState(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, minWidth, updateEmployee, updateSchedule]);

  // ==========================================================================
  // BREAK OPERATIONS
  // ==========================================================================

  const unlinkBreak = useCallback((empId, breakId) => {
    const currentSchedule = scheduleRef.current;
    const empScheduleIndex = currentSchedule.findIndex(s => s.employeeId === empId);
    if (empScheduleIndex === -1) return;

    const newSchedule = [...currentSchedule];
    const empBreaks = [...newSchedule[empScheduleIndex].breaks];
    const targetIdx = empBreaks.findIndex(b => b.id === breakId);

    if (targetIdx !== -1) {
      const mergedBreak = empBreaks[targetIdx];
      if (mergedBreak.subBreaks && mergedBreak.subBreaks.length > 0) {
        empBreaks.splice(targetIdx, 1);
        empBreaks.push(...mergedBreak.subBreaks);
        empBreaks.sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));
        newSchedule[empScheduleIndex] = { ...newSchedule[empScheduleIndex], breaks: empBreaks };
        updateSchedule(newSchedule, 'Unlinked Break');
      }
    }
  }, [updateSchedule]);

  // ==========================================================================
  // EMPLOYEE OPERATIONS
  // ==========================================================================

  const handleSwapEmployee = useCallback((newId) => {
    if (!swapCandidate) return;
    const oldId = swapCandidate;
    const newEmp = roster.find(r => r.id === newId);
    if (!newEmp) return;

    const newRole = newEmp.defaultRole || (newEmp.roles && newEmp.roles[0]) || 'Staff';

    updateEmployee(oldId, {
      name: newEmp.name,
      roles: [newRole],
      avatarColor: newEmp.avatarColor ?? null,
      segments: null
    });

    setSwapCandidate(null);
  }, [swapCandidate, roster, updateEmployee]);

  // ==========================================================================
  // UI HANDLERS
  // ==========================================================================

  const handleContainerMouseMove = useCallback((e) => {
    const line = crosshairRef.current;
    if (!containerRef.current || !line) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x > SIDEBAR_WIDTH) {
      line.style.left = `${x}px`;
      line.style.display = 'block';
    } else {
      line.style.display = 'none';
    }
  }, []);

  const handleContainerMouseLeave = useCallback(() => {
    if (crosshairRef.current) crosshairRef.current.style.display = 'none';
  }, []);

  const handleAddEmployee = useCallback((emp) => {
    addEmployee({
      name: emp.name,
      default_role: emp.defaultRole,
      avatarColor: emp.avatarColor,
      startTime: '09:00',
      endTime: '17:00'
    });
    setIsAddMenuOpen(false);
  }, [addEmployee]);

  const handleSyncWhenIWork = useCallback(async (forceRefresh = true) => {
    setIsSyncing(true);
    setSyncStatus(null);
    try {
      const res = await syncFromWhenIWork(planDate, { forceRefresh });
      if (res.errors?.length) {
        setSyncStatus({ type: 'error', message: res.errors[0] });
      } else {
        const parts = [`${res.added} added`, `${res.updated} updated`];
        if (res.newRoster > 0) parts.push(`${res.newRoster} new to roster`);
        if (res.newRoles > 0) parts.push(`${res.newRoles} new roles`);
        if (res.unmatched > 0) parts.push(`${res.unmatched} unmatched`);
        setSyncStatus({ type: 'success', message: `Synced: ${parts.join(', ')}` });
      }
    } catch (e) {
      setSyncStatus({ type: 'error', message: e.message || 'Sync failed' });
    } finally {
      setIsSyncing(false);
    }
  }, [syncFromWhenIWork, planDate]);

  // Auto-sync today or future days that have nothing saved yet (uses cached feed)
  useEffect(() => {
    if (isLoading || isDayLoading || isSyncing) return;
    if (loadedDate !== planDate) return;
    if (!hasFeeds || employees.length > 0) return;
    if (planDate < todayKey || autoSyncedDates.current.has(planDate)) return;
    autoSyncedDates.current.add(planDate);
    const t = setTimeout(() => handleSyncWhenIWork(false), 0);
    return () => clearTimeout(t);
  }, [isLoading, isDayLoading, isSyncing, loadedDate, hasFeeds, employees.length, planDate, todayKey, handleSyncWhenIWork]);

  return (
    <div className="space-y-6 select-none">
      {syncStatus && (
        <div
          className="fixed top-4 right-4 z-50 toast-in"
          role="status"
          aria-live="polite"
          data-testid="sync-toast"
        >
          <div
            className={`flex items-start gap-2 max-w-sm px-4 py-3 rounded-lg shadow-lg text-sm border ${
              syncStatus.type === 'error'
                ? 'text-red-700 bg-red-50 border-red-200'
                : 'text-emerald-700 bg-emerald-50 border-emerald-200'
            }`}
          >
            <RefreshCw className={`w-4 h-4 shrink-0 mt-0.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="flex-1">{syncStatus.message}</span>
            <button
              onClick={() => setSyncStatus(null)}
              className="text-current opacity-50 hover:opacity-100"
              title="Close"
              aria-label="Close sync message"
            >✕</button>
          </div>
        </div>
      )}

      {/* Header Controls */}
      <div className="flex flex-wrap items-center gap-3 bg-white p-3.5 rounded-xl shadow-sm border border-slate-200">
        <div className="flex gap-2 items-center shrink-0">
          <div className="flex items-center h-9 w-56 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
            <button
              onClick={() => shiftDate(-1)}
              disabled={dateLocked}
              className="h-full px-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
              title="Previous day"
              aria-label="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <label className="flex items-center gap-2 px-2 h-full border-x border-slate-200 flex-1 min-w-0" title="Pick the day to plan">
              <CalendarDays className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-sm font-medium text-slate-700 truncate">{planDateLabel}</span>
              <input
                type="date"
                value={planDate}
                onChange={e => goToDate(e.target.value)}
                disabled={dateLocked}
                aria-label="Plan date"
                className="bg-transparent text-sm text-slate-500 focus:outline-none w-[2.2rem] cursor-pointer disabled:cursor-not-allowed"
              />
            </label>
            <button
              onClick={() => shiftDate(1)}
              disabled={dateLocked}
              className="h-full px-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
              title="Next day"
              aria-label="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {!isToday && (
            <Button onClick={() => goToDate(todayKey)} variant="outline" disabled={dateLocked} className="h-9">
              Today
            </Button>
          )}
        </div>

        {/* Coverage Warning Chips */}
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0 min-h-9">
          {breakConflictCount > 0 && (
            <div className="flex items-center gap-2 text-red-600 bg-red-50 px-3 py-1.5 rounded-lg text-sm" title="Breaks take coverage below a rule's minimum — fixable by moving breaks">
              <AlertTriangle className="w-4 h-4" /> {breakConflictCount} break conflict{breakConflictCount === 1 ? '' : 's'}
            </div>
          )}
          {staffingGapCount > 0 && (
            <div className="flex items-center gap-2 text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg text-sm" title="Too few people scheduled for a rule — comes from the shift schedule, not the break plan">
              <AlertTriangle className="w-4 h-4" /> {staffingGapCount} staffing gap{staffingGapCount === 1 ? '' : 's'}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-2 items-center shrink-0">
          <Button
            onClick={() => handleSyncWhenIWork(true)}
            variant="secondary"
            disabled={isSyncing}
            className="flex items-center justify-center gap-2 min-w-[8.75rem]"
            title="Pull the latest shifts, employees, and roles from When I Work"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing…' : 'Sync WIW'}
          </Button>
          <Button onClick={() => updateSchedule([], 'Cleared')} variant="outline" className="text-red-700">
            Clear
          </Button>
          <Button onClick={generateSchedule} className="bg-indigo-600 text-white flex items-center gap-2">
            <Play className="w-4 h-4 fill-current" /> Generate
          </Button>
        </div>
      </div>

      {/* Main Schedule Area + Chronological Break Queue */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <div
          ref={containerRef}
          className="flex-1 min-w-0 w-full bg-white rounded-xl shadow-sm border border-slate-200 relative"
          onMouseMove={handleContainerMouseMove}
          onMouseLeave={handleContainerMouseLeave}
        >
        <Crosshair lineRef={crosshairRef} />

        {isToday && (
          <CurrentTimeIndicator
            currentTime={currentTime}
            getLeftPos={getLeftPos}
            containerWidth={containerWidth}
          />
        )}

        <BreakGuideLine
          dragState={dragState}
          minWidth={minWidth}
          getLeftPos={getLeftPos}
        />

        <TimelineHeader
          hours={hours}
          hourWidth={hourWidth}
          startHour={startHour}
          sortByTime={sortByTime}
          onToggleSort={() => setSortByTime(!sortByTime)}
        />

        {/* Employee Rows */}
        <div className="w-full relative">
          {/* Fixed Shift Details Pop-up (top-right of timeline) */}
          {(() => {
            if (!hoveredShiftEmpId || dragState) return null;
            const hoveredEmp = displayedEmployees.find(e => e.id === hoveredShiftEmpId);
            const hoveredSched = schedule.find(s => s.employeeId === hoveredShiftEmpId);
            if (!hoveredEmp || !hoveredSched) return null;

            const refDate = new Date();
            const parsedRange = parseShiftRange(hoveredEmp.startTime, hoveredEmp.endTime, refDate);
            const isValidShift = Boolean(parsedRange?.start && parsedRange?.end);
            const parsedSegments = isValidShift && Array.isArray(hoveredEmp.segments) && hoveredEmp.segments.length > 0
              ? getEmployeeSegments(hoveredEmp, refDate)
              : null;
            const workedMins = isValidShift ? getTotalWorkedMinutes(hoveredEmp, refDate) : 0;
            const durationHrs = Math.round((workedMins / 60) * 100) / 100;

            return (
              <div className="absolute top-2 right-2 bg-slate-800/95 text-white text-[11px] p-2.5 rounded-lg shadow-lg z-50 w-max min-w-[13.5rem] max-w-xs pointer-events-none border border-slate-700/60">
                <div className="flex items-center justify-center gap-1.5 font-bold border-b border-slate-600 pb-1 mb-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: hoveredEmp.avatarColor || '#94a3b8' }}
                  />
                  <span className="truncate">{hoveredEmp.name}</span>
                  <span className="text-slate-400 font-normal">·</span>
                  <span className="whitespace-nowrap">
                    {hoveredEmp.startTime} – {hoveredEmp.endTime} ({durationHrs}h)
                  </span>
                </div>

                {parsedSegments && parsedSegments.length > 0 && (
                  <div className="space-y-0.5 mb-1.5 pb-1.5 border-b border-slate-700">
                    {parsedSegments.map((seg, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: roleColors?.[seg.roles[0]] || '#94a3b8' }}
                          />
                          <span>{seg.roles[0] || 'Staff'}</span>
                          {seg.note && <span className="text-slate-400">· {seg.note}</span>}
                        </span>
                        <span className="font-mono text-slate-300">
                          {format(seg.start, 'HH:mm')}–{format(seg.end, 'HH:mm')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {hoveredSched.breaks.length === 0 ? (
                  <div className="text-slate-400 italic">No breaks</div>
                ) : (
                  hoveredSched.breaks.map((b, idx) => {
                    const isMeal = b.type === 'meal' || b.type === 'unpaid';
                    const label = b.type === 'merged' ? 'Merged' : (isMeal ? 'Meal' : 'Rest');
                    return (
                      <div key={b.id || idx} className="flex justify-between gap-3">
                        <span className={isMeal ? 'text-orange-200' : 'text-indigo-300'}>
                          {label} ({b.duration}m)
                        </span>
                        <span className="font-mono">
                          {formatHHmm(b.startTime)} – {formatHHmm(b.endTime)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })()}

          <ValidationOverlay
            validationErrors={visibleErrors}
            startHour={startHour}
            hourWidth={hourWidth}
          />
          {employees.length === 0 && (
            <div className="p-12 text-center text-slate-400" data-testid="day-empty-state">
              {isDayLoading || loadedDate !== planDate ? (
                <>Loading {planDateLabel}…</>
              ) : isSyncing ? (
                <>Pulling {planDateLabel} from When I Work…</>
              ) : (
                <>
                  <div className="text-slate-600 font-medium">Nothing scheduled for {planDateLabel} yet.</div>
                  <div className="text-sm mt-1">
                    {planDate < todayKey
                      ? 'No plan was saved for this day.'
                      : hasFeeds
                        ? 'No one has a When I Work shift that day. Sync again later, or add people below.'
                        : 'Add people below, or paste your Store Global Calendar link on the Employees tab to fill days automatically.'}
                  </div>
                </>
              )}
            </div>
          )}

          {displayedEmployees.map(emp => (
            <TimelineRow
              key={emp.id}
              emp={emp}
              empSchedule={schedule.find(s => s.employeeId === emp.id)}
              hours={hours}
              hourWidth={hourWidth}
              minWidth={minWidth}
              startHour={startHour}
              dragState={dragState}
              hoveredBreakId={hoveredBreakId}
              swapCandidate={swapCandidate}
              availableEmployees={availableEmployees}
              roleColors={roleColors}
              getLeftPos={getLeftPos}
              onRemoveEmployee={removeEmployee}
              onSwapCandidate={setSwapCandidate}
              onSwapEmployee={handleSwapEmployee}
              onCreateMouseDown={handleCreateMouseDown}
              onShiftMoveStart={handleShiftMoveStart}
              onShiftResizeStart={handleShiftResizeStart}
              onBreakMouseDown={handleBreakMouseDown}
              onHoverBreak={setHoveredBreakId}
              onLeaveBreak={() => setHoveredBreakId(null)}
              onHoverShift={() => setHoveredShiftEmpId(emp.id)}
              onLeaveShift={() => setHoveredShiftEmpId(prev => (prev === emp.id ? null : prev))}
              onUnlinkBreak={unlinkBreak}
              mergePreview={mergePreview?.empId === emp.id ? mergePreview : null}
              selectedBreak={selectedBreak}
              onSelectBreak={setSelectedBreak}
            />
          ))}
        </div>

        {/* Add Row Section */}
        <div className="relative border-t border-slate-100 p-2 bg-slate-50/50" ref={addMenuRef}>
          <div
            onClick={() => setIsAddMenuOpen(!isAddMenuOpen)}
            className="w-full flex items-center p-2 rounded-md hover:bg-slate-100 cursor-pointer group"
          >
            <div className="shrink-0 flex items-center justify-center" style={{ width: SIDEBAR_WIDTH }}>
              <div className="flex items-center gap-2 text-indigo-600 font-medium text-sm group-hover:text-indigo-700">
                <Plus className="w-4 h-4" /> Add Row
              </div>
            </div>
            <div className="text-xs text-slate-400 italic pl-4 group-hover:text-slate-500">
              Select from Master Roster
            </div>
          </div>

          {isAddMenuOpen && (
            <div className="absolute left-2 bottom-full mb-2 w-64 bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden z-50 flex flex-col max-h-96">
              <div className="p-3 border-b border-slate-100 text-xs font-semibold text-slate-500 bg-slate-50">
                Select Employee
              </div>
              <div className="overflow-y-auto">
                {availableEmployees.length === 0 ? (
                  <div className="p-4 text-center text-slate-400 text-sm italic">
                    All employees added.
                  </div>
                ) : (
                  availableEmployees.map(emp => (
                    <button
                      key={emp.id}
                      onClick={() => handleAddEmployee(emp)}
                      className="w-full text-left px-4 py-3 hover:bg-indigo-50 transition-colors flex flex-col border-b border-slate-50 last:border-0"
                    >
                      <span className="font-medium text-slate-800 text-sm">{emp.name}</span>
                      <span className="text-xs text-slate-500">{emp.defaultRole}</span>
                    </button>
                  ))
                )}
              </div>
              <div className="p-2 border-t border-slate-100 bg-slate-50">
                <Button
                  onClick={() => { setIsAddMenuOpen(false); onNavigate?.('employees'); }}
                  variant="ghost"
                  className="w-full text-xs justify-center h-8 text-indigo-600"
                >
                  Manage Roster
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Role Legend (only roles scheduled on this day) */}
        {scheduledRoles.length > 0 && (
          <div className="border-t border-slate-100 px-4 py-2.5 bg-white flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Roles
            </span>
            {scheduledRoles.map(role => (
              <div key={role} className="flex items-center gap-1.5 text-xs text-slate-700 font-medium">
                <span
                  className="w-3 h-3 rounded-sm shrink-0 border border-black/10"
                  style={{ backgroundColor: roleColors?.[role] || '#94a3b8' }}
                />
                <span>{role}</span>
              </div>
            ))}
          </div>
        )}

        {/* Labor Chart Section */}
        {schedule.length > 0 && (
          <div className="border-t border-slate-100 flex flex-col">
            <div className="p-3 border-b border-slate-100 font-semibold text-slate-700 text-sm bg-slate-50/50">
              Labor Coverage
            </div>
            <div className="w-full">
              <div className="flex overflow-hidden">
                <div className="shrink-0 bg-white border-r border-slate-100" style={{ width: SIDEBAR_WIDTH }} />
                <div className="flex-1 min-w-0 overflow-hidden">
                  <LaborChart
                    employees={employees}
                    schedule={schedule}
                    startHour={startHour}
                    endHour={endHour}
                    rules={coverageRules}
                    roleColors={roleColors}
                    width={timelineWidth}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
        </div>

        {/* Right Column: Chronological Break Queue with live time progress bar */}
        <div className="w-full lg:w-64 xl:w-72 shrink-0 lg:sticky lg:top-6">
          <BreakTimelineList
            schedule={schedule}
            employees={employees}
            currentTime={currentTime}
            planDate={planDate}
            todayKey={todayKey}
            hoveredBreakId={hoveredBreakId}
            selectedBreak={selectedBreak}
            onHoverBreak={setHoveredBreakId}
            onLeaveBreak={() => setHoveredBreakId(null)}
            onSelectBreak={setSelectedBreak}
          />
        </div>
      </div>

      {/* Validation Errors & Activity Log */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {(visibleErrors.length > 0 || dismissedCount > 0) && (
          <div className="bg-amber-50 rounded-xl border border-amber-200 shadow-sm flex flex-col max-h-60">
            <div className="p-3 border-b border-amber-200 bg-amber-100/50 rounded-t-xl sticky top-0 flex items-center justify-between gap-2">
              <h3 className="font-semibold text-amber-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" /> Schedule Conflicts
                <span className="text-xs font-bold bg-amber-200 text-amber-800 px-2 py-0.5 rounded-full">
                  {visibleErrors.length}
                </span>
              </h3>
              <div className="flex items-center gap-3 text-xs">
                {dismissedCount > 0 && (
                  <button onClick={restoreWarnings} className="text-amber-700 hover:text-amber-900 underline" title="Show dismissed warnings again">
                    Show {dismissedCount} dismissed
                  </button>
                )}
                {visibleErrors.length > 0 && (
                  <button onClick={dismissAllWarnings} className="text-amber-700 hover:text-amber-900 font-medium" title="Hide all current warnings (they reappear if the problem changes)">
                    Dismiss all
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-y-auto p-4 space-y-2">
              {visibleErrors.length === 0 && (
                <div className="text-sm text-amber-700/70 italic">All warnings dismissed.</div>
              )}
              {visibleErrors.map((err) => (
                <div
                  key={warningKey(err)}
                  className={`group/warn flex items-start gap-2 text-sm p-2 rounded ${
                    err.kind === 'break' ? 'text-red-700 bg-white/70' : 'text-amber-700 bg-white/40'
                  }`}
                >
                  <span className={`font-mono px-1 rounded h-fit text-xs font-bold ${err.kind === 'break' ? 'bg-red-100' : 'bg-amber-100'}`}>{err.time}</span>
                  <span className="flex-1">{err.message}</span>
                  <button
                    onClick={() => dismissWarning(err)}
                    className="opacity-40 group-hover/warn:opacity-100 hover:text-slate-900 text-xs px-1"
                    title="Dismiss this warning"
                    aria-label="Dismiss warning"
                  >✕</button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="bg-slate-50 rounded-xl border border-slate-200 shadow-sm flex flex-col max-h-60">
          <div className="p-3 border-b border-slate-200 bg-slate-100/50 rounded-t-xl sticky top-0">
            <h3 className="font-semibold text-slate-700 flex items-center gap-2">
              Activity Log
            </h3>
          </div>
          <div className="overflow-y-auto p-4 space-y-2">
            {activityLog.length === 0 && (
              <div className="text-sm text-slate-400 italic">No activity yet.</div>
            )}
            {activityLog.map((log) => (
              <div key={log.id} className="text-sm border-l-2 pl-2 py-0.5 border-indigo-300">
                <span className="text-xs text-slate-400 block">{log.timestamp.toLocaleTimeString()}</span>
                <span className={`text-slate-700 ${log.type === 'warning' ? 'text-amber-600 font-medium' : ''}`}>
                  {log.message}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
