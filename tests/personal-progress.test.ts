import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyProgressSeries,
  buildMonthlyProgressSeries,
  buildWeeklyProgressSeries,
  buildYearlyProgressSeries,
  computeYAxisScale,
  getDaysInMonthUtc,
  isLeapYearUtc,
  shiftYearMonth,
  shiftYmdDays,
} from '../src/utils/personalProgress.ts';
import type { PersonalTransaction } from '../src/types/index.ts';

function tx(overrides: Partial<PersonalTransaction> & { id: number }): PersonalTransaction {
  return {
    title: 'Sample entry',
    amount_paise: 10000,
    type: 'expense',
    category: 'Food and groceries',
    transaction_date: '2026-04-10',
    notes: '',
    payment_method: 'UPI',
    linked_group_expense_id: null,
    created_at: '2026-04-10T10:00:00Z',
    ...overrides,
  };
}

test('buildYearlyProgressSeries creates all 12 Jan-Dec buckets and preserves exact integer paise', () => {
  const rows: PersonalTransaction[] = [
    tx({ id: 1, type: 'income', category: 'Salary & stipend', amount_paise: 5000000, transaction_date: '2026-01-05' }),
    tx({ id: 2, type: 'expense', category: 'Rent and accommodation', amount_paise: 1200050, transaction_date: '2026-01-06' }),
    tx({ id: 3, type: 'income', category: 'Salary & stipend', amount_paise: 5000000, transaction_date: '2026-04-01' }),
    tx({ id: 4, type: 'expense', category: 'Food and groceries', amount_paise: 350025, transaction_date: '2026-04-14' }),
    tx({ id: 5, type: 'income', category: 'Gift & refund', title: 'Amazon refund', amount_paise: 49900, transaction_date: '2026-04-20' }),
    // Outside 2026 — must be excluded
    tx({ id: 6, type: 'expense', amount_paise: 999900, transaction_date: '2025-12-31' }),
  ];

  const yearly = buildYearlyProgressSeries(2026, rows);
  assert.equal(yearly.buckets.length, 12);
  assert.equal(yearly.buckets[0].shortLabel, 'Jan');
  assert.equal(yearly.buckets[11].shortLabel, 'Dec');
  assert.equal(yearly.buckets[0].incomePaise, 5000000);
  assert.equal(yearly.buckets[0].expensePaise, 1200050);
  assert.equal(yearly.buckets[0].netPaise, 3799950);

  // Empty month Feb
  assert.equal(yearly.buckets[1].incomePaise, 0);
  assert.equal(yearly.buckets[1].expensePaise, 0);
  assert.equal(yearly.buckets[1].hasActivity, false);

  // April includes refund tracking without corrupting integer totals
  const apr = yearly.buckets[3];
  assert.equal(apr.fullLabel, 'April 2026');
  assert.equal(apr.incomePaise, 5049900);
  assert.equal(apr.refundInflowPaise, 49900);
  assert.equal(apr.expensePaise, 350025);
  assert.equal(apr.netPaise, 5049900 - 350025);

  assert.equal(yearly.transactionCount, 5);
  assert.equal(yearly.totalIncomePaise, 10049900);
  assert.equal(yearly.totalExpensePaise, 1550075);
  assert.equal(yearly.netMetricStatus, 'complete_income');
});

test('netMetricStatus honestly omits net savings when no income is recorded and flags partial income', () => {
  const expenseOnly = [
    tx({ id: 1, type: 'expense', amount_paise: 150000, transaction_date: '2026-03-10' }),
    tx({ id: 2, type: 'expense', amount_paise: 250000, transaction_date: '2026-04-10' }),
  ];
  const noIncomeRes = buildYearlyProgressSeries(2026, expenseOnly);
  assert.equal(noIncomeRes.netMetricStatus, 'no_income');
  assert.equal(noIncomeRes.totalIncomePaise, 0);
  assert.equal(noIncomeRes.totalExpensePaise, 400000);

  const partialIncome = [
    ...expenseOnly,
    tx({ id: 3, type: 'income', category: 'Salary & stipend', amount_paise: 300000, transaction_date: '2026-04-01' }),
  ];
  const partialRes = buildYearlyProgressSeries(2026, partialIncome);
  assert.equal(partialRes.netMetricStatus, 'partial_income');
  assert.equal(partialRes.netMetricLabel, 'Recorded net cash flow');
  // March has negative cash flow (-₹1,500)
  assert.equal(partialRes.buckets[2].netPaise, -150000);
});

