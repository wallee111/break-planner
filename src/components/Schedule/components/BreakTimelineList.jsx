import React, { useMemo } from 'react';
import { format } from 'date-fns';
import { Clock, Check } from 'lucide-react';
import { buildChronologicalBreaks, computeBreakProgress, formatCountdown } from '../../../utils/breakList';

/**
 * Chronological vertical break queue placed beside the timeline.
 * Includes a vertical time progress rail on the left edge that advances toward
 * the next break as the day progresses, showing completed, active, and upcoming
 * breaks at a glance.
 */
export const BreakTimelineList = ({
  schedule,
  employees,
  currentTime,
  planDate,
  todayKey,
  hoveredBreakId,
  selectedBreak,
  onHoverBreak,
  onLeaveBreak,
  onSelectBreak
}) => {
  const isToday = planDate === todayKey;

  const items = useMemo(
    () => buildChronologicalBreaks(schedule, employees, currentTime, planDate, todayKey),
    [schedule, employees, currentTime, planDate, todayKey]
  );

  const { progress, nextIndex, minutesUntilNext, completedCount, activeCount } = useMemo(
    () => computeBreakProgress(items, employees, currentTime, planDate, todayKey),
    [items, employees, currentTime, planDate, todayKey]
  );

  const nextBreak = nextIndex >= 0 ? items[nextIndex] : null;
  const progressPct = Math.round(progress * 1000) / 10;

  return (
    <section
      className="bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col overflow-hidden"
      aria-label="Chronological break schedule"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/50 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-700 text-sm flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-indigo-500" />
            Break Queue
          </h3>
          <div className="flex items-center gap-2 text-xs">
            {isToday && (
              <span className="font-mono font-semibold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                {format(currentTime, 'HH:mm')}
              </span>
            )}
            {items.length > 0 && (
              <span className="text-slate-500 font-medium">
                {isToday || planDate < todayKey ? `${completedCount}/${items.length}` : `${items.length} total`}
              </span>
            )}
          </div>
        </div>

        {/* Live summary line when viewing today */}
        {isToday && items.length > 0 && (
          <div className="text-xs flex items-center gap-1.5">
            {activeCount > 0 ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {activeCount} on break now
              </span>
            ) : nextBreak ? (
              <span className="text-slate-500 truncate">
                Next: <strong className="text-slate-700 font-medium">{nextBreak.employeeName}</strong>{' '}
                <span className="text-indigo-600 font-medium">{formatCountdown(minutesUntilNext)}</span>
              </span>
            ) : (
              <span className="text-emerald-600 font-medium">All breaks completed</span>
            )}
          </div>
        )}
      </div>

      {/* Body */}
      {items.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-400 italic">
          No breaks scheduled for this day yet.
        </div>
      ) : (
        <div className="overflow-y-auto max-h-[600px] py-2">
          {/* Inner container has exact N * 56px (h-14) height so rail progress aligns with row centers */}
          <div className="relative">
            {/* Background track */}
            <div
              className="absolute left-4 top-0 bottom-0 w-1 -translate-x-1/2 bg-slate-100 rounded-full pointer-events-none"
              aria-hidden="true"
            />

            {/* Filled time progress bar */}
            <div
              className="absolute left-4 top-0 w-1 -translate-x-1/2 bg-indigo-500 rounded-full transition-[height] duration-500 ease-out pointer-events-none"
              style={{ height: `${progressPct}%` }}
              aria-hidden="true"
              data-testid="break-progress-bar"
            />

            {/* Leading-edge live clock indicator */}
            {isToday && progress > 0 && progress < 1 && (
              <div
                className="absolute left-4 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-600 ring-4 ring-indigo-100 z-20 pointer-events-none transition-[top] duration-500 ease-out"
                style={{ top: `${progressPct}%` }}
                aria-hidden="true"
              />
            )}

            {/* Chronological break rows */}
            {items.map((item, idx) => {
              const isDone = item.status === 'done';
              const isActive = item.status === 'active';
              const isNext = isToday && idx === nextIndex;
              const isHovered = hoveredBreakId === item.id;
              const isSelected = selectedBreak?.empId === item.employeeId && selectedBreak?.breakId === item.id;
              const isMeal = item.type === 'meal' || item.type === 'unpaid';

              return (
                <button
                  key={`${item.employeeId}-${item.id}`}
                  type="button"
                  onMouseEnter={() => onHoverBreak?.(item.id)}
                  onMouseLeave={() => onLeaveBreak?.()}
                  onClick={() => onSelectBreak?.({ empId: item.employeeId, breakId: item.id })}
                  className={`relative w-full h-14 pl-8 pr-3 text-left flex items-center justify-between gap-2 transition-colors border-b border-slate-50 last:border-b-0 ${
                    isSelected
                      ? 'bg-indigo-50/90'
                      : isActive
                        ? 'bg-emerald-50/70 hover:bg-emerald-50'
                        : isNext
                          ? 'bg-indigo-50/40 hover:bg-indigo-50/70'
                          : isHovered
                            ? 'bg-slate-50'
                            : 'hover:bg-slate-50/70'
                  }`}
                >
                  {/* Milestone dot centered on the vertical rail */}
                  <span
                    className={`absolute left-4 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex items-center justify-center rounded-full transition-colors ${
                      isDone
                        ? 'w-3.5 h-3.5 bg-indigo-500 text-white'
                        : isActive
                          ? 'w-3.5 h-3.5 bg-emerald-500 ring-4 ring-emerald-100'
                          : isNext
                            ? 'w-3 h-3 bg-white border-2 border-indigo-500'
                            : 'w-2.5 h-2.5 bg-white border-2 border-slate-300'
                    }`}
                    aria-hidden="true"
                  >
                    {isDone && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>

                  {/* Employee name + start/back time */}
                  <div className={`min-w-0 flex-1 ${isDone ? 'opacity-55' : ''}`}>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.avatarColor || '#94a3b8' }}
                      />
                      <span
                        className={`text-xs font-semibold truncate ${
                          isDone ? 'text-slate-500 line-through' : 'text-slate-800'
                        }`}
                      >
                        {item.employeeName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-mono text-slate-600">
                      <span className={isActive ? 'text-emerald-700 font-semibold' : ''}>
                        {item.startLabel} – {item.endLabel}
                      </span>
                      <span
                        className={`font-sans text-[10px] font-medium px-1.5 py-px rounded ${
                          isMeal
                            ? 'bg-orange-100 text-orange-700'
                            : item.type === 'merged'
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.duration}m
                      </span>
                    </div>
                  </div>

                  {/* Right status cue */}
                  <div className="shrink-0 text-right">
                    {isActive && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                        On break
                      </span>
                    )}
                    {isNext && !isActive && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-100 text-indigo-700">
                        Next
                      </span>
                    )}
                    {isDone && (
                      <span className="text-[10px] font-medium text-slate-400">
                        Done
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
