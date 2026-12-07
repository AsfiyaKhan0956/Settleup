/**
 * Pure, runtime-agnostic personal finance & analytics helpers.
 * Shared between Express/SQLite (server/) and Cloudflare Workers/D1 (cloudflare/).
 * All monetary amounts are exact integer paise.
 */

export type PersonalPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface PersonalDateRange {
  period: PersonalPeriod;
  start: string;
  end: string;
  anchorDate: string;
  label: string;
}

export type BudgetAlertState = 'ok' | 'approaching' | 'critical' | 'exceeded';

export interface SpendingPaceResult {
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  isPeriodComplete: boolean;
  isFuturePeriod: boolean;
  spentPaise: number;
  referenceCapPaise: number | null;
  referenceSource: 'overall_budget' | 'recorded_income' | 'none';
  remainingCapPaise: number | null;
  currentDailyAvgPaise: number;
  safeDailyAllowancePaise: number | null;
  projectedTotalPaise: number;
  expectedSpentByNowPaise: number | null;
  paceRatioPercent: number | null;
  status: 'on_track' | 'slightly_fast' | 'overspending' | 'completed' | 'no_budget';
  message: string;
}

export interface GoalGuidance {
  goalId: number;
  percentComplete: number;
  remainingPaise: number;
  daysRemaining: number | null;
  isCompleted: boolean;
  isOverdue: boolean;
  suggestedDailyPaise: number | null;
  suggestedMonthlyPaise: number | null;
}

export interface CategoryDelta {
  category: string;
  currentPaise: number;
  previousPaise: number;
  deltaPaise: number;
  deltaPercent: number | null;
}

export interface PeriodComparisonResult {
  previousRange: { start: string; end: string; label: string };
  previousIncomePaise: number;
  previousExpensePaise: number;
  incomeDeltaPaise: number;
  incomeDeltaPercent: number | null;
  expenseDeltaPaise: number;
  expenseDeltaPercent: number | null;
  categoryChanges: CategoryDelta[];
}

export function isIsoYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function formatUtcYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseUtcYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addUtcDays(ymd: string, deltaDays: number): string {
  const d = parseUtcYmd(ymd);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return formatUtcYmd(d);
}

export function diffDaysInclusive(startYmd: string, endYmd: string): number {
  const startMs = parseUtcYmd(startYmd).getTime();
  const endMs = parseUtcYmd(endYmd).getTime();
  return Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
}

