import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst, dbRun } from "./db.ts";
import { hashToken, readSessionToken } from "./security.ts";
import { csvDocument, formatCsvDate } from "../server/csv.ts";
import {
  computeGoalGuidance,
  computePeriodComparison,
  computeSpendingPace,
  daysInMonth,
  evaluateBudgetAlert,
  formatUtcYmd,
  getMondayUtc,
  isIsoYmd,
  resolvePersonalDateRange,
  resolvePreviousDateRange,
} from "../server/personalAnalytics.ts";

interface Env extends CloudflareEnv {
  SESSION_SECRET: string;
}

const EXPENSE_CATEGORIES = [
  "Food and groceries", "Transportation", "Shopping", "Education",
  "Electricity and utilities", "Rent and accommodation", "Healthcare",
  "Entertainment", "Travel", "Personal care", "Other expenses"
];

const INCOME_CATEGORIES = [
  "Salary & stipend", "Allowance", "Freelance & side income",
  "Gift & refund", "Other income"
];

const json = (data: unknown, status = 200) =>
  Response.json(data, { status });

async function getUserId(request: Request, env: Env): Promise<number | null> {
  const token = readSessionToken(request);
  if (!token) return null;
  const tokenHash = await hashToken(token, env.SESSION_SECRET);
  const session = await dbFirst<{ user_id: number }>(
    env.DB,
    "SELECT user_id FROM sessions WHERE token_hash = ? AND datetime(expires_at) > datetime('now')",
    [tokenHash]
  );
  return session?.user_id ?? null;
}

function validDate(value: string): boolean {
  return isIsoYmd(value);
}

function ymd(d: Date): string {
  return formatUtcYmd(d);
}

function monday(date: string): Date {
  return getMondayUtc(date);
}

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

function applyFilters<
  T extends { title: string; notes: string; category: string; type: string; payment_method: string },
