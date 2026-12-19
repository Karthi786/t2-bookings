'use client';

import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Calendar, RefreshCw } from 'lucide-react';
import { computeEndDateFromDuration, formatDate, parseIsoDate, toIsoDate } from '@/lib/format';
import type { DepartureStatus } from '@/lib/types';

export interface DepartureDraft {
  startDate: string;
  endDate: string;
  availableSeats: string;
  status: DepartureStatus;
  notes: string;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function getCalendarCells(year: number, monthIndex: number): Array<string | null> {
  const firstDay = new Date(year, monthIndex, 1);
  // Monday-first offset (0 = Mon, 6 = Sun)
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(toIsoDate(new Date(year, monthIndex, d)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function splitDateTile(iso: string): { weekday: string; day: string; month: string } {
  const d = parseIsoDate(iso);
  if (!d) return { weekday: '', day: iso, month: '' };
  return {
    weekday: DAY_SHORT[d.getDay()] ?? '',
    day: String(d.getDate()).padStart(2, '0'),
    month: (MONTH_SHORT[d.getMonth()] ?? '').toUpperCase(),
  };
}

export function DepartureDatePicker({
  durationDays,
  departures,
  onChange,
}: {
  durationDays: number;
  departures: DepartureDraft[];
  onChange: (next: DepartureDraft[]) => void;
}) {
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toIsoDate(today), [today]);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [hoveredIso, setHoveredIso] = useState<string | null>(null);
  const [quickDate, setQuickDate] = useState('');

  const safeDuration = Math.max(1, Math.floor(Number(durationDays) || 1));

  const cells = useMemo(() => getCalendarCells(viewYear, viewMonth), [viewYear, viewMonth]);

  const selectedStartSet = useMemo(
    () => new Set(departures.map((d) => d.startDate)),
    [departures]
  );

  // Ranges covered by existing departures (for subtle visual span tint)
  const isInsideSelectedRange = (iso: string) =>
    departures.some((d) => d.startDate && d.endDate && iso > d.startDate && iso <= d.endDate);

  // Preview span when hovering over a calendar day
  const hoverEndIso = hoveredIso ? computeEndDateFromDuration(hoveredIso, safeDuration) : null;
  const isInHoverPreview = (iso: string) =>
    Boolean(hoveredIso && hoverEndIso && iso >= hoveredIso && iso <= hoverEndIso);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const toggleStartDate = (startIso: string) => {
    if (!startIso) return;
    if (selectedStartSet.has(startIso)) {
      onChange(departures.filter((d) => d.startDate !== startIso));
      return;
    }
    const endIso = computeEndDateFromDuration(startIso, safeDuration);
    const newSlot: DepartureDraft = {
      startDate: startIso,
      endDate: endIso,
      availableSeats: '',
      status: 'available',
      notes: '',
    };
    const next: DepartureDraft[] = [...departures, newSlot].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    );
    onChange(next);
  };

  const addQuickDate = (startIso: string) => {
    if (!startIso) return;
    if (!selectedStartSet.has(startIso)) {
      toggleStartDate(startIso);
    }
    const parsed = parseIsoDate(startIso);
    if (parsed) {
      setViewYear(parsed.getFullYear());
      setViewMonth(parsed.getMonth());
    }
    setQuickDate('');
  };

  const updateSlot = (startDate: string, patch: Partial<DepartureDraft>) => {
    onChange(
      departures.map((d) => (d.startDate === startDate ? { ...d, ...patch } : d))
    );
  };

  const removeSlot = (startDate: string) => {
    onChange(departures.filter((d) => d.startDate !== startDate));
  };

  const hasMismatchedDuration = departures.some(
    (d) => d.startDate && d.endDate !== computeEndDateFromDuration(d.startDate, safeDuration)
  );

  const syncAllEndDates = () => {
    onChange(
      departures.map((d) =>
        d.startDate
          ? { ...d, endDate: computeEndDateFromDuration(d.startDate, safeDuration) }
          : d
      )
    );
  };

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  // Build upcoming 4 quick month tabs like a booking bar
  const monthTabs = useMemo(() => {
    const base = new Date(today.getFullYear(), today.getMonth(), 1);
    return Array.from({ length: 6 }, (_, i) => {
      const dt = new Date(base.getFullYear(), base.getMonth() + i, 1);
      return {
        year: dt.getFullYear(),
        month: dt.getMonth(),
        label: dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
      };
    });
  }, [today]);

  return (
    <div className="space-y-4">
      {/* BookMyShow-style Month Strip & Calendar */}
      <div className="rounded-lg border border-neutral-200 bg-white overflow-hidden">
        {/* Top Month Tabs + Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-[#f8f9fb] px-3 py-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {monthTabs.map((tab) => {
              const active = tab.year === viewYear && tab.month === viewMonth;
              return (
                <button
                  key={`${tab.year}-${tab.month}`}
                  type="button"
                  onClick={() => {
                    setViewYear(tab.year);
                    setViewMonth(tab.month);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-primary-500 text-white'
                      : 'text-neutral-600 hover:bg-neutral-200/70 hover:text-neutral-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={goPrevMonth}
              className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/70"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[120px] text-center text-sm font-bold text-neutral-900">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={goNextMonth}
              className="rounded-md p-1 text-neutral-600 hover:bg-neutral-200/70"
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Instruction & Quick Jump */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-neutral-100 text-xs text-neutral-500">
          <span>
            Click any start date to add a{' '}
            <strong className="text-neutral-800">{safeDuration}-day</strong> departure slot — end date is auto-calculated. Click again to remove.
          </span>
          <label className="inline-flex items-center gap-2 shrink-0">
            <Calendar className="h-3.5 w-3.5 text-neutral-400" />
            <span>Add date:</span>
            <input
              type="date"
              value={quickDate}
              onChange={(e) => addQuickDate(e.target.value)}
              className="rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-800 focus:border-primary-500 focus:outline-none"
            />
          </label>
        </div>

        {/* Calendar Grid */}
        <div className="p-3">
          <div className="grid grid-cols-7 mb-1.5">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1 text-center text-xs font-medium text-neutral-400">
                {w}
              </div>
            ))}
          </div>

          <div
            className="grid grid-cols-7 gap-1"
            onMouseLeave={() => setHoveredIso(null)}
          >
            {cells.map((iso, idx) => {
              if (!iso) return <div key={`empty-${idx}`} className="h-10" />;

              const dayNum = Number(iso.slice(8, 10));
              const isStart = selectedStartSet.has(iso);
              const inRange = isInsideSelectedRange(iso);
              const inHover = isInHoverPreview(iso);
              const isToday = iso === todayIso;

              let btnClass =
                'h-10 w-full rounded-md text-sm font-medium transition-colors tabular-nums flex items-center justify-center relative ';
              if (isStart) {
                btnClass += 'bg-primary-500 text-white font-bold shadow-sm hover:bg-primary-600';
              } else if (inHover) {
                btnClass +=
                  iso === hoveredIso
                    ? 'bg-primary-100 text-primary-700 font-bold border border-primary-300'
                    : 'bg-primary-50 text-primary-600';
              } else if (inRange) {
                btnClass += 'bg-primary-50/70 text-primary-700';
              } else {
                btnClass += 'text-neutral-800 hover:bg-neutral-100';
              }

              return (
                <button
                  key={iso}
                  type="button"
                  onMouseEnter={() => setHoveredIso(iso)}
                  onClick={() => toggleStartDate(iso)}
                  title={`${formatDate(iso)} → ${formatDate(
                    computeEndDateFromDuration(iso, safeDuration)
                  )} (${safeDuration} days)`}
                  className={btnClass}
                >
                  <span>{dayNum}</span>
                  {isToday && !isStart ? (
                    <span className="absolute bottom-1 h-1 w-1 rounded-full bg-primary-500" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Selected Departure Slots (BookMyShow Date Pill Cards) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-neutral-700">
            Selected departures ({departures.length})
          </p>
          {hasMismatchedDuration && departures.length > 0 ? (
            <button
              type="button"
              onClick={syncAllEndDates}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              Update end dates for {safeDuration} days
            </button>
          ) : null}
        </div>

        {departures.length === 0 ? (
          <div className="rounded-lg border border-dashed border-neutral-300 bg-[#f8f9fb] px-4 py-5 text-center text-sm text-neutral-500">
            No dates selected yet. Click any day on the calendar above to add departures.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {departures.map((dep) => {
              const tile = splitDateTile(dep.startDate);
              return (
                <div
                  key={dep.startDate}
                  className="rounded-lg border border-neutral-200 bg-white overflow-hidden flex flex-col"
                >
                  <div className="flex items-stretch">
                    {/* BookMyShow-style date badge */}
                    <div className="w-[62px] shrink-0 bg-primary-500 text-white flex flex-col items-center justify-center py-2 px-1 leading-tight">
                      <span className="text-[10px] font-medium opacity-90">{tile.weekday}</span>
                      <span className="text-xl font-bold tabular-nums">{tile.day}</span>
                      <span className="text-[10px] font-medium opacity-90">{tile.month}</span>
                    </div>

                    <div className="flex-1 min-w-0 px-3 py-2 flex flex-col justify-between gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-neutral-500">Ends {formatDate(dep.endDate)}</p>
                          <p className="text-sm font-medium text-neutral-900 truncate">
                            {formatDate(dep.startDate)} – {formatDate(dep.endDate)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeSlot(dep.startDate)}
                          className="rounded p-0.5 text-neutral-400 hover:bg-error-50 hover:text-error-600 shrink-0"
                          aria-label={`Remove departure ${dep.startDate}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={dep.availableSeats}
                          onChange={(e) =>
                            updateSlot(dep.startDate, { availableSeats: e.target.value })
                          }
                          placeholder="Seats"
                          className="w-20 rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-800 focus:border-primary-500 focus:outline-none"
                        />
                        <select
                          value={dep.status}
                          onChange={(e) =>
                            updateSlot(dep.startDate, {
                              status: e.target.value as DepartureStatus,
                            })
                          }
                          className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-800 focus:border-primary-500 focus:outline-none"
                        >
                          <option value="available">Available</option>
                          <option value="full">Full</option>
                          <option value="closed">Closed</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
