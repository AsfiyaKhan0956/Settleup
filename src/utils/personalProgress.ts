/**
 * Pure, integer-paise aggregation and date-boundary helpers for the
 * Interactive Personal Financial Progress Graph.
 *
 * Financial honesty rules:
 * - Zero dummy data: aggregates strictly from authenticated user transactions.
 * - Never confuses income with savings, remaining budget with savings, or
 *   expense reduction with actual money saved.
 * - Only exposes `netPaise` line series when income is actually recorded; labels
 *   incomplete income periods explicitly as "Recorded net cash flow".
 * - Identifies refund/gift inflows separately when present so refunds are not
 *   mistaken for earned income/savings.
 */

import type { PersonalTransaction } from '../types/index.ts';

export type ProgressLevel = 'yearly' | 'monthly' | 'weekly' | 'daily';
export type MonthSubMode = 'weekly' | 'daily';

export type NetMetricStatus = 'complete_income' | 'partial_income' | 'no_income';

export interface ProgressBucket {
  key: string;
  shortLabel: string;
  fullLabel: string;
  startDate: string;
  endDate: string;
  incomePaise: number;
  expensePaise: number;
  refundInflowPaise: number;
  /** Exact `incomePaise - expensePaise` (may be negative). */
  netPaise: number;
  incomeCount: number;
  expenseCount: number;
  transactionCount: number;
  hasRecordedIncome: boolean;
  hasActivity: boolean;
}

export interface ProgressCategoryTotal {
  category: string;
  totalPaise: number;
  count: number;
  sharePercent: number;
}

export interface ProgressSeriesResult {
  level: ProgressLevel;
  title: string;
  subtitle: string;
  startDate: string;
  endDate: string;
  buckets: ProgressBucket[];
  totalIncomePaise: number;
  totalExpensePaise: number;
  totalRefundInflowPaise: number;
  netCashFlowPaise: number;
  transactionCount: number;
  activeBucketsCount: number;
  incomeBucketsCount: number;
  netMetricStatus: NetMetricStatus;
  netMetricLabel: string;
  netMetricNote: string;
  categories: ProgressCategoryTotal[];
  transactions: PersonalTransaction[];
}

