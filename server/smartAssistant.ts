/**
 * SettleUp Smart Money Assistant — 100% free, deterministic, rule-based planner.
 * No paid external AI APIs required. Strictly read-only (never edits records or makes payments).
 * Uses ONLY the authenticated user's own scoped financial context.
 */

import type { BudgetAlertState, SpendingPaceResult } from './personalAnalytics.ts';

export interface AssistantHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantUserContext {
  userName: string;
  today: string;
  monthlyIncomePaise: number;
  monthlyExpensePaise: number;
  monthlyRemainingPaise: number;
  savingsPercent: number | null;
  topCategories: Array<{ category: string; totalPaise: number; count: number }>;
  budgets: Array<{
    scope: 'overall' | 'category';
    category: string;
    period: 'weekly' | 'monthly';
    limitPaise: number;
    spentPaise: number;
    remainingPaise: number;
    percentUsed: number;
    alertState: BudgetAlertState;
  }>;
  spendingPace: SpendingPaceResult;
  goals: Array<{
    title: string;
    targetPaise: number;
    currentSavedPaise: number;
    targetDate: string | null;
    remainingPaise: number;
    suggestedDailyPaise: number | null;
    suggestedMonthlyPaise: number | null;
  }>;
  groupNetBalancePaise: number;
  groupToReceivePaise: number;
  groupToPayPaise: number;
  pendingTransfersCount: number;
}

export interface AssistantBreakdownRow {
  label: string;
  amountPaise: number;
  percent: number;
  perDayPaise?: number;
}

export interface SmartAssistantReply {
  answer: string;
  breakdown?: AssistantBreakdownRow[];
  tips?: string[];
  disclaimer: string;
  suggestedRoute?: string;
  mode: 'rule_based';
}

const READ_ONLY_DISCLAIMER =
  'Rule-based plan generated locally from your own SettleUp data. Suggestions only — this assistant never edits transactions or sends payments.';

