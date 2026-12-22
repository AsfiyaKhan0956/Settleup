import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst } from "./db.ts";
import { hashToken, readSessionToken } from "./security.ts";
import {
  computeGoalGuidance,
  computeSpendingPace,
  evaluateBudgetAlert,
  formatUtcYmd,
  getMondayUtc,
  resolvePersonalDateRange,
  resolvePreviousDateRange,
} from "../server/personalAnalytics.ts";
import {
  buildSmartAssistantReply,
  type AssistantHistoryItem,
  type AssistantUserContext,
} from "../server/smartAssistant.ts";

interface Env extends CloudflareEnv {
  SESSION_SECRET: string;
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

function todayIstYmd(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    if (map.year && map.month && map.day) return `${map.year}-${map.month}-${map.day}`;
  } catch {
    // fallback below
  }
  return new Date().toISOString().slice(0, 10);
}

async function getAuthedUser(
  request: Request,
  env: Env
): Promise<{ id: number; full_name: string } | null> {
  const token = readSessionToken(request);
  if (!token) return null;
  const tokenHash = await hashToken(token, env.SESSION_SECRET);
  return dbFirst<{ id: number; full_name: string }>(
    env.DB,
    `SELECT u.id, u.full_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')`,
    [tokenHash]
  );
}

async function buildCloudflareUserContext(
  env: Env,
  userId: number,
  userName: string
): Promise<AssistantUserContext> {
  const today = todayIstYmd();
  const monthRange = resolvePersonalDateRange({ period: "monthly", date: today, today });
  const prevMonthRange = resolvePreviousDateRange(monthRange);
  const mon = getMondayUtc(today);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  const weekStart = formatUtcYmd(mon);
  const weekEnd = formatUtcYmd(sun);

  const monthTotals = (await dbFirst<{ income_paise: number; expense_paise: number }>(
    env.DB,
    `SELECT
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END), 0) AS income_paise,
       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END), 0) AS expense_paise
     FROM personal_transactions
     WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?`,
    [userId, monthRange.start, monthRange.end]
  )) ?? { income_paise: 0, expense_paise: 0 };

  const prevMonthTotals = (await dbFirst<{ income_paise: number; expense_paise: number; tx_count: number }>(
    env.DB,
    `SELECT
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END), 0) AS income_paise,
       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END), 0) AS expense_paise,
       COUNT(*) AS tx_count
     FROM personal_transactions
     WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?`,
    [userId, prevMonthRange.start, prevMonthRange.end]
  )) ?? { income_paise: 0, expense_paise: 0, tx_count: 0 };

  const topCategories = await dbAll<{ category: string; totalPaise: number; count: number }>(
    env.DB,
    `SELECT category, COALESCE(SUM(amount_paise), 0) AS totalPaise, COUNT(*) AS count
     FROM personal_transactions
     WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date <= ?
     GROUP BY category
     ORDER BY totalPaise DESC`,
    [userId, monthRange.start, monthRange.end]
  );

  const rawBudgets = await dbAll<{
    id: number;
    scope: "overall" | "category";
    category: string;
    period: "weekly" | "monthly";
    limit_paise: number;
  }>(
    env.DB,
    "SELECT id, scope, category, period, limit_paise FROM personal_budgets WHERE user_id = ?",
    [userId]
  );

  const budgets = await Promise.all(
    rawBudgets.map(async (b) => {
      const bStart = b.period === "weekly" ? weekStart : monthRange.start;
      const bEnd = b.period === "weekly" ? weekEnd : monthRange.end;
      const spentRow = await dbFirst<{ spent: number }>(
        env.DB,
        `SELECT COALESCE(SUM(amount_paise), 0) AS spent
         FROM personal_transactions
         WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date <= ?
         ${b.scope === "category" ? "AND category = ?" : ""}`,
        b.scope === "category" ? [userId, bStart, bEnd, b.category] : [userId, bStart, bEnd]
      );
      const spentPaise = spentRow?.spent ?? 0;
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
    })
  );

  const overallMonthly = rawBudgets.find((b) => b.scope === "overall" && b.period === "monthly");
  const spendingPace = computeSpendingPace({
    spentPaise: monthTotals.expense_paise,
    overallBudgetLimitPaise: overallMonthly?.limit_paise ?? null,
    incomePaise: monthTotals.income_paise,
    rangeStart: monthRange.start,
    rangeEnd: monthRange.end,
    today,
  });

  const rawGoals = await dbAll<{
    id: number;
    title: string;
    target_paise: number;
    current_saved_paise: number;
    target_date: string | null;
  }>(
    env.DB,
    "SELECT id, title, target_paise, current_saved_paise, target_date FROM personal_savings_goals WHERE user_id = ? ORDER BY created_at DESC",
    [userId]
  );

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

  // Read-only net balance across user's active groups
  const groupNetRows = await dbAll<{
    group_id: number;
    paid_paise: number;
    owed_paise: number;
    settled_paid: number;
    settled_received: number;
  }>(
    env.DB,
    `SELECT
       g.id AS group_id,
       COALESCE((SELECT SUM(e.total_paise) FROM expenses e WHERE e.group_id = g.id AND e.paid_by_user_id = ? AND e.archived_at IS NULL), 0) AS paid_paise,
       COALESCE((SELECT SUM(es.owed_paise) FROM expense_splits es JOIN expenses e ON e.id = es.expense_id WHERE e.group_id = g.id AND es.user_id = ? AND e.archived_at IS NULL), 0) AS owed_paise,
       COALESCE((SELECT SUM(s.amount_paise) FROM settlements s WHERE s.group_id = g.id AND s.payer_user_id = ? AND s.status = 'confirmed'), 0) AS settled_paid,
       COALESCE((SELECT SUM(s.amount_paise) FROM settlements s WHERE s.group_id = g.id AND s.receiver_user_id = ? AND s.status = 'confirmed'), 0) AS settled_received
     FROM groups g
     JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = ? AND g.is_archived = 0`,
    [userId, userId, userId, userId, userId]
  );

  let groupToPayPaise = 0;
  let groupToReceivePaise = 0;
  let pendingTransfersCount = 0;
  for (const row of groupNetRows) {
    const myNet = row.paid_paise - row.owed_paise + row.settled_paid - row.settled_received;
    if (myNet > 0) {
      groupToReceivePaise += myNet;
      pendingTransfersCount += 1;
    } else if (myNet < 0) {
      groupToPayPaise += Math.abs(myNet);
      pendingTransfersCount += 1;
    }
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

export async function handleAssistant(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, "") !== "/api/assistant" || request.method !== "POST") {
    return null;
  }

  const user = await getAuthedUser(request, env);
  if (!user) return json({ error: "Authentication required. Please sign in." }, 401);

  try {
    const body = (await request.json()) as {
      question?: string;
      history?: Array<{ role?: string; text?: string }>;
      planState?: Record<string, unknown> | null;
    };
    const question = (body.question ?? "").trim();
    if (!question || question.length > 2000) {
      return json({ error: "Please enter a message (up to 2,000 characters)." }, 400);
    }

    const safeHistory: AssistantHistoryItem[] = Array.isArray(body.history)
      ? body.history
          .slice(-12)
          .filter((h) => (h.role === "user" || h.role === "assistant") && typeof h.text === "string")
          .map((h) => ({
            role: h.role as "user" | "assistant",
            text: String(h.text).slice(0, 1200),
          }))
      : [];

    const rawPlan = body.planState;
    const total = rawPlan && typeof rawPlan === "object" ? Math.round(Number(rawPlan.totalAvailablePaise)) : NaN;
    const safePlan =
      rawPlan && typeof rawPlan === "object" && Number.isFinite(total) && total > 0 && total <= 10_000_000_000
        ? {
            totalAvailablePaise: total,
            periodLabel: typeof rawPlan.periodLabel === "string" ? rawPlan.periodLabel.slice(0, 64) : null,
            days:
              typeof rawPlan.days === "number" && Number.isFinite(rawPlan.days) && rawPlan.days >= 1 && rawPlan.days <= 365
                ? Math.round(rawPlan.days)
                : null,
            fixedItems: Array.isArray(rawPlan.fixedItems)
              ? rawPlan.fixedItems
                  .slice(0, 25)
                  .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
                  .map((f) => ({
                    key: String(f.key ?? "other").slice(0, 32),
                    label: String(f.label ?? "Item").slice(0, 64),
                    amountPaise: Math.round(Number(f.amountPaise ?? 0)),
                  }))
                  .filter((f) => Number.isFinite(f.amountPaise) && f.amountPaise > 0)
              : [],
            flexibleKeys: Array.isArray(rawPlan.flexibleKeys)
              ? rawPlan.flexibleKeys.slice(0, 15).map((k) => String(k).slice(0, 32))
              : [],
            explicitSavePercent:
              typeof rawPlan.explicitSavePercent === "number" &&
              rawPlan.explicitSavePercent >= 5 &&
              rawPlan.explicitSavePercent <= 80
                ? rawPlan.explicitSavePercent
                : null,
            lastBreakdown: Array.isArray(rawPlan.lastBreakdown)
              ? rawPlan.lastBreakdown
                  .slice(0, 30)
                  .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
                  .map((r) => ({
                    key: typeof r.key === "string" ? r.key.slice(0, 32) : undefined,
                    label: String(r.label ?? "").slice(0, 64),
                    amountPaise: Math.round(Number(r.amountPaise ?? 0)),
                    percent: Number(r.percent ?? 0),
                  }))
                  .filter((r) => r.label && Number.isFinite(r.amountPaise) && r.amountPaise >= 0)
              : [],
          }
        : null;

    const context = await buildCloudflareUserContext(env, user.id, user.full_name);
    const reply = buildSmartAssistantReply({ question, history: safeHistory, planState: safePlan, context });
    return json(reply);
  } catch {
    return json({ error: "Unable to process assistant request right now." }, 500);
  }
}
