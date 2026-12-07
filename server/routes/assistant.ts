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
} from '../personalAnalytics.ts';
import {
  buildSmartAssistantReply,
  type AssistantHistoryItem,
  type AssistantUserContext,
} from '../smartAssistant.ts';

export const assistantRouter = Router();
const assistantLimiter = createRateLimiter(60_000, 40);

function buildUserContext(userId: number, userName: string): AssistantUserContext {
  const today = todayYmd();
  const monthRange = resolvePersonalDateRange({ period: 'monthly', date: today, today });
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

assistantRouter.post('/', requireAuth, assistantLimiter, (req: AuthedRequest, res) => {
  const { question, history } = req.body as {
    question?: string;
    history?: Array<{ role?: string; text?: string }>;
  };

  const clean = (question ?? '').trim();
  if (!clean || clean.length > 500) {
    res.status(400).json({ error: 'Please enter a question (up to 500 characters).' });
    return;
  }

  const safeHistory: AssistantHistoryItem[] = Array.isArray(history)
    ? history
        .slice(-8)
        .filter((h) => (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
        .map((h) => ({
          role: h.role as 'user' | 'assistant',
          text: String(h.text).slice(0, 600),
        }))
    : [];

  const context = buildUserContext(req.user!.id, req.user!.fullName);
  const reply = buildSmartAssistantReply({ question: clean, history: safeHistory, context });
  res.json(reply);
});
