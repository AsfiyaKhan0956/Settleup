import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Download,
  PiggyBank,
  Printer,
  Target,
  Wallet,
} from 'lucide-react';
import { apiRequest, downloadAuthenticatedCsv } from '../../services/api.ts';
import { formatINR } from '../../utils/currency.ts';
import { todayLocalYmd } from '../../utils/date.ts';
import {
  CategoryDonutChart,
  HorizontalBarChart,
  MonthlyTrendChart,
  type CategoryPoint,
  type MonthlyPoint,
} from '../charts/FinancialCharts.tsx';
import { PersonalProgressGraph } from './PersonalProgressGraph.tsx';
import type { GroupSummary, PersonalSummaryPayload } from '../../types/index.ts';

interface AnalyticsResponse {
  monthlyTrend: MonthlyPoint[];
  weeklyTrend: Array<{ week: string; total_paise: number; my_share_paise: number }>;
  byCategory: CategoryPoint[];
  byGroup: Array<{ group_id: number; group_name: string; cover_color: string; total_paise: number; expense_count: number }>;
  memberContributions: Array<{ user_id: number; full_name: string; paid_paise: number }>;
  settlementStats: { settled_paise: number; pending_paise: number };
}

type AnalyticsTab = 'group' | 'personal';
type PersonalPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

const PACE_COLORS = ['#065F46', '#0F172A', '#059669', '#D97706', '#0D9488', '#475569', '#B45309', '#334155'];

function formatDeltaBadge(deltaPaise: number, deltaPercent: number | null, invertGood = false): {
  text: string;
  tone: string;
} {
  if (deltaPaise === 0) {
    return { text: 'No change vs prev', tone: 'text-slate-500' };
  }
  const sign = deltaPaise > 0 ? '+' : '-';
  const pctPart = deltaPercent !== null ? ` (${deltaPercent > 0 ? '+' : ''}${deltaPercent}%)` : '';
  const isPositive = deltaPaise > 0;
  const isGood = invertGood ? !isPositive : isPositive;
  return {
    text: `${sign}${formatINR(Math.abs(deltaPaise))}${pctPart} vs prev`,
    tone: isGood ? 'text-[#065F46]' : 'text-[#B91C1C]',
  };
}

