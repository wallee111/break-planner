import React from 'react';
import { addMinutes, differenceInMinutes, format, parse } from 'date-fns';
import { Link, Unlink2 } from 'lucide-react';
import { roundToNearest15, toTimeMs, formatHHmm } from '../../../utils/time';

const formatDuration = (minutes) => {
  if (minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const r = minutes % 60;
  const parts = [];
  if (h > 0) parts.push(`${h}h`);
  if (r > 0) parts.push(`${r}m`);
  return parts.join(' ');
};

const toDate = (v) => (v instanceof Date ? v : parse(v, 'HH:mm', new Date()));

/**
 * Individual break block component with drag, merge, and unlink functionality.
 */
export const BreakBlock = ({
  brk,
  empId,
  empSchedule,
  shiftStart,
  shiftEnd,
  minWidth,
  dragState,
  hoveredBreakId,
  isSelected,
  onSelect,
  onMouseEnter,
  onMouseLeave,
  onMouseDown,
  onUnlink,
  onMerge
}) => {
  const isDragging = dragState?.type === 'MOVE_BREAK' && dragState.breakId === brk.id;
  const isHovering = hoveredBreakId === brk.id;

  const breakStartDate = toDate(brk.startTime);
  const breakEndDate = toDate(brk.endTime);

  // Calculate visual position (clamped to [shiftStart, shiftEnd - duration])
  let visualLeft;
  let displayTime = '';
  let activeStart = breakStartDate;

  if (isDragging) {
    const dX = dragState.currentX - dragState.initialX;
    const rawTime = addMinutes(dragState.originalStartTime, dX / minWidth);
    let snappedTime = roundToNearest15(rawTime);
    const latestStart = addMinutes(shiftEnd, -brk.duration);
    if (snappedTime < shiftStart) snappedTime = shiftStart;
    if (snappedTime > latestStart) snappedTime = latestStart;
    activeStart = snappedTime;
    visualLeft = differenceInMinutes(snappedTime, shiftStart) * minWidth;
    displayTime = format(snappedTime, 'HH:mm');
  } else {
    visualLeft = differenceInMinutes(breakStartDate, shiftStart) * minWidth;
    displayTime = formatHHmm(breakStartDate);
  }

  const width = brk.duration * minWidth;

  const getBreakClasses = () => {
    if (brk.type === 'merged') {
      return 'bg-indigo-50 border-2 border-dashed border-indigo-400 text-indigo-700 z-20';
    }
    if (brk.type === 'paid') {
      return 'bg-indigo-100 border-indigo-200 text-indigo-700';
    }
    return 'bg-orange-100 border-orange-200 text-orange-700';
  };

  // Find immediately following break within 30 minutes for clickable Merge action
  const mergeCandidate = (() => {
    if (isDragging || (!isHovering && !isSelected) || !empSchedule?.breaks) return null;
    const sortedOthers = [...empSchedule.breaks]
      .filter(b => b.id !== brk.id)
      .sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));
    const myEndMs = breakEndDate.getTime();
    const next = sortedOthers.find(b => toTimeMs(b.startTime) >= myEndMs - 5 * 60000);
    if (!next) return null;
    const gapMins = differenceInMinutes(toDate(next.startTime), breakEndDate);
    if (gapMins <= 30 && gapMins >= -5) {
      return { next, gapMins };
    }
    return null;
  })();

  // Render gap measurements during drag
  const renderDragOverlay = () => {
    if (!isDragging) return null;

    const sTime = activeStart;
    const sEnd = addMinutes(sTime, brk.duration);

    const sortedOthers = [...(empSchedule?.breaks || [])]
      .filter(b => b.id !== brk.id)
      .sort((a, b) => toTimeMs(a.startTime) - toTimeMs(b.startTime));

    let pEnd = shiftStart;
    let nStart = shiftEnd;

    const currentStartMs = sTime.getTime();
    const currentEndMs = sEnd.getTime();

    for (const other of sortedOthers) {
      const oStart = toDate(other.startTime);
      const oEnd = toDate(other.endTime);

      if (oEnd.getTime() <= currentStartMs && oEnd.getTime() > pEnd.getTime()) {
        pEnd = oEnd;
      }
      if (oStart.getTime() >= currentEndMs && oStart.getTime() < nStart.getTime()) {
        nStart = oStart;
      }
    }

    const lGap = differenceInMinutes(sTime, pEnd);
    const rGap = differenceInMinutes(nStart, sEnd);
    const lgTx = formatDuration(lGap);
    const rgTx = formatDuration(rGap);

    return (
      <>
        {lgTx && (
          <div
            className="absolute right-full top-0 bottom-0 flex items-center justify-center pointer-events-none"
            style={{ width: lGap * minWidth }}
          >
            <div className="w-full h-px bg-indigo-300 absolute top-1/2" />
            <span className="bg-white px-1 text-[10px] font-medium text-indigo-500 relative z-10">
              {lgTx}
            </span>
          </div>
        )}

        {rgTx && (
          <div
            className="absolute left-full top-0 bottom-0 flex items-center justify-center pointer-events-none"
            style={{ width: rGap * minWidth }}
          >
            <div className="w-full h-px bg-indigo-300 absolute top-1/2" />
            <span className="bg-white px-1 text-[10px] font-medium text-indigo-500 relative z-10">
              {rgTx}
            </span>
          </div>
        )}
      </>
    );
  };

  const handleClick = (e) => {
    e.stopPropagation();
    if (onSelect) onSelect();
  };

  const selectionClasses = isSelected ? 'ring-2 ring-indigo-500 ring-offset-1' : '';

  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={onMouseDown}
      onClick={handleClick}
      className={`absolute top-1 bottom-1 rounded-md shadow-sm border flex items-center justify-center text-[10px] font-bold cursor-grab active:cursor-grabbing ${getBreakClasses()} ${selectionClasses}`}
      style={{
        left: visualLeft,
        width: width,
        transition: isDragging ? 'none' : 'all 0.2s ease',
        zIndex: (isDragging || isHovering || isSelected) ? 50 : 10
      }}
      title={`${brk.type} break${isSelected ? ' (Use ← → to move, Tab for next, Esc to deselect)' : ''}`}
    >
      {/* Unlink button for merged breaks */}
      {(isHovering || isSelected) && !isDragging && brk.type === 'merged' && (
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onUnlink(empId, brk.id);
          }}
          className="absolute -top-2 -right-2 bg-white text-slate-400 hover:text-red-500 rounded-full p-0.5 shadow-sm border border-slate-200 z-[60] flex items-center justify-center w-5 h-5"
          title="Unlink merged breaks"
        >
          <Unlink2 className="w-3 h-3" />
        </button>
      )}

      {/* Merge button when another break is adjacent (≤30m away) */}
      {mergeCandidate && (
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onMerge(empId, brk, mergeCandidate.next);
          }}
          className="absolute top-1/2 -translate-y-1/2 -right-3 z-[60] bg-white border border-indigo-200 rounded-full p-1 shadow-sm hover:scale-110 hover:border-indigo-500 transition-all text-indigo-500 hover:text-indigo-700"
          title="Merge with next break"
        >
          <Link className="w-3 h-3" />
        </button>
      )}

      {/* Duration label */}
      {brk.duration}

      {/* Time tooltip on hover */}
      {isHovering && !isDragging && (
        <div className="absolute bottom-full left-0 flex flex-col items-center pb-1 -translate-x-1/2 pointer-events-none">
          <div className="bg-white text-indigo-600 text-[10px] font-bold px-1.5 py-0.5 rounded shadow-sm border border-indigo-100 mb-0.5 whitespace-nowrap">
            {displayTime}
          </div>
          <div className="w-px h-8 bg-indigo-500" />
        </div>
      )}

      {/* Drag overlay with gap measurements */}
      {renderDragOverlay()}
    </div>
  );
};
