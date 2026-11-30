import React from 'react';
import { ArrowUpDown } from 'lucide-react';
import { SIDEBAR_WIDTH } from '../../../utils/constants';

/**
 * Header row for the timeline showing hour labels and sort controls.
 */
export const TimelineHeader = ({
  hours,
  hourWidth,
  startHour,
  sortByTime,
  onToggleSort
}) => {
  return (
    <div className="h-10 border-b border-slate-100 flex sticky left-0 w-full bg-slate-50/50 rounded-t-xl overflow-hidden">
      {/* Sidebar Header */}
      <div
        className="shrink-0 sticky left-0 bg-white z-10 border-r border-slate-100 flex items-center justify-between px-3 font-semibold text-slate-500 text-xs uppercase tracking-wider"
        style={{ width: SIDEBAR_WIDTH }}
      >
        <span>Team Member</span>
        <button
          onClick={onToggleSort}
          className={`p-1 rounded hover:bg-slate-100 transition-colors ${
            sortByTime ? 'text-indigo-600 bg-indigo-50' : 'text-slate-400'
          }`}
          title="Sort by Start Time"
        >
          <ArrowUpDown className="w-3 h-3" />
        </button>
      </div>

      {/* Hour Labels */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        {hours.map((h, idx) => {
          const isLast = idx === hours.length - 1;
          return (
            <div
              key={h}
              className={`absolute top-0 bottom-0 text-[11px] text-slate-400 pt-2.5 font-medium whitespace-nowrap ${
                isLast ? 'right-0 pr-1.5 text-right' : 'border-l border-slate-100 pl-1'
              }`}
              style={isLast ? undefined : { left: (h - startHour) * hourWidth }}
            >
              {h % 24}:00
            </div>
          );
        })}
      </div>
    </div>
  );
};
