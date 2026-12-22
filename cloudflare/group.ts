
import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst, dbRun, dbBatch } from "./db.ts";
import { hashToken, readSessionToken, generateOpaqueToken } from "./security.ts";
import { allocateItemPayerCredits } from "../server/math.ts";
import { readCanonicalGroupFinance } from "./groupFinanceRead.ts";

interface Env extends CloudflareEnv {
  SESSION_SECRET: string;
  CANONICAL_APP_URL?: string;
  APPS_SCRIPT_URL?: string;
  EMAIL_INTEGRATION_SECRET?: string;
}

interface User {
  id: number;
  fullName: string;
  email: string;
  phone: string | null;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status });

const noStoreJson = (data: unknown, status = 200, extraHeaders: Record<string, string> = {}) => {
  const response = Response.json(data, { status });
  response.headers.set("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(extraHeaders)) response.headers.set(name, value);
  return response;
};

async function getUser(request: Request, env: Env): Promise<User | null> {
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

  const user = await dbFirst<any>(
    env.DB,
    "SELECT id, full_name, email, phone FROM users WHERE id = ?",
    [session.user_id]
  );

  return user ? {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    phone: user.phone
  } : null;
}

async function membership(env: Env, groupId: number, userId: number) {
  return dbFirst<{ role: string }>(
    env.DB,
    "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
    [groupId, userId]
  );
}

async function logActivity(
  env: Env,
  groupId: number,
  userId: number,
  action: string,
  entityType: string,
  entityId: number,
  summary: string
) {
  await dbRun(
    env.DB,
    `INSERT INTO activity_logs
     (group_id, user_id, action, entity_type, entity_id, summary)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [groupId, userId, action, entityType, entityId, summary]
  );
}

async function getGroupBalances(env: Env, groupId: number) {
  const registeredMembers = await dbAll<any>(
    env.DB,
    `SELECT u.id AS user_id, u.full_name, u.avatar_url,
            gm.role, gm.joined_at
     FROM group_members gm
     JOIN users u ON u.id = gm.user_id
     WHERE gm.group_id = ?
     ORDER BY gm.joined_at, u.id`,
    [groupId]
  );
  const guestMembers = await dbAll<any>(env.DB,
    `SELECT id, display_name, joined_at FROM guest_members
     WHERE group_id = ? AND linked_user_id IS NULL ORDER BY joined_at, id`, [groupId]);
  const members = [
    ...registeredMembers,
    ...guestMembers.map((guest: any) => ({
      user_id: null, guest_member_id: Number(guest.id), full_name: guest.display_name, avatar_url: null,
      role: "guest", joined_at: guest.joined_at, is_guest: true
    }))
  ];

  const paidMap = new Map<number, number>();
  const groupExpenses = await dbAll<any>(env.DB,
    'SELECT id, paid_by_user_id, total_paise FROM expenses WHERE group_id = ? AND archived_at IS NULL', [groupId]);
  for (const expense of groupExpenses) {
    const itemPayments = await dbAll<any>(env.DB,
      `SELECT ep.paid_by_user_id, SUM(ei.total_paise) AS total
       FROM expense_item_payers ep JOIN expense_items ei ON ei.id = ep.item_id
       WHERE ei.expense_id = ? GROUP BY ep.paid_by_user_id`, [expense.id]);
    const credits = allocateItemPayerCredits(expense.total_paise, expense.paid_by_user_id,
      itemPayments.map((payment: any) => ({ payerId: payment.paid_by_user_id, totalPaise: Number(payment.total) })));
    for (const [payerId, amount] of credits) paidMap.set(payerId, (paidMap.get(payerId) ?? 0) + amount);
  }

  const owed = await dbAll<any>(
    env.DB,
    `SELECT es.user_id, SUM(es.owed_paise) AS total
     FROM expense_splits es
     JOIN expenses e ON e.id = es.expense_id
     WHERE e.group_id = ? AND e.archived_at IS NULL
     GROUP BY es.user_id`,
    [groupId]
  );

  const settlements = await dbAll<any>(
    env.DB,
    `SELECT payer_user_id, receiver_user_id, amount_paise
     FROM settlements
     WHERE group_id = ? AND status = 'confirmed'`,
    [groupId]
  );

  const owedMap = new Map(owed.map(r => [r.user_id, r.total ?? 0]));

  const membersWithBalances = members.map(member => {
    const paidPaise = paidMap.get(member.user_id) ?? 0;
    const owedPaise = owedMap.get(member.user_id) ?? 0;

    const settlementsPaid = settlements
      .filter(s => s.payer_user_id === member.user_id)
      .reduce((sum, s) => sum + s.amount_paise, 0);

    const settlementsReceived = settlements
      .filter(s => s.receiver_user_id === member.user_id)
      .reduce((sum, s) => sum + s.amount_paise, 0);

    return {
      userId: member.user_id,
      fullName: member.full_name,
      avatarUrl: member.avatar_url,
      role: member.role,
      isGuest: Boolean(member.is_guest),
      joinedAt: member.joined_at,
      paidPaise,
      owedPaise,
      netPaise: paidPaise - owedPaise + settlementsPaid - settlementsReceived
    };
  });

  const expenses = await dbFirst<{ total: number | null }>(
    env.DB,
    "SELECT SUM(total_paise) AS total FROM expenses WHERE group_id = ? AND archived_at IS NULL",
    [groupId]
  );

  const settled = await dbFirst<{ total: number | null }>(
    env.DB,
    `SELECT SUM(amount_paise) AS total FROM settlements
     WHERE group_id = ? AND status = 'confirmed'`,
    [groupId]
  );

  const debtors = membersWithBalances
    .filter(m => m.netPaise < 0)
    .map(m => ({ id: m.userId, name: m.fullName, amount: -m.netPaise }));

  const creditors = membersWithBalances
    .filter(m => m.netPaise > 0)
    .map(m => ({ id: m.userId, name: m.fullName, amount: m.netPaise }));

  const transfers = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].amount, creditors[j].amount);

    if (amount > 0) {
      transfers.push({
        fromUserId: debtors[i].id,
        fromName: debtors[i].name,
        toUserId: creditors[j].id,
        toName: creditors[j].name,
        amountPaise: amount
      });
    }

    debtors[i].amount -= amount;
    creditors[j].amount -= amount;

    if (debtors[i].amount === 0) i++;
    if (creditors[j].amount === 0) j++;
  }

  return {
    members: membersWithBalances,
    transfers,
    totalExpenditurePaise: Number(expenses?.total ?? 0) + Number((await dbFirst<{ total: number }>(
      env.DB,
      `SELECT COALESCE(SUM(total_paise), 0) AS total
       FROM group_financial_expenses
       WHERE group_id = ? AND archived_at IS NULL AND source_legacy_expense_id IS NULL`,
      [groupId]
    ))?.total ?? 0),
    confirmedSettledPaise: settled?.total ?? 0
  };
}

async function listGroups(request: Request, env: Env, user: User) {
  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  const category = (url.searchParams.get("category") ?? "").trim();
  const includeArchived = url.searchParams.get("archived") === "true";

  const groups = await dbAll<any>(
    env.DB,
    `SELECT g.*, gm.role AS my_role
     FROM groups g
     JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = ?
     ORDER BY g.updated_at DESC, g.id DESC`,
    [user.id]
  );

  const result = [];

  for (const group of groups) {
    if (!includeArchived && group.is_archived === 1) continue;
    if (category && category !== "All" && group.category !== category) continue;

    if (search &&
      !group.name.toLowerCase().includes(search) &&
      !(group.description ?? "").toLowerCase().includes(search)) continue;

    const balances = await getGroupBalances(env, group.id);
    const me = balances.members.find(m => m.userId === user.id);

    const count = await dbFirst<{ cnt: number }>(
      env.DB,
      "SELECT COUNT(*) AS cnt FROM expenses WHERE group_id = ? AND archived_at IS NULL",
      [group.id]
    );

    result.push({
      id: group.id,
      name: group.name,
      description: group.description,
      category: group.category,
      coverColor: group.cover_color,
      isArchived: group.is_archived === 1,
      myRole: group.my_role,
      createdAt: group.created_at,
      memberCount: balances.members.length,
      expenseCount: count?.cnt ?? 0,
      totalExpenditurePaise: balances.totalExpenditurePaise,
      myNetBalancePaise: me?.netPaise ?? 0,
      members: balances.members.map(m => ({
        userId: m.userId,
        fullName: m.fullName,
        avatarUrl: m.avatarUrl,
        netPaise: m.netPaise,
        isGuest: Boolean(m.isGuest)
      }))
    });
  }

  return json({ groups: result });
}

async function createGroup(request: Request, env: Env, user: User) {
  const body = await request.json() as any;
  if (body && Object.prototype.hasOwnProperty.call(body, "memberEmails")) {
    return json({ error: "Create the group first, then invite members with a QR code or WhatsApp." }, 400);
  }
  const name = (body.name ?? "").trim();

  if (name.length < 2 || name.length > 80) {
    return json({
      error: "Group name must be between 2 and 80 characters."
    }, 400);
  }

  const categories = [
    "Friends", "Travel", "Home & Roommates",
    "Family", "Work & Events", "Other"
  ];

  const category = categories.includes(body.category)
    ? body.category
    : "Friends";

  const coverColor = /^#[0-9A-Fa-f]{6}$/.test(body.coverColor ?? "")
    ? body.coverColor
    : "#065F46";

  const result = await env.DB.prepare(
    `INSERT INTO groups
     (name, description, category, cover_color, created_by)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(
    name,
    (body.description ?? "").trim(),
    category,
    coverColor,
    user.id
  ).run();

  const groupId = Number(result.meta.last_row_id);

  const statements = [
    env.DB.prepare(
      `INSERT INTO group_members (group_id, user_id, role)
       VALUES (?, ?, 'admin')`
    ).bind(groupId, user.id),

    env.DB.prepare(`INSERT INTO group_finance_backfill_state(group_id,status,completed_at)
      VALUES (?,'ready',datetime('now'))`).bind(groupId),

    env.DB.prepare(`INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready)
      VALUES (?,'canonical','canonical',1)`).bind(groupId),

    env.DB.prepare(
      `INSERT INTO activity_logs
       (group_id, user_id, action, entity_type, entity_id, summary)
       VALUES (?, ?, 'group_created', 'group', ?, ?)`
    ).bind(
      groupId,
      user.id,
      groupId,
      `${user.fullName} created group "${name}"`
    )
  ];

  await env.DB.batch(statements);

  return json({ groupId }, 201);
}

async function getGroup(request: Request, env: Env, groupId: number, user: User) {
  const member = await membership(env, groupId, user.id);

  if (!member) {
    return json({
      error: "Access denied. You are not a member of this group."
    }, 403);
  }

  const group = await dbFirst<any>(
    env.DB,
    "SELECT * FROM groups WHERE id = ?",
    [groupId]
  );

  if (!group) return json({ error: "Group not found." }, 404);

  const balances = await getGroupBalances(env, groupId);

  const expenses = await dbAll<any>(
    env.DB,
    `SELECT e.*, payer.full_name AS payer_name,
            creator.full_name AS creator_name
     FROM expenses e
     JOIN users payer ON payer.id = e.paid_by_user_id
     JOIN users creator ON creator.id = e.created_by_user_id
     WHERE e.group_id = ?
     ORDER BY e.expense_date DESC, e.id DESC`,
    [groupId]
  );

  const activities = await dbAll<any>(
    env.DB,
    `SELECT a.*, u.full_name AS actor_name
     FROM activity_logs a
     JOIN users u ON u.id = a.user_id
     WHERE a.group_id = ?
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT 30`,
    [groupId]
  );

  const invitationEvents = await dbAll<any>(env.DB,
    `SELECT ie.id, ie.invitation_id, ie.event_type, ie.created_at,
            ie.actor_user_id, ie.guest_member_id,
            COALESCE(u.full_name, gm.display_name) AS actor_name
     FROM invitation_events ie
     LEFT JOIN users u ON u.id = ie.actor_user_id
     LEFT JOIN guest_members gm ON gm.id = ie.guest_member_id
     WHERE ie.group_id = ? ORDER BY ie.created_at DESC, ie.id DESC LIMIT 100`, [groupId]);

  const settlements = await dbAll<any>(
    env.DB,
    `SELECT s.*, p.full_name AS payer_name,
            r.full_name AS receiver_name
     FROM settlements s
     JOIN users p ON p.id = s.payer_user_id
     JOIN users r ON r.id = s.receiver_user_id
     WHERE s.group_id = ?
     ORDER BY s.created_at DESC, s.id DESC`,
    [groupId]
  );

  const categoryTotals = await dbAll<any>(
    env.DB,
    `SELECT category, SUM(total_paise) AS total_paise
     FROM expenses WHERE group_id = ? AND archived_at IS NULL
     GROUP BY category ORDER BY total_paise DESC`,
    [groupId]
  );
  const activeInvitation = await dbFirst<any>(env.DB,
    `SELECT token FROM invitations WHERE group_id = ? AND status = 'pending'
     AND invitee_email IS NULL AND invitee_phone IS NULL
     AND datetime(expires_at) > datetime('now') AND use_count < max_uses
     ORDER BY created_at DESC LIMIT 1`, [groupId]);

  return json({
    group: {
      id: group.id,
      name: group.name,
      description: group.description,
      category: group.category,
      coverColor: group.cover_color,
      isArchived: group.is_archived === 1,
      myRole: member.role,
      createdAt: group.created_at,
      totalExpenditurePaise: balances.totalExpenditurePaise,
      confirmedSettledPaise: balances.confirmedSettledPaise
    },
    members: balances.members,
    transfers: balances.transfers,
    expenses,
    invitations: await listInvitations(request, env, groupId),
    invitationEvents,
    inviteQrDataUrl: null,
    activeInviteUrl: configuredInviteUrl(env, activeInvitation?.token),
    smtpConfigured: false,
    smsConfigured: false,
    activities,
    settlements,
    analytics: {
      expenseCount: expenses.length,
      categoryTotals
    }
  });
}

async function updateGroup(
  request: Request,
  env: Env,
  groupId: number,
  user: User
) {
  const member = await membership(env, groupId, user.id);

  if (!member || member.role !== "admin") {
    return json({
      error: "Only group admins can update group settings."
    }, 403);
  }

  const body = await request.json() as any;
  const existing = await dbFirst<any>(
    env.DB,
    "SELECT * FROM groups WHERE id = ?",
    [groupId]
  );

  if (!existing) return json({ error: "Group not found." }, 404);

  const name = body.name !== undefined
    ? body.name.trim()
    : existing.name;

  if (name.length < 2 || name.length > 80) {
    return json({
      error: "Group name must be between 2 and 80 characters."
    }, 400);
  }

  const color = body.coverColor !== undefined &&
    /^#[0-9A-Fa-f]{6}$/.test(body.coverColor)
    ? body.coverColor
    : existing.cover_color;

  await dbRun(
    env.DB,
    `UPDATE groups
     SET name = ?, description = ?, category = ?,
         cover_color = ?, is_archived = ?,
         updated_at = datetime('now')
     WHERE id = ?`,
    [
      name,
      body.description !== undefined ? body.description.trim() : existing.description,
      body.category ?? existing.category,
      color,
      body.isArchived !== undefined
        ? (body.isArchived ? 1 : 0)
        : existing.is_archived,
      groupId
    ]
  );

  await logActivity(
    env, groupId, user.id,
    "group_updated", "group", groupId,
    `${user.fullName} updated group settings`
  );

  return json({ ok: true });
}

async function deleteGroup(env: Env, groupId: number, user: User) {
  const member = await membership(env, groupId, user.id);
  if (!member || member.role !== "admin") {
    return json({ error: "Only group admins can delete this group." }, 403);
  }

  const group = await dbFirst<{ id: number }>(env.DB, "SELECT id FROM groups WHERE id = ?", [groupId]);
  if (!group) return json({ error: "Group not found." }, 404);

  // Delete only rows owned by this group. Clear the intentional cross-references
  // first, then remove canonical and legacy finance records in FK-safe order.
  const statements = [
    env.DB.prepare("INSERT INTO group_deletion_authorizations (group_id, actor_user_id) VALUES (?, ?)").bind(groupId, user.id),
    env.DB.prepare("DELETE FROM group_financial_settlement_events WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_settlement_legacy_details WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_expense_revisions WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM legacy_expense_revision_snapshots WHERE group_id = ?").bind(groupId),
    env.DB.prepare(`UPDATE group_finance_write_operations SET target_expense_id = NULL, resulting_expense_id = NULL WHERE group_id = ?`).bind(groupId),
    env.DB.prepare(`DELETE FROM group_finance_write_operations WHERE group_id = ?`).bind(groupId),
    env.DB.prepare(`UPDATE expenses SET financial_operation_id = NULL WHERE group_id = ?`).bind(groupId),
    env.DB.prepare(`UPDATE group_legacy_financial_operations SET target_expense_id = NULL, planned_expense_id = NULL, planned_settlement_id = NULL, result_expense_id = NULL, result_settlement_id = NULL WHERE group_id = ?`).bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_item_consumers WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_item_payers WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_expense_shares WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_expense_items WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_settlements WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_expenses WHERE group_id = ?").bind(groupId),
    env.DB.prepare("UPDATE group_financial_participants SET canonical_participant_id = NULL WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_financial_participants WHERE group_id = ?").bind(groupId),
    env.DB.prepare(`DELETE FROM guest_finance_claims WHERE guest_member_id IN (SELECT id FROM guest_members WHERE group_id = ?)
      OR reserved_user_id IN (SELECT user_id FROM group_members WHERE group_id = ?) AND guest_member_id IN (SELECT id FROM guest_members WHERE group_id = ?)
      OR converted_user_id IN (SELECT user_id FROM group_members WHERE group_id = ?) AND guest_member_id IN (SELECT id FROM guest_members WHERE group_id = ?)`)
      .bind(groupId, groupId, groupId, groupId, groupId),
    env.DB.prepare("DELETE FROM group_finance_recovery_events WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_finance_writer_leases WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_finance_backfill_runs WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_finance_backfill_state WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_finance_write_control WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM expenses WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM settlements WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_legacy_financial_operations WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM guest_members WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM groups WHERE id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_deletion_authorizations WHERE group_id = ?").bind(groupId)
  ];
  await dbBatch(env.DB, statements);
  return json({ ok: true });
}

async function changeMemberRole(
  request: Request,
  env: Env,
  groupId: number,
  memberId: number,
  user: User
) {
  const admin = await membership(env, groupId, user.id);

  if (!admin || admin.role !== "admin") {
    return json({
      error: "Only group admins can change member roles."
    }, 403);
  }

  const body = await request.json() as { role?: string };

  if (body.role !== "admin" && body.role !== "member") {
    return json({ error: "Invalid role." }, 400);
  }

  if (memberId === user.id && body.role !== "admin") {
    const count = await dbFirst<{ cnt: number }>(
      env.DB,
      `SELECT COUNT(*) AS cnt FROM group_members
       WHERE group_id = ? AND role = 'admin'`,
      [groupId]
    );

    if ((count?.cnt ?? 0) <= 1) {
      return json({
        error: "Assign another admin before stepping down."
      }, 400);
    }
  }

  await dbRun(
    env.DB,
    "UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?",
    [body.role, groupId, memberId]
  );

  return json({ ok: true });
}

async function removeMember(
  env: Env,
  groupId: number,
  memberId: number,
  user: User
) {
  const myMembership = await membership(env, groupId, user.id);

  if (!myMembership ||
    (myMembership.role !== "admin" && memberId !== user.id)) {
    return json({
      error: "Only group admins can remove other members."
    }, 403);
  }

  const balances = await getGroupBalances(env, groupId);
  const target = balances.members.find(m => m.userId === memberId);

  if (!target) {
    return json({ error: "Member not found in group." }, 404);
  }

  if (target.netPaise !== 0) {
    return json({
      error: `${target.fullName} has a non-zero balance in this group. Settle balances before removing.`
    }, 400);
  }

  await dbRun(
    env.DB,
    "DELETE FROM group_members WHERE group_id = ? AND user_id = ?",
    [groupId, memberId]
  );

  await logActivity(
    env, groupId, user.id,
    "member_removed", "user", memberId,
    `${target.fullName} left or was removed from the group`
  );

  return json({ ok: true });
}


const GUEST_COOKIE = "settleup_guest";

export function buildInvitationUrl(canonicalAppUrl: string | undefined, token: string) {
  const configured = canonicalAppUrl?.trim();
  if (!configured) throw new Error("CANONICAL_APP_URL is not configured for invitation links.");
  let canonical: URL;
  try { canonical = new URL(configured); } catch { throw new Error("CANONICAL_APP_URL must be a public HTTPS origin."); }
  const host = canonical.hostname.toLowerCase();
  const isIpLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
  if (canonical.protocol !== "https:" || canonical.username || canonical.password || canonical.pathname !== "/" || canonical.search || canonical.hash || host === "localhost" || host.endsWith(".localhost") || isIpLiteral) {
    throw new Error("CANONICAL_APP_URL must be a public HTTPS origin only.");
  }
  return `${canonical.origin}/guest-group?invite=${encodeURIComponent(token)}`;
}

function inviteUrlFor(env: Env, token: string) {
  return buildInvitationUrl(env.CANONICAL_APP_URL, token);
}

function configuredInviteUrl(env: Env, token: string | null | undefined): string | null {
  if (!token) return null;
  try { return inviteUrlFor(env, token); } catch { return null; }
}

function inviteMessage(inviterName: string, groupName: string, inviteUrl: string) {
  return `Hello! ${inviterName} has invited you to join the group "${groupName}" on SettleUp. Open the secure invitation link to view the group and accept the invitation:\n\n${inviteUrl}\n\nThis invitation link expires in 14 days.`;
}

function guestCookie(request: Request, token: string) {
  const secure = new URL(request.url).protocol === "https:";
  return `${GUEST_COOKIE}=${encodeURIComponent(token)}; Path=/api/groups; HttpOnly; SameSite=Lax; Max-Age=1800${secure ? "; Secure" : ""}`;
}

function clearGuestCookie(request: Request) {
  const secure = new URL(request.url).protocol === "https:";
  return `${GUEST_COOKIE}=; Path=/api/groups; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function guestFinanceClaimCookie(request: Request, token: string) {
  const secure = new URL(request.url).protocol === "https:";
  return `settleup_guest_finance_claim=${encodeURIComponent(token)}; Path=/api/groups; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure ? "; Secure" : ""}`;
}

function clearGuestFinanceClaimCookie(request: Request) {
  const secure = new URL(request.url).protocol === "https:";
  return `settleup_guest_finance_claim=; Path=/api/groups; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function readGuestFinanceClaim(request: Request): string | null {
  const value = (request.headers.get("Cookie") ?? "").split(";").map(v => v.trim())
    .find(v => v.startsWith("settleup_guest_finance_claim="));
  return value ? decodeURIComponent(value.slice("settleup_guest_finance_claim=".length)) : null;
}

function readGuestCookie(request: Request): string | null {
  const value = (request.headers.get("Cookie") ?? "").split(";").map(v => v.trim()).find(v => v.startsWith(`${GUEST_COOKIE}=`));
  return value ? decodeURIComponent(value.slice(GUEST_COOKIE.length + 1)) : null;
}

export function normalizeGuestName(value: unknown): string | null {
  const rawName = String(value ?? "");
  if (/[\u0000-\u001f\u007f]/.test(rawName)) return null;
  const name = rawName.trim().replace(/\s+/g, " ");
  return name.length >= 2 && name.length <= 80 && !/[<>\u0000-\u001f\u007f]/.test(name) ? name : null;
}

async function invitationByToken(env: Env, token: string) {
  return dbFirst<any>(env.DB,
    `SELECT i.*, g.name AS group_name, g.description AS group_description,
            g.category AS group_category, u.full_name AS inviter_name
     FROM invitations i
     JOIN groups g ON g.id = i.group_id
     JOIN users u ON u.id = i.invited_by
     WHERE i.token = ?`, [token]);
}

function invitationValidity(inv: any) {
  if (!inv) return { valid: false, status: "invalid", reason: "This invitation link is invalid." };
  if (inv.status !== "pending") return { valid: false, status: inv.status, reason: `This invitation is ${inv.status}.` };
  if (new Date(`${inv.expires_at.replace(" ", "T")}Z`).getTime() <= Date.now()) return { valid: false, status: "expired", reason: "This invitation has expired." };
  if (Number(inv.use_count) >= Number(inv.max_uses)) return { valid: false, status: "accepted", reason: "This invitation has reached its maximum number of uses." };
  return { valid: true, status: "pending", reason: "" };
}

async function previewInvitation(env: Env, token: string) {
  const inv = await invitationByToken(env, token);
  const validity = invitationValidity(inv);
  if (inv && validity.status === "expired") {
    await dbRun(env.DB, "UPDATE invitations SET status = 'expired' WHERE id = ? AND status = 'pending'", [inv.id]);
  }
  if (!validity.valid) {
    return {
      ...validity,
      inviterName: "A SettleUp member",
      groupName: "",
      groupCategory: "",
      requiresEmailMatch: false,
      groupId: null,
      token
    };
  }
  return {
    ...validity,
    inviterName: inv?.inviter_name ?? "A SettleUp member",
    groupName: inv?.group_name ?? "",
    groupCategory: inv?.group_category ?? "",
    requiresEmailMatch: Boolean(inv?.invitee_email),
    groupId: inv?.group_id ?? null,
    token
  };
}

async function createInvitation(request: Request, env: Env, groupId: number, user: User) {
  if (!await membership(env, groupId, user.id)) return json({ error: "You must be a group member to invite others." }, 403);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: "Choose QR or WhatsApp invitation." }, 400); }
  const requestedChannel = body.channel ?? "qr";
  if (requestedChannel !== "qr" && requestedChannel !== "whatsapp") {
    return json({ error: "Only QR and WhatsApp invitations are available." }, 400);
  }
  const group = await dbFirst<any>(env.DB, "SELECT id, name FROM groups WHERE id = ?", [groupId]);
  if (!group) return json({ error: "Group not found." }, 404);
  const days = Math.max(1, Math.min(30, Number(body.expiresInDays) || 14));
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString().slice(0, 19).replace("T", " ");
  let existingInvitation: any = null;
  if (body.reuseExisting === true) {
    existingInvitation = await dbFirst<any>(env.DB,
      "SELECT id, token, channel FROM invitations WHERE group_id = ? AND invitee_email IS NULL AND invitee_phone IS NULL AND status = 'pending' AND use_count < max_uses AND datetime(expires_at) > datetime('now') ORDER BY id DESC LIMIT 1", [groupId]);
  }
  const token = existingInvitation?.token ?? generateOpaqueToken(32);
  let invitationId: number;
  if (existingInvitation) {
    invitationId = Number(existingInvitation.id);
    await dbRun(env.DB, "UPDATE invitations SET channel = ?, expires_at = ?, delivery_status = 'manual_share', delivery_error = NULL WHERE id = ?",
      [requestedChannel, expiresAt, invitationId]);
  } else {
    const created = await dbRun(env.DB,
      "INSERT INTO invitations (group_id, invited_by, channel, token, status, delivery_status, max_uses, expires_at) VALUES (?, ?, ?, ?, 'pending', 'manual_share', ?, ?)",
      [groupId, user.id, requestedChannel, token, requestedChannel === "qr" ? 25 : 10, expiresAt]);
    invitationId = Number(created.meta.last_row_id);
  }
  const inviteUrl = inviteUrlFor(env, token);
  const message = inviteMessage(user.fullName, group.name, inviteUrl);
  const whatsappShareUrl = "https://wa.me/?text=" + encodeURIComponent(message);
  return json({ invitationId, reusedExistingInvite: Boolean(existingInvitation), channel: requestedChannel, inviteUrl, whatsappShareUrl, deliveryStatus: "manual_share", deliveryError: null, message },
    existingInvitation ? 200 : 201);
}
async function recordInvitationEvent(request: Request, env: Env, groupId: number, invitationId: number, user: User) {
  if (!await membership(env, groupId, user.id)) return json({ error: "Only group members can record invitation events." }, 403);
  const invitation = await dbFirst<any>(env.DB, "SELECT id FROM invitations WHERE id = ? AND group_id = ?", [invitationId, groupId]);
  if (!invitation) return json({ error: "Invitation not found." }, 404);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: "Invalid invitation event." }, 400); }
  const eventType = body?.eventType;
  if (!["link_generated", "whatsapp_share_initiated"].includes(eventType)) return json({ error: "Unsupported invitation event." }, 400);
  if (eventType === "whatsapp_share_initiated" && body?.handoffInitiated !== true) return json({ error: "WhatsApp handoff was not initiated." }, 400);
  const rawKey = /^[a-f0-9-]{32,36}$/i.test(String(body?.eventKey ?? "")) ? String(body.eventKey) : "once";
  const eventKey = `${eventType}:${invitationId}:${user.id}:${rawKey}`;
  await dbRun(env.DB,
    `INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, actor_user_id, event_type, event_key)
     VALUES (?, ?, ?, ?, ?)`, [invitationId, groupId, user.id, eventType, eventKey]);
  return json({ ok: true });
}