export function getMondayUtc(dateStr: string): Date {
  const d = parseUtcYmd(dateStr);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function resolvePersonalDateRange(params: {
  period?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  today: string;
}): PersonalDateRange {
  const rawPeriod = params.period ?? 'monthly';
  const anchor = params.date && isIsoYmd(params.date) ? params.date : params.today;

  if (rawPeriod === 'daily') {
    return { period: 'daily', start: anchor, end: anchor, anchorDate: anchor, label: anchor };
  }

  if (rawPeriod === 'weekly') {
    const mon = getMondayUtc(anchor);
    const sun = new Date(mon);
    sun.setUTCDate(mon.getUTCDate() + 6);
    const start = formatUtcYmd(mon);
    const end = formatUtcYmd(sun);
    return { period: 'weekly', start, end, anchorDate: anchor, label: `${start} to ${end}` };
  }

  if (rawPeriod === 'yearly') {
    const year = Number(anchor.slice(0, 4));
    const start = `${year}-01-01`;
    const end = `${year}-12-31`;
    return { period: 'yearly', start, end, anchorDate: anchor, label: `Year ${year}` };
  }

  if (
    rawPeriod === 'custom' &&
    params.startDate &&
    params.endDate &&
    isIsoYmd(params.startDate) &&
    isIsoYmd(params.endDate)
  ) {
    const start = params.startDate <= params.endDate ? params.startDate : params.endDate;
    const end = params.startDate <= params.endDate ? params.endDate : params.startDate;
    return { period: 'custom', start, end, anchorDate: end, label: `${start} to ${end}` };
  }

  // Default: monthly (handles leap-year Feb automatically via Date.UTC(y, m, 0))
  const [y, m] = anchor.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const end = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
  return {
    period: 'monthly',
    start,
    end,
    anchorDate: anchor,
    label: `${y}-${String(m).padStart(2, '0')}`,
  };
}

export function resolvePreviousDateRange(range: PersonalDateRange): {
  start: string;
  end: string;
  label: string;
} {
  if (range.period === 'daily') {
    const prev = addUtcDays(range.start, -1);
    return { start: prev, end: prev, label: prev };
  }

  if (range.period === 'weekly') {
    const prevStart = addUtcDays(range.start, -7);
    const prevEnd = addUtcDays(range.end, -7);
    return { start: prevStart, end: prevEnd, label: `${prevStart} to ${prevEnd}` };
  }

  if (range.period === 'yearly') {
    const prevYear = Number(range.start.slice(0, 4)) - 1;
    return { start: `${prevYear}-01-01`, end: `${prevYear}-12-31`, label: `Year ${prevYear}` };
  }

  if (range.period === 'monthly') {
    const [y, m] = range.start.split('-').map(Number);
    const prevYear = m === 1 ? y - 1 : y;
    const prevMonth = m === 1 ? 12 : m - 1;
    const start = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`;
    const end = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(daysInMonth(prevYear, prevMonth)).padStart(2, '0')}`;
    return { start, end, label: `${prevYear}-${String(prevMonth).padStart(2, '0')}` };
  }

  // Custom: immediately preceding window with the exact same inclusive day count
  const span = diffDaysInclusive(range.start, range.end);
  const prevEnd = addUtcDays(range.start, -1);
  const prevStart = addUtcDays(prevEnd, -(span - 1));
  return { start: prevStart, end: prevEnd, label: `${prevStart} to ${prevEnd}` };
}

export function evaluateBudgetAlert(percentUsed: number): {
  alertState: BudgetAlertState;
  threshold: 0 | 75 | 90 | 100;
} {
  if (percentUsed >= 100) return { alertState: 'exceeded', threshold: 100 };
  if (percentUsed >= 90) return { alertState: 'critical', threshold: 90 };
  if (percentUsed >= 75) return { alertState: 'approaching', threshold: 75 };
  return { alertState: 'ok', threshold: 0 };
}

function safeDeltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) return current === 0 ? 0 : null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function computePeriodComparison(input: {
  previousRange: { start: string; end: string; label: string };
  currentIncomePaise: number;
  currentExpensePaise: number;
  previousIncomePaise: number;
  previousExpensePaise: number;
  currentCategories: Array<{ category: string; totalPaise: number }>;
  previousCategories: Array<{ category: string; totalPaise: number }>;
}): PeriodComparisonResult {
  const curMap = new Map(input.currentCategories.map((c) => [c.category, c.totalPaise]));
  const prevMap = new Map(input.previousCategories.map((c) => [c.category, c.totalPaise]));
  const allCats = new Set([...curMap.keys(), ...prevMap.keys()]);

  const categoryChanges: CategoryDelta[] = Array.from(allCats)
    .map((category) => {
      const currentPaise = curMap.get(category) ?? 0;
      const previousPaise = prevMap.get(category) ?? 0;
      const deltaPaise = currentPaise - previousPaise;
      return {
        category,
        currentPaise,
        previousPaise,
        deltaPaise,
        deltaPercent: safeDeltaPercent(currentPaise, previousPaise),
      };
    })
    .sort((a, b) => Math.abs(b.deltaPaise) - Math.abs(a.deltaPaise));

  return {
    previousRange: input.previousRange,
    previousIncomePaise: input.previousIncomePaise,
    previousExpensePaise: input.previousExpensePaise,
    incomeDeltaPaise: input.currentIncomePaise - input.previousIncomePaise,
    incomeDeltaPercent: safeDeltaPercent(input.currentIncomePaise, input.previousIncomePaise),
    expenseDeltaPaise: input.currentExpensePaise - input.previousExpensePaise,
    expenseDeltaPercent: safeDeltaPercent(input.currentExpensePaise, input.previousExpensePaise),
    categoryChanges,
  };
}

