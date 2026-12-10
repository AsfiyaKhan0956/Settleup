
import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst } from "./db.ts";
import { hashToken, readSessionToken } from "./security.ts";
import { writeLegacyExpenseAtomically } from "./legacyExpenseOperations.ts";

interface Env extends CloudflareEnv {
  SESSION_SECRET: string;
}

interface AuthUser {
  id: number;
  fullName: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status });

async function sha256(value:string){const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,"0")).join("");}

async function getUser(request: Request, env: Env): Promise<AuthUser | null> {
  const token = readSessionToken(request);
  if (!token) return null;

  const tokenHash = await hashToken(token, env.SESSION_SECRET);

  const session = await dbFirst<{ user_id: number }>(
    env.DB,
    `SELECT user_id FROM sessions
     WHERE token_hash = ? AND datetime(expires_at) > datetime('now')`,
    [tokenHash]
  );

  if (!session) return null;

  const user = await dbFirst<{ id: number; full_name: string }>(
    env.DB,
    "SELECT id, full_name FROM users WHERE id = ?",
    [session.user_id]
  );

  return user ? { id: user.id, fullName: user.full_name } : null;
}

async function getMembership(
  env: Env,
  groupId: number,
  userId: number
): Promise<{ role: string } | null> {
  return await dbFirst(
    env.DB,
    "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
    [groupId, userId]
  );
}

async function listExpenses(
  request: Request,
  env: Env,
  userId: number
): Promise<Response> {
  const url = new URL(request.url);
  const groupId = Number(url.searchParams.get("groupId")) || null;
  const category = (url.searchParams.get("category") ?? "").trim();
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  const sort = (url.searchParams.get("sort") ?? "newest").trim();

  const rows = await dbAll<any>(
    env.DB,
    `SELECT e.*, g.name AS group_name,
            payer.full_name AS payer_name,
            creator.full_name AS creator_name
     FROM expenses e
     JOIN groups g ON g.id = e.group_id
     JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
     JOIN users payer ON payer.id = e.paid_by_user_id
     JOIN users creator ON creator.id = e.created_by_user_id
     ORDER BY e.expense_date DESC, e.id DESC`,
    [userId]
  );

  const expenses = [];

  for (const row of rows) {
    if (groupId && row.group_id !== groupId) continue;
    if (category && category !== "All" && row.category !== category) continue;

    const matches = !search ||
      [row.title, row.description, row.group_name, row.payer_name]
        .some(value => String(value ?? "").toLowerCase().includes(search));

    if (!matches) continue;

    const splits = await dbAll<any>(
      env.DB,
      `SELECT es.user_id, u.full_name, es.owed_paise
       FROM expense_splits es
       JOIN users u ON u.id = es.user_id
       WHERE es.expense_id = ?`,
      [row.id]
    );

    const mySplit = splits.find(split => split.user_id === userId);

    expenses.push({
      ...row,
      participantCount: splits.length,
      myOwedPaise: mySplit?.owed_paise ?? 0,
      splits
    });
  }

  if (sort === "oldest") expenses.reverse();
  if (sort === "highest") expenses.sort((a, b) => b.total_paise - a.total_paise);
  if (sort === "lowest") expenses.sort((a, b) => a.total_paise - b.total_paise);

  return json({ expenses });
}

async function getExpense(
  env: Env,
  expenseId: number,
  userId: number
): Promise<Response> {
  const expense = await dbFirst<any>(
    env.DB,
    `SELECT e.*, g.name AS group_name,
            payer.full_name AS payer_name,
            creator.full_name AS creator_name
     FROM expenses e
     JOIN groups g ON g.id = e.group_id
     JOIN users payer ON payer.id = e.paid_by_user_id
     JOIN users creator ON creator.id = e.created_by_user_id
     WHERE e.id = ?`,
    [expenseId]
  );

  if (!expense) return json({ error: "Expense not found." }, 404);

  const membership = await getMembership(env, expense.group_id, userId);
  if (!membership) {
    return json({
      error: "Access denied. You do not belong to this expense group."
    }, 403);
  }

  const splits = await dbAll<any>(
    env.DB,
    `SELECT es.user_id, u.full_name, u.avatar_url,
            es.owed_paise, es.item_subtotal_paise,
            es.shared_charges_paise, es.share_meta
     FROM expense_splits es
     JOIN users u ON u.id = es.user_id
     WHERE es.expense_id = ?
     ORDER BY es.owed_paise DESC`,
    [expenseId]
  );

  const itemsRaw = await dbAll<any>(
    env.DB,
    `SELECT ei.*, ep.paid_by_user_id
     FROM expense_items ei LEFT JOIN expense_item_payers ep ON ep.item_id = ei.id
     WHERE ei.expense_id = ? ORDER BY ei.id ASC`,
    [expenseId]
  );

  const items = [];

  for (const item of itemsRaw) {
    const consumers = await dbAll<any>(
      env.DB,
      `SELECT ic.user_id, u.full_name
       FROM item_consumers ic
       JOIN users u ON u.id = ic.user_id
       WHERE ic.item_id = ?`,
      [item.id]
    );
    items.push({ ...item, consumers });
  }

  return json({
    expense,
    splits,
    items,
    canEdit: !expense.archived_at,
    canDelete: !expense.archived_at
  });
}

