import { Router } from 'express';
import { db } from '../db.ts';
import { todayYmd } from '../date.ts';
import { computeGroupBalances, requireAuth, type AuthedRequest } from '../middleware.ts';
import { createRateLimiter } from '../security.ts';
import {
  computeGoalGuidance,
  computeSpendingPace,
  evaluateBudgetAlert,
  formatUtcYmd,
  getMondayUtc,
  resolvePersonalDateRange,
  resolvePreviousDateRange,
} from '../personalAnalytics.ts';
import {
  buildSmartAssistantReply,
  type AssistantHistoryItem,
  type AssistantPlanState,
  type AssistantUserContext,
} from '../smartAssistant.ts';

export const assistantRouter = Router();
const assistantLimiter = createRateLimiter(60_000, 40);

function buildUserContext(userId: number, userName: string): AssistantUserContext {
  const today = todayYmd();
  const monthRange = resolvePersonalDateRange({ period: 'monthly', date: today, today });
  const prevMonthRange = resolvePreviousDateRange(monthRange);
  const mon = getMondayUtc(today);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  const weekStart = formatUtcYmd(mon);
  const weekEnd = formatUtcYmd(sun);

  const monthTotals = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END), 0) AS income_paise,
        COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END), 0) AS expense_paise
      FROM personal_transactions
      WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
    `)
    .get(userId, monthRange.start, monthRange.end) as { income_paise: number; expense_paise: number };

  const prevMonthTotals = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END), 0) AS income_paise,
        COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END), 0) AS expense_paise,
        COUNT(*) AS tx_count
      FROM personal_transactions
      WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
    `)
    .get(userId, prevMonthRange.start, prevMonthRange.end) as {
    income_paise: number;
    expense_paise: number;
    tx_count: number;
  };

  const topCategories = db
    .prepare(`
      SELECT category, COALESCE(SUM(amount_paise), 0) AS totalPaise, COUNT(*) AS count
      FROM personal_transactions
      WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date <= ?
      GROUP BY category
      ORDER BY totalPaise DESC
    `)
    .all(userId, monthRange.start, monthRange.end) as Array<{
    category: string;
    totalPaise: number;
    count: number;
  }>;

  const rawBudgets = db
    .prepare('SELECT id, scope, category, period, limit_paise FROM personal_budgets WHERE user_id = ?')
    .all(userId) as Array<{
    id: number;
    scope: 'overall' | 'category';
    category: string;
    period: 'weekly' | 'monthly';
    limit_paise: number;
  }>;

  const budgets = rawBudgets.map((b) => {
    const bStart = b.period === 'weekly' ? weekStart : monthRange.start;
    const bEnd = b.period === 'weekly' ? weekEnd : monthRange.end;
    const spentRow =
      b.scope === 'overall'
        ? (db
            .prepare(`
              SELECT COALESCE(SUM(amount_paise), 0) AS spent
              FROM personal_transactions
              WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date <= ?
            `)
            .get(userId, bStart, bEnd) as { spent: number })
        : (db
            .prepare(`
              SELECT COALESCE(SUM(amount_paise), 0) AS spent
              FROM personal_transactions
              WHERE user_id = ? AND type = 'expense' AND category = ? AND transaction_date >= ? AND transaction_date <= ?
            `)
            .get(userId, b.category, bStart, bEnd) as { spent: number });

    const spentPaise = spentRow.spent;
    const percentUsed = b.limit_paise > 0 ? Number(((spentPaise / b.limit_paise) * 100).toFixed(1)) : 0;
    const { alertState } = evaluateBudgetAlert(percentUsed);
    return {
      scope: b.scope,
      category: b.category,
      period: b.period,
      limitPaise: b.limit_paise,
      spentPaise,
      remainingPaise: b.limit_paise - spentPaise,
      percentUsed,
      alertState,
    };
  });

  const overallMonthly = rawBudgets.find((b) => b.scope === 'overall' && b.period === 'monthly');
  const spendingPace = computeSpendingPace({
    spentPaise: monthTotals.expense_paise,
    overallBudgetLimitPaise: overallMonthly?.limit_paise ?? null,
    incomePaise: monthTotals.income_paise,
    rangeStart: monthRange.start,
    rangeEnd: monthRange.end,
    today,
  });

  const rawGoals = db
    .prepare('SELECT id, title, target_paise, current_saved_paise, target_date FROM personal_savings_goals WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Array<{
    id: number;
    title: string;
    target_paise: number;
    current_saved_paise: number;
    target_date: string | null;
  }>;

  const goals = rawGoals.map((g) => {
    const guide = computeGoalGuidance(g, today);
    return {
      title: g.title,
      targetPaise: g.target_paise,
      currentSavedPaise: g.current_saved_paise,
      targetDate: g.target_date,
      remainingPaise: guide.remainingPaise,
      suggestedDailyPaise: guide.suggestedDailyPaise,
      suggestedMonthlyPaise: guide.suggestedMonthlyPaise,
    };
  });

  // Read-only group balance totals for strictly the authenticated user
  const userGroups = db
    .prepare(`
      SELECT g.id
      FROM groups g
      JOIN group_members gm ON gm.group_id = g.id
      WHERE gm.user_id = ? AND g.is_archived = 0
    `)
    .all(userId) as Array<{ id: number }>;

  let groupToPayPaise = 0;
  let groupToReceivePaise = 0;
  let pendingTransfersCount = 0;
  for (const g of userGroups) {
    const { members, transfers } = computeGroupBalances(g.id);
    const me = members.find((m) => m.userId === userId);
    const myNet = me?.netPaise ?? 0;
    if (myNet > 0) groupToReceivePaise += myNet;
    if (myNet < 0) groupToPayPaise += Math.abs(myNet);
    pendingTransfersCount += transfers.filter((t) => t.fromUserId === userId || t.toUserId === userId).length;
  }

  const monthlyRemainingPaise = monthTotals.income_paise - monthTotals.expense_paise;
  const savingsPercent =
    monthTotals.income_paise > 0
      ? Number(((monthlyRemainingPaise / monthTotals.income_paise) * 100).toFixed(1))
      : null;

  return {
    userName,
    today,
    monthlyIncomePaise: monthTotals.income_paise,
    monthlyExpensePaise: monthTotals.expense_paise,
    monthlyRemainingPaise,
    savingsPercent,
    previousMonthExpensePaise: prevMonthTotals.tx_count > 0 ? prevMonthTotals.expense_paise : null,
    previousMonthIncomePaise: prevMonthTotals.tx_count > 0 ? prevMonthTotals.income_paise : null,
    previousMonthLabel: prevMonthRange.label,
    topCategories,
    budgets,
    spendingPace,
    goals,
    groupNetBalancePaise: groupToReceivePaise - groupToPayPaise,
    groupToReceivePaise,
    groupToPayPaise,
    pendingTransfersCount,
  };
}