export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isLeapYearUtc(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function parseIsoYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function formatIsoYmdUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function shiftYmdDays(ymd: string, deltaDays: number): string {
  const d = parseIsoYmdUtc(ymd);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return formatIsoYmdUtc(d);
}

export function shiftYearMonth(year: number, month1To12: number, deltaMonths: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month1To12 - 1 + deltaMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function getWeekBoundsMondayUtc(ymd: string): { start: string; end: string } {
  const d = parseIsoYmdUtc(ymd);
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  const start = formatIsoYmdUtc(d);
  d.setUTCDate(d.getUTCDate() + 6);
  const end = formatIsoYmdUtc(d);
  return { start, end };
}

export function formatShortHumanDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return `${d} ${MONTH_SHORT[m - 1]}`;
}

export function formatLongHumanDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dow = DAY_SHORT[parseIsoYmdUtc(ymd).getUTCDay()];
  return `${dow}, ${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

export function isRefundOrGiftInflow(tx: Pick<PersonalTransaction, 'type' | 'category' | 'title' | 'notes'>): boolean {
  if (tx.type !== 'income') return false;
  const cat = (tx.category || '').toLowerCase();
  if (cat.includes('refund')) return true;
  const text = `${tx.title || ''} ${tx.notes || ''}`.toLowerCase();
  return /\b(refund|cashback|reimburs|reversal|returned)\b/.test(text);
}

export function summarizeCategories(transactions: PersonalTransaction[]): ProgressCategoryTotal[] {
  const map = new Map<string, { totalPaise: number; count: number }>();
  let grandTotal = 0;
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const amt = Math.round(Number(tx.amount_paise) || 0);
    grandTotal += amt;
    const cat = tx.category || 'Other expenses';
    const cur = map.get(cat) ?? { totalPaise: 0, count: 0 };
    cur.totalPaise += amt;
    cur.count += 1;
    map.set(cat, cur);
  }
  return Array.from(map.entries())
    .map(([category, v]) => ({
      category,
      totalPaise: v.totalPaise,
      count: v.count,
      sharePercent: grandTotal > 0 ? Number(((v.totalPaise / grandTotal) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.totalPaise - a.totalPaise);
}

function classifyNetMetric(
  buckets: ProgressBucket[],
  totalIncomePaise: number,
  totalExpensePaise: number,
  totalRefundInflowPaise: number
): {
  status: NetMetricStatus;
  label: string;
  note: string;
  activeBucketsCount: number;
  incomeBucketsCount: number;
} {
  const activeBuckets = buckets.filter((b) => b.hasActivity);
  const incomeBuckets = buckets.filter((b) => b.hasRecordedIncome);
  const expenseWithoutIncome = buckets.filter((b) => b.expensePaise > 0 && b.incomePaise === 0);

  if (totalIncomePaise <= 0) {
    return {
      status: 'no_income',
      label: 'Net cash flow unavailable',
      note:
        totalExpensePaise > 0
          ? 'No income entries are recorded in this period. The net savings/cash-flow line is omitted so expenses are not misrepresented as a confirmed savings figure.'
          : 'Record income and expense entries in Personal Tracker to track financial progress.',
      activeBucketsCount: activeBuckets.length,
      incomeBucketsCount: 0,
    };
  }

  const refundSuffix =
    totalRefundInflowPaise > 0
      ? ` Includes refund/reimbursement inflows recorded under income.`
      : '';

  if (expenseWithoutIncome.length > 0 && buckets.length > 1) {
    return {
      status: 'partial_income',
      label: 'Recorded net cash flow',
      note: `Income is recorded in ${incomeBuckets.length} of ${activeBuckets.length} active ${
        activeBuckets.length === 1 ? 'period' : 'periods'
      }. Shown as Recorded Net Cash Flow (Income − Expenses) rather than actual savings because income data is incomplete.${refundSuffix}`,
      activeBucketsCount: activeBuckets.length,
      incomeBucketsCount: incomeBuckets.length,
    };
  }

  return {
    status: 'complete_income',
    label: 'Net savings / cash flow',
    note: `Calculated strictly as Recorded Income − Recorded Expenses across your entries.${refundSuffix}`,
    activeBucketsCount: activeBuckets.length,
    incomeBucketsCount: incomeBuckets.length,
  };
}

function accumulateBucket(
  meta: { key: string; shortLabel: string; fullLabel: string; startDate: string; endDate: string },
  txs: PersonalTransaction[]
): ProgressBucket {
  let incomePaise = 0;
  let expensePaise = 0;
  let refundInflowPaise = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  for (const tx of txs) {
    const amt = Math.round(Number(tx.amount_paise) || 0);
    if (tx.type === 'income') {
      incomePaise += amt;
      incomeCount += 1;
      if (isRefundOrGiftInflow(tx)) {
        refundInflowPaise += amt;
      }
    } else if (tx.type === 'expense') {
      expensePaise += amt;
      expenseCount += 1;
    }
  }

  return {
    ...meta,
    incomePaise,
    expensePaise,
    refundInflowPaise,
    netPaise: incomePaise - expensePaise,
    incomeCount,
    expenseCount,
    transactionCount: incomeCount + expenseCount,
    hasRecordedIncome: incomePaise > 0,
    hasActivity: incomeCount + expenseCount > 0,
  };
}

function sortTransactionsDesc(rows: PersonalTransaction[]): PersonalTransaction[] {
  return [...rows].sort((a, b) => {
    if (a.transaction_date !== b.transaction_date) {
      return b.transaction_date.localeCompare(a.transaction_date);
    }
    return b.id - a.id;
  });
}

function buildResult(
  level: ProgressLevel,
  title: string,
  subtitle: string,
  startDate: string,
  endDate: string,
  buckets: ProgressBucket[],
  inRangeTxs: PersonalTransaction[]
): ProgressSeriesResult {
  let totalIncomePaise = 0;
  let totalExpensePaise = 0;
  let totalRefundInflowPaise = 0;
  for (const b of buckets) {
    totalIncomePaise += b.incomePaise;
    totalExpensePaise += b.expensePaise;
    totalRefundInflowPaise += b.refundInflowPaise;
  }

  const netMeta = classifyNetMetric(buckets, totalIncomePaise, totalExpensePaise, totalRefundInflowPaise);

  return {
    level,
    title,
    subtitle,
    startDate,
    endDate,
    buckets,
    totalIncomePaise,
    totalExpensePaise,
    totalRefundInflowPaise,
    netCashFlowPaise: totalIncomePaise - totalExpensePaise,
    transactionCount: inRangeTxs.length,
    activeBucketsCount: netMeta.activeBucketsCount,
    incomeBucketsCount: netMeta.incomeBucketsCount,
    netMetricStatus: netMeta.status,
    netMetricLabel: netMeta.label,
    netMetricNote: netMeta.note,
    categories: summarizeCategories(inRangeTxs),
    transactions: sortTransactionsDesc(inRangeTxs),
  };
}

/** Build 12-month (Jan–Dec) series for a given year. Empty months appear as ₹0. */
export function buildYearlyProgressSeries(
  year: number,
  allTransactions: PersonalTransaction[]
): ProgressSeriesResult {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const inRange = allTransactions.filter((t) => t.transaction_date >= startDate && t.transaction_date <= endDate);

  const byMonth = new Map<number, PersonalTransaction[]>();
  for (const tx of inRange) {
    const m = Number(tx.transaction_date.slice(5, 7));
    if (m >= 1 && m <= 12) {
      const list = byMonth.get(m);
      if (list) list.push(tx);
      else byMonth.set(m, [tx]);
    }
  }

  const buckets: ProgressBucket[] = Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const mm = String(month).padStart(2, '0');
    const lastDay = getDaysInMonthUtc(year, month);
    return accumulateBucket(
      {
        key: `${year}-${mm}`,
        shortLabel: MONTH_SHORT[idx],
        fullLabel: `${MONTH_LONG[idx]} ${year}`,
        startDate: `${year}-${mm}-01`,
        endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
      },
      byMonth.get(month) ?? []
    );
  });

  return buildResult(
    'yearly',
    `${year} Financial Progress`,
    `January – December ${year}${isLeapYearUtc(year) ? ' (leap year · 366 days)' : ''}`,
    startDate,
    endDate,
    buckets,
    inRange
  );
}

/** Build weekly buckets clipped strictly to the selected calendar month (Mon–Sun weeks). */
export function buildMonthWeeklyBuckets(
  year: number,
  month1To12: number,
  monthTransactions: PersonalTransaction[]
): ProgressBucket[] {
  const mm = String(month1To12).padStart(2, '0');
  const totalDays = getDaysInMonthUtc(year, month1To12);
  const monthStart = `${year}-${mm}-01`;
  const monthEnd = `${year}-${mm}-${String(totalDays).padStart(2, '0')}`;

  const buckets: ProgressBucket[] = [];
  let cursor = monthStart;
  let weekNum = 1;

  while (cursor <= monthEnd) {
    const dow = parseIsoYmdUtc(cursor).getUTCDay(); // 0=Sun..6=Sat
    const daysUntilSun = dow === 0 ? 0 : 7 - dow;
    const naturalEnd = shiftYmdDays(cursor, daysUntilSun);
    const wEnd = naturalEnd < monthEnd ? naturalEnd : monthEnd;

    const weekTxs = monthTransactions.filter(
      (t) => t.transaction_date >= cursor && t.transaction_date <= wEnd
    );
    const labelRange =
      cursor === wEnd
        ? formatShortHumanDate(cursor)
        : `${formatShortHumanDate(cursor)} – ${formatShortHumanDate(wEnd)}`;

    buckets.push(
      accumulateBucket(
        {
          key: `${cursor}..${wEnd}`,
          shortLabel: `Wk ${weekNum}`,
          fullLabel: `Week ${weekNum} (${labelRange}, ${year})`,
          startDate: cursor,
          endDate: wEnd,
        },
        weekTxs
      )
    );

    cursor = shiftYmdDays(wEnd, 1);
    weekNum += 1;
  }

  return buckets;
}

/** Build monthly series (supports both 'weekly' and 'daily' chart granularity). */
export function buildMonthlyProgressSeries(
  year: number,
  month1To12: number,
  allTransactions: PersonalTransaction[],
  subMode: MonthSubMode = 'weekly'
): ProgressSeriesResult & { weeklyBreakdown: ProgressBucket[] } {
  const mm = String(month1To12).padStart(2, '0');
  const totalDays = getDaysInMonthUtc(year, month1To12);
  const startDate = `${year}-${mm}-01`;
  const endDate = `${year}-${mm}-${String(totalDays).padStart(2, '0')}`;
  const inRange = allTransactions.filter((t) => t.transaction_date >= startDate && t.transaction_date <= endDate);

  const weeklyBreakdown = buildMonthWeeklyBuckets(year, month1To12, inRange);

  let buckets: ProgressBucket[];
  if (subMode === 'weekly') {
    buckets = weeklyBreakdown;
  } else {
    const byDate = new Map<string, PersonalTransaction[]>();
    for (const tx of inRange) {
      const list = byDate.get(tx.transaction_date);
      if (list) list.push(tx);
      else byDate.set(tx.transaction_date, [tx]);
    }
    buckets = Array.from({ length: totalDays }, (_, idx) => {
      const day = idx + 1;
      const ymd = `${year}-${mm}-${String(day).padStart(2, '0')}`;
      return accumulateBucket(
        {
          key: ymd,
          shortLabel: String(day),
          fullLabel: formatLongHumanDate(ymd),
          startDate: ymd,
          endDate: ymd,
        },
        byDate.get(ymd) ?? []
      );
    });
  }

  const base = buildResult(
    'monthly',
    `${MONTH_LONG[month1To12 - 1]} ${year}`,
    `${totalDays} days · ${subMode === 'weekly' ? 'Weekly' : 'Daily'} breakdown`,
    startDate,
    endDate,
    buckets,
    inRange
  );

  return { ...base, weeklyBreakdown };
}

/** Build 7-day (Mon–Sun) weekly series containing `anchorYmd`, supporting cross-year weeks. */
export function buildWeeklyProgressSeries(
  anchorYmd: string,
  allTransactions: PersonalTransaction[]
): ProgressSeriesResult {
  const { start, end } = getWeekBoundsMondayUtc(anchorYmd);
  const inRange = allTransactions.filter((t) => t.transaction_date >= start && t.transaction_date <= end);

  const byDate = new Map<string, PersonalTransaction[]>();
  for (const tx of inRange) {
    const list = byDate.get(tx.transaction_date);
    if (list) list.push(tx);
    else byDate.set(tx.transaction_date, [tx]);
  }

  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const buckets: ProgressBucket[] = labels.map((dayLabel, idx) => {
    const ymd = shiftYmdDays(start, idx);
    return accumulateBucket(
      {
        key: ymd,
        shortLabel: `${dayLabel} ${Number(ymd.slice(8, 10))}`,
        fullLabel: formatLongHumanDate(ymd),
        startDate: ymd,
        endDate: ymd,
      },
      byDate.get(ymd) ?? []
    );
  });

  const startYear = start.slice(0, 4);
  const endYear = end.slice(0, 4);
  const title =
    startYear === endYear
      ? `${formatShortHumanDate(start)} – ${formatShortHumanDate(end)}, ${endYear}`
      : `${formatShortHumanDate(start)} ${startYear} – ${formatShortHumanDate(end)} ${endYear}`;

  return buildResult('weekly', title, 'Monday – Sunday (7 days)', start, end, buckets, inRange);
}

/** Build single-day detail series for `ymd`. */
export function buildDailyProgressSeries(
  ymd: string,
  allTransactions: PersonalTransaction[]
): ProgressSeriesResult {
  const inRange = allTransactions.filter((t) => t.transaction_date === ymd);
  const bucket = accumulateBucket(
    {
      key: ymd,
      shortLabel: formatShortHumanDate(ymd),
      fullLabel: formatLongHumanDate(ymd),
      startDate: ymd,
      endDate: ymd,
    },
    inRange
  );

  return buildResult('daily', formatLongHumanDate(ymd), ymd, ymd, ymd, [bucket], inRange);
}

/**
 * Compute clean Y-axis scale in integer paise that always includes 0
 * and accurately accommodates negative net cash flow values.
 */
export function computeYAxisScale(valuesPaise: number[]): {
  minPaise: number;
  maxPaise: number;
  ticksPaise: number[];
} {
  const finite = valuesPaise.filter((v) => Number.isFinite(v));
  const rawMin = Math.min(0, ...finite);
  const rawMax = Math.max(0, ...finite);

  if (rawMin === 0 && rawMax === 0) {
    return {
      minPaise: 0,
      maxPaise: 100000, // ₹1,000 placeholder axis when completely empty
      ticksPaise: [0, 25000, 50000, 75000, 100000],
    };
  }

  const maxAbs = Math.max(Math.abs(rawMin), Math.abs(rawMax));
  const maxRupees = maxAbs / 100;
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(1, maxRupees))));
  const normalized = maxRupees / magnitude;
  let niceFactor = 1;
  if (normalized > 5) niceFactor = 10;
  else if (normalized > 2) niceFactor = 5;
  else if (normalized > 1) niceFactor = 2;

  const stepRupees = Math.max(1, (niceFactor * magnitude) / 4);
  const stepPaise = Math.round(stepRupees * 100);

  const maxPaise = Math.ceil(rawMax / stepPaise) * stepPaise;
  const minPaise = rawMin < 0 ? Math.floor(rawMin / stepPaise) * stepPaise : 0;

  const ticksPaise: number[] = [];
  for (let v = minPaise; v <= maxPaise; v += stepPaise) {
    ticksPaise.push(v);
  }
  if (!ticksPaise.includes(0)) {
    ticksPaise.push(0);
    ticksPaise.sort((a, b) => a - b);
  }

  return { minPaise, maxPaise, ticksPaise };
}
