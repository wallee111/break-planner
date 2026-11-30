import React from 'react';
import { addMinutes, format } from 'date-fns';
import { SIDEBAR_WIDTH } from '../../../utils/constants';
import { roundToNearest15 } from '../../../utils/time';

/**
 * Displays a vertical guide line showing the snapped time position during break dragging.
 */
export const BreakGuideLine = ({ dragState, minWidth, getLeftPos }) => {
  if (dragState?.type !== 'MOVE_BREAK') {
    return null;
  }

  const dX = dragState.currentX - dragState.initialX;
  const rawTime = addMinutes(dragState.originalStartTime, dX / minWidth);
  let snappedTime = roundToNearest15(rawTime);
  if (dragState.shiftStart && snappedTime < dragState.shiftStart) {
    snappedTime = dragState.shiftStart;
  }
  if (dragState.shiftEnd) {
    const latestStart = addMinutes(dragState.shiftEnd, -dragState.duration);
    if (snappedTime > latestStart) snappedTime = latestStart;
  }
  const leftPos = getLeftPos(snappedTime) + SIDEBAR_WIDTH;

  return (
    <div
      className="absolute top-0 bottom-0 w-px bg-indigo-600 z-50 pointer-events-none"
      style={{ left: leftPos }}
    >
      <div className="absolute top-0 -translate-x-1/2 bg-indigo-600 text-white text-[10px] px-1.5 py-0.5 rounded-b font-bold">
        {format(snappedTime, 'HH:mm')}
      </div>
    </div>
  );
};
