import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePersonalDateRange,
  resolvePreviousDateRange,
  evaluateBudgetAlert,
  computePeriodComparison,
  computeSpendingPace,
  computeGoalGuidance,
} from '../server/personalAnalytics.ts';
import { buildSmartAssistantReply, type AssistantUserContext } from '../server/smartAssistant.ts';

function makeContext(overrides: Partial<AssistantUserContext> = {}): AssistantUserContext {
  const pace = computeSpendingPace({
    spentPaise: 450000,
    overallBudgetLimitPaise: 1500000,
    incomePaise: 2500000,
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    today: '2026-04-10',
  });
  return {
    userName: 'Test User',
    today: '2026-04-10',
    monthlyIncomePaise: 2500000,
    monthlyExpensePaise: 450000,
    monthlyRemainingPaise: 2050000,
    savingsPercent: 82,
    topCategories: [
      { category: 'Food and groceries', totalPaise: 250000, count: 6 },
      { category: 'Travel & commute', totalPaise: 120000, count: 4 },
    ],
    budgets: [
      {
        scope: 'overall',
        category: '',
        period: 'monthly',
        limitPaise: 1500000,
        spentPaise: 450000,
        remainingPaise: 1050000,
        percentUsed: 30,
        alertState: 'ok',
      },
    ],
    spendingPace: pace,
    goals: [
      {
        title: 'Emergency Fund',
        targetPaise: 2000000,
        currentSavedPaise: 500000,
        targetDate: '2026-09-10',
        remainingPaise: 1500000,
        suggestedDailyPaise: 9804,
        suggestedMonthlyPaise: 250000,
      },
    ],
    groupNetBalancePaise: 150000,
    groupToReceivePaise: 200000,
    groupToPayPaise: 50000,
    pendingTransfersCount: 2,
    ...overrides,
  };
}

test('resolvePersonalDateRange handles leap year, non-leap year, yearly, weekly, and swapped custom dates', () => {
  const leapFeb = resolvePersonalDateRange({ period: 'monthly', date: '2024-02-12', today: '2024-02-12' });
  assert.equal(leapFeb.start, '2024-02-01');
  assert.equal(leapFeb.end, '2024-02-29');

  const normalFeb = resolvePersonalDateRange({ period: 'monthly', date: '2025-02-12', today: '2025-02-12' });
  assert.equal(normalFeb.start, '2025-02-01');
  assert.equal(normalFeb.end, '2025-02-28');

  const yearly = resolvePersonalDateRange({ period: 'yearly', date: '2026-07-19', today: '2026-07-19' });
  assert.equal(yearly.start, '2026-01-01');
  assert.equal(yearly.end, '2026-12-31');

  // 2026-04-12 is Sunday -> Monday should be 2026-04-06
  const weekly = resolvePersonalDateRange({ period: 'weekly', date: '2026-04-12', today: '2026-04-12' });
  assert.equal(weekly.start, '2026-04-06');
  assert.equal(weekly.end, '2026-04-12');

  const custom = resolvePersonalDateRange({
    period: 'custom',
    startDate: '2026-05-20',
    endDate: '2026-05-10',
    today: '2026-05-20',
  });
  assert.equal(custom.start, '2026-05-10');
  assert.equal(custom.end, '2026-05-20');
});

test('resolvePreviousDateRange handles Jan->Dec, leap year Feb, yearly, and equal-span custom ranges', () => {
  const jan = resolvePersonalDateRange({ period: 'monthly', date: '2026-01-15', today: '2026-01-15' });
  assert.deepEqual(resolvePreviousDateRange(jan), {
    start: '2025-12-01',
    end: '2025-12-31',
    label: '2025-12',
  });

  const marLeap = resolvePersonalDateRange({ period: 'monthly', date: '2024-03-05', today: '2024-03-05' });
  assert.equal(resolvePreviousDateRange(marLeap).end, '2024-02-29');

  const yr = resolvePersonalDateRange({ period: 'yearly', date: '2026-06-01', today: '2026-06-01' });
  assert.equal(resolvePreviousDateRange(yr).start, '2025-01-01');
  assert.equal(resolvePreviousDateRange(yr).end, '2025-12-31');

  const custom = resolvePersonalDateRange({
    period: 'custom',
    startDate: '2026-04-11',
    endDate: '2026-04-20',
    today: '2026-04-20',
  });
  const prevCustom = resolvePreviousDateRange(custom);
  assert.equal(prevCustom.start, '2026-04-01');
  assert.equal(prevCustom.end, '2026-04-10');
});

test('evaluateBudgetAlert classifies 75%, 90%, and 100% thresholds accurately', () => {
  assert.deepEqual(evaluateBudgetAlert(74.9), { alertState: 'ok', threshold: 0 });
  assert.deepEqual(evaluateBudgetAlert(75), { alertState: 'approaching', threshold: 75 });
  assert.deepEqual(evaluateBudgetAlert(89.9), { alertState: 'approaching', threshold: 75 });
  assert.deepEqual(evaluateBudgetAlert(90), { alertState: 'critical', threshold: 90 });
  assert.deepEqual(evaluateBudgetAlert(99.9), { alertState: 'critical', threshold: 90 });
  assert.deepEqual(evaluateBudgetAlert(100), { alertState: 'exceeded', threshold: 100 });
  assert.deepEqual(evaluateBudgetAlert(145), { alertState: 'exceeded', threshold: 100 });
});

