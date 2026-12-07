import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSpendingPace } from '../server/personalAnalytics.ts';
import { buildSmartAssistantReply, type AssistantUserContext } from '../server/smartAssistant.ts';

function makeContext(overrides: Partial<AssistantUserContext> = {}): AssistantUserContext {
  const incomePaise = overrides.monthlyIncomePaise ?? 2000000;
  const expensePaise = overrides.monthlyExpensePaise ?? 500000;
  const pace = computeSpendingPace({
    spentPaise: expensePaise,
    overallBudgetLimitPaise: 1500000,
    incomePaise,
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    today: '2026-04-10',
  });
  return {
    userName: 'Asfiya Khan',
    today: '2026-04-10',
    monthlyIncomePaise: incomePaise,
    monthlyExpensePaise: expensePaise,
    monthlyRemainingPaise: incomePaise - expensePaise,
    savingsPercent: incomePaise > 0 ? Number((((incomePaise - expensePaise) / incomePaise) * 100).toFixed(1)) : null,
    topCategories: [
      { category: 'Food and groceries', totalPaise: 300000, count: 8 },
      { category: 'Transportation', totalPaise: 120000, count: 5 },
    ],
    budgets: [],
    spendingPace: pace,
    goals: [],
    groupNetBalancePaise: 0,
    groupToReceivePaise: 0,
    groupToPayPaise: 0,
    pendingTransfersCount: 0,
    ...overrides,
  };
}

test('Scenario 1: long paragraph containing several expenses is parsed and sums exactly', () => {
  const ctx = makeContext();
  const reply = buildSmartAssistantReply({
    question:
      'Hi, I just got ₹12,000 for this month from my stipend. I have to pay ₹4,500 for hostel rent, around ₹2,200 for mess food, ₹900 for college metro travel, ₹399 for my mobile recharge, and ₹600 for electricity bill. I also want to keep ₹1,500 aside for emergencies and maybe buy shoes later. How should I handle everything?',
    context: ctx,
  });

  assert.equal(reply.mode, 'rule_based');
  assert.ok(reply.understood && reply.understood.length >= 2);
  assert.ok(reply.mathSummary);
  assert.equal(reply.mathSummary.startingPaise, 1200000);
  assert.equal(reply.mathSummary.allocatedPaise, 1200000);
  assert.equal(reply.mathSummary.remainingPaise, 0);
  assert.equal(reply.mathSummary.isOverBudget, false);
  assert.ok(reply.breakdown && reply.breakdown.length >= 6);
  const sum = reply.breakdown.reduce((acc, r) => acc + r.amountPaise, 0);
  assert.equal(sum, 1200000);
  // Confirm user's fixed amounts were locked in accurately
  assert.ok(reply.breakdown.some((r) => r.amountPaise === 450000 && r.source === 'user_estimate'));
  assert.ok(reply.breakdown.some((r) => r.amountPaise === 39900 && r.source === 'user_estimate'));
  assert.ok(reply.breakdown.some((r) => r.amountPaise === 60000 && r.source === 'user_estimate'));
});