>(
  rows: T[],
  filters: { category?: string; type?: string; paymentMethod?: string; search?: string }
): T[] {
  const cat = (filters.category ?? "").trim();
  const type = (filters.type ?? "").trim();
  const method = (filters.paymentMethod ?? "").trim();
  const q = (filters.search ?? "").trim().toLowerCase();
  return rows.filter((tx) => {
    if (cat && tx.category !== cat) return false;
    if ((type === "income" || type === "expense") && tx.type !== type) return false;
    if (method && (tx.payment_method || "") !== method) return false;
    if (
      q &&
      !tx.title.toLowerCase().includes(q) &&
      !(tx.notes || "").toLowerCase().includes(q) &&
      !tx.category.toLowerCase().includes(q) &&
      !(tx.payment_method || "").toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });
}

export async function handlePersonal(
  request: Request,
  env: Env
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (!path.startsWith("/api/personal")) return null;

  try {
    const userId = await getUserId(request, env);
    if (!userId) return json({ error: "Authentication required. Please sign in." }, 401);

    // PERSONAL SUMMARY
    if (path === "/api/personal/summary" && request.method === "GET") {
      const today = todayIstYmd();
      const range = resolvePersonalDateRange({
        period: url.searchParams.get("period") ?? undefined,
        date: url.searchParams.get("date") ?? undefined,
        startDate: url.searchParams.get("startDate") ?? undefined,
        endDate: url.searchParams.get("endDate") ?? undefined,
        today,
      });

      const categoryFilter = url.searchParams.get("category")?.trim() ?? "";
      const typeFilter = url.searchParams.get("type")?.trim() ?? "";
      const paymentMethodFilter = url.searchParams.get("paymentMethod")?.trim() ?? "";
      const searchFilter = url.searchParams.get("search")?.trim() ?? "";

      const allInRange = await dbAll<{
        id: number; title: string; amount_paise: number; type: "income" | "expense";
        category: string; transaction_date: string; notes: string;
        payment_method: string; linked_group_expense_id: number | null; created_at: string;
      }>(
        env.DB,
        `SELECT id, title, amount_paise, type, category, transaction_date,
                notes, payment_method, linked_group_expense_id, created_at
         FROM personal_transactions
         WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
         ORDER BY transaction_date DESC, id DESC`,
        [userId, range.start, range.end]
      );

      let totalIncomePaise = 0;
      let totalExpensePaise = 0;
      const categoryMap = new Map<string, { category: string; totalPaise: number; count: number }>();

      for (const tx of allInRange) {
        if (tx.type === "income") totalIncomePaise += tx.amount_paise;
        else {
          totalExpensePaise += tx.amount_paise;
          const current = categoryMap.get(tx.category) ??
            { category: tx.category, totalPaise: 0, count: 0 };
          current.totalPaise += tx.amount_paise;
          current.count++;
          categoryMap.set(tx.category, current);
        }
      }

      const categoryBreakdown = Array.from(categoryMap.values())
        .sort((a, b) => b.totalPaise - a.totalPaise);
      const remainingBalancePaise = totalIncomePaise - totalExpensePaise;
      const hasRecordedIncome = totalIncomePaise > 0;

      const weekStart = monday(range.anchorDate);
      const weekEnd = new Date(weekStart);
      weekEnd.setUTCDate(weekStart.getUTCDate() + 6);

      const weekRows = await dbAll<{ transaction_date: string; total_paise: number }>(
        env.DB,
        `SELECT transaction_date, SUM(amount_paise) AS total_paise
         FROM personal_transactions
         WHERE user_id = ? AND type = 'expense'
           AND transaction_date >= ? AND transaction_date <= ?
         GROUP BY transaction_date`,
        [userId, ymd(weekStart), ymd(weekEnd)]
      );

      const weekMap = new Map(weekRows.map(r => [r.transaction_date, r.total_paise]));
      const weeklySpending = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        .map((dayLabel, i) => {
          const d = new Date(weekStart);
          d.setUTCDate(weekStart.getUTCDate() + i);
          const date = ymd(d);
          return { dayLabel, date, totalPaise: weekMap.get(date) ?? 0 };
        });

      const [year, month] = range.anchorDate.split("-").map(Number);
      const sixStart = ymd(new Date(Date.UTC(year, month - 6, 1)));
      const sixEnd = ymd(new Date(Date.UTC(year, month, 0)));

      const monthlySpending = await dbAll(
        env.DB,
        `SELECT strftime('%Y-%m', transaction_date) AS month,
                SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END) AS income_paise,
                SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END) AS expense_paise
         FROM personal_transactions
         WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
         GROUP BY strftime('%Y-%m', transaction_date)
         ORDER BY month ASC`,
        [userId, sixStart, sixEnd]
      );

      const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
      const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth(year, month)).padStart(2, "0")}`;
      const weekStartStr = ymd(weekStart);
      const weekEndStr = ymd(weekEnd);

      const budgets = await dbAll<{
        id: number; scope: "overall" | "category"; category: string;
        period: "weekly" | "monthly"; limit_paise: number;
      }>(
        env.DB,
        "SELECT id, scope, category, period, limit_paise FROM personal_budgets WHERE user_id = ? ORDER BY scope, period",
        [userId]
      );

      const budgetStatuses = await Promise.all(budgets.map(async b => {
        const start = b.period === "weekly" ? weekStartStr : monthStart;
        const end = b.period === "weekly" ? weekEndStr : monthEnd;
        const spent = await dbFirst<{ spent: number }>(
          env.DB,
          `SELECT COALESCE(SUM(amount_paise), 0) AS spent
           FROM personal_transactions
           WHERE user_id = ? AND type = 'expense'
             AND transaction_date >= ? AND transaction_date <= ?
             ${b.scope === "category" ? "AND category = ?" : ""}`,
          b.scope === "category"
            ? [userId, start, end, b.category]
            : [userId, start, end]
        );
        const spentPaise = spent?.spent ?? 0;
        const percentUsed = b.limit_paise > 0 ? Number((spentPaise / b.limit_paise * 100).toFixed(1)) : 0;
        const { alertState, threshold } = evaluateBudgetAlert(percentUsed);
        return {
          ...b,
          spentPaise,
          remainingPaise: b.limit_paise - spentPaise,
          percentUsed,
          alertState,
          threshold,
        };
      }));

      const previousRange = resolvePreviousDateRange(range);
      const prevTotals = await dbFirst<{ income_paise: number; expense_paise: number }>(
        env.DB,
        `SELECT
           COALESCE(SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END), 0) AS income_paise,
           COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END), 0) AS expense_paise
         FROM personal_transactions
         WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?`,
        [userId, previousRange.start, previousRange.end]
      );
      const prevCategories = await dbAll<{ category: string; totalPaise: number }>(
        env.DB,
        `SELECT category, COALESCE(SUM(amount_paise), 0) AS totalPaise
         FROM personal_transactions
         WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date <= ?
         GROUP BY category`,
        [userId, previousRange.start, previousRange.end]
      );
      const comparison = computePeriodComparison({
        previousRange,
        currentIncomePaise: totalIncomePaise,
        currentExpensePaise: totalExpensePaise,
        previousIncomePaise: prevTotals?.income_paise ?? 0,
        previousExpensePaise: prevTotals?.expense_paise ?? 0,
        currentCategories: categoryBreakdown,
        previousCategories: prevCategories,
      });

      const matchingOverallBudget =
        range.period === "weekly"
          ? budgets.find((b) => b.scope === "overall" && b.period === "weekly")
          : range.period === "yearly"
          ? (() => {
              const m = budgets.find((b) => b.scope === "overall" && b.period === "monthly");
              return m ? { limit_paise: m.limit_paise * 12 } : undefined;
            })()
          : budgets.find((b) => b.scope === "overall" && b.period === "monthly");

      const spendingPace = computeSpendingPace({
        spentPaise: totalExpensePaise,
        overallBudgetLimitPaise: matchingOverallBudget?.limit_paise ?? null,
        incomePaise: totalIncomePaise,
        rangeStart: range.start,
        rangeEnd: range.end,
        today,
      });

      const trendRows =
        range.period === "yearly"
          ? await dbAll(
              env.DB,
              `SELECT strftime('%Y-%m', transaction_date) AS month,
                      SUM(CASE WHEN type = 'income' THEN amount_paise ELSE 0 END) AS income_paise,
                      SUM(CASE WHEN type = 'expense' THEN amount_paise ELSE 0 END) AS expense_paise
               FROM personal_transactions
               WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
               GROUP BY strftime('%Y-%m', transaction_date)
               ORDER BY month ASC`,
              [userId, range.start, range.end]
            )
          : monthlySpending;

      const savingsGoals = await dbAll<{
        id: number; title: string; target_paise: number; current_saved_paise: number;
        target_date: string | null; notes: string; created_at: string;
      }>(
        env.DB,
        "SELECT * FROM personal_savings_goals WHERE user_id = ? ORDER BY created_at DESC",
        [userId]
      );
      const goalGuidance = savingsGoals.map((g) => computeGoalGuidance(g, today));

      const customCategories = await dbAll<{
        id: number; name: string; type: "income" | "expense"; color: string;
      }>(
        env.DB,
        "SELECT id, name, type, color FROM personal_categories WHERE user_id = ? ORDER BY name",
        [userId]
      );

      const paymentMethods = Array.from(
        new Set(allInRange.map((tx) => (tx.payment_method || "").trim()).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b));

      const transactions = applyFilters(allInRange, {
        category: categoryFilter,
        type: typeFilter,
        paymentMethod: paymentMethodFilter,
        search: searchFilter,
      });

      return json({
        range,
        summary: {
          totalIncomePaise,
          totalExpensePaise,
          remainingBalancePaise,
          savingsPaise: hasRecordedIncome ? Math.max(0, remainingBalancePaise) : 0,
          savingsPercent: hasRecordedIncome
            ? Number((remainingBalancePaise / totalIncomePaise * 100).toFixed(1))
            : null,
          hasRecordedIncome,
          highestSpendingCategory: categoryBreakdown[0] ?? null,
          transactionCount: allInRange.length
        },
        comparison,
        spendingPace,
        categoryBreakdown,
        weeklySpending,
        monthlySpending: trendRows,
        budgetStatuses,
        savingsGoals,
        goalGuidance,
        paymentMethods,
        categories: {
          expense: Array.from(new Set([
            ...EXPENSE_CATEGORIES,
            ...customCategories.filter(c => c.type === "expense").map(c => c.name)
          ])),
          income: Array.from(new Set([
            ...INCOME_CATEGORIES,
            ...customCategories.filter(c => c.type === "income").map(c => c.name)
          ])),
          custom: customCategories
        },
        transactions
      });
    }

    // CREATE TRANSACTION
    if (path === "/api/personal/transactions" && request.method === "POST") {
      const body = await request.json() as {
        title?: string; amountPaise?: number; type?: string; category?: string;
        transactionDate?: string; notes?: string; paymentMethod?: string;
        linkedGroupExpenseId?: number | null;
      };

      const title = (body.title ?? "").trim();
      const amount = Math.round(Number(body.amountPaise ?? 0));
      const category = (body.category ?? "").trim();
      const date = (body.transactionDate ?? "").trim();

      if (title.length < 2 || title.length > 120)
        return json({ error: "Transaction title must be between 2 and 120 characters." }, 400);
      if (!Number.isFinite(amount) || amount <= 0)
        return json({ error: "Amount must be greater than ₹0." }, 400);
      if (body.type !== "income" && body.type !== "expense")
        return json({ error: "Transaction type must be income or expense." }, 400);
      if (!category) return json({ error: "Please select a category." }, 400);
      if (!validDate(date)) return json({ error: "Please provide a valid date (YYYY-MM-DD)." }, 400);

      const result = await env.DB.prepare(
        `INSERT INTO personal_transactions
         (user_id, title, amount_paise, type, category, transaction_date, notes, payment_method, linked_group_expense_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        userId, title, amount, body.type, category, date,
        (body.notes ?? "").trim(), (body.paymentMethod ?? "").trim(),
        body.linkedGroupExpenseId ?? null
      ).run();

      return json({ transactionId: Number(result.meta.last_row_id) }, 201);
    }

    // UPDATE / DELETE TRANSACTION
    const txMatch = path.match(/^\/api\/personal\/transactions\/(\d+)$/);
    if (txMatch) {
      const id = Number(txMatch[1]);
      const existing = await dbFirst(
        env.DB,
        "SELECT id FROM personal_transactions WHERE id = ? AND user_id = ?",
        [id, userId]
      );
      if (!existing) return json({ error: "Personal transaction not found." }, 404);

      if (request.method === "DELETE") {
        await dbRun(env.DB,
          "DELETE FROM personal_transactions WHERE id = ? AND user_id = ?",
          [id, userId]);
        return json({ ok: true });
      }

      if (request.method === "PUT") {
        const body = await request.json() as {
          title?: string; amountPaise?: number; type?: string; category?: string;
          transactionDate?: string; notes?: string; paymentMethod?: string;
        };
        const title = (body.title ?? "").trim();
        const amount = Math.round(Number(body.amountPaise ?? 0));
        const category = (body.category ?? "").trim();
        const date = (body.transactionDate ?? "").trim();

        if (title.length < 2 || amount <= 0 ||
            (body.type !== "income" && body.type !== "expense") ||
            !category || !validDate(date)) {
          return json({ error: "Invalid transaction fields provided." }, 400);
        }

        await dbRun(
          env.DB,
          `UPDATE personal_transactions
           SET title = ?, amount_paise = ?, type = ?, category = ?,
               transaction_date = ?, notes = ?, payment_method = ?,
               updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`,
          [title, amount, body.type, category, date,
           (body.notes ?? "").trim(), (body.paymentMethod ?? "").trim(), id, userId]
        );
        return json({ ok: true });
      }
    }

    // CREATE / DELETE CUSTOM CATEGORY
    if (path === "/api/personal/categories" && request.method === "POST") {
      const body = await request.json() as { name?: string; type?: string; color?: string };
      const name = (body.name ?? "").trim();
      if (name.length < 2 || name.length > 48)
        return json({ error: "Category name must be between 2 and 48 characters." }, 400);

      const type = body.type === "income" ? "income" : "expense";
      const color = /^#[0-9A-Fa-f]{6}$/.test(body.color ?? "") ? body.color! : "#065F46";

      try {
        const result = await env.DB.prepare(
          "INSERT INTO personal_categories (user_id, name, type, color) VALUES (?, ?, ?, ?)"
        ).bind(userId, name, type, color).run();
        return json({ id: Number(result.meta.last_row_id), name, type, color }, 201);
      } catch {
        return json({ error: "A custom category with that name already exists." }, 409);
      }
    }

    const categoryMatch = path.match(/^\/api\/personal\/categories\/(\d+)$/);
    if (categoryMatch && request.method === "DELETE") {
      const result = await dbRun(
        env.DB,
        "DELETE FROM personal_categories WHERE id = ? AND user_id = ?",
        [Number(categoryMatch[1]), userId]
      );
      if (!result.meta.changes) return json({ error: "Custom category not found." }, 404);
      return json({ ok: true });
    }

    // CREATE / DELETE BUDGET
    if (path === "/api/personal/budgets" && request.method === "POST") {
      const body = await request.json() as {
        scope?: string; category?: string; period?: string; limitPaise?: number;
      };
      const scope = body.scope === "category" ? "category" : "overall";
      const category = scope === "category" ? (body.category ?? "").trim() : "";
      const period = body.period === "weekly" ? "weekly" : "monthly";
      const limit = Math.round(Number(body.limitPaise ?? 0));

      if (scope === "category" && !category)
        return json({ error: "Select a category for a category budget." }, 400);
      if (!Number.isFinite(limit) || limit <= 0)
        return json({ error: "Budget limit must be greater than ₹0." }, 400);

      await dbRun(
        env.DB,
        `INSERT INTO personal_budgets (user_id, scope, category, period, limit_paise)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, scope, category, period)
         DO UPDATE SET limit_paise = excluded.limit_paise, updated_at = datetime('now')`,
        [userId, scope, category, period, limit]
      );
      return json({ ok: true }, 201);
    }

    const budgetMatch = path.match(/^\/api\/personal\/budgets\/(\d+)$/);
    if (budgetMatch && request.method === "DELETE") {
      const result = await dbRun(
        env.DB,
        "DELETE FROM personal_budgets WHERE id = ? AND user_id = ?",
        [Number(budgetMatch[1]), userId]
      );
      if (!result.meta.changes) return json({ error: "Budget not found." }, 404);
      return json({ ok: true });
    }

    // CREATE / UPDATE / DELETE SAVINGS GOALS
    if (path === "/api/personal/goals" && request.method === "POST") {
      const body = await request.json() as {
        title?: string; targetPaise?: number; currentSavedPaise?: number;
        targetDate?: string; notes?: string;
      };
      const title = (body.title ?? "").trim();
      const target = Math.round(Number(body.targetPaise ?? 0));
      const saved = Math.max(0, Math.round(Number(body.currentSavedPaise ?? 0)));

      if (title.length < 2) return json({ error: "Goal title must be at least 2 characters." }, 400);
      if (!Number.isFinite(target) || target <= 0)
        return json({ error: "Target amount must be greater than ₹0." }, 400);

      const result = await env.DB.prepare(
        `INSERT INTO personal_savings_goals
         (user_id, title, target_paise, current_saved_paise, target_date, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(userId, title, target, saved, body.targetDate?.trim() || null,
        (body.notes ?? "").trim()).run();

      return json({ goalId: Number(result.meta.last_row_id) }, 201);
    }

    const goalMatch = path.match(/^\/api\/personal\/goals\/(\d+)$/);
    if (goalMatch) {
      const id = Number(goalMatch[1]);
      const existing = await dbFirst<{
        title: string; target_paise: number; current_saved_paise: number;
        target_date: string | null; notes: string;
      }>(
        env.DB,
        "SELECT title, target_paise, current_saved_paise, target_date, notes FROM personal_savings_goals WHERE id = ? AND user_id = ?",
        [id, userId]
      );

      if (!existing) return json({ error: "Savings goal not found." }, 404);

      if (request.method === "DELETE") {
        await dbRun(env.DB,
          "DELETE FROM personal_savings_goals WHERE id = ? AND user_id = ?",
          [id, userId]);
        return json({ ok: true });
      }

      if (request.method === "PATCH") {
        const body = await request.json() as {
          currentSavedPaise?: number; depositPaise?: number; targetPaise?: number;
          title?: string; targetDate?: string | null; notes?: string;
        };
        let nextSaved = existing.current_saved_paise;
        if (body.depositPaise !== undefined) {
          const cleanDeposit = Math.round(Number(body.depositPaise));
          if (!Number.isFinite(cleanDeposit) || cleanDeposit <= 0)
            return json({ error: "Deposit amount must be greater than ₹0." }, 400);
          nextSaved = existing.current_saved_paise + cleanDeposit;
        } else if (body.currentSavedPaise !== undefined) {
          const cleanSaved = Math.round(Number(body.currentSavedPaise));
          if (!Number.isFinite(cleanSaved) || cleanSaved < 0)
            return json({ error: "Saved amount cannot be negative." }, 400);
          nextSaved = cleanSaved;
        }

        let nextTargetDate = existing.target_date;
        if (body.targetDate !== undefined) {
          const trimmed = (body.targetDate ?? "").trim();
          if (trimmed === "") nextTargetDate = null;
          else if (validDate(trimmed)) nextTargetDate = trimmed;
          else return json({ error: "Target date must be YYYY-MM-DD." }, 400);
        }

        await dbRun(
          env.DB,
          `UPDATE personal_savings_goals
           SET title = ?, target_paise = ?, current_saved_paise = ?, target_date = ?, notes = ?,
               updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`,
          [
            body.title !== undefined && body.title.trim().length >= 2 ? body.title.trim() : existing.title,
            body.targetPaise !== undefined && body.targetPaise > 0
              ? Math.round(body.targetPaise) : existing.target_paise,
            nextSaved,
            nextTargetDate,
            body.notes !== undefined ? body.notes.trim() : existing.notes,
            id, userId
          ]
        );
        return json({ ok: true });
      }
    }

    // CSV EXPORT (formula-safe UTF-8 BOM + DD-MM-YYYY + filter-aware)
    if (path === "/api/personal/export.csv" && request.method === "GET") {
      const order = url.searchParams.get("order") === "oldest" ? "ASC" : "DESC";
      const scope = url.searchParams.get("scope") ?? "all";
      const period = url.searchParams.get("period") ?? undefined;
      const date = url.searchParams.get("date") ?? undefined;
      const startDate = url.searchParams.get("startDate") ?? undefined;
      const endDate = url.searchParams.get("endDate") ?? undefined;
      const category = url.searchParams.get("category") ?? "";
      const type = url.searchParams.get("type") ?? "";
      const paymentMethod = url.searchParams.get("paymentMethod") ?? "";
      const search = url.searchParams.get("search") ?? "";

      const useFiltered =
        scope === "filtered" ||
        Boolean(period || startDate || endDate || category.trim() || type.trim() || paymentMethod.trim() || search.trim());

      type CsvRow = {
        id: number; transaction_date: string; type: string; category: string;
        title: string; payment_method: string; amount_paise: number; notes: string;
      };

      let rows: CsvRow[];
      if (useFiltered && (period || (startDate && endDate))) {
        const range = resolvePersonalDateRange({
          period: period || "custom",
          date,
          startDate,
          endDate,
          today: todayIstYmd(),
        });
        rows = await dbAll<CsvRow>(
          env.DB,
          `SELECT id, transaction_date, type, category, title, payment_method, amount_paise, notes
           FROM personal_transactions
           WHERE user_id = ? AND transaction_date >= ? AND transaction_date <= ?
           ORDER BY transaction_date ${order}, id ${order}`,
          [userId, range.start, range.end]
        );
      } else {
        rows = await dbAll<CsvRow>(
          env.DB,
          `SELECT id, transaction_date, type, category, title, payment_method, amount_paise, notes
           FROM personal_transactions WHERE user_id = ?
           ORDER BY transaction_date ${order}, id ${order}`,
          [userId]
        );
      }

      if (useFiltered) {
        rows = applyFilters(rows, { category, type, paymentMethod, search });
      }

      const lines = [
        ["ID", "Date", "Type", "Category", "Title", "Payment Method", "Amount (INR)", "Notes"],
        ...rows.map(r => [
          r.id, formatCsvDate(r.transaction_date), r.type, r.category, r.title,
          r.payment_method, (r.amount_paise / 100).toFixed(2), r.notes
        ])
      ];

      return new Response(csvDocument(lines), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="settleup-personal-tracker.csv"'
        }
      });
    }

    return json({ error: "Route not found." }, 404);
  } catch (error) {
    return json({
      error: "Unable to process personal finance request.",
      details: error instanceof Error ? error.message : "Unknown error"
    }, 500);
  }
}