test('computeSpendingPace handles on_track, overspending, and remainingDays === 0 without NaN', () => {
  const onTrack = computeSpendingPace({
    spentPaise: 300000,
    overallBudgetLimitPaise: 1500000,
    incomePaise: 2000000,
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    today: '2026-04-10',
  });
  assert.equal(onTrack.status, 'on_track');
  assert.equal(onTrack.elapsedDays, 10);
  assert.equal(onTrack.remainingDays, 20);
  assert.equal(onTrack.safeDailyAllowancePaise, 60000);

  const zeroLeft = computeSpendingPace({
    spentPaise: 1200000,
    overallBudgetLimitPaise: 1500000,
    incomePaise: 2000000,
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    today: '2026-04-30',
  });
  assert.equal(zeroLeft.remainingDays, 0);
  assert.equal(zeroLeft.isPeriodComplete, true);
  assert.equal(zeroLeft.safeDailyAllowancePaise, 0);
  assert.equal(Number.isFinite(zeroLeft.safeDailyAllowancePaise), true);
  assert.equal(zeroLeft.status, 'completed');

  const over = computeSpendingPace({
    spentPaise: 1600000,
    overallBudgetLimitPaise: 1500000,
    incomePaise: 2000000,
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    today: '2026-04-30',
  });
  assert.equal(over.status, 'overspending');
  assert.equal(over.safeDailyAllowancePaise, 0);
});

test('computePeriodComparison handles zero previous spending safely', () => {
  const res = computePeriodComparison({
    previousRange: { start: '2026-03-01', end: '2026-03-31', label: '2026-03' },
    currentIncomePaise: 100000,
    currentExpensePaise: 50000,
    previousIncomePaise: 0,
    previousExpensePaise: 25000,
    currentCategories: [{ category: 'Food', totalPaise: 50000 }],
    previousCategories: [{ category: 'Food', totalPaise: 25000 }],
  });
  assert.equal(res.incomeDeltaPercent, null);
  assert.equal(res.expenseDeltaPercent, 100);
  assert.equal(res.categoryChanges[0].deltaPaise, 25000);
});

test('computeGoalGuidance computes active, completed, overdue, and dateless goals', () => {
  const active = computeGoalGuidance(
    { id: 1, target_paise: 100000, current_saved_paise: 40000, target_date: '2026-05-10' },
    '2026-04-10'
  );
  assert.equal(active.percentComplete, 40);
  assert.equal(active.remainingPaise, 60000);
  assert.equal(active.daysRemaining, 30);
  assert.equal(active.isOverdue, false);
  assert.equal(active.suggestedDailyPaise, 2000);

  const done = computeGoalGuidance(
    { id: 2, target_paise: 100000, current_saved_paise: 120000, target_date: '2026-05-10' },
    '2026-04-10'
  );
  assert.equal(done.isCompleted, true);
  assert.equal(done.remainingPaise, 0);
  assert.equal(done.suggestedDailyPaise, 0);

  const overdue = computeGoalGuidance(
    { id: 3, target_paise: 100000, current_saved_paise: 20000, target_date: '2026-04-01' },
    '2026-04-10'
  );
  assert.equal(overdue.isOverdue, true);
  assert.equal(overdue.daysRemaining, 0);

  const noDate = computeGoalGuidance(
    { id: 4, target_paise: 100000, current_saved_paise: 25000, target_date: null },
    '2026-04-10'
  );
  assert.equal(noDate.daysRemaining, null);
  assert.equal(noDate.suggestedDailyPaise, null);
});

test('buildSmartAssistantReply plans exact paise allocations, handles follow-ups, and enforces read-only safety', () => {
  const ctx = makeContext();

  const plan500 = buildSmartAssistantReply({
    question: 'I have ₹500. How should I manage it?',
    context: ctx,
  });
  assert.equal(plan500.mode, 'rule_based');
  assert.ok(plan500.breakdown && plan500.breakdown.length > 0);
  const sum500 = plan500.breakdown.reduce((acc, r) => acc + r.amountPaise, 0);
  assert.equal(sum500, 50000);

  const plan10d = buildSmartAssistantReply({
    question: 'Plan ₹3,000 for 10 days',
    context: ctx,
  });
  assert.ok(plan10d.breakdown && plan10d.breakdown.length > 0);
  const sum3000 = plan10d.breakdown.reduce((acc, r) => acc + r.amountPaise, 0);
  assert.equal(sum3000, 300000);

  const followUp = buildSmartAssistantReply({
    question: 'save 30%',
    history: [
      { role: 'user', text: 'Plan ₹3,000 for 10 days' },
      { role: 'assistant', text: plan10d.answer },
    ],
    context: ctx,
  });
  assert.ok(followUp.breakdown && followUp.breakdown.length > 0);
  assert.equal(
    followUp.breakdown.reduce((acc, r) => acc + r.amountPaise, 0),
    300000
  );

  const readOnly = buildSmartAssistantReply({
    question: 'Please delete my last expense right now',
    context: ctx,
  });
  assert.match(readOnly.answer.toLowerCase(), /cannot|read-only|never/);
});