test('Scenario 2: incomplete information does not invent amounts or assume a time period', () => {
  const ctx = makeContext();
  const reply = buildSmartAssistantReply({
    question: 'I need groceries, college travel, and a dress. How should I budget?',
    context: ctx,
  });

  assert.equal(reply.breakdown, undefined);
  assert.ok(reply.understood && reply.understood.some((u) => /missing/i.test(u)));
  assert.ok(reply.clarifications && reply.clarifications.length >= 2);
  assert.match(reply.answer.toLowerCase(), /how much money|not|won't guess|invent/);
});

test('Scenario 3: changing an amount in follow-up and checking affordability preserves plan context', () => {
  const ctx = makeContext();
  const turn1 = buildSmartAssistantReply({
    question: 'I have ₹3,000. Help me divide it.',
    context: ctx,
  });
  assert.ok(turn1.planState);
  assert.equal(turn1.planState.totalAvailablePaise, 300000);
  assert.equal(
    turn1.breakdown!.reduce((s, r) => s + r.amountPaise, 0),
    300000
  );

  const turn2 = buildSmartAssistantReply({
    question: 'Actually, my travelling costs ₹800.',
    planState: turn1.planState,
    context: ctx,
  });
  assert.ok(turn2.breakdown);
  assert.equal(turn2.mathSummary?.startingPaise, 300000);
  assert.equal(
    turn2.breakdown.reduce((s, r) => s + r.amountPaise, 0),
    300000
  );
  const travelRow = turn2.breakdown.find((r) => r.key === 'travel');
  assert.ok(travelRow);
  assert.equal(travelRow.amountPaise, 80000);
  assert.equal(travelRow.source, 'user_estimate');

  const turn3 = buildSmartAssistantReply({
    question: 'Can I spend ₹300 on eating outside?',
    planState: turn2.planState,
    context: ctx,
  });
  assert.ok(turn3.mathSummary);
  assert.equal(turn3.mathSummary.startingPaise, 300000);
  assert.equal(turn3.mathSummary.isOverBudget, false);
  assert.match(turn3.answer.toLowerCase(), /fits|remaining/);
});

test('Scenario 4: exact prompt example budget allocation with dress, groceries, travel, emergency', () => {
  const ctx = makeContext();
  const reply = buildSmartAssistantReply({
    question:
      'I have ₹3,000. I need groceries, college travel, some emergency money and I want to buy a dress. How should I manage it?',
    context: ctx,
  });

  assert.ok(reply.breakdown && reply.breakdown.length >= 4);
  assert.equal(
    reply.breakdown.reduce((s, r) => s + r.amountPaise, 0),
    300000
  );
  assert.ok(reply.breakdown.some((r) => /grocer|food/i.test(r.label)));
  assert.ok(reply.breakdown.some((r) => /travel/i.test(r.label)));
  assert.ok(reply.breakdown.some((r) => /emergency/i.test(r.label)));
  assert.ok(reply.breakdown.some((r) => /dress|cloth|shop/i.test(r.label)));
  // Does not silently assume period — asks clarification
  assert.ok(reply.clarifications && reply.clarifications.some((c) => /day|week|month/i.test(c)));
  assert.match(reply.answer.toLowerCase(), /suggestion|not your actual spending/);
});

test('Scenario 5: exceeding planned budget flags exact shortfall and refuses overspending recommendation', () => {
  const ctx = makeContext();
  const reply = buildSmartAssistantReply({
    question: 'I have ₹2,000. Rent is ₹1,200, groceries ₹700, travel ₹500, and phone bill ₹300.',
    context: ctx,
  });

  assert.ok(reply.mathSummary);
  assert.equal(reply.mathSummary.startingPaise, 200000);
  assert.equal(reply.mathSummary.allocatedPaise, 270000);
  assert.equal(reply.mathSummary.isOverBudget, true);
  assert.equal(reply.mathSummary.shortfallPaise, 70000);
  assert.match(reply.answer, /700\.00/);
  assert.match(reply.answer.toLowerCase(), /will not recommend spending more/);
});

test('Scenario 6: zero recorded income never claims a savings rate or hides unrecorded cash limits', () => {
  const ctx = makeContext({
    monthlyIncomePaise: 0,
    monthlyExpensePaise: 420000,
    monthlyRemainingPaise: -420000,
    savingsPercent: null,
  });

  const summaryReply = buildSmartAssistantReply({
    question: 'How am I doing this month?',
    context: ctx,
  });
  assert.match(summaryReply.answer, /4,200\.00/);
  assert.match(summaryReply.answer.toLowerCase(), /no income is recorded|none recorded/);
  assert.match(summaryReply.answer.toLowerCase(), /cannot see unrecorded cash|bank/);

  const savingsReply = buildSmartAssistantReply({
    question: 'What are my savings this month?',
    context: ctx,
  });
  assert.match(savingsReply.answer.toLowerCase(), /cannot compute an actual savings rate/);
});

test('Scenario 7: explains financial terms in simple beginner-friendly English with INR examples', () => {
  const ctx = makeContext();
  const cf = buildSmartAssistantReply({ question: 'What does net cash flow mean?', context: ctx });
  assert.match(cf.answer.toLowerCase(), /money left after your recorded income and expenses/);
  assert.match(cf.answer, /₹/);

  const diff = buildSmartAssistantReply({
    question: 'What is the difference between income and savings?',
    context: ctx,
  });
  assert.match(diff.answer.toLowerCase(), /money you receive/);
  assert.match(diff.answer.toLowerCase(), /unspent/);
});

test('Scenario 8: gently catches user calculation mistakes', () => {
  const ctx = makeContext();
  const inlineMistake = buildSmartAssistantReply({
    question: 'I have ₹3,000. Food is ₹1,500, travel is ₹1,000, and books are ₹800, so I have ₹200 left right?',
    context: ctx,
  });
  assert.match(inlineMistake.answer, /3,300\.00/);
  assert.match(inlineMistake.answer, /300\.00/);
  assert.equal(inlineMistake.mathSummary?.isOverBudget, true);

  const equationMistake = buildSmartAssistantReply({
    question: '₹500 + ₹400 + ₹300 = ₹1,000?',
    context: ctx,
  });
  assert.match(equationMistake.answer, /1,200\.00/);
  assert.match(equationMistake.answer, /200\.00/);
});

test('Scenario 9: detects contradictory amounts and asks user to confirm', () => {
  const ctx = makeContext();
  const conflictingTotals = buildSmartAssistantReply({
    question: 'I have ₹3,000 to spend this week. My groceries cost ₹800 and I have ₹5,000 available in total.',
    context: ctx,
  });
  assert.equal(conflictingTotals.breakdown, undefined);
  assert.match(conflictingTotals.answer, /3,000\.00/);
  assert.match(conflictingTotals.answer, /5,000\.00/);
  assert.ok(conflictingTotals.clarifications && conflictingTotals.clarifications.length >= 1);

  const conflictingItem = buildSmartAssistantReply({
    question: 'I have ₹4,000. My travel is ₹500 and travel is ₹900.',
    context: ctx,
  });
  assert.equal(conflictingItem.breakdown, undefined);
  assert.match(conflictingItem.answer.toLowerCase(), /conflicting/);
});

test('Scenario 10: responds warmly without jargon when user describes stress without financial terms', () => {
  const ctx = makeContext();
  const reply = buildSmartAssistantReply({
    question: 'I always finish all my pocket money too fast and feel stressed before month end',
    context: ctx,
  });
  assert.match(reply.answer.toLowerCase(), /normal|one small step|in control/);
  assert.ok(reply.clarifications && reply.clarifications.length >= 2);
  assert.equal(reply.mode, 'rule_based');
});
