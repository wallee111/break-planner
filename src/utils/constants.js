/**
 * Shared constants for the Break Planner application.
 */

// Layout constants
export const SIDEBAR_WIDTH = 192; // w-48 = 12rem = 192px

// Default timeline view range (auto-expands if shifts start earlier or end later)
export const DEFAULT_VIEW_RANGE = { start: 8, end: 20 };

// Drag operation types
export const DRAG_TYPES = {
  CREATE_SHIFT: 'CREATE_SHIFT',
  MOVE_SHIFT: 'MOVE_SHIFT',
  RESIZE_START: 'RESIZE_START',
  RESIZE_END: 'RESIZE_END',
  MOVE_BREAK: 'MOVE_BREAK'
};
