import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Info,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../../services/api.ts';
import { formatINR } from '../../utils/currency.ts';
import { todayLocalYmd } from '../../utils/date.ts';
import {
  buildDailyProgressSeries,
  buildMonthlyProgressSeries,
  buildWeeklyProgressSeries,
  buildYearlyProgressSeries,
  computeYAxisScale,
  formatShortHumanDate,
  getWeekBoundsMondayUtc,
  MONTH_LONG,
  shiftYearMonth,
  shiftYmdDays,
  type MonthSubMode,
  type ProgressBucket,
  type ProgressLevel,
} from '../../utils/personalProgress.ts';
import type { PersonalSummaryPayload, PersonalTransaction } from '../../types/index.ts';

interface ViewState {
  level: ProgressLevel;
  /** Always a valid YYYY-MM-DD inside the active year/month/week/day. */
  anchorDate: string;
  monthSubMode: MonthSubMode;
}

function formatSignedINR(paise: number): string {
  if (paise === 0) return formatINR(0);
  return paise > 0 ? `+${formatINR(paise)}` : `-${formatINR(Math.abs(paise))}`;
}

function formatCompactAxisINR(paise: number): string {
  const rupees = paise / 100;
  const sign = rupees < 0 ? '-' : '';
  const abs = Math.abs(rupees);
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${abs % 1000 === 0 ? abs / 1000 : (abs / 1000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function describeBackLabel(state: ViewState): string {
  const [y, m] = state.anchorDate.split('-').map(Number);
  if (state.level === 'yearly') return `Back to ${y}`;
  if (state.level === 'monthly') return `Back to ${MONTH_LONG[(m || 1) - 1]} ${y}`;
  if (state.level === 'weekly') {
    const { start, end } = getWeekBoundsMondayUtc(state.anchorDate);
    return `Back to ${formatShortHumanDate(start)} – ${formatShortHumanDate(end)}`;
  }
  return `Back to ${state.anchorDate}`;
}

export const PersonalProgressGraph: React.FC = () => {
  const today = useMemo(() => todayLocalYmd(), []);
  const [view, setView] = useState<ViewState>({
    level: 'yearly',
    anchorDate: today,
    monthSubMode: 'weekly',
  });
  const [historyStack, setHistoryStack] = useState<ViewState[]>([]);

  // Series visibility toggles
  const [showIncome, setShowIncome] = useState(true);
  const [showExpense, setShowExpense] = useState(true);
  const [showNet, setShowNet] = useState(true);

  // Active hover / focus / touch point index
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const pointRefs = useRef<Array<SVGGElement | null>>([]);

  // Cached real transactions keyed by year or custom week range
  const [txCache, setTxCache] = useState<Record<string, PersonalTransaction[]>>({});
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');

  const [anchorYear, anchorMonth] = useMemo(() => {
    const parts = view.anchorDate.split('-').map(Number);
    return [parts[0] || new Date().getFullYear(), parts[1] || 1];
  }, [view.anchorDate]);

  const yearOptions = useMemo(() => {
    const cur = Number(today.slice(0, 4)) || new Date().getFullYear();
    const set = new Set<number>([anchorYear]);
    for (let i = -5; i <= 1; i++) set.add(cur + i);
    return Array.from(set).sort((a, b) => b - a);
  }, [today, anchorYear]);

  // Determine exact API cache key & query (handles cross-year weeks accurately)
  const fetchSpec = useMemo(() => {
    if (view.level === 'weekly') {
      const bounds = getWeekBoundsMondayUtc(view.anchorDate);
      if (bounds.start.slice(0, 4) !== bounds.end.slice(0, 4)) {
        return {
          key: `week:${bounds.start}..${bounds.end}`,
          url: `/api/personal/summary?period=weekly&date=${encodeURIComponent(view.anchorDate)}`,
        };
      }
    }
    return {
      key: `year:${anchorYear}`,
      url: `/api/personal/summary?period=yearly&date=${anchorYear}-01-01`,
    };
  }, [view.level, view.anchorDate, anchorYear]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFetchError('');

    apiRequest<PersonalSummaryPayload>(fetchSpec.url)
      .then((res) => {
        if (cancelled) return;
        setTxCache((prev) => ({ ...prev, [fetchSpec.key]: res.transactions ?? [] }));
      })
      .catch((err) => {
        if (cancelled) return;
        setFetchError(err instanceof Error ? err.message : 'Unable to load personal transaction history.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetchSpec.key, fetchSpec.url]);

  // Reset hover highlight when switching levels or periods
  useEffect(() => {
    setActiveIndex(null);
  }, [view.level, view.anchorDate, view.monthSubMode]);

  const transactionsForQuery = txCache[fetchSpec.key] ?? [];

  const series = useMemo(() => {
    if (view.level === 'yearly') {
      return buildYearlyProgressSeries(anchorYear, transactionsForQuery);
    }
    if (view.level === 'monthly') {
      return buildMonthlyProgressSeries(anchorYear, anchorMonth, transactionsForQuery, view.monthSubMode);
    }
    if (view.level === 'weekly') {
      return buildWeeklyProgressSeries(view.anchorDate, transactionsForQuery);
    }
    return buildDailyProgressSeries(view.anchorDate, transactionsForQuery);
  }, [view.level, view.anchorDate, view.monthSubMode, anchorYear, anchorMonth, transactionsForQuery]);

  const monthlyWeeklyBreakdown = useMemo<ProgressBucket[]>(() => {
    if (view.level !== 'monthly') return [];
    const candidate = (series as { weeklyBreakdown?: ProgressBucket[] }).weeklyBreakdown;
    return Array.isArray(candidate) ? candidate : [];
  }, [view.level, series]);

  const canDisplayNetLine = series.netMetricStatus !== 'no_income';
  const netLineVisible = showNet && canDisplayNetLine;

  // Navigation helpers
  const drillInto = (next: ViewState) => {
    setHistoryStack((prev) => [...prev, view]);
    setView(next);
  };

  const handleBack = () => {
    setHistoryStack((prev) => {
      if (prev.length === 0) {
        if (view.level === 'daily') {
          setView({ level: 'weekly', anchorDate: view.anchorDate, monthSubMode: view.monthSubMode });
        } else if (view.level === 'weekly') {
          setView({ level: 'monthly', anchorDate: view.anchorDate, monthSubMode: 'weekly' });
        } else if (view.level === 'monthly') {
          setView({ level: 'yearly', anchorDate: `${anchorYear}-01-01`, monthSubMode: view.monthSubMode });
        }
        return prev;
      }
      const next = prev[prev.length - 1];
      setView(next);
      return prev.slice(0, -1);
    });
  };

  const handleLevelTab = (level: ProgressLevel) => {
    if (level === view.level) return;
    setHistoryStack([]);
    setView((prev) => ({
      level,
      anchorDate: prev.anchorDate,
      monthSubMode: prev.monthSubMode,
    }));
  };

  const handleStep = (direction: -1 | 1) => {
    setView((prev) => {
      if (prev.level === 'yearly') {
        const nextYear = anchorYear + direction;
        return { ...prev, anchorDate: `${nextYear}-${String(anchorMonth).padStart(2, '0')}-01` };
      }
      if (prev.level === 'monthly') {
        const { year, month } = shiftYearMonth(anchorYear, anchorMonth, direction);
        return { ...prev, anchorDate: `${year}-${String(month).padStart(2, '0')}-01` };
      }
      if (prev.level === 'weekly') {
        return { ...prev, anchorDate: shiftYmdDays(prev.anchorDate, direction * 7) };
      }
      return { ...prev, anchorDate: shiftYmdDays(prev.anchorDate, direction) };
    });
  };

  const handleBucketDrillDown = (bucket: ProgressBucket) => {
    if (view.level === 'yearly') {
      drillInto({ level: 'monthly', anchorDate: bucket.startDate, monthSubMode: 'weekly' });
    } else if (view.level === 'monthly') {
      if (view.monthSubMode === 'weekly') {
        drillInto({ level: 'weekly', anchorDate: bucket.startDate, monthSubMode: view.monthSubMode });
      } else {
        drillInto({ level: 'daily', anchorDate: bucket.startDate, monthSubMode: view.monthSubMode });
      }
    } else if (view.level === 'weekly') {
      drillInto({ level: 'daily', anchorDate: bucket.startDate, monthSubMode: view.monthSubMode });
    }
  };

  const handlePointKeyDown = (e: React.KeyboardEvent, idx: number, bucket: ProgressBucket) => {
    const count = series.buckets.length;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = (idx + 1) % count;
      setActiveIndex(next);
      pointRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = (idx - 1 + count) % count;
      setActiveIndex(prev);
      pointRefs.current[prev]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleBucketDrillDown(bucket);
    } else if (e.key === 'Escape') {
      setActiveIndex(null);
    }
  };

  // SVG chart geometry
  const svgWidth = 820;
  const svgHeight = 290;
  const padLeft = 64;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 38;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const yScale = useMemo(() => {
    const vals: number[] = [];
    for (const b of series.buckets) {
      if (showIncome) vals.push(b.incomePaise);
      if (showExpense) vals.push(b.expensePaise);
      if (netLineVisible) vals.push(b.netPaise);
    }
    return computeYAxisScale(vals);
  }, [series.buckets, showIncome, showExpense, netLineVisible]);

  const toY = (paise: number): number => {
    const span = Math.max(1, yScale.maxPaise - yScale.minPaise);
    return padTop + ((yScale.maxPaise - paise) / span) * plotH;
  };

  const plottedPoints = useMemo(() => {
    const n = series.buckets.length;
    return series.buckets.map((bucket, idx) => {
      const x = n <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (n - 1)) * plotW;
      return {
        idx,
        x,
        yIncome: toY(bucket.incomePaise),
        yExpense: toY(bucket.expensePaise),
        yNet: toY(bucket.netPaise),
        bucket,
      };
    });
  }, [series.buckets, yScale.minPaise, yScale.maxPaise]);

  const zeroY = toY(0);
  const makePath = (getter: (p: (typeof plottedPoints)[number]) => number) =>
    plottedPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${getter(p).toFixed(1)}`).join(' ');

  const incomePath = showIncome && plottedPoints.length > 1 ? makePath((p) => p.yIncome) : '';
  const expensePath = showExpense && plottedPoints.length > 1 ? makePath((p) => p.yExpense) : '';
  const netPath = netLineVisible && plottedPoints.length > 1 ? makePath((p) => p.yNet) : '';

  const activePoint = activeIndex !== null ? plottedPoints[activeIndex] ?? null : null;
  const backTarget = historyStack.length > 0 ? historyStack[historyStack.length - 1] : null;
  const showBackButton = view.level !== 'yearly';
  const showLineChart = view.level !== 'daily';
  const hasAnyTransactionsInSeries = series.transactionCount > 0;
  const xStepSkip = plottedPoints.length > 16 ? Math.ceil(plottedPoints.length / 10) : 1;

  return (
    <section
      aria-labelledby="personal-progress-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header + Controls */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#065F46] shrink-0" />
            <h2 id="personal-progress-heading" className="font-display text-base sm:text-lg font-bold text-slate-900">
              Interactive Financial Progress
            </h2>
            {loading && (
              <span className="text-[11px] font-medium text-slate-400">Updating…</span>
            )}
          </div>

          {/* Breadcrumb & Back */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {showBackButton && (
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer no-print"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{backTarget ? describeBackLabel(backTarget) : 'Back'}</span>
              </button>
            )}
            <nav aria-label="Progress breadcrumb" className="flex flex-wrap items-center gap-1 font-medium">
              <button
                type="button"
                onClick={() => {
                  setHistoryStack([]);
                  setView({ level: 'yearly', anchorDate: `${anchorYear}-01-01`, monthSubMode: view.monthSubMode });
                }}
                className={`hover:underline cursor-pointer ${
                  view.level === 'yearly' ? 'text-slate-900 font-semibold' : 'text-[#065F46]'
                }`}
              >
                {anchorYear}
              </button>
              {(view.level === 'monthly' || view.level === 'weekly' || view.level === 'daily') && (
                <>
                  <span className="text-slate-300">/</span>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryStack([
                        { level: 'yearly', anchorDate: `${anchorYear}-01-01`, monthSubMode: view.monthSubMode },
                      ]);
                      setView({
                        level: 'monthly',
                        anchorDate: `${anchorYear}-${String(anchorMonth).padStart(2, '0')}-01`,
                        monthSubMode: 'weekly',
                      });
                    }}
                    className={`hover:underline cursor-pointer ${
                      view.level === 'monthly' ? 'text-slate-900 font-semibold' : 'text-[#065F46]'
                    }`}
                  >
                    {MONTH_LONG[anchorMonth - 1]}
                  </button>
                </>
              )}
              {(view.level === 'weekly' || view.level === 'daily') && (
                <>
                  <span className="text-slate-300">/</span>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryStack([
                        { level: 'yearly', anchorDate: `${anchorYear}-01-01`, monthSubMode: view.monthSubMode },
                        {
                          level: 'monthly',
                          anchorDate: `${anchorYear}-${String(anchorMonth).padStart(2, '0')}-01`,
                          monthSubMode: 'weekly',
                        },
                      ]);
                      setView({ level: 'weekly', anchorDate: view.anchorDate, monthSubMode: view.monthSubMode });
                    }}
                    className={`hover:underline cursor-pointer ${
                      view.level === 'weekly' ? 'text-slate-900 font-semibold' : 'text-[#065F46]'
                    }`}
                  >
                    {(() => {
                      const b = getWeekBoundsMondayUtc(view.anchorDate);
                      return `${formatShortHumanDate(b.start)} – ${formatShortHumanDate(b.end)}`;
                    })()}
                  </button>
                </>
              )}
              {view.level === 'daily' && (
                <>
                  <span className="text-slate-300">/</span>
                  <span className="text-slate-900 font-semibold">{formatShortHumanDate(view.anchorDate)}</span>
                </>
              )}
            </nav>
          </div>
        </div>

        {/* Time Filter Tabs + Prev/Next + Date Selector */}
        <div className="flex flex-wrap items-center gap-2.5 no-print">
          <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg" role="tablist" aria-label="Progress timeframe">
            {(['yearly', 'monthly', 'weekly', 'daily'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                role="tab"
                aria-selected={view.level === lvl}
                onClick={() => handleLevelTab(lvl)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                  view.level === lvl ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleStep(-1)}
              aria-label={`Previous ${view.level === 'yearly' ? 'year' : view.level === 'monthly' ? 'month' : view.level === 'weekly' ? 'week' : 'day'}`}
              className="p-1.5 border border-slate-300 rounded-md hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            {view.level === 'yearly' ? (
              <select
                aria-label="Select year"
                value={anchorYear}
                onChange={(e) =>
                  setView((prev) => ({
                    ...prev,
                    anchorDate: `${Number(e.target.value)}-01-01`,
                  }))
                }
                className="px-2.5 py-1 text-xs font-mono-num border border-slate-300 rounded-md bg-white text-slate-800"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            ) : view.level === 'monthly' ? (
              <input
                type="month"
                aria-label="Select month"
                value={`${anchorYear}-${String(anchorMonth).padStart(2, '0')}`}
                onChange={(e) => {
                  if (!/^\d{4}-\d{2}$/.test(e.target.value)) return;
                  setView((prev) => ({ ...prev, anchorDate: `${e.target.value}-01` }));
                }}
                className="px-2.5 py-1 text-xs font-mono-num border border-slate-300 rounded-md bg-white text-slate-800"
              />
            ) : (
              <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
                <input
                  type="date"
                  aria-label={view.level === 'weekly' ? 'Select week date' : 'Select day'}
                  value={view.anchorDate}
                  onChange={(e) => {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
                    setView((prev) => ({ ...prev, anchorDate: e.target.value }));
                  }}
                  className="px-2.5 py-1 text-xs font-mono-num border border-slate-300 rounded-md bg-white text-slate-800"
                />
              </label>
            )}

            <button
              type="button"
              onClick={() => handleStep(1)}
              aria-label={`Next ${view.level === 'yearly' ? 'year' : view.level === 'monthly' ? 'month' : view.level === 'weekly' ? 'week' : 'day'}`}
              className="p-1.5 border border-slate-300 rounded-md hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {fetchError && (
        <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
          {fetchError}
        </div>
      )}

      {/* Period Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Recorded Income</span>
            <ArrowDownLeft className="w-3.5 h-3.5 text-[#065F46]" />
          </div>
          <p className="font-mono-num tabular-nums text-base sm:text-lg font-bold text-[#065F46] mt-1">
            {formatINR(series.totalIncomePaise)}
          </p>
          {series.totalRefundInflowPaise > 0 && (
            <p className="text-[10px] text-slate-500 font-mono-num mt-0.5">
              incl. {formatINR(series.totalRefundInflowPaise)} refund/reimb.
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Recorded Expenses</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#B91C1C]" />
          </div>
          <p className="font-mono-num tabular-nums text-base sm:text-lg font-bold text-[#B91C1C] mt-1">
            {formatINR(series.totalExpensePaise)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {series.categories.length} {series.categories.length === 1 ? 'category' : 'categories'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <p className="text-[11px] text-slate-500 truncate" title={series.netMetricLabel}>
            {series.netMetricLabel}
          </p>
          {canDisplayNetLine ? (
            <p
              className={`font-mono-num tabular-nums text-base sm:text-lg font-bold mt-1 ${
                series.netCashFlowPaise >= 0 ? 'text-[#065F46]' : 'text-[#B91C1C]'
              }`}
            >
              {formatSignedINR(series.netCashFlowPaise)}
            </p>
          ) : (
            <p className="font-mono-num text-base sm:text-lg font-bold text-slate-400 mt-1">—</p>
          )}
          <p className="text-[10px] text-slate-500 mt-0.5">
            {series.netMetricStatus === 'complete_income'
              ? 'Income − Expenses'
              : series.netMetricStatus === 'partial_income'
              ? 'Partial income recorded'
              : 'Log income to compute'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <p className="text-[11px] text-slate-500">Selected Period</p>
          <p className="font-display text-sm sm:text-base font-bold text-slate-900 mt-1 truncate" title={series.title}>
            {series.title}
          </p>
          <p className="text-[10px] text-slate-500 font-mono-num mt-0.5">
            {series.transactionCount} {series.transactionCount === 1 ? 'entry' : 'entries'}
          </p>
        </div>
      </div>

      {/* Interactive SVG Line Graph (Yearly / Monthly / Weekly) */}
      {showLineChart && (
        <div className="space-y-3">
          {/* Interactive Legend + Monthly Sub-Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowIncome((v) => !v)}
                aria-pressed={showIncome}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer transition-opacity ${
                  showIncome
                    ? 'border-emerald-200 bg-emerald-50/70 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-400 opacity-60'
                }`}
              >
                <span className="w-3.5 h-0.5 bg-[#065F46] inline-block rounded-full" />
                <span>Income</span>
              </button>

              <button
                type="button"
                onClick={() => setShowExpense((v) => !v)}
                aria-pressed={showExpense}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer transition-opacity ${
                  showExpense
                    ? 'border-red-200 bg-red-50/70 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-400 opacity-60'
                }`}
              >
                <span className="w-3.5 h-0.5 bg-[#B91C1C] inline-block rounded-full" />
                <span>Expenses</span>
              </button>

              {canDisplayNetLine && (
                <button
                  type="button"
                  onClick={() => setShowNet((v) => !v)}
                  aria-pressed={showNet}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer transition-opacity ${
                    showNet
                      ? 'border-sky-200 bg-sky-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-400 opacity-60'
                  }`}
                >
                  <span className="w-3.5 h-0 border-t-2 border-dashed border-[#0369A1] inline-block" />
                  <span>{series.netMetricLabel}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {view.level === 'monthly' && (
                <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md no-print">
                  <button
                    type="button"
                    onClick={() => setView((prev) => ({ ...prev, monthSubMode: 'weekly' }))}
                    className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      view.monthSubMode === 'weekly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Weeks
                  </button>
                  <button
                    type="button"
                    onClick={() => setView((prev) => ({ ...prev, monthSubMode: 'daily' }))}
                    className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      view.monthSubMode === 'daily' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Days
                  </button>
                </div>
              )}
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                {view.level === 'yearly'
                  ? 'Click any month to drill down'
                  : view.level === 'monthly'
                  ? view.monthSubMode === 'weekly'
                    ? 'Click any week to see daily expenses'
                    : 'Click any day to see transactions'
                  : 'Click any day to inspect entries'}
              </span>
            </div>
          </div>

          {!hasAnyTransactionsInSeries && !loading ? (
            <div className="h-56 flex flex-col items-center justify-center text-center px-6 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 space-y-1.5">
              <p className="text-sm font-semibold text-slate-700">
                No personal transactions recorded for {series.title}.
              </p>
              <p className="text-xs text-slate-500 max-w-md">
                Add income or expense entries in Personal Tracker, or use the previous/next buttons above to browse another period.
              </p>
            </div>
          ) : (
            <div
              className="relative rounded-xl border border-slate-100 bg-slate-50/40 p-2 sm:p-3 overflow-x-auto"
              onMouseLeave={() => setActiveIndex(null)}
            >
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full min-w-[540px] h-64 sm:h-72 select-none overflow-visible"
                role="img"
                aria-label={`${series.title} financial progress line graph`}
              >
                {/* Horizontal gridlines & Y-axis ticks */}
                {yScale.ticksPaise.map((tick) => {
                  const y = toY(tick);
                  const isZero = tick === 0;
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={svgWidth - padRight}
                        y2={y}
                        stroke={isZero ? '#94A3B8' : '#E2E8F0'}
                        strokeWidth={isZero ? 1.25 : 1}
                        strokeDasharray={isZero ? undefined : '3 3'}
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        className="fill-slate-500 text-[10px] font-mono-num"
                      >
                        {formatCompactAxisINR(tick)}
                      </text>
                    </g>
                  );
                })}

                {/* Active vertical crosshair */}
                {activePoint && (
                  <line
                    x1={activePoint.x}
                    y1={padTop}
                    x2={activePoint.x}
                    y2={svgHeight - padBottom}
                    stroke="#64748B"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                )}

                {/* Subtle area under expense/income lines for depth without clutter */}
                {showIncome && incomePath && (
                  <path
                    d={`${incomePath} L ${plottedPoints[plottedPoints.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${plottedPoints[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`}
                    fill="#065F46"
                    fillOpacity="0.06"
                  />
                )}
                {showExpense && expensePath && (
                  <path
                    d={`${expensePath} L ${plottedPoints[plottedPoints.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${plottedPoints[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`}
                    fill="#B91C1C"
                    fillOpacity="0.05"
                  />
                )}

                {/* Primary Lines */}
                {incomePath && (
                  <path
                    d={incomePath}
                    fill="none"
                    stroke="#065F46"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {expensePath && (
                  <path
                    d={expensePath}
                    fill="none"
                    stroke="#B91C1C"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {netPath && (
                  <path
                    d={netPath}
                    fill="none"
                    stroke="#0369A1"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* Interactive Columns, Markers & X-axis Labels */}
                {plottedPoints.map((p, i) => {
                  const isActive = activeIndex === i;
                  const stepWidth =
                    plottedPoints.length > 1 ? plotW / (plottedPoints.length - 1) : plotW;
                  const hitX = Math.max(padLeft - 10, p.x - stepWidth / 2);
                  const hitW = Math.min(svgWidth - padRight + 10 - hitX, stepWidth);
                  const showTickLabel =
                    i === 0 || i === plottedPoints.length - 1 || i % xStepSkip === 0 || isActive;

                  const ariaSummary = [
                    p.bucket.fullLabel,
                    `Income ${formatINR(p.bucket.incomePaise)}`,
                    `Expenses ${formatINR(p.bucket.expensePaise)}`,
                    canDisplayNetLine ? `${series.netMetricLabel} ${formatSignedINR(p.bucket.netPaise)}` : null,
                    'Press Enter to inspect details',
                  ]
                    .filter(Boolean)
                    .join(', ');

                  return (
                    <g
                      key={p.bucket.key}
                      ref={(el) => {
                        pointRefs.current[i] = el;
                      }}
                      tabIndex={0}
                      role="button"
                      aria-label={ariaSummary}
                      onMouseEnter={() => setActiveIndex(i)}
                      onFocus={() => setActiveIndex(i)}
                      onTouchStart={() => setActiveIndex(i)}
                      onClick={() => handleBucketDrillDown(p.bucket)}
                      onKeyDown={(e) => handlePointKeyDown(e, i, p.bucket)}
                      className="cursor-pointer outline-none focus-visible:outline-none"
                    >
                      {/* Invisible wide hit target for smooth hover & touch */}
                      <rect
                        x={hitX}
                        y={padTop - 8}
                        width={Math.max(16, hitW)}
                        height={plotH + padBottom}
                        fill="transparent"
                      />

                      {/* Markers */}
                      {showIncome && (
                        <circle
                          cx={p.x}
                          cy={p.yIncome}
                          r={isActive ? 6 : p.bucket.incomePaise > 0 ? 4 : 2.5}
                          fill="#065F46"
                          stroke="#FFFFFF"
                          strokeWidth={isActive ? 2.5 : 1.5}
                        />
                      )}
                      {showExpense && (
                        <rect
                          x={p.x - (isActive ? 5 : p.bucket.expensePaise > 0 ? 3.5 : 2)}
                          y={p.yExpense - (isActive ? 5 : p.bucket.expensePaise > 0 ? 3.5 : 2)}
                          width={isActive ? 10 : p.bucket.expensePaise > 0 ? 7 : 4}
                          height={isActive ? 10 : p.bucket.expensePaise > 0 ? 7 : 4}
                          rx="1.5"
                          fill="#B91C1C"
                          stroke="#FFFFFF"
                          strokeWidth={isActive ? 2 : 1.25}
                        />
                      )}
                      {netLineVisible && (
                        <circle
                          cx={p.x}
                          cy={p.yNet}
                          r={isActive ? 5 : 3.25}
                          fill="#FFFFFF"
                          stroke="#0369A1"
                          strokeWidth={isActive ? 2.5 : 2}
                        />
                      )}

                      {/* X-axis label */}
                      {showTickLabel && (
                        <text
                          x={p.x}
                          y={svgHeight - 12}
                          textAnchor="middle"
                          className={`text-[10.5px] font-mono-num ${
                            isActive ? 'fill-slate-900 font-bold' : 'fill-slate-500'
                          }`}
                        >
                          {p.bucket.shortLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Responsive Floating Hover Tooltip */}
              {activePoint && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none hidden sm:block absolute top-3 z-20 w-60 rounded-xl border border-slate-200 bg-white/98 p-3 shadow-lg text-xs space-y-1.5"
                  style={
                    activePoint.x / svgWidth > 0.62
                      ? { right: `${Math.max(4, (1 - activePoint.x / svgWidth) * 100 + 2)}%` }
                      : { left: `${Math.max(4, (activePoint.x / svgWidth) * 100 + 2)}%` }
                  }
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                    <span className="font-display font-bold text-slate-900">{activePoint.bucket.fullLabel}</span>
                    <span className="font-mono-num text-[10px] text-slate-400">
                      {activePoint.bucket.transactionCount} {activePoint.bucket.transactionCount === 1 ? 'entry' : 'entries'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#065F46]" />
                      Total Income
                    </span>
                    <span className="font-mono-num font-semibold text-[#065F46]">
                      {formatINR(activePoint.bucket.incomePaise)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-xs bg-[#B91C1C]" />
                      Total Expenses
                    </span>
                    <span className="font-mono-num font-semibold text-[#B91C1C]">
                      {formatINR(activePoint.bucket.expensePaise)}
                    </span>
                  </div>
                  {canDisplayNetLine && (
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                      <span className="text-slate-600 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full border-2 border-[#0369A1] bg-white" />
                        {series.netMetricStatus === 'complete_income' ? 'Net Savings / Flow' : 'Recorded Cash Flow'}
                      </span>
                      <span
                        className={`font-mono-num font-bold ${
                          activePoint.bucket.netPaise >= 0 ? 'text-[#065F46]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatSignedINR(activePoint.bucket.netPaise)}
                      </span>
                    </div>
                  )}
                  {activePoint.bucket.refundInflowPaise > 0 && (
                    <p className="text-[10px] text-slate-500">
                      Includes {formatINR(activePoint.bucket.refundInflowPaise)} refund/reimbursement inflow.
                    </p>
                  )}
                  <p className="text-[10px] text-[#065F46] font-medium pt-0.5">
                    Click to open detailed view →
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Mobile / Touch Tooltip Summary Bar */}
          {activePoint && (
            <div className="sm:hidden rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">{activePoint.bucket.fullLabel}</span>
                <button
                  type="button"
                  onClick={() => handleBucketDrillDown(activePoint.bucket)}
                  className="text-[11px] font-semibold text-[#065F46] underline cursor-pointer"
                >
                  Open details →
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono-num text-[11px]">
                <div>
                  <span className="block text-slate-500">Income</span>
                  <strong className="text-[#065F46]">{formatINR(activePoint.bucket.incomePaise)}</strong>
                </div>
                <div>
                  <span className="block text-slate-500">Expenses</span>
                  <strong className="text-[#B91C1C]">{formatINR(activePoint.bucket.expensePaise)}</strong>
                </div>
                <div>
                  <span className="block text-slate-500">Net Flow</span>
                  <strong className={activePoint.bucket.netPaise >= 0 ? 'text-[#065F46]' : 'text-[#B91C1C]'}>
                    {canDisplayNetLine ? formatSignedINR(activePoint.bucket.netPaise) : '—'}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {/* Financial Honesty / Metric Disclosure Note */}
          <p className="flex items-start gap-1.5 text-[11px] text-slate-500">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>{series.netMetricNote}</span>
          </p>
        </div>
      )}

      {/* Drill-down Quick Month Grid on Yearly view (great for mobile & keyboard users) */}
      {view.level === 'yearly' && (
        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs font-semibold text-slate-700 mb-2.5">
            Monthly Snapshot — Click any month to inspect categories, weeks &amp; transactions
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {series.buckets.map((b, i) => (
              <button
                key={b.key}
                type="button"
                onMouseEnter={() => setActiveIndex(i)}
                onMouseLeave={() => setActiveIndex(null)}
                onClick={() => handleBucketDrillDown(b)}
                className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  activeIndex === i
                    ? 'border-[#065F46] bg-emerald-50/50'
                    : b.hasActivity
                    ? 'border-slate-200 bg-white hover:border-slate-300'
                    : 'border-slate-100 bg-slate-50/60 hover:border-slate-200 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">{b.shortLabel}</span>
                  <span className="font-mono-num text-[10px] text-slate-400">{b.transactionCount}</span>
                </div>
                <p className="font-mono-num text-[11px] text-[#065F46] mt-1 truncate">
                  +{formatINR(b.incomePaise)}
                </p>
                <p className="font-mono-num text-[11px] text-[#B91C1C] truncate">
                  -{formatINR(b.expensePaise)}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Detailed Drill-Down Sections (Monthly / Weekly / Daily) */}
      {view.level !== 'yearly' && (
        <div className="space-y-5 pt-2 border-t border-slate-100">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Category-wise Spending */}
            <div className={view.level === 'monthly' || view.level === 'weekly' ? 'lg:col-span-6 space-y-3' : 'lg:col-span-12 space-y-3'}>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Category-Wise Spending ({series.title})
              </h3>
              {series.categories.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 rounded-lg border border-dashed border-slate-200">
                  No expenses recorded in this period.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {series.categories.map((cat) => (
                    <div key={cat.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-medium text-slate-800 truncate">
                          {cat.category}{' '}
                          <span className="text-slate-400 font-mono-num">({cat.count})</span>
                        </span>
                        <span className="font-mono-num text-slate-900 font-semibold shrink-0">
                          {formatINR(cat.totalPaise)}{' '}
                          <span className="text-slate-400 font-normal">({cat.sharePercent}%)</span>
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#B91C1C]/80 rounded-full"
                          style={{ width: `${Math.max(2, Math.min(100, cat.sharePercent))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Weekly Breakdown inside Monthly View */}
            {view.level === 'monthly' && (
              <div className="lg:col-span-6 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Weekly Breakdown — Click a week for daily view
                </h3>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {monthlyWeeklyBreakdown.map((wk) => (
                    <button
                      key={wk.key}
                      type="button"
                      onClick={() =>
                        drillInto({ level: 'weekly', anchorDate: wk.startDate, monthSubMode: view.monthSubMode })
                      }
                      className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs hover:bg-emerald-50/50 transition-colors cursor-pointer text-left gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{wk.fullLabel}</p>
                        <p className="text-[11px] text-slate-500 font-mono-num">
                          {wk.transactionCount} {wk.transactionCount === 1 ? 'entry' : 'entries'}
                        </p>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        <p className="text-[#B91C1C] font-semibold">-{formatINR(wk.expensePaise)}</p>
                        {wk.incomePaise > 0 && (
                          <p className="text-[11px] text-[#065F46]">+{formatINR(wk.incomePaise)}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Daily Breakdown inside Weekly View */}
            {view.level === 'weekly' && (
              <div className="lg:col-span-6 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Daily Breakdown — Click a day for transactions
                </h3>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {series.buckets.map((day) => (
                    <button
                      key={day.key}
                      type="button"
                      onClick={() =>
                        drillInto({ level: 'daily', anchorDate: day.startDate, monthSubMode: view.monthSubMode })
                      }
                      className="w-full flex items-center justify-between px-3.5 py-2 text-xs hover:bg-emerald-50/50 transition-colors cursor-pointer text-left gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{day.fullLabel}</p>
                        <p className="text-[11px] text-slate-500 font-mono-num">
                          {day.transactionCount} {day.transactionCount === 1 ? 'entry' : 'entries'}
                        </p>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        <p className={day.expensePaise > 0 ? 'text-[#B91C1C] font-semibold' : 'text-slate-400'}>
                          {day.expensePaise > 0 ? `-${formatINR(day.expensePaise)}` : '₹0.00'}
                        </p>
                        {day.incomePaise > 0 && (
                          <p className="text-[11px] text-[#065F46]">+{formatINR(day.incomePaise)}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Individual Transactions Table for Selected Month / Week / Day */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Transactions in {series.title}
              </h3>
              <span className="font-mono-num text-[11px] text-slate-500">
                {series.transactions.length} {series.transactions.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>

            {series.transactions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                No personal transactions recorded on this {view.level === 'daily' ? 'day' : view.level === 'weekly' ? 'week' : 'month'}.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
                      <th className="px-3.5 py-2.5">Date</th>
                      <th className="px-3.5 py-2.5">Title &amp; Notes</th>
                      <th className="px-3.5 py-2.5">Category</th>
                      <th className="px-3.5 py-2.5">Method</th>
                      <th className="px-3.5 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {series.transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 font-mono-num text-slate-500 whitespace-nowrap">
                          {view.level !== 'daily' ? (
                            <button
                              type="button"
                              onClick={() =>
                                drillInto({ level: 'daily', anchorDate: tx.transaction_date, monthSubMode: view.monthSubMode })
                              }
                              className="hover:text-[#065F46] hover:underline cursor-pointer"
                            >
                              {tx.transaction_date}
                            </button>
                          ) : (
                            tx.transaction_date
                          )}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium text-slate-900">{tx.title}</p>
                          {tx.notes && <p className="text-[11px] text-slate-500 truncate max-w-xs">{tx.notes}</p>}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600">{tx.category}</td>
                        <td className="px-3.5 py-2.5 text-slate-500">{tx.payment_method || '—'}</td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${
                            tx.type === 'income' ? 'text-[#065F46]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {tx.type === 'income' ? `+${formatINR(tx.amount_paise)}` : `-${formatINR(tx.amount_paise)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