async function deleteExpense(
  request: Request,
  env: Env,
  expenseId: number,
  user: AuthUser
): Promise<Response> {
  const existing = await dbFirst<any>(
    env.DB,
    "SELECT group_id, created_by_user_id, title, updated_at, archived_at, version FROM expenses WHERE id = ?",
    [expenseId]
  );

  if (!existing) return json({ error: "Expense not found." }, 404);

  const membership = await getMembership(env, existing.group_id, user.id);

  if (!membership) {
    return json({
      error: "Only registered group members can archive or delete expenses."
    }, 403);
  }

  let body:any={};try{body=await request.json();}catch{}
  const key=String(body.idempotencyKey??request.headers.get("Idempotency-Key")??"").trim();
  const expected=String(body.expectedUpdatedAt??"");
  const expectedVersion=Number(body.expectedVersion??existing.version??1);
  if(key.length<8||key.length>128)return json({error:"An expense archive idempotency key is required."},400);
  if(!expected||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)return json({error:"Expense version is required. Refresh and try again.",code:"STALE_EXPENSE_VERSION"},409);
  const hash=await sha256(JSON.stringify({operation:"expense_archive",groupId:existing.group_id,expenseId,expected,expectedVersion,reason:String(body.reason??"").trim()}));
  const prior=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[existing.group_id,user.id,key]);
  if(prior)return prior.request_hash===hash&&prior.result_json?json({...JSON.parse(prior.result_json),replayed:true}):json({error:"This expense operation key conflicts with a prior request."},409);
  if(expected!==existing.updated_at)return json({error:"Expense changed since it was loaded. Refresh and try again.",code:"STALE_EXPENSE_VERSION"},409);
  const where="group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND operation_type='expense_archive' AND completed_at IS NULL";
  try{
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type)
        SELECT ?,?,?,?,'expense_archive' WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')
        AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=?)
        AND EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=?)
        AND EXISTS(SELECT 1 FROM expenses WHERE id=? AND group_id=? AND updated_at=? AND version=? AND archived_at IS NULL)
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
        .bind(existing.group_id,user.id,key,hash,existing.group_id,existing.group_id,existing.group_id,user.id,expenseId,existing.group_id,expected,expectedVersion),
      env.DB.prepare(`UPDATE expenses SET archived_at=datetime('now'),archived_by_user_id=?,archive_reason=?,updated_at=datetime('now'),version=version+1
        WHERE id=? AND group_id=? AND updated_at=? AND version=? AND archived_at IS NULL AND EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${where})`)
        .bind(user.id,String(body.reason??"").trim().slice(0,500),expenseId,existing.group_id,expected,expectedVersion,existing.group_id,user.id,key,hash),
      env.DB.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary)
        SELECT ?,?,'expense_archived','expense',?,? WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${where})`)
        .bind(existing.group_id,user.id,expenseId,`${user.fullName} archived expense "${existing.title}"`,existing.group_id,user.id,key,hash),
      env.DB.prepare(`UPDATE group_legacy_financial_operations SET result_json=?,completed_at=datetime('now') WHERE ${where}`)
        .bind(JSON.stringify({ok:true,expenseId,archived:true}),existing.group_id,user.id,key,hash),
    ]);
  }catch{
    const outcome=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[existing.group_id,user.id,key]);
    if(outcome?.request_hash===hash&&outcome.result_json)return json({...JSON.parse(outcome.result_json),replayed:true});
    return json({error:"Expense was not archived. Retry with the same idempotency key.",code:"EXPENSE_WRITE_RETRY"},409);
  }
  const outcome=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[existing.group_id,user.id,key]);
  return outcome?.request_hash===hash&&outcome.result_json?json(JSON.parse(outcome.result_json)):json({error:"Expense changed or finance writes are paused.",code:"FINANCE_WRITE_RETRY"},409);
}

export async function handleExpenses(
  request: Request,
  env: Env
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path !== "/api/expenses" && !path.startsWith("/api/expenses/")) {
    return null;
  }

  const user = await getUser(request, env);

  if (!user) {
    return json({
      error: "Authentication required. Please sign in."
    }, 401);
  }

  try {
    if (path === "/api/expenses" && request.method === "GET") {
      return await listExpenses(request, env, user.id);
    }

    if (path === "/api/expenses" && request.method === "POST") {
      return await writeLegacyExpenseAtomically(request,env,user);
    }

    const match = path.match(/^\/api\/expenses\/(\d+)$/);
    if (!match) return json({ error: "Expense not found." }, 404);

    const expenseId = Number(match[1]);

    if (request.method === "GET") {
      return await getExpense(env, expenseId, user.id);
    }

    if (request.method === "PUT") {
      return await writeLegacyExpenseAtomically(request,env,user,expenseId);
    }

    if (request.method === "DELETE") {
      return await deleteExpense(request,env, expenseId, user);
    }

    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    return json({
      error: "An error occurred while processing the expense.",
      details: error instanceof Error ? error.message : "Unknown error"
    }, 500);
  }
}