async function listInvitations(request: Request, env: Env, groupId: number) {
  const rows = await dbAll<any>(env.DB,
    `SELECT id, invitee_email, invitee_phone, channel, token, status, delivery_status,
            delivery_error, max_uses, use_count, expires_at, created_at, last_sent_at
     FROM invitations WHERE group_id = ? ORDER BY created_at DESC LIMIT 30`, [groupId]);
  return rows.map(row => ({ ...row, inviteUrl: configuredInviteUrl(env, row.token) }));
}

async function acceptInvitation(env: Env, token: string, user: User) {
  const inv = await invitationByToken(env, token);
  const validity = invitationValidity(inv);
  if (!validity.valid) return json({ error: validity.reason }, 400);
  if (inv.invitee_email && inv.invitee_email.toLowerCase() !== user.email.toLowerCase()) {
    return json({ error: `This invitation was sent to ${inv.invitee_email}. Sign in with that email address to accept it.` }, 403);
  }
  if (await membership(env, inv.group_id, user.id)) {
    return json({ groupId: inv.group_id, groupName: inv.group_name, alreadyMember: true });
  }
  const acceptedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
  const acceptance = await env.DB.batch([
    env.DB.prepare(
      `UPDATE invitations SET use_count = use_count + 1,
         status = CASE WHEN use_count + 1 >= max_uses THEN 'accepted' ELSE 'pending' END,
         accepted_by_user_id = ?, accepted_at = ?
       WHERE id = ? AND status = 'pending'
         AND datetime(expires_at) > datetime('now') AND use_count < max_uses
         AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?)`
    ).bind(user.id, acceptedAt, inv.id, inv.group_id, user.id),
    env.DB.prepare(
      `INSERT OR IGNORE INTO group_members (group_id, user_id, role)
       SELECT ?, ?, 'member' WHERE EXISTS (
         SELECT 1 FROM invitations WHERE id = ? AND accepted_by_user_id = ? AND accepted_at = ?
       )`
    ).bind(inv.group_id, user.id, inv.id, user.id, acceptedAt)
  ]);
  if (!acceptance[0]?.meta.changes || !acceptance[1]?.meta.changes) {
    return json({ error: "This invitation is no longer available. Please ask the group admin for a new link." }, 409);
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, actor_user_id, event_type, event_key)
      VALUES (?, ?, ?, 'accepted', ?)`).bind(inv.id, inv.group_id, user.id, `accepted:${inv.id}:${user.id}`),
    env.DB.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, actor_user_id, event_type, event_key)
      VALUES (?, ?, ?, 'member_joined', ?)`).bind(inv.id, inv.group_id, user.id, `joined:${inv.id}:${user.id}`)
  ]);
  await dbRun(env.DB,
    `INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
     VALUES (?, ?, 'member_joined', 'user', ?, ?)`,
    [inv.group_id, user.id, user.id, `${user.fullName} joined the group using an invitation`]);
  await dbRun(env.DB,
    `INSERT INTO notifications (user_id, group_id, type, title, message, link_path)
     SELECT invited_by, group_id, 'group_joined', 'New group member', ?, '/groups'
     FROM invitations WHERE id = ?`,
    [`${user.fullName} joined "${inv.group_name}".`, inv.id]);
  return json({ groupId: inv.group_id, groupName: inv.group_name, alreadyMember: false });
}