function fmtINR(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise) / 100;
  return (
    sign +
    '₹' +
    abs.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function fmtBalance(netPaise: number): string {
  if (netPaise > 0) return `To receive ${fmtINR(netPaise)}`;
  if (netPaise < 0) return `To pay ${fmtINR(Math.abs(netPaise))}`;
  return 'Settled';
}

/** Largest-remainder integer paise allocation so rows always sum to totalPaise exactly. */
function allocateByWeights(
  totalPaise: number,
  items: Array<{ label: string; weight: number }>
): Array<{ label: string; amountPaise: number; percent: number }> {
  const totalWeight = items.reduce((sum, i) => sum + i.weight, 0);
  if (totalWeight <= 0 || totalPaise <= 0) return [];

  const rows = items.map((item, idx) => {
    const exact = (totalPaise * item.weight) / totalWeight;
    const floored = Math.floor(exact);
    return {
      label: item.label,
      weight: item.weight,
      idx,
      floored,
      rem: exact - floored,
    };
  });

  let leftover = totalPaise - rows.reduce((s, r) => s + r.floored, 0);
  const byRem = [...rows].sort((a, b) => (Math.abs(b.rem - a.rem) > 1e-9 ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < byRem.length && leftover > 0; i++) {
    byRem[i].floored += 1;
    leftover -= 1;
  }

  return rows.map((r) => ({
    label: r.label,
    amountPaise: r.floored,
    percent: Math.round((r.weight / totalWeight) * 100),
  }));
}

function extractRupeesPaise(text: string): number | null {
  // Match ₹500, Rs. 2,500, INR 1200, 1.5k, or "have 500" / "budget 3000" / "manage 800"
  const currencyMatch = text.match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i);
  if (currencyMatch) {
    const base = Number(currencyMatch[1].replace(/,/g, ''));
    const mult = currencyMatch[2] ? 1000 : 1;
    if (Number.isFinite(base) && base > 0) return Math.round(base * mult * 100);
  }

  const phraseMatch = text.match(
    /(?:have|got|budget(?:\s+of)?|manage|plan|split|with|stretch|spend)\s+(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i
  );
  if (phraseMatch) {
    const base = Number(phraseMatch[1].replace(/,/g, ''));
    const mult = phraseMatch[2] ? 1000 : 1;
    if (Number.isFinite(base) && base > 0 && base <= 10_000_000) return Math.round(base * mult * 100);
  }
  return null;
}

function extractDays(text: string): number | null {
  const dayMatch = text.match(/(\d+)\s*(?:day|days|d)\b/i);
  if (dayMatch) {
    const n = Number(dayMatch[1]);
    if (n >= 1 && n <= 365) return n;
  }
  const weekMatch = text.match(/(\d+)\s*(?:week|weeks|wk|wks)\b/i);
  if (weekMatch) {
    const n = Number(weekMatch[1]) * 7;
    if (n >= 1 && n <= 365) return n;
  }
  if (/\b(?:a|one|this|next)\s+week\b/i.test(text)) return 7;
  if (/\b(?:a|one|this|next)\s+month\b/i.test(text)) return 30;
  const monthMatch = text.match(/(\d+)\s*(?:month|months)\b/i);
  if (monthMatch) {
    const n = Number(monthMatch[1]) * 30;
    if (n >= 1 && n <= 365) return n;
  }
  return null;
}

function extractExplicitSavePercent(text: string): number | null {
  const m = text.match(/save\s+(\d{1,2})\s*%/i);
  if (m) {
    const pct = Number(m[1]);
    if (pct >= 5 && pct <= 70) return pct;
  }
  return null;
}

function isAdjustmentFollowUp(q: string): boolean {
  return (
    /\b(more for|less for|cut|increase|reduce|adjust|instead|shift|prioriti[sz]e|without entertainment|extra for)\b/i.test(
      q
    ) || /\bsave\s+\d+\s*(?:%|percent\b)/i.test(q)
  );
}

function buildBudgetPlanReply(
  question: string,
  amountPaise: number,
  days: number | null,
  ctx: AssistantUserContext
): SmartAssistantReply {
  const q = question.toLowerCase();

  // Detect custom categories requested by the user
  const mentionsFood = /\b(food|meal|meals|lunch|dinner|breakfast|grocer|canteen|mess|chai|snack)\b/i.test(q);
  const mentionsTravel = /\b(travel|transport|bus|metro|auto|fuel|petrol|commute|cab)\b/i.test(q);
  const mentionsCollege = /\b(college|study|book|books|print|lab|stationery|class|tuition|exam|education)\b/i.test(q);
  const mentionsSavings = /\b(save|saving|savings|goal|keep aside|invest)\b/i.test(q);
  const mentionsRent = /\b(rent|hostel|pg|bill|bills|electricity|wifi|utilities)\b/i.test(q);
  const mentionsFun = /\b(fun|movie|entertainment|outing|hangout)\b/i.test(q);

  const weights: Array<{ key: string; label: string; weight: number }> = [];

  if (mentionsFood || mentionsTravel || mentionsCollege || mentionsRent || mentionsFun) {
    if (mentionsRent) weights.push({ key: 'rent', label: 'Rent & Utilities', weight: 30 });
    if (mentionsFood) weights.push({ key: 'food', label: 'Food & Meals', weight: 40 });
    if (mentionsTravel) weights.push({ key: 'travel', label: 'Travel & Commute', weight: 20 });
    if (mentionsCollege) weights.push({ key: 'college', label: 'College & Essentials', weight: 20 });
    if (mentionsFun) weights.push({ key: 'fun', label: 'Entertainment / Outings', weight: 10 });
    if (mentionsSavings || weights.length > 0) {
      weights.push({ key: 'savings', label: 'Savings', weight: mentionsSavings ? 20 : 12 });
    }
    weights.push({ key: 'buffer', label: 'Emergency Buffer', weight: 8 });
  } else {
    // Practical default student/everyday plan
    weights.push(
      { key: 'food', label: 'Food & Essentials', weight: 42 },
      { key: 'travel', label: 'Travel & Commute', weight: 18 },
      { key: 'college', label: 'College / Personal Needs', weight: 15 },
      { key: 'savings', label: 'Savings', weight: 15 },
      { key: 'buffer', label: 'Emergency Buffer', weight: 10 }
    );
  }

  // Apply conversational adjustments cleanly
  const explicitSavePct = extractExplicitSavePercent(q);
  if (/\b(more|increase|extra|higher|prioriti[sz]e)\b.*\bfood\b/i.test(q)) {
    const w = weights.find((x) => x.key === 'food');
    if (w) w.weight += 15;
  }
  if (/\b(cut|less|reduce)\b.*\b(travel|commute)\b/i.test(q)) {
    const w = weights.find((x) => x.key === 'travel');
    if (w) w.weight = Math.max(5, w.weight - 10);
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(travel|commute)\b/i.test(q)) {
    const w = weights.find((x) => x.key === 'travel');
    if (w) w.weight += 12;
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(college|study|book)\b/i.test(q)) {
    const w = weights.find((x) => x.key === 'college');
    if (w) w.weight += 12;
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(save|saving|savings)\b/i.test(q)) {
    const w = weights.find((x) => x.key === 'savings');
    if (w) w.weight += 15;
  }
  if (/\b(cut|no|without)\b.*\b(fun|entertainment|outing|movie)\b/i.test(q)) {
    const idx = weights.findIndex((x) => x.key === 'fun');
    if (idx >= 0) weights.splice(idx, 1);
  }

  if (explicitSavePct !== null) {
    const saveItem = weights.find((x) => x.key === 'savings');
    const others = weights.filter((x) => x.key !== 'savings');
    const otherSum = others.reduce((s, x) => s + x.weight, 0) || 1;
    const targetOther = 100 - explicitSavePct;
    others.forEach((o) => {
      o.weight = (o.weight / otherSum) * targetOther;
    });
    if (saveItem) {
      saveItem.weight = explicitSavePct;
    } else {
      weights.push({ key: 'savings', label: 'Savings', weight: explicitSavePct });
    }
  }

  const allocated = allocateByWeights(amountPaise, weights);
  const breakdown: AssistantBreakdownRow[] = allocated.map((row) => ({
    label: row.label,
    amountPaise: row.amountPaise,
    percent: row.percent,
    ...(days && days > 1 ? { perDayPaise: Math.floor(row.amountPaise / days) } : {}),
  }));

  const perDayTotal = days && days > 1 ? Math.floor(amountPaise / days) : null;
  const header =
    days && days > 1
      ? `Here is an exact ${days}-day plan for ${fmtINR(amountPaise)} (${fmtINR(perDayTotal!)}/day average):`
      : `Here is a balanced plan for managing ${fmtINR(amountPaise)}:`;

  const tips: string[] = [];
  if (days && days > 1 && perDayTotal !== null) {
    const spendableRows = breakdown.filter((b) => b.label !== 'Savings' && b.label !== 'Emergency Buffer');
    const spendablePaise = spendableRows.reduce((s, r) => s + r.amountPaise, 0);
    tips.push(
      `Keep daily spending under ${fmtINR(Math.floor(spendablePaise / days))}/day so your savings and emergency buffer stay untouched.`
    );
  } else {
    tips.push('Set aside your Savings and Emergency Buffer first before making discretionary purchases.');
  }

  if (ctx.topCategories.length > 0) {
    const top = ctx.topCategories[0];
    tips.push(
      `From your own records this month, your highest category is "${top.category}" (${fmtINR(top.totalPaise)}). Watch that category closely.`
    );
  }

  if (ctx.groupToPayPaise > 0) {
    tips.push(
      `Reminder: You currently have ${fmtINR(ctx.groupToPayPaise)} to pay in shared groups — keep that separate from this personal plan.`
    );
  }

  tips.push('You can reply with adjustments like "save 25%", "more for food", or "cut travel" to rebalance this plan.');

  return {
    answer: `${header} Every rupee is allocated using exact integer-paise rounding so all parts sum to ${fmtINR(amountPaise)}.`,
    breakdown,
    tips,
    disclaimer: READ_ONLY_DISCLAIMER,
    suggestedRoute: '/personal',
    mode: 'rule_based',
  };
}

export function buildSmartAssistantReply(input: {
  question: string;
  history?: AssistantHistoryItem[];
  context: AssistantUserContext;
}): SmartAssistantReply {
  const question = input.question.trim();
  const q = question.toLowerCase();
  const ctx = input.context;

  // 1. Strict read-only safety guardrail for write/payment commands
  if (
    /\b(auto[- ]?pay|send money|transfer now|delete my|remove my|edit my transaction|log this expense for me|add an expense for me|mark settled for me)\b/i.test(
      q
    )
  ) {
    return {
      answer:
        'I am strictly read-only and cannot add, edit, or delete transactions or send payments automatically. You stay in complete control — use Personal Tracker or Add Group Expense to make changes safely.',
      tips: [
        'For individual entries, open Personal Tracker and click "Add Personal Expense" or "Add Income".',
        'For shared bills, open Add Group Expense and review the split preview before saving.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: q.includes('group') ? '/add-expense' : '/personal',
      mode: 'rule_based',
    };
  }

  // 2. Direct amount/day-count budget planning (or follow-up adjustment referencing prior message)
  let amountPaise = extractRupeesPaise(question);
  let days = extractDays(question);

  if (amountPaise === null && isAdjustmentFollowUp(q) && input.history?.length) {
    for (let i = input.history.length - 1; i >= 0; i--) {
      const h = input.history[i];
      const foundAmt = extractRupeesPaise(h.text);
      if (foundAmt !== null) {
        amountPaise = foundAmt;
        if (days === null) days = extractDays(h.text);
        break;
      }
    }
  }

  if (amountPaise !== null) {
    return buildBudgetPlanReply(question, amountPaise, days, ctx);
  }

  // 3. Spending Pace & Safe Daily Allowance
  if (
    /\b(pace|daily allowance|spend today|how much can i spend|safe to spend|overspend|on track|budget status|budget alert|remaining budget)\b/i.test(
      q
    )
  ) {
    const p = ctx.spendingPace;
    const tips: string[] = [];
    const flagged = ctx.budgets.filter((b) => b.alertState !== 'ok');
    if (flagged.length > 0) {
      flagged.forEach((b) => {
        const name = b.scope === 'overall' ? `Overall (${b.period})` : `${b.category} (${b.period})`;
        tips.push(`${name}: ${b.percentUsed}% used (${fmtINR(b.spentPaise)} of ${fmtINR(b.limitPaise)}).`);
      });
    } else if (ctx.budgets.length > 0) {
      tips.push(`All ${ctx.budgets.length} personal budgets are currently below 75% usage.`);
    } else {
      tips.push('Set an overall monthly budget in Personal Tracker to get 75%, 90%, and 100% alerts.');
    }

    if (p.referenceCapPaise === null) {
      return {
        answer: `This month you have spent ${fmtINR(p.spentPaise)} across ${p.elapsedDays} elapsed days (${fmtINR(p.currentDailyAvgPaise)}/day). ${p.message}`,
        tips,
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/analytics',
        mode: 'rule_based',
      };
    }

    const dailyText =
      p.remainingDays > 0
        ? `Safe daily allowance: ${fmtINR(p.safeDailyAllowancePaise ?? 0)}/day across ${p.remainingDays} remaining ${p.remainingDays === 1 ? 'day' : 'days'}.`
        : 'No days remain in this period (remaining days = 0).';

    return {
      answer: `${p.message} Spent ${fmtINR(p.spentPaise)} of ${fmtINR(p.referenceCapPaise)} (${p.remainingCapPaise! >= 0 ? `${fmtINR(p.remainingCapPaise!)} remaining` : `${fmtINR(Math.abs(p.remainingCapPaise!))} over`}). Current average: ${fmtINR(p.currentDailyAvgPaise)}/day. ${dailyText}`,
      tips,
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 4. Savings Goals & Saving Advice
  if (/\b(goal|goals|save money|saving rate|how to save|savings)\b/i.test(q)) {
    if (ctx.goals.length === 0) {
      const rateText =
        ctx.savingsPercent !== null
          ? `Your current monthly net savings rate is ${ctx.savingsPercent}% (${fmtINR(Math.max(0, ctx.monthlyRemainingPaise))}).`
          : 'Record your monthly income in Personal Tracker so I can calculate your exact savings rate.';
      return {
        answer: `You have no active savings goals yet. ${rateText}`,
        tips: [
          'Start with a small target (e.g., an emergency fund or semester gadget) and add a target date for daily/monthly guidance.',
          'Try asking: "I have ₹2,000 for 10 days with 20% savings" for a custom plan.',
        ],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/personal',
        mode: 'rule_based',
      };
    }

    const lines = ctx.goals.slice(0, 4).map((g) => {
      const pct = g.targetPaise > 0 ? Math.min(100, Math.round((g.currentSavedPaise / g.targetPaise) * 100)) : 0;
      const guide =
        g.remainingPaise === 0
          ? 'Completed!'
          : g.suggestedDailyPaise !== null
          ? `Need ${fmtINR(g.remainingPaise)} more (~${fmtINR(g.suggestedDailyPaise)}/day or ${fmtINR(g.suggestedMonthlyPaise ?? 0)}/month).`
          : `Need ${fmtINR(g.remainingPaise)} more (add a target date for daily guidance).`;
      return `• ${g.title}: ${pct}% (${fmtINR(g.currentSavedPaise)} / ${fmtINR(g.targetPaise)}) — ${guide}`;
    });

    return {
      answer: `Here is your savings goal progress:\n${lines.join('\n')}`,
      tips:
        ctx.savingsPercent !== null
          ? [`This month's net savings rate: ${ctx.savingsPercent}% (${fmtINR(Math.max(0, ctx.monthlyRemainingPaise))} left).`]
          : ['Add your monthly income to compare your goal pace against your cashflow.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  // 5. Personal Spending Summary / Top Category / Income vs Expense
  if (
    /\b(where am i spending|top category|highest|most|summary|overview|income|my expenses|my spending|cashflow|report)\b/i.test(
      q
    )
  ) {
    if (ctx.monthlyExpensePaise === 0 && ctx.monthlyIncomePaise === 0) {
      return {
        answer:
          'You have no personal income or expenses recorded this month yet. Add a few entries in Personal Tracker and I will summarize your top categories, savings rate, and spending pace.',
        tips: ['Ask "I have ₹500. How should I manage it?" anytime for an instant rule-based plan.'],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/personal',
        mode: 'rule_based',
      };
    }

    const breakdown: AssistantBreakdownRow[] = ctx.topCategories.slice(0, 5).map((c) => ({
      label: c.category,
      amountPaise: c.totalPaise,
      percent: ctx.monthlyExpensePaise > 0 ? Math.round((c.totalPaise / ctx.monthlyExpensePaise) * 100) : 0,
    }));

    const top = ctx.topCategories[0];
    return {
      answer: `This month's personal summary: Income ${fmtINR(ctx.monthlyIncomePaise)}, Expenses ${fmtINR(ctx.monthlyExpensePaise)}, Remaining ${fmtINR(ctx.monthlyRemainingPaise)}${ctx.savingsPercent !== null ? ` (${ctx.savingsPercent}% savings rate)` : ''}.${top ? ` Highest category: ${top.category} (${fmtINR(top.totalPaise)}).` : ''}`,
      breakdown: breakdown.length > 0 ? breakdown : undefined,
      tips: [
        ctx.spendingPace.message,
        'Open Analytics & Reports → Personal Analytics & Pace for period comparisons and printable PDF summaries.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 6. Group Balances & Who Owes Whom
  if (/\b(owe|owed|who owes|balance|formula|group debt|net balance|receivable|payable|to pay|to receive)\b/i.test(q)) {
    return {
      answer: `Your current shared group position is ${fmtBalance(ctx.groupNetBalancePaise)} (To receive: ${fmtINR(ctx.groupToReceivePaise)} · To pay: ${fmtINR(ctx.groupToPayPaise)} · ${ctx.pendingTransfersCount} simplified ${ctx.pendingTransfersCount === 1 ? 'transfer' : 'transfers'}). Net Balance = Paid Upfront − Splits Owed + Confirmed Settlements Paid − Confirmed Settlements Received.`,
      tips: [
        'Personal Tracker entries are strictly separated from group balances to prevent double-counting.',
        'Open Group Balances to see each friend’s exact share and minimum-transfer settlement path.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/balances',
      mode: 'rule_based',
    };
  }

  // 7. Feature Guidance (Groups, Invites, Item-wise Splits, UPI QR, Trip Ledger, Exports)
  if (q.includes('group') && (q.includes('create') || q.includes('make') || q.includes('new'))) {
    return {
      answer:
        'Go to My Groups from the left sidebar and click "New Group". Choose a name, category (e.g., Friends, Travel, Home), and optionally send email invitations right away.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/groups',
      mode: 'rule_based',
    };
  }
  if (q.includes('invite') || q.includes('guest') || (q.includes('qr') && !q.includes('upi') && !q.includes('pay'))) {
    return {
      answer:
        'Open any group workspace → "Members & Invites". You can invite friends via Email, Phone (WhatsApp / SMS), a secure shareable link, or a scannable QR code. Invitees can even join as read-only guests to view expenses and balances before creating an account.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/groups',
      mode: 'rule_based',
    };
  }
  if (q.includes('item') || q.includes('split') || q.includes('tea') || q.includes('coffee') || q.includes('gst') || q.includes('tax')) {
    return {
      answer:
        'Click "Add Group Expense", choose your group and payer, then pick "Item-wise" (or Equal / Exact / Percentage / Shares). For each item, check only who consumed it. Tax/GST, tip, and discounts are distributed proportionally in exact integer paise using the Largest-Remainder method.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/add-expense',
      mode: 'rule_based',
    };
  }
  if (q.includes('settle') || q.includes('upi') || q.includes('utr') || q.includes('pay')) {
    return {
      answer:
        'Open Settlements & QR and click "Pay via UPI QR" next to a suggested transfer. Pay inside Google Pay, PhonePe, or Paytm, then record your 12-digit UTR reference. Balances update only after the recipient clicks "Confirm Receipt" (two-step verification).',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/settlements',
      mode: 'rule_based',
    };
  }
  if (q.includes('trip ledger') || q.includes('quick split')) {
    return {
      answer:
        'Quick Split (Trip Ledger) lets you split an itemized trip among named participants without requiring anyone to register accounts. Rename Person A / Person B, add bills with consumer checkboxes, and record or undo settlements.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/trip-ledger',
      mode: 'rule_based',
    };
  }
  if (q.includes('csv') || q.includes('export') || q.includes('pdf') || q.includes('print')) {
    return {
      answer:
        'You can export formula-safe UTF-8 CSV files (with newest/oldest order) from Personal Tracker (all or current filter), Group Analytics, and Quick Split. For a printable PDF report, open Analytics & Reports and click "Print / PDF Summary".',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 8. Default helpful snapshot + prompt suggestions
  return {
    answer: `Hi ${ctx.userName.split(' ')[0]}! I am your free, rule-based Smart Money Assistant. This month your personal balance is ${fmtINR(ctx.monthlyRemainingPaise)} (spent ${fmtINR(ctx.monthlyExpensePaise)}), and your group position is ${fmtBalance(ctx.groupNetBalancePaise)}. Ask me to plan an amount (e.g., "I have ₹500. How should I manage it?"), check your spending pace, review savings goals, or explain any SettleUp feature.`,
    tips: [
      'Try: "I have ₹500. How should I manage it?"',
      'Try: "Plan ₹3,000 for 10 days for food, travel, college, and savings"',
      'Try: "How is my spending pace this month?"',
      'Try: "Where am I spending most?"',
    ],
    disclaimer: READ_ONLY_DISCLAIMER,
    suggestedRoute: '/help',
    mode: 'rule_based',
  };
}
