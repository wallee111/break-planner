import React, { useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';
import { parse, setHours, setMinutes, format } from 'date-fns';
import { getEmployeeSegments } from '../../utils/scheduler';

const CHART_HEIGHT = 160;
const CHART_MARGIN = { top: 10, right: 0, left: 0, bottom: 0 };
const AXIS_TICK = { fontSize: 10, fill: '#64748b' };
const X_PADDING = { left: 0, right: 0 };
const TOOLTIP_CURSOR = { stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '3 3' };
const formatTick = (t) => format(t, 'HH:mm');

const LaborChartImpl = ({ employees, schedule, startHour, endHour, rules = [], roleColors = {}, width }) => {
    // Collect all unique roles present across employees and their shift segments
    const allRoles = useMemo(() => {
        const roles = new Set();
        if (employees) {
            employees.forEach(e => {
                if (Array.isArray(e.segments) && e.segments.length > 0) {
                    e.segments.forEach(seg => { if (seg.role) roles.add(seg.role); });
                } else if (e.roles && e.roles.length > 0) {
                    roles.add(e.roles[0]);
                } else if (e.default_role) {
                    roles.add(e.default_role);
                } else {
                    roles.add('Staff');
                }
            });
        }
        return Array.from(roles);
    }, [employees]);

    // Generate data points for every 15 minutes
    const { data, ticks, domain } = useMemo(() => {
        const chartData = [];
        const today = new Date();
        today.setSeconds(0, 0);
        const start = setMinutes(setHours(today, startHour), 0);
        const startMs = start.getTime();
        const totalMinutes = (endHour - startHour) * 60;
        const endMs = startMs + totalMinutes * 60000;

        const tickValues = [];
        for (let t = startMs; t <= endMs; t += 3600000) {
            tickValues.push(t);
        }

        // Pre-parse segments and schedule lookup once per render
        const schedByEmp = new Map((schedule || []).map(s => [s.employeeId, s]));
        const empEntries = (employees || []).map(emp => ({
            emp,
            empSchedule: schedByEmp.get(emp.id),
            segments: getEmployeeSegments(emp, today)
        })).filter(x => x.empSchedule && x.segments.length > 0);

        for (let m = 0; m < totalMinutes; m += 15) {
            const currentPoint = new Date(startMs + m * 60000);
            const ts = currentPoint.getTime();
            const displayTimeStr = format(currentPoint, 'HH:mm');

            const pointData = {
                timestamp: ts,
                time: displayTimeStr,
                label: displayTimeStr,
                total: 0,
                onBreak: 0
            };
            allRoles.forEach(r => pointData[r] = 0);

            for (const { emp, empSchedule, segments } of empEntries) {
                const activeSeg = segments.find(seg => currentPoint >= seg.start && currentPoint < seg.end);
                if (!activeSeg) continue;

                let onBreak = false;
                if (empSchedule.breaks) {
                    for (const brk of empSchedule.breaks) {
                        const getStr = (d) => d instanceof Date ? format(d, 'HH:mm') : d;
                        const rangeStartStr = getStr(brk.startTime);
                        const rangeEndStr = getStr(brk.endTime);

                        const breakStart = parse(rangeStartStr, 'HH:mm', currentPoint);
                        let breakEnd = parse(rangeEndStr, 'HH:mm', currentPoint);

                        if (breakEnd < breakStart) {
                            breakEnd = setMinutes(setHours(breakStart, 0), 0);
                            breakEnd.setDate(breakEnd.getDate() + 1);
                            breakEnd = parse(rangeEndStr, 'HH:mm', breakEnd);
                        }

                        if (currentPoint >= breakStart && currentPoint < breakEnd) {
                            onBreak = true;
                            break;
                        }
                    }
                }

                if (onBreak) {
                    pointData.onBreak++;
                } else {
                    const role = activeSeg.roles[0] || (emp.roles && emp.roles[0]) || emp.default_role || 'Staff';
                    pointData[role] = (pointData[role] || 0) + 1;
                    pointData.total++;
                }
            }

            chartData.push(pointData);

            // Gap point (14 mins later, 0 value) for crisp 15-min bar blocks
            const gapData = {
                timestamp: ts + 14 * 60000,
                time: displayTimeStr,
                label: '',
                total: 0,
                onBreak: 0
            };
            allRoles.forEach(r => gapData[r] = 0);
            chartData.push(gapData);
        }

        return { data: chartData, ticks: tickValues, domain: [startMs, endMs] };
    }, [employees, schedule, startHour, endHour, allRoles]);

    const minStaffRules = useMemo(
        () => rules.filter(r => r.type === 'min_staff').map(rule => {
            const roleList = Array.isArray(rule.roles) && rule.roles.length > 0
                ? rule.roles
                : (rule.role ? [rule.role] : ['Any']);
            return {
                count: rule.count,
                label: {
                    value: `Min: ${rule.count} (${roleList.join(rule.operator === 'AND' ? ' & ' : '/')})`,
                    position: 'insideTopRight',
                    fill: '#ef4444',
                    fontSize: 10,
                    dy: -10
                }
            };
        }),
        [rules]
    );

    if (!employees || employees.length === 0) return null;
    if (!width || width <= 0) return <div style={{ height: CHART_HEIGHT }} />;

    return (
        <div className="w-full" style={{ height: CHART_HEIGHT }}>
            <AreaChart width={width} height={CHART_HEIGHT} data={data} margin={CHART_MARGIN}>
                <CartesianGrid strokeDasharray="3 3" vertical={true} stroke="#e2e8f0" horizontal={true} />
                <XAxis
                    dataKey="timestamp"
                    type="number"
                    domain={domain}
                    ticks={ticks}
                    tickFormatter={formatTick}
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    padding={X_PADDING}
                />
                <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={AXIS_TICK}
                    allowDecimals={false}
                    orientation="right"
                    width={20}
                />
                <Tooltip content={<CustomTooltip />} cursor={TOOLTIP_CURSOR} />

                {allRoles.map((role) => (
                    <Area
                        key={role}
                        type="stepAfter"
                        dataKey={role}
                        stackId="1"
                        stroke="none"
                        fill={roleColors[role] || '#6366f1'}
                        fillOpacity={0.6}
                    />
                ))}

                <Area
                    type="stepAfter"
                    dataKey="onBreak"
                    stackId="1"
                    stroke="none"
                    fill="#94a3b8"
                    fillOpacity={0.5}
                />

                {minStaffRules.map((rule, idx) => (
                    <ReferenceLine
                        key={idx}
                        y={rule.count}
                        stroke="#ef4444"
                        strokeDasharray="3 3"
                        ifOverflow="extendDomain"
                        label={rule.label}
                    />
                ))}
            </AreaChart>
        </div>
    );
};

export const LaborChart = React.memo(LaborChartImpl);

const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
        const data = payload[0].payload;
        if (data.total === 0 && data.onBreak === 0) return null;

        return (
            <div className="bg-slate-800 text-white text-xs rounded-md shadow-xl p-3 border border-slate-700 min-w-[120px] z-50">
                <div className="font-bold mb-2 text-center border-b border-slate-600 pb-1">{data.time}</div>
                <div className="space-y-1.5">
                    <div className="flex justify-between items-center">
                        <div className="flex items-center gap-1.5 opacity-90">
                            <div className="w-1.5 h-1.5 rounded-full bg-indigo-400"></div>
                            <span>Active</span>
                        </div>
                        <span className="font-mono font-medium">{data.total}</span>
                    </div>
                    {data.onBreak > 0 && (
                        <div className="flex justify-between items-center text-amber-200/90">
                            <div className="flex items-center gap-1.5">
                                <div className="w-1.5 h-1.5 rounded-full bg-amber-400"></div>
                                <span>On Break</span>
                            </div>
                            <span className="font-mono font-medium">{data.onBreak}</span>
                        </div>
                    )}
                </div>
            </div>
        );
    }
    return null;
};