async function createGuestSession(request: Request, env: Env, token: string) {
  const inv = await invitationByToken(env, token);
  const validity = invitationValidity(inv);
  if (!validity.valid) return noStoreJson({ error: validity.reason }, 410);
  const currentRaw = readGuestCookie(request);
  if (currentRaw) {
    const currentHash = await hashToken(currentRaw, env.SESSION_SECRET);
    const current = await dbFirst<any>(env.DB,
      `SELECT id FROM guest_sessions WHERE token_hash = ? AND invitation_id = ?
       AND group_id = ? AND datetime(expires_at) > datetime('now')`,
      [currentHash, inv.id, inv.group_id]);
    if (current) return noStoreJson({ ok: true });
  }
  const raw = generateOpaqueToken(32);
  const tokenHash = await hashToken(raw, env.SESSION_SECRET);
  const invitationExpiry = new Date(`${inv.expires_at.replace(" ", "T")}Z`).getTime();
  const expiresAt = new Date(Math.min(Date.now() + 30 * 60000, invitationExpiry)).toISOString().slice(0, 19).replace("T", " ");
  await dbRun(env.DB,
    `INSERT INTO guest_sessions (token_hash, invitation_id, group_id, expires_at) VALUES (?, ?, ?, ?)`,
    [tokenHash, inv.id, inv.group_id, expiresAt]);
  return new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Set-Cookie": guestCookie(request, raw) }
  });
}