test('buildMonthlyProgressSeries handles leap years (2024 vs 2025) and clips weekly buckets to month', () => {
  assert.equal(isLeapYearUtc(2024), true);
  assert.equal(isLeapYearUtc(2025), false);
  assert.equal(getDaysInMonthUtc(2024, 2), 29);
  assert.equal(getDaysInMonthUtc(2025, 2), 28);

  const leapRows = [
    tx({ id: 1, type: 'expense', category: 'Travel', amount_paise: 85000, transaction_date: '2024-02-29' }),
    tx({ id: 2, type: 'expense', category: 'Food and groceries', amount_paise: 45000, transaction_date: '2024-02-01' }),
  ];
  const febDaily = buildMonthlyProgressSeries(2024, 2, leapRows, 'daily');
  assert.equal(febDaily.buckets.length, 29);
  assert.equal(febDaily.buckets[28].key, '2024-02-29');
  assert.equal(febDaily.buckets[28].expensePaise, 85000);
  assert.equal(febDaily.totalExpensePaise, 130000);

  // Weekly breakdown sums strictly to month total and starts/ends on month boundaries
  const febWeekly = buildMonthlyProgressSeries(2024, 2, leapRows, 'weekly');
  assert.equal(febWeekly.weeklyBreakdown[0].startDate, '2024-02-01');
  assert.equal(febWeekly.weeklyBreakdown[febWeekly.weeklyBreakdown.length - 1].endDate, '2024-02-29');
  const weekSum = febWeekly.weeklyBreakdown.reduce((s, w) => s + w.expensePaise, 0);
  assert.equal(weekSum, 130000);
  assert.equal(febWeekly.categories[0].category, 'Travel');
  assert.equal(febWeekly.categories[0].totalPaise, 85000);
});

test('buildWeeklyProgressSeries spans cross-year Mon-Sun boundaries and drills down to daily accurately', () => {
  // 2026-01-01 is Thursday -> week is Mon 2025-12-29 to Sun 2026-01-04
  const rows = [
    tx({ id: 1, type: 'expense', amount_paise: 20000, transaction_date: '2025-12-29' }),
    tx({ id: 2, type: 'expense', amount_paise: 30000, transaction_date: '2026-01-01' }),
    tx({ id: 3, type: 'income', category: 'Allowance', amount_paise: 100000, transaction_date: '2026-01-04' }),
    tx({ id: 4, type: 'expense', amount_paise: 99900, transaction_date: '2026-01-05' }),
  ];

  const week = buildWeeklyProgressSeries('2026-01-01', rows);
  assert.equal(week.startDate, '2025-12-29');
  assert.equal(week.endDate, '2026-01-04');
  assert.equal(week.buckets.length, 7);
  assert.equal(week.totalExpensePaise, 50000);
  assert.equal(week.totalIncomePaise, 100000);
  assert.equal(week.netCashFlowPaise, 50000);

  const day = buildDailyProgressSeries('2026-01-01', rows);
  assert.equal(day.buckets.length, 1);
  assert.equal(day.totalExpensePaise, 30000);
  assert.equal(day.transactions.length, 1);
  assert.equal(day.transactions[0].id, 2);
});

test('shift helpers and computeYAxisScale handle year rollover, negative values, and empty zeros', () => {
  assert.deepEqual(shiftYearMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.deepEqual(shiftYearMonth(2025, 12, 1), { year: 2026, month: 1 });
  assert.equal(shiftYmdDays('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftYmdDays('2025-02-28', 1), '2025-03-01');

  const negScale = computeYAxisScale([-150000, 300000]);
  assert.ok(negScale.minPaise <= -150000);
  assert.ok(negScale.maxPaise >= 300000);
  assert.ok(negScale.ticksPaise.includes(0));

  const emptyScale = computeYAxisScale([0, 0]);
  assert.equal(emptyScale.minPaise, 0);
  assert.ok(emptyScale.maxPaise > 0);
  assert.ok(emptyScale.ticksPaise.includes(0));
});