function sanitizePlanState(raw: unknown): AssistantPlanState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const total = Math.round(Number(obj.totalAvailablePaise));
  if (!Number.isFinite(total) || total <= 0 || total > 10_000_000_000) return null;

  const fixedItems = Array.isArray(obj.fixedItems)
    ? obj.fixedItems
        .slice(0, 25)
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          key: String(f.key ?? 'other').slice(0, 32),
          label: String(f.label ?? 'Item').slice(0, 64),
          amountPaise: Math.round(Number(f.amountPaise ?? 0)),
        }))
        .filter((f) => Number.isFinite(f.amountPaise) && f.amountPaise > 0)
    : [];

  const flexibleKeys = Array.isArray(obj.flexibleKeys)
    ? obj.flexibleKeys.slice(0, 15).map((k) => String(k).slice(0, 32))
    : [];

  const lastBreakdown = Array.isArray(obj.lastBreakdown)
    ? obj.lastBreakdown
        .slice(0, 30)
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          key: typeof r.key === 'string' ? r.key.slice(0, 32) : undefined,
          label: String(r.label ?? '').slice(0, 64),
          amountPaise: Math.round(Number(r.amountPaise ?? 0)),
          percent: Number(r.percent ?? 0),
        }))
        .filter((r) => r.label && Number.isFinite(r.amountPaise) && r.amountPaise >= 0)
    : [];

  const daysNum = obj.days === null || obj.days === undefined ? null : Math.round(Number(obj.days));
  const savePctNum =
    obj.explicitSavePercent === null || obj.explicitSavePercent === undefined
      ? null
      : Number(obj.explicitSavePercent);

  return {
    totalAvailablePaise: total,
    periodLabel: typeof obj.periodLabel === 'string' ? obj.periodLabel.slice(0, 64) : null,
    days: daysNum !== null && Number.isFinite(daysNum) && daysNum >= 1 && daysNum <= 365 ? daysNum : null,
    fixedItems,
    flexibleKeys,
    explicitSavePercent:
      savePctNum !== null && Number.isFinite(savePctNum) && savePctNum >= 5 && savePctNum <= 80 ? savePctNum : null,
    lastBreakdown,
  };
}

assistantRouter.post('/', requireAuth, assistantLimiter, (req: AuthedRequest, res) => {
  const { question, history, planState } = req.body as {
    question?: string;
    history?: Array<{ role?: string; text?: string }>;
    planState?: unknown;
  };

  const clean = (question ?? '').trim();
  if (!clean || clean.length > 2000) {
    res.status(400).json({ error: 'Please enter a message (up to 2,000 characters).' });
    return;
  }

  const safeHistory: AssistantHistoryItem[] = Array.isArray(history)
    ? history
        .slice(-12)
        .filter((h) => (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
        .map((h) => ({
          role: h.role as 'user' | 'assistant',
          text: String(h.text).slice(0, 1200),
        }))
    : [];

  const context = buildUserContext(req.user!.id, req.user!.fullName);
  const reply = buildSmartAssistantReply({
    question: clean,
    history: safeHistory,
    planState: sanitizePlanState(planState),
    context,
  });
  res.json(reply);
});