async function guestSessionRecord(request: Request, env: Env) {
  const raw = readGuestCookie(request);
  if (!raw) return null;
  const tokenHash = await hashToken(raw, env.SESSION_SECRET);
  return await dbFirst<any>(env.DB,
    `SELECT gs.id, gs.group_id, gs.invitation_id, gs.guest_member_id,
            i.status AS invitation_status, i.expires_at AS invitation_expires_at,
            i.use_count, i.max_uses
     FROM guest_sessions gs
     JOIN invitations i ON i.id = gs.invitation_id AND i.group_id = gs.group_id
     JOIN groups g ON g.id = gs.group_id
     WHERE gs.token_hash = ? AND datetime(gs.expires_at) > datetime('now')
       AND i.status = 'pending' AND datetime(i.expires_at) > datetime('now')
       AND i.use_count < i.max_uses`, [tokenHash]);
}

async function joinAsGuest(request: Request, env: Env) {
  const session = await guestSessionRecord(request, env);
  if (!session) return noStoreJson({ error: "This guest invitation has expired or is no longer available. Reopen a valid invitation." }, 410);
  let body: any;
  try { body = await request.json(); } catch { return noStoreJson({ error: "Enter your name to join this group." }, 400); }
  const displayName = normalizeGuestName(body?.name);
  if (!displayName) {
    return noStoreJson({ error: "Enter a name between 2 and 80 characters." }, 400);
  }
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO guest_members (group_id, source_session_id, display_name)
       SELECT group_id, id, ? FROM guest_sessions
       WHERE id = ? AND guest_member_id IS NULL
       ON CONFLICT(source_session_id) DO NOTHING`
    ).bind(displayName, session.id),
    env.DB.prepare(
      `UPDATE guest_sessions SET guest_member_id = (
         SELECT id FROM guest_members WHERE source_session_id = ?
       ) WHERE id = ? AND guest_member_id IS NULL`
    ).bind(session.id, session.id)
  ]);
  const guest = await dbFirst<any>(env.DB,
    `SELECT id, display_name, group_id FROM guest_members WHERE source_session_id = ?`, [session.id]);
  if (!guest || Number(guest.group_id) !== Number(session.group_id)) {
    return noStoreJson({ error: "Unable to join this group. Reopen the invitation and try again." }, 409);
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, guest_member_id, event_type, event_key)
      VALUES (?, ?, ?, 'accepted', ?)`).bind(session.invitation_id, session.group_id, guest.id, `accepted-guest:${session.invitation_id}:${guest.id}`),
    env.DB.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, guest_member_id, event_type, event_key)
      VALUES (?, ?, ?, 'member_joined', ?)`).bind(session.invitation_id, session.group_id, guest.id, `joined-guest:${session.invitation_id}:${guest.id}`)
  ]);
  let claimCookie: string | null = null;
  const linked = await dbFirst<any>(env.DB, "SELECT linked_user_id FROM guest_members WHERE id=?", [guest.id]);
  if (linked?.linked_user_id == null) {
    const claimToken = generateOpaqueToken(32);
    const claimHash = await hashToken(claimToken, env.SESSION_SECRET);
    const claimResult = await dbRun(env.DB, `INSERT INTO guest_finance_claims(guest_member_id,token_hash,expires_at)
      VALUES (?,?,datetime('now','+30 days')) ON CONFLICT(guest_member_id) DO UPDATE
      SET token_hash=excluded.token_hash,expires_at=excluded.expires_at
      WHERE guest_finance_claims.consumed_at IS NULL AND guest_finance_claims.reserved_user_id IS NULL`, [guest.id,claimHash]);
    if (claimResult.meta.changes > 0) claimCookie = guestFinanceClaimCookie(request, claimToken);
  }
  return noStoreJson({ ok: true, guest: { id: guest.id, name: guest.display_name }, groupId: session.group_id }, 200,
    claimCookie ? { "Set-Cookie": claimCookie } : {});
}

async function convertGuestMembership(request: Request, env: Env, user: User) {
  const rawClaim = readGuestFinanceClaim(request);
  if (!rawClaim) return noStoreJson({ error: "No guest financial claim is available." }, 404);
  const claimHash = await hashToken(rawClaim, env.SESSION_SECRET);
  const claim = await dbFirst<any>(env.DB, `SELECT c.*,g.group_id,g.display_name,g.linked_user_id
    FROM guest_finance_claims c JOIN guest_members g ON g.id=c.guest_member_id
    WHERE c.token_hash=? AND datetime(c.expires_at)>datetime('now')`, [claimHash]);
  if (!claim) return noStoreJson({ error: "Guest financial claim has expired or is invalid." }, 410);
  if (claim.linked_user_id != null && Number(claim.linked_user_id) !== user.id) return noStoreJson({ error: "This guest identity is already linked to another account." }, 409);
  if (claim.reserved_user_id != null && Number(claim.reserved_user_id) !== user.id) return noStoreJson({ error: "This guest claim is reserved for another account." }, 409);
  if (claim.consumed_at && Number(claim.converted_user_id) === user.id) {
    const key=`guest-conversion:${claim.guest_member_id}`;
    const hash=await hashGuestConversion({groupId:Number(claim.group_id),guestMemberId:Number(claim.guest_member_id),userId:user.id,claimHash});
    const prior=await dbFirst<any>(env.DB,`SELECT request_hash,result_json FROM group_finance_write_operations
      WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND operation_type='guest_conversion'`,[claim.group_id,user.id,key]);
    if(prior?.request_hash===hash&&prior.result_json){
      return noStoreJson({...JSON.parse(prior.result_json),replayed:true},200,{"Set-Cookie":clearGuestFinanceClaimCookie(request)});
    }
    return noStoreJson({ ok: true, groupId: Number(claim.group_id), alreadyMember: true }, 200, { "Set-Cookie": clearGuestFinanceClaimCookie(request) });
  }
  if (claim.consumed_at) return noStoreJson({ error: "This guest claim has already been consumed." }, 409);
  const financeControl = await dbFirst<{phase:string;settlement_mode:string;balances_ready:number}>(env.DB,
    "SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?",[claim.group_id]);
  const backfill = await dbFirst<{status:string}>(env.DB,
    "SELECT status FROM group_finance_backfill_state WHERE group_id=?",[claim.group_id]);
  const canonicalReady=financeControl?.phase==="canonical"&&financeControl.settlement_mode==="canonical"&&financeControl.balances_ready===1&&backfill?.status==="ready";
  const legacyReady=financeControl?.phase==="legacy"&&financeControl.settlement_mode==="legacy";
  if (!canonicalReady&&!legacyReady) {
    return noStoreJson({error:"Guest conversion is paused while this group's financial writes are not ready.",code:"FINANCE_TRANSITION_RETRY"},409);
  }
  const currentMember = await membership(env, Number(claim.group_id), user.id);
  const profile = await dbFirst<any>(env.DB, "SELECT full_name FROM users WHERE id=?", [user.id]);
  if (!profile) return noStoreJson({ error: "Authenticated account no longer exists." }, 401);

  if(canonicalReady){
    const idempotencyKey=`guest-conversion:${claim.guest_member_id}`;
    const requestHash=await hashGuestConversion({groupId:Number(claim.group_id),guestMemberId:Number(claim.guest_member_id),userId:user.id,claimHash});
    const prior=await dbFirst<any>(env.DB,`SELECT request_hash,result_json FROM group_finance_write_operations
      WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND operation_type='guest_conversion'`,
      [claim.group_id,user.id,idempotencyKey]);
    if(prior){
      if(prior.request_hash!==requestHash)return noStoreJson({error:"Guest conversion operation conflicts with a previous request."},409);
      if(prior.result_json){const response=noStoreJson({...JSON.parse(prior.result_json),replayed:true},200,{"Set-Cookie":clearGuestCookie(request)});response.headers.append("Set-Cookie",clearGuestFinanceClaimCookie(request));return response;}
      return noStoreJson({error:"Guest conversion outcome requires reviewed recovery.",code:"GUEST_CONVERSION_REVIEW_REQUIRED"},409);
    }
    const attempt=crypto.randomUUID();
    const operationWhere="group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=? AND operation_type='guest_conversion'";
    const result={ok:true,groupId:Number(claim.group_id),alreadyMember:Boolean(currentMember)};
    try{
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type)
          SELECT ?,?,?,?,?,'guest_conversion'
          WHERE EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
            WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
          AND EXISTS(SELECT 1 FROM guest_finance_claims c WHERE c.guest_member_id=? AND c.token_hash=? AND c.consumed_at IS NULL
            AND datetime(c.expires_at)>datetime('now') AND (c.reserved_user_id IS NULL OR c.reserved_user_id=?))
          AND EXISTS(SELECT 1 FROM guest_members g WHERE g.id=? AND g.group_id=? AND (g.linked_user_id IS NULL OR g.linked_user_id=?))
          ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
          .bind(claim.group_id,user.id,idempotencyKey,requestHash,attempt,claim.group_id,claim.guest_member_id,claimHash,user.id,claim.guest_member_id,claim.group_id,user.id),
        env.DB.prepare(`INSERT OR IGNORE INTO group_members(group_id,user_id,role)
          SELECT ?,?,'member' WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
          .bind(claim.group_id,user.id,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot)
          SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})
          ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`)
          .bind(claim.group_id,user.id,profile.full_name,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
          SELECT g.group_id,g.id,g.display_name FROM guest_members g WHERE g.id=? AND g.group_id=?
            AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})
          ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`)
          .bind(claim.guest_member_id,claim.group_id,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`UPDATE group_financial_participants SET canonical_participant_id=(
          SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?
        ),updated_at=datetime('now') WHERE group_id=? AND guest_member_id=? AND id<>(
          SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?
        ) AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
          .bind(claim.group_id,user.id,claim.group_id,claim.guest_member_id,claim.group_id,user.id,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`UPDATE guest_members SET linked_user_id=? WHERE id=? AND group_id=? AND (linked_user_id IS NULL OR linked_user_id=?)
          AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
          .bind(user.id,claim.guest_member_id,claim.group_id,user.id,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`UPDATE guest_finance_claims SET reserved_user_id=?,reserved_at=COALESCE(reserved_at,datetime('now')),
          consumed_at=datetime('now'),converted_user_id=? WHERE guest_member_id=? AND token_hash=? AND consumed_at IS NULL
          AND (reserved_user_id IS NULL OR reserved_user_id=?) AND EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`)
          .bind(user.id,user.id,claim.guest_member_id,claimHash,user.id,claim.group_id,user.id,idempotencyKey,requestHash,attempt),
        env.DB.prepare(`UPDATE group_finance_write_operations SET result_json=? WHERE ${operationWhere}
          AND EXISTS(SELECT 1 FROM guest_members g JOIN group_members gm ON gm.group_id=g.group_id AND gm.user_id=g.linked_user_id
            JOIN group_financial_participants gp ON gp.group_id=g.group_id AND gp.guest_member_id=g.id
            JOIN group_financial_participants up ON up.group_id=g.group_id AND up.user_id=g.linked_user_id AND gp.canonical_participant_id=up.id
            JOIN guest_finance_claims c ON c.guest_member_id=g.id AND c.converted_user_id=g.linked_user_id AND c.consumed_at IS NOT NULL
            WHERE g.id=? AND g.group_id=? AND g.linked_user_id=?)`)
          .bind(JSON.stringify(result),claim.group_id,user.id,idempotencyKey,requestHash,attempt,claim.guest_member_id,claim.group_id,user.id)
      ]);
    }catch{
      const saved=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",
        [claim.group_id,user.id,idempotencyKey]);
      if(saved?.request_hash===requestHash&&saved.result_json){const response=noStoreJson({...JSON.parse(saved.result_json),replayed:true});response.headers.append("Set-Cookie",clearGuestFinanceClaimCookie(request));return response;}
      return noStoreJson({error:"Guest conversion did not commit. Retry with the same account or request reviewed recovery.",code:"GUEST_CONVERSION_NOT_COMMITTED"},409);
    }
    const saved=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",
      [claim.group_id,user.id,idempotencyKey]);
    if(saved?.request_hash!==requestHash||!saved.result_json)return noStoreJson({error:"Guest conversion did not complete atomically. The group remains blocked pending review.",code:"GUEST_CONVERSION_REVIEW_REQUIRED"},409);
    const response=noStoreJson(JSON.parse(saved.result_json),200,{"Set-Cookie":clearGuestCookie(request)});
    response.headers.append("Set-Cookie",clearGuestFinanceClaimCookie(request));
    return response;
  }

  const reservation = await dbRun(env.DB, `UPDATE guest_finance_claims
    SET reserved_user_id=?,reserved_at=COALESCE(reserved_at,datetime('now'))
    WHERE guest_member_id=? AND token_hash=? AND consumed_at IS NULL AND datetime(expires_at)>datetime('now')
      AND (reserved_user_id IS NULL OR reserved_user_id=?)`, [user.id,claim.guest_member_id,claimHash,user.id]);
  if (reservation.meta.changes !== 1) return noStoreJson({ error: "Guest claim reservation conflict." }, 409);
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO group_members(group_id,user_id,role)
        SELECT ?,?,'member' WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')`).bind(claim.group_id,user.id,claim.group_id),
      env.DB.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')
        ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`).bind(claim.group_id,user.id,profile.full_name,claim.group_id),
      env.DB.prepare(`INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')
        ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`).bind(claim.group_id,claim.guest_member_id,claim.display_name,claim.group_id),
      env.DB.prepare(`UPDATE group_financial_participants SET canonical_participant_id=(
        SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?
      ),updated_at=datetime('now') WHERE group_id=? AND guest_member_id=? AND id<>(
        SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?
      ) AND EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')`).bind(claim.group_id,user.id,claim.group_id,claim.guest_member_id,claim.group_id,user.id,claim.group_id),
      env.DB.prepare(`UPDATE guest_members SET linked_user_id=? WHERE id=? AND group_id=? AND (linked_user_id IS NULL OR linked_user_id=?)
        AND EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')`).bind(user.id,claim.guest_member_id,claim.group_id,user.id,claim.group_id),
      env.DB.prepare(`UPDATE guest_finance_claims SET consumed_at=datetime('now'),converted_user_id=?
        WHERE guest_member_id=? AND token_hash=? AND reserved_user_id=? AND consumed_at IS NULL
        AND EXISTS(SELECT 1 FROM group_finance_write_control WHERE group_id=? AND phase='legacy' AND settlement_mode='legacy')`).bind(user.id,claim.guest_member_id,claimHash,user.id,claim.group_id)
    ]);
  } catch {
    // Reservation remains bound to this account; retrying this same claim is safe.
    return noStoreJson({ error: "Guest conversion did not commit. Retry using the same account." }, 409);
  }
  const linked = await dbFirst<any>(env.DB, "SELECT linked_user_id FROM guest_members WHERE id=? AND group_id=?", [claim.guest_member_id,claim.group_id]);
  const converted = await dbFirst<any>(env.DB, "SELECT converted_user_id FROM guest_finance_claims WHERE guest_member_id=?", [claim.guest_member_id]);
  if (Number(linked?.linked_user_id) !== user.id || Number(converted?.converted_user_id) !== user.id) {
    return noStoreJson({ error: "Guest conversion requires same-account retry or support review." }, 409);
  }
  const response = noStoreJson({ ok: true, groupId: Number(claim.group_id), alreadyMember: Boolean(currentMember) }, 200,
    { "Set-Cookie": clearGuestCookie(request) });
  response.headers.append("Set-Cookie", clearGuestFinanceClaimCookie(request));
  return response;
}