function paceStatusBadge(status: NonNullable<PersonalSummaryPayload['spendingPace']>['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'on_track':
      return { label: 'On track', className: 'bg-emerald-50 text-[#065F46] border-emerald-200' };
    case 'slightly_fast':
      return { label: 'Slightly fast', className: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'overspending':
      return { label: 'Overspending', className: 'bg-red-50 text-[#B91C1C] border-red-200' };
    case 'completed':
      return { label: 'Completed', className: 'bg-slate-100 text-slate-700 border-slate-200' };
    default:
      return { label: 'No budget cap', className: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
}

function readAnalyticsTabFromUrl(): AnalyticsTab {
  if (typeof window === 'undefined') return 'group';
  return new URLSearchParams(window.location.search).get('tab') === 'personal' ? 'personal' : 'group';
}

export const AnalyticsView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AnalyticsTab>(readAnalyticsTabFromUrl);

  const selectTab = (tab: AnalyticsTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
    }
  };

  useEffect(() => {
    const onPop = () => setActiveTab(readAnalyticsTabFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Group analytics state (preserved intact)
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [days, setDays] = useState('180');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [showExportOrder, setShowExportOrder] = useState(false);

  // Personal analytics & pace state
  const [pPeriod, setPPeriod] = useState<PersonalPeriod>('monthly');
  const [pAnchorDate, setPAnchorDate] = useState<string>(() => todayLocalYmd());
  const [pStartDate, setPStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return todayLocalYmd(d);
  });
  const [pEndDate, setPEndDate] = useState<string>(() => todayLocalYmd());
  const [pCategory, setPCategory] = useState<string>('');
  const [pData, setPData] = useState<PersonalSummaryPayload | null>(null);
  const [pLoading, setPLoading] = useState(false);

  const selectedYear = Number(pAnchorDate.slice(0, 4)) || new Date().getFullYear();
  const yearOptions = useMemo(() => {
    const cur = new Date().getFullYear();
    return Array.from({ length: 7 }, (_, i) => cur + 1 - i);
  }, []);

  useEffect(() => {
    apiRequest<{ groups: GroupSummary[] }>('/api/groups').then((res) => setGroups(res.groups)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ days });
    if (selectedGroupId) params.set('groupId', selectedGroupId);
    apiRequest<AnalyticsResponse>(`/api/analytics/summary?${params.toString()}`)
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [selectedGroupId, days]);

  useEffect(() => {
    if (activeTab !== 'personal') return;
    setPLoading(true);
    const params = new URLSearchParams({ period: pPeriod });
    if (pPeriod === 'custom') {
      params.set('startDate', pStartDate);
      params.set('endDate', pEndDate);
    } else {
      params.set('date', pAnchorDate);
    }
    if (pCategory) params.set('category', pCategory);
    apiRequest<PersonalSummaryPayload>(`/api/personal/summary?${params.toString()}`)
      .then((res) => setPData(res))
      .catch(() => {})
      .finally(() => setPLoading(false));
  }, [activeTab, pPeriod, pAnchorDate, pStartDate, pEndDate, pCategory]);

  const handleExportCsv = async (order: 'newest' | 'oldest') => {
    setExporting(true);
    setExportError('');
    setShowExportOrder(false);
    try {
      if (activeTab === 'personal') {
        const params = new URLSearchParams({ scope: 'filtered', period: pPeriod, order });
        if (pPeriod === 'custom') {
          params.set('startDate', pStartDate);
          params.set('endDate', pEndDate);
        } else {
          params.set('date', pAnchorDate);
        }
        if (pCategory) params.set('category', pCategory);
        const filename = pData?.range
          ? `settleup-personal-report-${pData.range.start}-to-${pData.range.end}.csv`
          : 'settleup-personal-report.csv';
        await downloadAuthenticatedCsv(`/api/personal/export.csv?${params.toString()}`, filename);
      } else {
        const params = new URLSearchParams({ order });
        if (selectedGroupId) params.set('groupId', selectedGroupId);
        await downloadAuthenticatedCsv(`/api/analytics/export.csv?${params.toString()}`, 'settleup-expenses-report.csv');
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Unable to export CSV report.');
      setShowExportOrder(true);
    } finally {
      setExporting(false);
    }
  };

  const pTotalCatPaise = useMemo(
    () => (pData?.categoryBreakdown ?? []).reduce((acc, c) => acc + c.totalPaise, 0),
    [pData]
  );

  const pGoalGuidanceMap = useMemo(() => {
    const map = new Map<number, NonNullable<PersonalSummaryPayload['goalGuidance']>[number]>();
    for (const g of pData?.goalGuidance ?? []) map.set(g.goalId, g);
    return map;
  }, [pData]);

  const pBudgetAlerts = useMemo(() => {
    const seen = new Set<number>();
    return (pData?.budgetStatuses ?? []).filter((b) => {
      if (b.alertState === 'ok' || seen.has(b.id)) return false;
      seen.add(b.id);
      return true;
    });
  }, [pData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Analytics &amp; Reports</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Real-time SQL spending insights, Spending Pace forecasts, category breakdowns, and exportable statements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowExportOrder(true)}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Exporting...' : activeTab === 'personal' ? 'Export Personal CSV' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF Summary</span>
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start w-fit no-print" role="tablist" aria-label="Analytics section">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'group'}
          onClick={() => selectTab('group')}
          className={`px-4 py-2 text-xs font-semibold rounded-md cursor-pointer ${
            activeTab === 'group' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Group Analytics
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'personal'}
          onClick={() => selectTab('personal')}
          className={`px-4 py-2 text-xs font-semibold rounded-md cursor-pointer ${
            activeTab === 'personal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Personal Analytics &amp; Pace
        </button>
      </div>

      {showExportOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="csv-order-title">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="csv-order-title" className="text-base font-bold text-slate-900">Choose CSV order</h2>
            <p className="mt-1 text-sm text-slate-600">
              {activeTab === 'personal'
                ? 'Exporting your currently filtered personal analytics window.'
                : 'How would you like the transactions arranged?'}
            </p>
            {exportError && <p role="alert" className="mt-2 text-xs text-red-700">{exportError}</p>}
            <div className="mt-4 grid gap-2">
              <button type="button" onClick={() => handleExportCsv('newest')} disabled={exporting} className="rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#047857] cursor-pointer">Newest first</button>
              <button type="button" onClick={() => handleExportCsv('oldest')} disabled={exporting} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">Oldest first</button>
              <button type="button" onClick={() => setShowExportOrder(false)} className="px-4 py-2 text-sm text-slate-500 hover:text-slate-800 cursor-pointer">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'group' ? (
        <>
          {/* Group Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4 no-print">
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Group Scope</label>
              <select
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All My Groups</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Time Window</label>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { val: '30', label: '30 Days' },
                  { val: '90', label: '90 Days' },
                  { val: '180', label: '6 Months' },
                  { val: '365', label: '1 Year' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setDays(opt.val)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                      days === opt.val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading || !data ? (
            <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-base font-bold text-slate-900 mb-4">Monthly Expenditure Trend</h2>
                  <MonthlyTrendChart data={data.monthlyTrend} />
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-base font-bold text-slate-900 mb-4">Category Spending</h2>
                  <CategoryDonutChart data={data.byCategory} />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">Group-Wise Expenditure</h2>
                  <HorizontalBarChart
                    items={data.byGroup.map((g) => ({
                      label: `${g.group_name} (${g.expense_count})`,
                      valuePaise: g.total_paise,
                      color: g.cover_color,
                    }))}
                  />
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">Member Contributions (Paid)</h2>
                  <HorizontalBarChart
                    items={data.memberContributions.map((m) => ({
                      label: m.full_name,
                      valuePaise: m.paid_paise,
                    }))}
                  />
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">Settled vs Pending Volume</h2>
                  <HorizontalBarChart
                    items={[
                      { label: 'Confirmed Settled', valuePaise: data.settlementStats.settled_paise, color: '#065F46' },
                      { label: 'Awaiting Confirmation', valuePaise: data.settlementStats.pending_paise, color: '#D97706' },
                    ]}
                  />
                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 flex justify-between">
                    <span>Weekly records active</span>
                    <span className="font-mono-num font-semibold">{data.weeklyTrend.length} weeks</span>
                  </div>
                </div>
              </div>

              {/* Printable Breakdown Table */}
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-base font-bold text-slate-900 mb-4">Category Financial Summary</h2>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="pb-2">Category</th>
                      <th className="pb-2 text-right">Transactions</th>
                      <th className="pb-2 text-right">Group Total</th>
                      <th className="pb-2 text-right">My Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.byCategory.map((c) => (
                      <tr key={c.category} className="h-10">
                        <td className="font-medium text-slate-900">{c.category}</td>
                        <td className="text-right font-mono-num text-slate-600">{c.count}</td>
                        <td className="text-right font-mono-num font-semibold text-slate-900">
                          {formatINR(c.total_paise)}
                        </td>
                        <td className="text-right font-mono-num text-slate-700">{formatINR(c.my_share_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Print-only header for Personal Summary Report */}
          <div className="hidden print:block border-b border-slate-300 pb-3 mb-4">
            <h1 className="font-display text-xl font-bold text-slate-900">SettleUp — Personal Financial Summary Report</h1>
            <p className="text-xs text-slate-600 font-mono-num mt-1">
              Period: {pData?.range.start ?? pStartDate} to {pData?.range.end ?? pEndDate} · Generated: {todayLocalYmd()}
            </p>
          </div>

          {/* Personal Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              {(['daily', 'weekly', 'monthly', 'yearly', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPPeriod(p)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                    pPeriod === p ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {pPeriod === 'custom' ? (
                <>
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>From</span>
                    <input
                      type="date"
                      value={pStartDate}
                      onChange={(e) => setPStartDate(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono-num"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>To</span>
                    <input
                      type="date"
                      value={pEndDate}
                      onChange={(e) => setPEndDate(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono-num"
                    />
                  </label>
                </>
              ) : pPeriod === 'yearly' ? (
                <label className="flex items-center gap-2 text-slate-600">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Year:</span>
                  <select
                    value={selectedYear}
                    onChange={(e) => setPAnchorDate(`${e.target.value}-01-01`)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono-num bg-white"
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="flex items-center gap-2 text-slate-600">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>{pPeriod === 'daily' ? 'Day:' : pPeriod === 'weekly' ? 'Week of:' : 'Month of:'}</span>
                  <input
                    type="date"
                    value={pAnchorDate}
                    onChange={(e) => setPAnchorDate(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono-num"
                  />
                </label>
              )}
              {pData?.range && (
                <span className="font-mono-num text-slate-500">
                  {pData.range.start} → {pData.range.end}
                </span>
              )}
            </div>
          </div>

          {pLoading && !pData ? (
            <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ) : pData ? (
            <div className="space-y-6">
              {/* KPI Cards with Period-over-Period Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Personal Income</span>
                    <ArrowDownLeft className="w-4 h-4 text-[#059669]" />
                  </div>
                  <p className="font-mono-num tabular-nums text-xl font-bold text-[#065F46] mt-2">
                    {formatINR(pData.summary.totalIncomePaise)}
                  </p>
                  {pData.comparison && (
                    <p
                      className={`text-[11px] font-mono-num mt-1 ${
                        formatDeltaBadge(pData.comparison.incomeDeltaPaise, pData.comparison.incomeDeltaPercent).tone
                      }`}
                    >
                      {formatDeltaBadge(pData.comparison.incomeDeltaPaise, pData.comparison.incomeDeltaPercent).text}
                    </p>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Personal Expenses</span>
                    <ArrowUpRight className="w-4 h-4 text-[#B91C1C]" />
                  </div>
                  <p className="font-mono-num tabular-nums text-xl font-bold text-slate-900 mt-2">
                    {formatINR(pData.summary.totalExpensePaise)}
                  </p>
                  {pData.comparison && (
                    <p
                      className={`text-[11px] font-mono-num mt-1 ${
                        formatDeltaBadge(pData.comparison.expenseDeltaPaise, pData.comparison.expenseDeltaPercent, true)
                          .tone
                      }`}
                    >
                      {
                        formatDeltaBadge(pData.comparison.expenseDeltaPaise, pData.comparison.expenseDeltaPercent, true)
                          .text
                      }
                    </p>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Net Remaining</span>
                    <Wallet className="w-4 h-4 text-slate-400" />
                  </div>
                  <p
                    className={`font-mono-num tabular-nums text-xl font-bold mt-2 ${
                      pData.summary.remainingBalancePaise >= 0 ? 'text-[#065F46]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {pData.summary.remainingBalancePaise >= 0
                      ? formatINR(pData.summary.remainingBalancePaise)
                      : `-${formatINR(Math.abs(pData.summary.remainingBalancePaise))}`}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {pData.summary.transactionCount} personal entries
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Savings Rate</span>
                    <PiggyBank className="w-4 h-4 text-[#065F46]" />
                  </div>
                  <p className="font-mono-num tabular-nums text-xl font-bold text-slate-900 mt-2">
                    {pData.summary.hasRecordedIncome && pData.summary.savingsPercent !== null
                      ? `${pData.summary.savingsPercent}%`
                      : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {pData.summary.hasRecordedIncome
                      ? `${formatINR(pData.summary.savingsPaise)} saved`
                      : 'Record income to calculate'}
                  </p>
                </div>
              </div>

              {/* Dedicated Interactive Personal Financial Progress Graph (additive) */}
              <PersonalProgressGraph />

              {/* Spending Pace Card */}
              {pData.spendingPace && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Activity className="w-5 h-5 text-[#065F46]" />
                      <div>
                        <h2 className="font-display text-base font-bold text-slate-900">Spending Pace &amp; Safe Daily Allowance</h2>
                        <p className="text-xs text-slate-500">{pData.spendingPace.message}</p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-md border ${
                        paceStatusBadge(pData.spendingPace.status).className
                      }`}
                    >
                      {paceStatusBadge(pData.spendingPace.status).label}
                    </span>
                  </div>

                  {/* Elapsed vs Remaining Days Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-600 font-mono-num">
                      <span>
                        Elapsed: {pData.spendingPace.elapsedDays} / {pData.spendingPace.totalDays} days
                      </span>
                      <span>
                        {pData.spendingPace.remainingDays === 0
                          ? 'Remaining: 0 days (period complete)'
                          : `Remaining: ${pData.spendingPace.remainingDays} ${
                              pData.spendingPace.remainingDays === 1 ? 'day' : 'days'
                            }`}
                      </span>
                    </div>
                    <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#065F46] rounded-full transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            pData.spendingPace.totalDays > 0
                              ? Math.round((pData.spendingPace.elapsedDays / pData.spendingPace.totalDays) * 100)
                              : 0
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-100 text-xs">
                    <div>
                      <p className="text-slate-500">
                        Reference Cap (
                        {pData.spendingPace.referenceSource === 'overall_budget'
                          ? 'Overall budget'
                          : pData.spendingPace.referenceSource === 'recorded_income'
                          ? 'Recorded income'
                          : 'None'}
                        )
                      </p>
                      <p className="font-mono-num text-sm font-bold text-slate-900 mt-0.5">
                        {pData.spendingPace.referenceCapPaise !== null
                          ? formatINR(pData.spendingPace.referenceCapPaise)
                          : 'Not set'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Remaining Budget / Income</p>
                      <p
                        className={`font-mono-num text-sm font-bold mt-0.5 ${
                          (pData.spendingPace.remainingCapPaise ?? 0) < 0 ? 'text-[#B91C1C]' : 'text-[#065F46]'
                        }`}
                      >
                        {pData.spendingPace.remainingCapPaise === null
                          ? '—'
                          : pData.spendingPace.remainingCapPaise < 0
                          ? `-${formatINR(Math.abs(pData.spendingPace.remainingCapPaise))}`
                          : formatINR(pData.spendingPace.remainingCapPaise)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Safe Daily Allowance</p>
                      <p className="font-mono-num text-sm font-bold text-slate-900 mt-0.5">
                        {pData.spendingPace.referenceCapPaise === null
                          ? '—'
                          : pData.spendingPace.remainingDays === 0
                          ? 'Period complete — ₹0.00/day remaining'
                          : `${formatINR(pData.spendingPace.safeDailyAllowancePaise ?? 0)}/day`}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Current Avg · Projected Total</p>
                      <p className="font-mono-num text-sm font-semibold text-slate-800 mt-0.5">
                        {formatINR(pData.spendingPace.currentDailyAvgPaise)}/day ·{' '}
                        {formatINR(pData.spendingPace.projectedTotalPaise)}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Deduplicated Budget Alerts (75% / 90% / 100%) */}
              {pBudgetAlerts.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
                  <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>Active Budget Threshold Alerts ({pBudgetAlerts.length})</span>
                  </h2>
                  <div className="space-y-2">
                    {pBudgetAlerts.map((b) => (
                      <div
                        key={b.id}
                        className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs ${
                          b.alertState === 'exceeded'
                            ? 'bg-red-50 border-red-200 text-red-900'
                            : b.alertState === 'critical'
                            ? 'bg-orange-50 border-orange-200 text-orange-950'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <span>
                          <strong>{b.scope === 'overall' ? 'Overall' : b.category}</strong> ({b.period}) —{' '}
                          {formatINR(b.spentPaise)} of {formatINR(b.limit_paise)} ({b.percentUsed}%)
                        </span>
                        <span className="font-mono-num font-semibold">
                          {b.alertState === 'exceeded'
                            ? '100%+ Exceeded'
                            : b.alertState === 'critical'
                            ? '90%+ Critical'
                            : '75%+ Approaching'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Category Donut Drill-down + Period Comparison Table */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-900">Category Share</h2>
                      <p className="text-xs text-slate-500">Click any category to drill down</p>
                    </div>
                    {pCategory && (
                      <button
                        type="button"
                        onClick={() => setPCategory('')}
                        className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer no-print"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {pData.categoryBreakdown.length === 0 ? (
                    <div className="h-44 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                      No personal expenses in this window.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex justify-center relative">
                        <svg width="168" height="168" viewBox="0 0 168 168" role="img" aria-label="Personal category chart">
                          <g transform="translate(84,84) rotate(-90)">
                            {(() => {
                              const r = 60;
                              const c = 2 * Math.PI * r;
                              let acc = 0;
                              return pData.categoryBreakdown.map((item, idx) => {
                                const frac = pTotalCatPaise > 0 ? item.totalPaise / pTotalCatPaise : 0;
                                const dash = frac * c;
                                const offset = -acc * c;
                                acc += frac;
                                const active = pCategory === item.category;
                                return (
                                  <circle
                                    key={item.category}
                                    r={r}
                                    cx="0"
                                    cy="0"
                                    fill="transparent"
                                    stroke={PACE_COLORS[idx % PACE_COLORS.length]}
                                    strokeWidth={active ? 24 : 18}
                                    strokeDasharray={`${Math.max(0, dash - 1.5)} ${c}`}
                                    strokeDashoffset={offset}
                                    onClick={() => setPCategory(active ? '' : item.category)}
                                    className="cursor-pointer transition-all"
                                  />
                                );
                              });
                            })()}
                          </g>
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-3">
                          <span className="text-[10px] text-slate-500 truncate max-w-[90px]">
                            {pCategory || 'Total Spent'}
                          </span>
                          <span className="font-mono-num text-xs font-bold text-slate-900">
                            {formatINR(
                              pCategory
                                ? pData.categoryBreakdown.find((c) => c.category === pCategory)?.totalPaise ?? 0
                                : pTotalCatPaise
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {pData.categoryBreakdown.map((c, idx) => {
                          const pct = pTotalCatPaise > 0 ? Math.round((c.totalPaise / pTotalCatPaise) * 100) : 0;
                          const active = pCategory === c.category;
                          return (
                            <button
                              key={c.category}
                              type="button"
                              onClick={() => setPCategory(active ? '' : c.category)}
                              className={`w-full flex items-center justify-between text-xs py-1.5 px-2 rounded-md cursor-pointer ${
                                active ? 'bg-emerald-50 ring-1 ring-[#065F46]' : 'hover:bg-slate-50'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                                  style={{ backgroundColor: PACE_COLORS[idx % PACE_COLORS.length] }}
                                />
                                <span className="truncate text-slate-800 font-medium">{c.category}</span>
                              </span>
                              <span className="font-mono-num shrink-0 text-slate-700">
                                {pct}% · <strong>{formatINR(c.totalPaise)}</strong>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Category Changes vs Previous Period */}
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">Category Changes vs Previous Period</h2>
                    {pData.comparison && (
                      <p className="text-xs text-slate-500 font-mono-num">
                        Comparing {pData.range.start}–{pData.range.end} against {pData.comparison.previousRange.start}–
                        {pData.comparison.previousRange.end}
                      </p>
                    )}
                  </div>

                  {!pData.comparison || pData.comparison.categoryChanges.length === 0 ? (
                    <div className="h-44 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                      Not enough spending data yet for a period-over-period comparison.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-left text-slate-500">
                            <th className="pb-2">Category</th>
                            <th className="pb-2 text-right">Current</th>
                            <th className="pb-2 text-right">Previous</th>
                            <th className="pb-2 text-right">Change</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pData.comparison.categoryChanges.map((row) => {
                            const delta = formatDeltaBadge(row.deltaPaise, row.deltaPercent, true);
                            return (
                              <tr key={row.category} className="h-9">
                                <td className="font-medium text-slate-900 pr-2">{row.category}</td>
                                <td className="text-right font-mono-num text-slate-800">{formatINR(row.currentPaise)}</td>
                                <td className="text-right font-mono-num text-slate-500">{formatINR(row.previousPaise)}</td>
                                <td className={`text-right font-mono-num font-semibold ${delta.tone}`}>
                                  {row.deltaPaise === 0
                                    ? '—'
                                    : `${row.deltaPaise > 0 ? '+' : '-'}${formatINR(Math.abs(row.deltaPaise))}${
                                        row.deltaPercent !== null
                                          ? ` (${row.deltaPercent > 0 ? '+' : ''}${row.deltaPercent}%)`
                                          : ''
                                      }`}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Monthly Trend + Savings Goals Progress */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    {pPeriod === 'yearly'
                      ? `Monthly Income vs Expenses (${selectedYear})`
                      : 'Monthly Income vs Expenses Trend'}
                  </h2>
                  {pData.monthlySpending.length === 0 ? (
                    <p className="text-xs text-slate-500">No monthly history available yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {(() => {
                        const maxVal = Math.max(
                          1,
                          ...pData.monthlySpending.map((m) => Math.max(m.income_paise, m.expense_paise))
                        );
                        return pData.monthlySpending.map((m) => (
                          <div key={m.month} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-mono-num">
                              <span className="font-semibold text-slate-800">{m.month}</span>
                              <span className="text-slate-600">
                                In {formatINR(m.income_paise)} · Out {formatINR(m.expense_paise)}
                              </span>
                            </div>
                            <div className="grid gap-1">
                              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#065F46] rounded-full"
                                  style={{ width: `${Math.round((m.income_paise / maxVal) * 100)}%` }}
                                />
                              </div>
                              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#0F172A] rounded-full"
                                  style={{ width: `${Math.round((m.expense_paise / maxVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">Savings Goals Progress</h2>
                  {pData.savingsGoals.length === 0 ? (
                    <div className="h-40 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg text-center px-4">
                      No personal savings goals yet. Create goals from Personal Tracker to track pace here.
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      {pData.savingsGoals.map((g) => {
                        const guide = pGoalGuidanceMap.get(g.id);
                        const pct =
                          guide?.percentComplete ??
                          (g.target_paise > 0
                            ? Math.min(100, Math.round((g.current_saved_paise / g.target_paise) * 100))
                            : 0);
                        return (
                          <div key={g.id} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs gap-2">
                              <span className="font-semibold text-slate-800 flex items-center gap-1.5 truncate">
                                <Target className="w-3.5 h-3.5 text-[#065F46] shrink-0" />
                                <span className="truncate">{g.title}</span>
                              </span>
                              <span className="font-mono-num text-slate-700 shrink-0">{pct}%</span>
                            </div>
                            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-[#059669] rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                              <span>
                                {formatINR(g.current_saved_paise)} / {formatINR(g.target_paise)}
                              </span>
                              {guide && !guide.isCompleted && guide.suggestedDailyPaise !== null && (
                                <span>~{formatINR(guide.suggestedDailyPaise)}/day</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Printable Personal Category Financial Summary Table */}
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Personal Financial Summary {pCategory ? `— ${pCategory}` : ''}
                  </h2>
                  <span className="font-mono-num text-xs text-slate-500">
                    {pData.transactions.length} entries in range
                  </span>
                </div>
                {pData.transactions.length === 0 ? (
                  <p className="text-xs text-slate-500">No personal entries in the selected range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500">
                          <th className="pb-2">Date</th>
                          <th className="pb-2">Title</th>
                          <th className="pb-2">Category</th>
                          <th className="pb-2">Method</th>
                          <th className="pb-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pData.transactions.slice(0, 50).map((tx) => (
                          <tr key={tx.id} className="h-9">
                            <td className="font-mono-num text-slate-500 whitespace-nowrap pr-3">{tx.transaction_date}</td>
                            <td className="font-medium text-slate-900 pr-3">{tx.title}</td>
                            <td className="text-slate-600 pr-3">{tx.category}</td>
                            <td className="text-slate-500 pr-3">{tx.payment_method || '—'}</td>
                            <td
                              className={`text-right font-mono-num font-semibold whitespace-nowrap ${
                                tx.type === 'income' ? 'text-[#065F46]' : 'text-slate-900'
                              }`}
                            >
                              {tx.type === 'income' ? `+${formatINR(tx.amount_paise)}` : `-${formatINR(tx.amount_paise)}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {pData.transactions.length > 50 && (
                      <p className="mt-3 text-[11px] text-slate-500">
                        Showing first 50 of {pData.transactions.length} entries. Use “Export Personal CSV” for the complete ledger.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};