export function computeSpendingPace(input: {
  spentPaise: number;
  overallBudgetLimitPaise: number | null;
  incomePaise: number;
  rangeStart: string;
  rangeEnd: string;
  today: string;
}): SpendingPaceResult {
  const totalDays = diffDaysInclusive(input.rangeStart, input.rangeEnd);
  const isFuturePeriod = input.today < input.rangeStart;
  const isPeriodComplete = input.today >= input.rangeEnd;

  let elapsedDays: number;
  if (isFuturePeriod) {
    elapsedDays = 0;
  } else if (isPeriodComplete) {
    elapsedDays = totalDays;
  } else {
    elapsedDays = diffDaysInclusive(input.rangeStart, input.today);
  }

  const remainingDays = Math.max(0, totalDays - elapsedDays);
  const currentDailyAvgPaise = elapsedDays > 0 ? Math.round(input.spentPaise / elapsedDays) : 0;
  const projectedTotalPaise =
    isPeriodComplete || elapsedDays === 0 ? input.spentPaise : currentDailyAvgPaise * totalDays;

  let referenceCapPaise: number | null = null;
  let referenceSource: SpendingPaceResult['referenceSource'] = 'none';
  if (input.overallBudgetLimitPaise && input.overallBudgetLimitPaise > 0) {
    referenceCapPaise = input.overallBudgetLimitPaise;
    referenceSource = 'overall_budget';
  } else if (input.incomePaise > 0) {
    referenceCapPaise = input.incomePaise;
    referenceSource = 'recorded_income';
  }

  if (referenceCapPaise === null) {
    return {
      totalDays,
      elapsedDays,
      remainingDays,
      isPeriodComplete,
      isFuturePeriod,
      spentPaise: input.spentPaise,
      referenceCapPaise: null,
      referenceSource: 'none',
      remainingCapPaise: null,
      currentDailyAvgPaise,
      safeDailyAllowancePaise: null,
      projectedTotalPaise,
      expectedSpentByNowPaise: null,
      paceRatioPercent: null,
      status: 'no_budget',
      message: 'Add an overall personal budget or record income to unlock Spending Pace and safe daily allowance.',
    };
  }

  const remainingCapPaise = referenceCapPaise - input.spentPaise;
  // Safe guard when remainingDays === 0: never divide by zero
  const safeDailyAllowancePaise =
    remainingDays > 0 ? Math.max(0, Math.floor(remainingCapPaise / remainingDays)) : 0;
  const expectedSpentByNowPaise =
    elapsedDays > 0 ? Math.round((referenceCapPaise * elapsedDays) / totalDays) : 0;
  const paceRatioPercent =
    expectedSpentByNowPaise > 0
      ? Number(((input.spentPaise / expectedSpentByNowPaise) * 100).toFixed(1))
      : 0;

  let status: SpendingPaceResult['status'];
  let message: string;
  const capLabel = referenceSource === 'overall_budget' ? 'overall budget' : 'recorded income';

  if (isPeriodComplete) {
    if (remainingCapPaise < 0) {
      status = 'overspending';
      message = `Period ended above your ${capLabel}. No days remain in this range.`;
    } else {
      status = 'completed';
      message = `Period ended within your ${capLabel}. No days remain in this range.`;
    }
  } else if (remainingCapPaise <= 0) {
    status = 'overspending';
    message = `You have reached or exceeded your ${capLabel} with ${remainingDays} ${remainingDays === 1 ? 'day' : 'days'} left.`;
  } else if (paceRatioPercent > 115) {
    status = 'overspending';
    message = `Spending pace is ${paceRatioPercent}% of expected for day ${elapsedDays} of ${totalDays}. Consider trimming discretionary categories.`;
  } else if (paceRatioPercent > 95) {
    status = 'slightly_fast';
    message = `Spending pace is slightly fast (${paceRatioPercent}% of expected for day ${elapsedDays} of ${totalDays}).`;
  } else {
    status = 'on_track';
    message = `On track — day ${elapsedDays} of ${totalDays} with ${remainingDays} ${remainingDays === 1 ? 'day' : 'days'} remaining.`;
  }

  return {
    totalDays,
    elapsedDays,
    remainingDays,
    isPeriodComplete,
    isFuturePeriod,
    spentPaise: input.spentPaise,
    referenceCapPaise,
    referenceSource,
    remainingCapPaise,
    currentDailyAvgPaise,
    safeDailyAllowancePaise,
    projectedTotalPaise,
    expectedSpentByNowPaise,
    paceRatioPercent,
    status,
    message,
  };
}

export function computeGoalGuidance(
  goal: {
    id: number;
    target_paise: number;
    current_saved_paise: number;
    target_date: string | null;
  },
  today: string
): GoalGuidance {
  const remainingPaise = Math.max(0, goal.target_paise - goal.current_saved_paise);
  const isCompleted = remainingPaise === 0;
  const percentComplete =
    goal.target_paise > 0
      ? Math.min(100, Number(((goal.current_saved_paise / goal.target_paise) * 100).toFixed(1)))
      : 0;

  if (!goal.target_date || !isIsoYmd(goal.target_date)) {
    return {
      goalId: goal.id,
      percentComplete,
      remainingPaise,
      daysRemaining: null,
      isCompleted,
      isOverdue: false,
      suggestedDailyPaise: null,
      suggestedMonthlyPaise: null,
    };
  }

  const todayMs = parseUtcYmd(today).getTime();
  const targetMs = parseUtcYmd(goal.target_date).getTime();
  const rawDiff = Math.round((targetMs - todayMs) / 86_400_000);
  const isOverdue = !isCompleted && rawDiff < 0;
  const daysRemaining = Math.max(0, rawDiff);

  if (isCompleted) {
    return {
      goalId: goal.id,
      percentComplete: 100,
      remainingPaise: 0,
      daysRemaining,
      isCompleted: true,
      isOverdue: false,
      suggestedDailyPaise: 0,
      suggestedMonthlyPaise: 0,
    };
  }

  const effectiveDays = Math.max(1, daysRemaining);
  const suggestedDailyPaise = Math.ceil(remainingPaise / effectiveDays);
  const effectiveMonths = Math.max(1, Math.ceil(effectiveDays / 30));
  const suggestedMonthlyPaise = Math.ceil(remainingPaise / effectiveMonths);

  return {
    goalId: goal.id,
    percentComplete,
    remainingPaise,
    daysRemaining,
    isCompleted: false,
    isOverdue,
    suggestedDailyPaise,
    suggestedMonthlyPaise,
  };
}