async function hashGuestConversion(payload: unknown): Promise<string> {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));
  return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");
}

async function guestGroupView(request: Request, env: Env) {
  const session = await guestSessionRecord(request, env);
  if (!session) return noStoreJson({ error: "This guest invitation has expired or is no longer available." }, 410);
  const group = await dbFirst<any>(env.DB, "SELECT id, name, description, category FROM groups WHERE id = ?", [session.group_id]);
  if (!group) return noStoreJson({ error: "Group not found." }, 404);
  const control=await dbFirst<any>(env.DB,`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`,[session.group_id]);
  if(control){
    const finance=await readCanonicalGroupFinance(env.DB,session.group_id);
    const members=finance.members.map((member:any)=>({id:member.userId,guest_member_id:member.guestMemberId,full_name:member.fullName,role:member.role,joined_at:member.joinedAt,is_guest:member.kind==='guest'?1:0}));
    const expenses=finance.expenses.map((expense:any)=>({id:expense.canonicalId,canonical_id:expense.canonicalId,title:expense.title,description:expense.description,notes:expense.notes,category:expense.category,
      split_method:expense.split_method,total_paise:expense.total_paise,expense_date:expense.expense_date,payer_name:expense.payerName,creator_name:expense.creator_name??'',paidBy:expense.paidBy,
      shares:(expense.shares??[]).map((share:any)=>({full_name:share.display_name_snapshot,owed_paise:share.owed_paise})),
      items:(expense.items??[]).map((item:any)=>({...item,consumers:(item.consumers??[]).map((consumer:any)=>consumer.display_name_snapshot).join(', ')}))}));
    const settlements=finance.settlements.map((settlement:any)=>({id:settlement.canonicalId,canonical_id:settlement.canonicalId,amount_paise:settlement.amount_paise,status:settlement.status,created_at:settlement.created_at,
      payer_name:settlement.payerName,receiver_name:settlement.receiverName,confirmationProvenance:settlement.confirmationProvenance}));
    const activity=await dbAll<any>(env.DB,`SELECT a.action,a.entity_type,a.summary,a.created_at,u.full_name AS actor_name FROM activity_logs a JOIN users u ON u.id=a.user_id
      WHERE a.group_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 20`,[session.group_id]);
    const totals=new Map<string,number>();for(const expense of finance.expenses){const category=expense.category??"Other",amount=(totals.get(category)||0)+expense.total_paise;if(!Number.isSafeInteger(amount))return noStoreJson({error:"Canonical analytics exceed the safe integer range."},500);totals.set(category,amount);}
    const guestMember=session.guest_member_id?await dbFirst<any>(env.DB,"SELECT display_name FROM guest_members WHERE id=? AND group_id=? AND linked_user_id IS NULL",[session.guest_member_id,session.group_id]):null;
    return noStoreJson({group,members,guestMember:guestMember?{name:guestMember.display_name}:null,expenses,
      balances:{members:finance.members.map((member:any)=>({fullName:member.fullName,paidPaise:member.paidPaise,owedPaise:member.owedPaise,netPaise:member.netPaise,kind:member.kind,userId:member.userId,guestMemberId:member.guestMemberId})),
        transfers:finance.transfers.map((transfer:any)=>({fromName:transfer.from.name,toName:transfer.to.name,amountPaise:transfer.amountPaise,from:transfer.from,to:transfer.to})),
        totalExpenditurePaise:finance.totalExpenditurePaise,confirmedSettledPaise:finance.confirmedSettledPaise},settlements,activity,
      analytics:{expenseCount:finance.expenses.length,categoryTotals:[...totals].map(([category,total_paise])=>({category,total_paise}))},readOnly:true});
  }
  const members = await dbAll<any>(env.DB,
    `SELECT u.id, u.full_name, gm.role, gm.joined_at, 0 AS is_guest, NULL AS guest_member_id FROM group_members gm
     JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ?
     UNION ALL
     SELECT NULL AS id, guest.display_name AS full_name, 'guest' AS role, guest.joined_at, 1 AS is_guest,
       guest.id AS guest_member_id
     FROM guest_members guest WHERE guest.group_id = ? AND guest.linked_user_id IS NULL
     ORDER BY joined_at, id`, [session.group_id, session.group_id]);
  const expenses = await dbAll<any>(env.DB,
    `SELECT e.*, p.full_name AS payer_name, c.full_name AS creator_name
     FROM expenses e JOIN users p ON p.id = e.paid_by_user_id
     JOIN users c ON c.id = e.created_by_user_id
     WHERE e.group_id = ? ORDER BY e.expense_date DESC, e.id DESC`, [session.group_id]);
  for (const expense of expenses) {
    expense.shares = await dbAll<any>(env.DB,
      `SELECT u.full_name, es.owed_paise FROM expense_splits es JOIN users u ON u.id = es.user_id WHERE es.expense_id = ?`, [expense.id]);
    const items = await dbAll<any>(env.DB, "SELECT * FROM expense_items WHERE expense_id = ? ORDER BY id", [expense.id]);
    for (const item of items) {
      const consumers = await dbAll<any>(env.DB,
        `SELECT u.full_name FROM item_consumers ic JOIN users u ON u.id = ic.user_id WHERE ic.item_id = ? ORDER BY u.full_name`, [item.id]);
      item.consumers = consumers.map(c => c.full_name).join(", ");
    }
    expense.items = items;
  }
  const balances = await getGroupBalances(env, session.group_id);
  const settlements = await dbAll<any>(env.DB,
    `SELECT s.*, p.full_name AS payer_name, r.full_name AS receiver_name
     FROM settlements s JOIN users p ON p.id = s.payer_user_id
     JOIN users r ON r.id = s.receiver_user_id WHERE s.group_id = ?
     ORDER BY s.created_at DESC`, [session.group_id]);
  const activity = await dbAll<any>(env.DB,
    `SELECT a.action, a.summary, a.created_at, u.full_name AS actor_name
     FROM activity_logs a JOIN users u ON u.id = a.user_id
     WHERE a.group_id = ? ORDER BY a.created_at DESC LIMIT 20`, [session.group_id]);
  const categoryTotals = await dbAll<any>(env.DB,
    `SELECT category, SUM(total_paise) AS total_paise FROM expenses
     WHERE group_id = ? AND archived_at IS NULL GROUP BY category ORDER BY total_paise DESC`, [session.group_id]);
  const guestMember = session.guest_member_id ? await dbFirst<any>(env.DB,
    "SELECT display_name FROM guest_members WHERE id = ? AND group_id = ? AND linked_user_id IS NULL",
    [session.guest_member_id, session.group_id]) : null;
  return noStoreJson({
    group, members, guestMember: guestMember ? { name: guestMember.display_name } : null, expenses,
    balances: { members: balances.members, transfers: balances.transfers, totalExpenditurePaise: balances.totalExpenditurePaise, confirmedSettledPaise: balances.confirmedSettledPaise },
    settlements, activity,
    analytics: { expenseCount: expenses.length, categoryTotals },
    readOnly: true
  });
}

