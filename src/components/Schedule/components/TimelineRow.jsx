import React from 'react';
import { addMinutes, differenceInMinutes, format } from 'date-fns';
import { Trash2, RotateCw } from 'lucide-react';
import { BreakBlock } from './BreakBlock';
import { SIDEBAR_WIDTH } from '../../../utils/constants';
import { parseShiftRange } from '../../../utils/time';
import { getEmployeeSegments, getTotalWorkedMinutes } from '../../../utils/scheduler';

/**
 * Single employee row in the timeline view.
 * Renders multi-segment role-switching shifts as color-coded blocks within the
 * day's shift span, while keeping breaks interactive across the full shift.
 */
export const TimelineRow = ({
  emp,
  empSchedule,
  hours,
  hourWidth,
  minWidth,
  startHour,
  dragState,
  hoveredBreakId,
  swapCandidate,
  availableEmployees,
  roleColors,
  getLeftPos,
  onRemoveEmployee,
  onSwapCandidate,
  onSwapEmployee,
  onCreateMouseDown,
  onShiftMoveStart,
  onShiftResizeStart,
  onBreakMouseDown,
  onHoverBreak,
  onLeaveBreak,
  onHoverShift,
  onLeaveShift,
  onUnlinkBreak,
  mergePreview,
  selectedBreak,
  onSelectBreak
}) => {
  const refDate = new Date();
  const parsedRange = parseShiftRange(emp.startTime, emp.endTime, refDate);
  const shiftStart = parsedRange?.start || null;
  const shiftEnd = parsedRange?.end || null;
  const isValidShift = Boolean(shiftStart && shiftEnd);

  // Parsed role segments (only render multi-segment blocks when >1 segment exists)
  const parsedSegments = isValidShift && Array.isArray(emp.segments) && emp.segments.length > 0
    ? getEmployeeSegments(emp, refDate)
    : null;

  // Calculate visual positions with drag adjustments
  let visualStart = shiftStart;
  let visualEnd = shiftEnd;
  let dragDeltaMins = 0;

  if (isValidShift && dragState && dragState.empId === emp.id) {
    const minWidthVal = dragState.minWidth || minWidth;
    const diffPx = dragState.currentX - dragState.startX;
    dragDeltaMins = Math.round((diffPx / minWidthVal) / 15) * 15;

    if (dragState.type === 'MOVE_SHIFT') {
      visualStart = addMinutes(dragState.originalStart, dragDeltaMins);
      visualEnd = addMinutes(dragState.originalEnd, dragDeltaMins);
    } else if (dragState.type === 'RESIZE_START') {
      visualStart = addMinutes(dragState.originalStart, dragDeltaMins);
    } else if (dragState.type === 'RESIZE_END') {
      visualEnd = addMinutes(dragState.originalEnd, dragDeltaMins);
    }
  }

  const startLeft = visualStart ? getLeftPos(visualStart) : 0;
  const spanMins = (visualStart && visualEnd) ? differenceInMinutes(visualEnd, visualStart) : 0;
  const width = (spanMins / 60) * hourWidth;

  // Show actual worked hours (excludes off-duty gaps on split shifts)
  const workedMins = isValidShift
    ? (dragState?.empId === emp.id && (dragState.type === 'RESIZE_START' || dragState.type === 'RESIZE_END')
      ? Math.max(0, spanMins)
      : getTotalWorkedMinutes(emp, refDate))
    : 0;
  const durationHrs = Math.round((workedMins / 60) * 100) / 100;

  const primaryRole = emp.roles?.[0];
  const roleColor = roleColors?.[primaryRole] || '#94a3b8';
  const hasShift = Boolean(empSchedule && isValidShift);
  const hasMultiSegments = Boolean(parsedSegments && parsedSegments.length > 1 && !(dragState?.empId === emp.id && (dragState.type === 'RESIZE_START' || dragState.type === 'RESIZE_END')));

  return (
    <div className="flex h-16 border-b border-slate-50 hover:bg-slate-50/50 transition-colors group relative hover:z-30">
      {/* Sidebar */}
      <div
        className="shrink-0 sticky left-0 bg-white z-10 border-r border-slate-100 p-3 flex flex-col justify-center shadow-[4px_0_12px_-4px_rgba(0,0,0,0.05)] group/idx"
        style={{ width: SIDEBAR_WIDTH }}
      >
        <div className="flex justify-between items-start gap-1">
          <div className="relative overflow-visible min-w-0 flex-1">
            {/* Employee Name with Swap */}
            <div
              className="font-medium text-slate-800 text-sm truncate cursor-pointer hover:text-indigo-600 flex items-center gap-1 group/name"
              onClick={(e) => {
                e.stopPropagation();
                onSwapCandidate(swapCandidate === emp.id ? null : emp.id);
              }}
              title="Click to swap employee"
            >
              <div
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-slate-200"
                style={{ backgroundColor: emp.avatarColor || '#e2e8f0' }}
              />
              <span className="truncate">{emp.name}</span>
              <RotateCw className="w-3 h-3 shrink-0 opacity-0 group-hover/name:opacity-100 transition-opacity text-slate-400" />
            </div>

            {/* Swap Popover */}
            {swapCandidate === emp.id && (
              <div className="absolute top-full left-0 mt-1 w-48 bg-white border border-slate-200 shadow-xl rounded-lg z-[100] overflow-hidden animate-in fade-in zoom-in-95">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-100 text-xs font-semibold text-slate-500 uppercase">
                  Swap with...
                </div>
                <div className="max-h-48 overflow-y-auto">
                  {availableEmployees.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-slate-400 italic">No available employees</div>
                  ) : (
                    availableEmployees.map(r => (
                      <button
                        key={r.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSwapEmployee(r.id);
                        }}
                        className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 transition-colors flex items-center justify-between"
                      >
                        <span className="truncate">{r.name}</span>
                        <span className="text-[10px] text-slate-400 bg-white border border-slate-100 px-1 rounded shrink-0 ml-1">
                          {r.defaultRole}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Shift time and worked duration */}
            {hasShift && (
              <div className="flex items-center gap-1.5 mt-1">
                <span className="text-[11px] font-mono text-slate-400">
                  {emp.startTime}–{emp.endTime}
                </span>
                <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                  {durationHrs}h
                </span>
              </div>
            )}
          </div>

          {/* Remove button */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRemoveEmployee(emp.id);
            }}
            className="opacity-0 group-hover/idx:opacity-100 text-slate-300 hover:text-red-500 transition-opacity shrink-0"
            title="Remove from day"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Timeline Interactive Area */}
      <div
        className="relative flex-1 min-w-0 h-full cursor-crosshair"
        onMouseDown={(e) => onCreateMouseDown(e, emp.id, empSchedule)}
      >
        {/* Grid Lines */}
        {hours.slice(0, -1).map(h => (
          <div
            key={h}
            className="absolute top-0 bottom-0 border-l border-slate-100 pointer-events-none"
            style={{ left: (h - startHour) * hourWidth }}
          />
        ))}

        {/* Ghost (Creation Preview) */}
        {dragState?.type === 'CREATE_SHIFT' && dragState.empId === emp.id && (
          <div
            className="absolute top-3 bottom-3 rounded-lg border-2 border-dashed border-indigo-400 bg-indigo-50 opacity-70 pointer-events-none z-20 flex items-center justify-center text-xs font-bold text-indigo-500"
            style={{
              left: getLeftPos(dragState.startTime),
              width: (differenceInMinutes(dragState.tempEndTime, dragState.startTime) / 60) * hourWidth
            }}
          >
            {format(dragState.startTime, 'HH:mm')} - {format(dragState.tempEndTime, 'HH:mm')} ({Math.round(differenceInMinutes(dragState.tempEndTime, dragState.startTime) / 60 * 100) / 100}h)
          </div>
        )}

        {/* Shift Block */}
        {empSchedule && width > 0 && (
          <div
            className="absolute top-3 bottom-3 rounded-lg opacity-95 group/shift"
            style={{
              left: startLeft,
              width: width,
              backgroundColor: hasMultiSegments ? 'transparent' : roleColor,
              border: hasMultiSegments ? 'none' : `1px solid ${roleColor}`,
              cursor: 'move'
            }}
            onMouseDown={(e) => onShiftMoveStart(e, emp.id, shiftStart, shiftEnd)}
            onMouseEnter={onHoverShift}
            onMouseLeave={onLeaveShift}
          >
            {/* Multi-segment colored role blocks (shows exact role windows & leaves off-duty gaps transparent) */}
            {hasMultiSegments && parsedSegments.map((seg, idx) => {
              const segLeft = differenceInMinutes(seg.start, shiftStart) * minWidth;
              const segWidth = Math.max(2, differenceInMinutes(seg.end, seg.start) * minWidth);
              const segRole = seg.roles[0];
              const segColor = roleColors?.[segRole] || '#94a3b8';
              const isFirst = idx === 0;
              const isLast = idx === parsedSegments.length - 1;
              return (
                <div
                  key={`${segRole}-${idx}`}
                  className="absolute top-0 bottom-0 pointer-events-none"
                  style={{
                    left: segLeft,
                    width: segWidth,
                    backgroundColor: segColor,
                    borderTopLeftRadius: isFirst ? '0.5rem' : '0.125rem',
                    borderBottomLeftRadius: isFirst ? '0.5rem' : '0.125rem',
                    borderTopRightRadius: isLast ? '0.5rem' : '0.125rem',
                    borderBottomRightRadius: isLast ? '0.5rem' : '0.125rem',
                    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.35)'
                  }}
                />
              );
            })}

            {/* Resize Handles */}
            <div
              className="absolute left-0 top-0 bottom-0 w-2 cursor-w-resize z-20 hover:bg-black/10 transition-colors rounded-l-lg"
              onMouseDown={(e) => onShiftResizeStart(e, emp.id, 'START', shiftStart, shiftEnd)}
            />
            <div
              className="absolute right-0 top-0 bottom-0 w-2 cursor-e-resize z-20 hover:bg-black/10 transition-colors rounded-r-lg"
              onMouseDown={(e) => onShiftResizeStart(e, emp.id, 'END', shiftStart, shiftEnd)}
            />

            {/* Break Blocks */}
            {empSchedule?.breaks.map(brk => {
              let mergeRole = null;
              if (mergePreview) {
                if (brk.id === mergePreview.draggedBreakId) {
                  mergeRole = mergePreview.side;
                } else if (brk.id === mergePreview.targetBreakId) {
                  mergeRole = mergePreview.side === 'left' ? 'right' : 'left';
                }
              }
              return (
                <BreakBlock
                  key={brk.id}
                  brk={brk}
                  empId={emp.id}
                  empSchedule={empSchedule}
                  shiftStart={shiftStart}
                  shiftEnd={shiftEnd}
                  minWidth={minWidth}
                  dragState={dragState}
                  hoveredBreakId={hoveredBreakId}
                  isSelected={selectedBreak?.empId === emp.id && selectedBreak?.breakId === brk.id}
                  onSelect={() => onSelectBreak({ empId: emp.id, breakId: brk.id })}
                  onMouseEnter={() => onHoverBreak(brk.id)}
                  onMouseLeave={() => onLeaveBreak()}
                  onMouseDown={(e) => onBreakMouseDown(e, brk, emp.id, shiftStart, shiftEnd)}
                  onUnlink={onUnlinkBreak}
                  mergeRole={mergeRole}
                />
              );
            })}

            {/* Combined outer border preview when holding a dragged break next to another for 0.2s */}
            {mergePreview && shiftStart && (
              <div
                className="absolute top-1 bottom-1 rounded-md border-2 border-dashed border-indigo-500 ring-2 ring-indigo-400/40 bg-indigo-50/15 pointer-events-none z-[55]"
                style={{
                  left: differenceInMinutes(mergePreview.mergedStart, shiftStart) * minWidth,
                  width: differenceInMinutes(mergePreview.mergedEnd, mergePreview.mergedStart) * minWidth
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