export async function handleGroups(
  request: Request,
  env: Env
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path !== "/api/groups" && !path.startsWith("/api/groups/")) {
    return null;
  }

  // Keep this before authentication, body parsing, and all D1 access so the
  // migration-window pause cannot create a parent group without its dependent
  // finance-control row. Only the exact group-create method/path is affected.
  if (path === "/api/groups" && request.method === "POST" && env.GROUP_CREATION_PAUSED !== "false") {
    return noStoreJson({
      error: "Group creation is temporarily paused for maintenance.",
      code: "GROUP_CREATION_PAUSED"
    }, 503);
  }

  const invitePreviewMatch = path.match(/^\/api\/groups\/invite\/([a-f0-9]{32,})$/i);
  const guestSessionMatch = path.match(/^\/api\/groups\/invite\/([a-f0-9]{32,})\/guest-session$/i);
  if (invitePreviewMatch && request.method === "GET") {
    return noStoreJson(await previewInvitation(env, invitePreviewMatch[1]));
  }
  if (guestSessionMatch && request.method === "POST") {
    return await createGuestSession(request, env, guestSessionMatch[1]);
  }
  const declineMatch = path.match(/^\/api\/groups\/invite\/([a-f0-9]{32,})\/decline$/i);
  if (declineMatch && request.method === "POST") {
    const invitation = await invitationByToken(env, declineMatch[1]);
    if (!invitation) return json({ error: "Invitation not found." }, 404);
    const validity = invitationValidity(invitation);
    if (!validity.valid) {
      if (validity.status === "expired" && invitation.status === "pending") {
        await dbRun(env.DB, "UPDATE invitations SET status = 'expired' WHERE id = ? AND status = 'pending'", [invitation.id]);
      }
      return json({ error: validity.reason }, 400);
    }
    if (invitation.max_uses === 1) {
      await dbRun(env.DB, "UPDATE invitations SET status = 'declined', declined_at = datetime('now') WHERE id = ? AND status = 'pending'", [invitation.id]);
    }
    return json({ ok: true });
  }
  if (path === "/api/groups/guest-session/view" && request.method === "GET") {
    return await guestGroupView(request, env);
  }
  if (path === "/api/groups/guest-session/join" && request.method === "POST") {
    return await joinAsGuest(request, env);
  }

  const user = await getUser(request, env);

  if (!user) {
    return json({
      error: "Authentication required. Please sign in."
    }, 401);
  }

  if (path === "/api/groups/guest-session/convert" && request.method === "POST") {
    return await convertGuestMembership(request, env, user);
  }

  const acceptMatch = path.match(/^\/api\/groups\/invite\/([a-f0-9]{32,})\/accept$/i);
  if (acceptMatch && request.method === "POST") {
    return await acceptInvitation(env, acceptMatch[1], user);
  }

  try {
    const emailInviteMatch = path.match(/^\/api\/groups\/(\d+)\/invitations\/email$/);
    if (emailInviteMatch && request.method === "POST") {
      if (!await membership(env, Number(emailInviteMatch[1]), user.id)) return json({ error: "You must be a group member to invite others." }, 403);
      return json({ error: "Email invitations are unavailable. Use a group QR invitation or WhatsApp share." }, 410);
    }
    const invitationCreateMatch = path.match(/^\/api\/groups\/(\d+)\/invitations$/);
    if (invitationCreateMatch && request.method === "POST") {
      return await createInvitation(request, env, Number(invitationCreateMatch[1]), user);
    }
    const invitationEventMatch = path.match(/^\/api\/groups\/(\d+)\/invitations\/(\d+)\/events$/);
    if (invitationEventMatch && request.method === "POST") {
      return await recordInvitationEvent(request, env, Number(invitationEventMatch[1]), Number(invitationEventMatch[2]), user);
    }
    const invitationActionMatch = path.match(/^\/api\/groups\/(\d+)\/invitations\/(\d+)\/(resend|revoke)$/);
    if (invitationActionMatch && request.method === "POST") {
      const groupId = Number(invitationActionMatch[1]);
      const invitationId = Number(invitationActionMatch[2]);
      const member = await membership(env, groupId, user.id);
      if (!member) return json({ error: "You are not a member of this group." }, 403);
      const invitation = await dbFirst<any>(env.DB, "SELECT * FROM invitations WHERE id = ? AND group_id = ?", [invitationId, groupId]);
      if (!invitation) return json({ error: "Invitation not found." }, 404);
      if (invitationActionMatch[3] === "revoke") {
        if (member.role !== "admin") return json({ error: "Only group admins can revoke invitations." }, 403);
        await dbRun(env.DB, "UPDATE invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'", [invitationId]);
        return json({ ok: true });
      }
      if (invitation.status !== "pending" || new Date(String(invitation.expires_at).replace(" ", "T") + "Z").getTime() <= Date.now()) {
        return json({ error: "This invitation is no longer active." }, 400);
      }
      if (invitation.invitee_email || invitation.invitee_phone) {
        return json({ error: "This legacy targeted invitation cannot be resent. Create a new QR or WhatsApp invitation; its history remains preserved." }, 410);
      }
      await dbRun(env.DB, "UPDATE invitations SET last_sent_at = datetime('now'), delivery_status = 'manual_share', delivery_error = NULL WHERE id = ?", [invitationId]);
      const group = await dbFirst<any>(env.DB, "SELECT name FROM groups WHERE id = ?", [groupId]);
      const inviteUrl = inviteUrlFor(env, invitation.token);
      const message = inviteMessage(user.fullName, group?.name ?? "a SettleUp group", inviteUrl);
      return json({ inviteUrl, deliveryStatus: "manual_share", deliveryError: null,
        whatsappShareUrl: "https://wa.me/?text=" + encodeURIComponent(message) });
    }
    if (path === "/api/groups" && request.method === "GET") {
      return await listGroups(request, env, user);
    }

    if (path === "/api/groups" && request.method === "POST") {
      return await createGroup(request, env, user);
    }

    const roleMatch = path.match(
      /^\/api\/groups\/(\d+)\/members\/(\d+)\/role$/
    );

    if (roleMatch && request.method === "PATCH") {
      return await changeMemberRole(
        request, env,
        Number(roleMatch[1]),
        Number(roleMatch[2]),
        user
      );
    }

    const memberMatch = path.match(
      /^\/api\/groups\/(\d+)\/members\/(\d+)$/
    );

    if (memberMatch && request.method === "DELETE") {
      return await removeMember(
        env,
        Number(memberMatch[1]),
        Number(memberMatch[2]),
        user
      );
    }

    const memberAddMatch = path.match(/^\/api\/groups\/(\d+)\/members$/);
    if (memberAddMatch && request.method === "POST") {
      if (!await membership(env, Number(memberAddMatch[1]), user.id)) return json({ error: "You must be a group member to invite others." }, 403);
      return json({ error: "Email-based member addition is unavailable. Use a group QR invitation or WhatsApp share." }, 410);
    }
    const groupMatch = path.match(/^\/api\/groups\/(\d+)$/);
    if (
  path === "/api/groups/my-pending-invitations" &&
  request.method === "GET"
) {
  const invitations = await dbAll<any>(
    env.DB,
    `SELECT
       i.id,
       i.group_id,
       i.token,
       i.invitee_email,
       i.invitee_phone,
       i.channel,
       i.status,
       i.expires_at,
       i.created_at,
       g.name AS group_name,
       g.description AS group_description,
       g.category AS group_category,
       u.full_name AS inviter_name
     FROM invitations i
     JOIN groups g ON g.id = i.group_id
     JOIN users u ON u.id = i.invited_by
     WHERE LOWER(i.invitee_email) = LOWER(?)
       AND i.status = 'pending'
       AND i.expires_at > datetime('now')
       AND i.use_count < i.max_uses
       AND (LOWER(COALESCE(i.invitee_email, '')) = LOWER(?)
         OR (? IS NOT NULL AND i.invitee_phone = ?))
       AND NOT EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = i.group_id AND gm.user_id = ?)
     ORDER BY i.created_at DESC`,
    [user.email, (user as any).phone ?? null, (user as any).phone ?? null, user.id]
  );

  return json({ invitations });
}
    if (groupMatch) {
      const groupId = Number(groupMatch[1]);

      if (request.method === "GET") {
        return await getGroup(request, env, groupId, user);
      }

      if (request.method === "PATCH") {
        return await updateGroup(request, env, groupId, user);
      }

      if (request.method === "DELETE") {
        return await deleteGroup(env, groupId, user);
      }
    }

    return json({ error: "Group route not found." }, 404);
  } catch (error) {
    const configurationError = error instanceof Error && error.message.startsWith("CANONICAL_APP_URL");
    const isGroupList = path === "/api/groups" && request.method === "GET";
    const errorDetails = error instanceof Error
      ? { errorType: error.name, ...(isGroupList ? { errorMessage: error.message, errorStack: error.stack } : {}) }
      : { errorType: "UnknownError" };
    console.error("SettleUp group request failed", { method: request.method, ...errorDetails });
    return noStoreJson({
      error: configurationError
        ? "Invitation links are unavailable until the verified public CANONICAL_APP_URL is configured."
        : "The group request could not be completed. Check Worker configuration and required D1 migrations."
    }, 500);
  }
}
