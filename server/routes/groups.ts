import { Router } from 'express';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { db } from '../db.ts';
import { assertLegacyFinanceWritable } from '../financeWriteControl.ts';
import { readCanonicalGroupFinance } from '../groupFinanceRead.ts';
import { computeGroupBalances, getMembership, requireAuth, type AuthedRequest } from '../middleware.ts';
import { createRateLimiter, generateOpaqueToken, hashToken } from '../security.ts';

export const groupsRouter = Router();
const guestGroupViewLimiter = createRateLimiter(60_000, 60);
const inviteDeclineLimiter = createRateLimiter(60_000, 10);

function recordInvitationEvent(invitationId: number, groupId: number, actorUserId: number | null, eventType: string, eventKey: string, guestMemberId: number | null = null): void {
  db.prepare(`INSERT OR IGNORE INTO invitation_events
    (invitation_id, group_id, actor_user_id, guest_member_id, event_type, event_key)
    SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (
      SELECT 1 FROM invitations WHERE id = ? AND group_id = ?
    )`).run(invitationId, groupId, actorUserId, guestMemberId, eventType, eventKey, invitationId, groupId);
}

function canonicalAppUrl(): string | null {
  const configured = process.env.APP_URL?.trim() ?? '';
  let parsed: URL;
  try { parsed = new URL(configured); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash || host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1') {
    return null;
  }
  return parsed.origin;
}

function parseSqliteUtcMs(ts: string): number {
  if (!ts) return 0;
  const iso = ts.includes('T') ? (ts.endsWith('Z') ? ts : `${ts}Z`) : `${ts.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function buildWhatsAppShareUrl(groupName: string, inviteUrl: string, phone?: string | null): string {
  const message = `Hey! I've invited you to join my group "${groupName}" on SettleUp. Open this link to view the group as a guest, or sign in to join:\n${inviteUrl}`;
  const digits = phone ? phone.replace(/\D/g, '') : '';
  return digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

groupsRouter.get('/', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const search = ((req.query.search as string) ?? '').trim().toLowerCase();
  const category = ((req.query.category as string) ?? '').trim();
  const includeArchived = req.query.archived === 'true';

  const groupRows = db
    .prepare(`
      SELECT g.*, gm.role AS my_role
      FROM groups g
      JOIN group_members gm ON gm.group_id = g.id
      WHERE gm.user_id = ?
      ORDER BY g.updated_at DESC, g.id DESC
    `)
    .all(userId) as Array<{
    id: number;
    name: string;
    description: string;
    category: string;
    cover_color: string;
    created_by: number;
    is_archived: number;
    created_at: string;
    updated_at: string;
    my_role: string;
  }>;

  const enriched = groupRows
    .filter((g) => (includeArchived ? true : g.is_archived === 0))
    .filter((g) => (!category || category === 'All' ? true : g.category === category))
    .filter((g) =>
      !search
        ? true
        : g.name.toLowerCase().includes(search) || g.description.toLowerCase().includes(search)
    )
    .map((g) => {
      const { members, totalExpenditurePaise } = computeGroupBalances(g.id);
      const me = members.find((m) => m.userId === userId);
      const expenseCountRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE group_id = ? AND archived_at IS NULL')
        .get(g.id) as { cnt: number };

      return {
        id: g.id,
        name: g.name,
        description: g.description,
        category: g.category,
        coverColor: g.cover_color,
        isArchived: g.is_archived === 1,
        myRole: g.my_role,
        createdAt: g.created_at,
        memberCount: members.length,
        expenseCount: expenseCountRow.cnt,
        totalExpenditurePaise,
        myNetBalancePaise: me?.netPaise ?? 0,
        members: members.map((m) => ({
          userId: m.userId,
          fullName: m.fullName,
          avatarUrl: m.avatarUrl,
          netPaise: m.netPaise,
        })),
      };
    });

  res.json({ groups: enriched });
});

groupsRouter.get('/my-pending-invitations', requireAuth, (req: AuthedRequest, res) => {
  const email = req.user!.email.toLowerCase();
  const phone = req.user!.phone;

  const rows = db
    .prepare(`
      SELECT i.id, i.group_id, i.channel, i.token, i.expires_at, i.created_at,
             g.name AS group_name, g.description AS group_description, g.category AS group_category,
             u.full_name AS inviter_name
      FROM invitations i
      JOIN groups g ON g.id = i.group_id
      JOIN users u ON u.id = i.invited_by
      WHERE i.status = 'pending'
        AND datetime(i.expires_at) > datetime('now')
        AND i.use_count < i.max_uses
        AND (
          lower(COALESCE(i.invitee_email, '')) = ?
          OR (? IS NOT NULL AND i.invitee_phone = ?)
        )
        AND NOT EXISTS (
          SELECT 1 FROM group_members gm WHERE gm.group_id = i.group_id AND gm.user_id = ?
        )
      ORDER BY i.created_at DESC
    `)
    .all(email, phone, phone, req.user!.id) as Array<{
    id: number;
    group_id: number;
    channel: string;
    token: string;
    expires_at: string;
    created_at: string;
    group_name: string;
    group_description: string;
    group_category: string;
    inviter_name: string;
  }>;

  res.json({ invitations: rows });
});

groupsRouter.post('/', requireAuth, (req: AuthedRequest, res) => {
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'memberEmails')) {
    res.status(400).json({ error: 'Create the group first, then invite members with a QR code or WhatsApp.' });
    return;
  }
  const userId = req.user!.id;
  const { name, description, category, coverColor } = req.body as {
    name?: string; description?: string; category?: string; coverColor?: string;
  };
  const cleanName = (name ?? '').trim();
  if (cleanName.length < 2 || cleanName.length > 80) {
    res.status(400).json({ error: 'Group name must be between 2 and 80 characters.' });
    return;
  }
  const allowedCategories = ['Friends', 'Travel', 'Home & Roommates', 'Family', 'Work & Events', 'Other'];
  const cleanCategory = allowedCategories.includes(category ?? '') ? category! : 'Friends';
  const cleanColor = /^#[0-9A-Fa-f]{6}$/.test(coverColor ?? '') ? coverColor! : '#065F46';
  const groupId = db.transaction(() => {
    const newGroupId = Number(db.prepare('INSERT INTO groups (name, description, category, cover_color, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(cleanName, (description ?? '').trim(), cleanCategory, cleanColor, userId).lastInsertRowid);
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'admin')").run(newGroupId, userId);
    db.prepare("INSERT INTO group_finance_backfill_state(group_id,status,completed_at) VALUES (?,'ready',datetime('now'))").run(newGroupId);
    db.prepare("INSERT INTO group_finance_write_control(group_id,phase,settlement_mode,balances_ready) VALUES (?,'canonical','canonical',1)").run(newGroupId);
    db.prepare("INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary) VALUES (?, ?, 'group_created', 'group', ?, ?)")
      .run(newGroupId, userId, newGroupId, req.user!.fullName + ' created group "' + cleanName + '"');
    return newGroupId;
  })();
  res.status(201).json({ groupId });
});
groupsRouter.get('/invite/:token', (req, res) => {
  const token = (req.params.token ?? '').trim();
  if (!token) {
    res.status(404).json({ error: 'Invitation token is missing.' });
    return;
  }

  const inv = db
    .prepare(`
      SELECT i.id, i.group_id, i.channel, i.status, i.max_uses, i.use_count, i.expires_at,
             i.invitee_email, i.invitee_phone,
             g.name AS group_name, g.description AS group_description, g.category AS group_category,
             u.full_name AS inviter_name
      FROM invitations i
      JOIN groups g ON g.id = i.group_id
      JOIN users u ON u.id = i.invited_by
      WHERE i.token = ?
    `)
    .get(token) as
    | {
        id: number;
        group_id: number;
        channel: string;
        status: string;
        max_uses: number;
        use_count: number;
        expires_at: string;
        invitee_email: string | null;
        invitee_phone: string | null;
        group_name: string;
        group_description: string;
        group_category: string;
        inviter_name: string;
      }
    | undefined;

  if (!inv) {
    res.status(404).json({ error: 'Invitation link was not found or is invalid.' });
    return;
  }

  const isExpired = parseSqliteUtcMs(inv.expires_at) <= Date.now();
  const isExhausted = inv.use_count >= inv.max_uses;
  const effectiveStatus =
    inv.status === 'pending' && isExpired
      ? 'expired'
      : inv.status === 'pending' && isExhausted
      ? 'accepted'
      : inv.status;
  const valid = inv.status === 'pending' && !isExpired && !isExhausted;

  let reason = '';
  if (!valid) {
    if (effectiveStatus === 'expired') reason = 'This invitation link has expired. Ask a group member for a new invite.';
    else if (effectiveStatus === 'revoked') reason = 'This invitation has been revoked by a group admin.';
    else if (effectiveStatus === 'declined') reason = 'This invitation was already declined.';
    else reason = 'This invitation has already been used.';
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    valid,
    status: effectiveStatus,
    reason,
    channel: inv.channel,
    requiresEmailMatch: Boolean(inv.invitee_email),
    groupId: inv.group_id,
    groupName: inv.group_name,
    groupCategory: inv.group_category,
    inviterName: inv.inviter_name,
    expiresAt: inv.expires_at,
  });
});

function setGuestSessionCookie(req: import('express').Request, res: import('express').Response, rawToken: string, maxAgeMs: number): void {
  const secure = Boolean(req.secure || process.env.NODE_ENV === 'production');
  res.cookie('settleup_guest_sid', rawToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/groups',
    maxAge: maxAgeMs,
  });
}

function clearGuestSessionCookie(req: import('express').Request, res: import('express').Response): void {
  const secure = Boolean(req.secure || process.env.NODE_ENV === 'production');
  res.clearCookie('settleup_guest_sid', { httpOnly: true, secure, sameSite: 'lax', path: '/api/groups' });
}

function setGuestFinanceClaimCookie(req: import('express').Request, res: import('express').Response, token: string): void {
  const secure = Boolean(req.secure || process.env.NODE_ENV === 'production');
  res.cookie('settleup_guest_finance_claim', token, {
    httpOnly: true, secure, sameSite: 'lax', path: '/api/groups',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function clearGuestFinanceClaimCookie(req: import('express').Request, res: import('express').Response): void {
  const secure = Boolean(req.secure || process.env.NODE_ENV === 'production');
  res.clearCookie('settleup_guest_finance_claim', { httpOnly: true, secure, sameSite: 'lax', path: '/api/groups' });
}

function activeGuestSession(rawToken: string) {
  return db.prepare(`
    SELECT gs.id, gs.group_id, gs.invitation_id, gs.guest_member_id
    FROM guest_sessions gs
    JOIN invitations i ON i.id = gs.invitation_id AND i.group_id = gs.group_id
    JOIN groups g ON g.id = gs.group_id
    WHERE gs.token_hash = ? AND datetime(gs.expires_at) > datetime('now')
      AND i.status = 'pending' AND i.use_count < i.max_uses AND datetime(i.expires_at) > datetime('now')
  `).get(hashToken(rawToken)) as { id: number; group_id: number; invitation_id: number; guest_member_id: number | null } | undefined;
}

function buildGuestGroupPayload(groupId: number, guestMemberId: number | null = null) {
  const group = db.prepare('SELECT id, name, description, category FROM groups WHERE id = ?').get(groupId) as { id: number; name: string; description: string; category: string } | undefined;
  if (!group) return null;
  const control=db.prepare(`SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready'`).get(groupId);
  if(control){
    const finance=readCanonicalGroupFinance(groupId);
    const members=finance.members.map((member:any)=>({id:member.userId,guest_member_id:member.guestMemberId,full_name:member.fullName,role:member.role,joined_at:member.joinedAt,is_guest:member.kind==='guest'?1:0}));
    const expenses=finance.expenses.map((expense:any)=>({id:expense.canonicalId,canonical_id:expense.canonicalId,title:expense.title,description:expense.description,notes:expense.notes,category:expense.category,
      split_method:expense.split_method,total_paise:expense.total_paise,expense_date:expense.expense_date,payer_name:expense.payerName,
      creator_name:expense.creator_name??'',
      paidBy:expense.paidBy,shares:(expense.shares??[]).map((share:any)=>({full_name:share.display_name_snapshot,owed_paise:share.owed_paise})),
      items:(expense.items??[]).map((item:any)=>({...item,consumers:(item.consumers??[]).map((consumer:any)=>consumer.display_name_snapshot).join(', ')}))}));
    const settlements=finance.settlements.map((settlement:any)=>({id:settlement.canonicalId,canonical_id:settlement.canonicalId,amount_paise:settlement.amount_paise,status:settlement.status,created_at:settlement.created_at,
      payer_name:settlement.payerName,receiver_name:settlement.receiverName,confirmationProvenance:settlement.confirmationProvenance}));
    const activity=db.prepare(`SELECT a.action,a.entity_type,a.summary,a.created_at,u.full_name AS actor_name FROM activity_logs a JOIN users u ON u.id=a.user_id
      WHERE a.group_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 30`).all(groupId);
    const totals=new Map<string,number>();for(const expense of finance.expenses){const category=expense.category??'Other',amount=(totals.get(category)||0)+expense.total_paise;if(!Number.isSafeInteger(amount))throw new Error('Canonical analytics exceed the safe integer range.');totals.set(category,amount);}
    const guestMember=guestMemberId?db.prepare('SELECT display_name FROM guest_members WHERE id=? AND group_id=? AND linked_user_id IS NULL').get(guestMemberId,groupId) as {display_name:string}|undefined:undefined;
    return {group,members,guestMember:guestMember?{name:guestMember.display_name}:null,expenses,
      balances:{members:finance.members.map((member:any)=>({fullName:member.fullName,paidPaise:member.paidPaise,owedPaise:member.owedPaise,netPaise:member.netPaise,kind:member.kind,userId:member.userId,guestMemberId:member.guestMemberId})),
        transfers:finance.transfers.map((transfer:any)=>({fromName:transfer.from.name,toName:transfer.to.name,amountPaise:transfer.amountPaise,from:transfer.from,to:transfer.to})),
        totalExpenditurePaise:finance.totalExpenditurePaise,confirmedSettledPaise:finance.confirmedSettledPaise},settlements,activity,
      analytics:{expenseCount:finance.expenses.length,categoryTotals:[...totals].map(([category,total_paise])=>({category,total_paise}))},readOnly:true as const};
  }
  const members = db.prepare(`
    SELECT u.id, NULL AS guest_member_id, u.full_name, gm.role, gm.joined_at, 0 AS is_guest
    FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ?
    UNION ALL
    SELECT NULL AS id, guest.id AS guest_member_id, guest.display_name AS full_name, 'guest' AS role, guest.joined_at, 1 AS is_guest
    FROM guest_members guest WHERE guest.group_id = ? AND guest.linked_user_id IS NULL
    ORDER BY joined_at, id
  `).all(groupId, groupId);
  const expenses = db.prepare(`SELECT e.id, e.title, e.description, e.notes, e.category, e.split_method, e.total_paise, e.expense_date, payer.full_name AS payer_name, creator.full_name AS creator_name FROM expenses e JOIN users payer ON payer.id = e.paid_by_user_id JOIN users creator ON creator.id = e.created_by_user_id WHERE e.group_id = ? ORDER BY e.expense_date DESC, e.id DESC`).all(groupId) as Array<{ id: number; title: string; description: string; notes: string; category: string; split_method: string; total_paise: number; expense_date: string; payer_name: string; creator_name: string }>;
  const detailedExpenses = expenses.map((expense) => ({
    ...expense,
    shares: db.prepare(`SELECT u.full_name, es.owed_paise FROM expense_splits es JOIN users u ON u.id = es.user_id WHERE es.expense_id = ? ORDER BY es.owed_paise DESC`).all(expense.id),
    items: db.prepare(`SELECT ei.id, ei.name, ei.unit_price_paise, ei.quantity, ei.total_paise, GROUP_CONCAT(u.full_name, ', ') AS consumers FROM expense_items ei LEFT JOIN item_consumers ic ON ic.item_id = ei.id LEFT JOIN users u ON u.id = ic.user_id WHERE ei.expense_id = ? GROUP BY ei.id ORDER BY ei.id`).all(expense.id),
  }));
  const settlements = db.prepare(`SELECT s.id, s.amount_paise, s.status, s.created_at, payer.full_name AS payer_name, receiver.full_name AS receiver_name FROM settlements s JOIN users payer ON payer.id = s.payer_user_id JOIN users receiver ON receiver.id = s.receiver_user_id WHERE s.group_id = ? ORDER BY s.created_at DESC, s.id DESC`).all(groupId);
  const activity = db.prepare(`SELECT a.action, a.entity_type, a.summary, a.created_at, u.full_name AS actor_name FROM activity_logs a JOIN users u ON u.id = a.user_id WHERE a.group_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 30`).all(groupId);
  const balances = computeGroupBalances(groupId);
  const guestBalances = (members as Array<{ id: number; full_name: string; is_guest: number }>).filter((member) => member.is_guest).map((member) => ({
    fullName: member.full_name, paidPaise: 0, owedPaise: 0, netPaise: 0,
  }));
  const categoryTotals = db.prepare(`SELECT category, SUM(total_paise) AS total_paise FROM expenses WHERE group_id = ? AND archived_at IS NULL GROUP BY category ORDER BY total_paise DESC`).all(groupId);
  const guestMember = guestMemberId ? db.prepare('SELECT display_name FROM guest_members WHERE id = ? AND group_id = ? AND linked_user_id IS NULL').get(guestMemberId, groupId) as { display_name: string } | undefined : undefined;
  return {
    group, members, guestMember: guestMember ? { name: guestMember.display_name } : null, expenses: detailedExpenses,
    balances: { members: [...balances.members.map((member) => ({ fullName: member.fullName, paidPaise: member.paidPaise, owedPaise: member.owedPaise, netPaise: member.netPaise })), ...guestBalances], transfers: balances.transfers.map((transfer) => ({ fromName: transfer.fromName, toName: transfer.toName, amountPaise: transfer.amountPaise })), totalExpenditurePaise: balances.totalExpenditurePaise, confirmedSettledPaise: balances.confirmedSettledPaise },
    settlements, activity, analytics: { expenseCount: expenses.length, categoryTotals }, readOnly: true as const,
  };
}

groupsRouter.post('/invite/:token/guest-session', guestGroupViewLimiter, (req, res) => {
  const token = (req.params.token ?? '').trim();
  const invitation = db.prepare('SELECT id, group_id, status, max_uses, use_count, expires_at FROM invitations WHERE token = ?').get(token) as { id: number; group_id: number; status: string; max_uses: number; use_count: number; expires_at: string } | undefined;
  if (!invitation || invitation.status !== 'pending' || invitation.use_count >= invitation.max_uses || parseSqliteUtcMs(invitation.expires_at) <= Date.now()) {
    res.status(403).json({ error: 'This guest invitation is invalid, expired, revoked, or already used.' });
    return;
  }
  const currentToken = (req.cookies as Record<string, string> | undefined)?.settleup_guest_sid;
  if (currentToken) {
    const current = db.prepare(`SELECT id FROM guest_sessions WHERE token_hash = ? AND invitation_id = ? AND group_id = ? AND datetime(expires_at) > datetime('now')`)
      .get(hashToken(currentToken), invitation.id, invitation.group_id);
    if (current) { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true }); return; }
  }
  const rawSessionToken = generateOpaqueToken(32);
  const expiryMs = Math.min(Date.now() + 12 * 60 * 60 * 1000, parseSqliteUtcMs(invitation.expires_at));
  const expirySql = new Date(expiryMs).toISOString().slice(0, 19).replace('T', ' ');
  db.prepare('DELETE FROM guest_sessions WHERE datetime(expires_at) <= datetime(\'now\')').run();
  db.prepare('INSERT INTO guest_sessions (token_hash, invitation_id, group_id, expires_at) VALUES (?, ?, ?, ?)').run(hashToken(rawSessionToken), invitation.id, invitation.group_id, expirySql);
  setGuestSessionCookie(req, res, rawSessionToken, Math.max(0, expiryMs - Date.now()));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, expiresAt: expirySql });
});

groupsRouter.post('/guest-session/join', guestGroupViewLimiter, (req, res) => {
  const rawToken = (req.cookies as Record<string, string> | undefined)?.settleup_guest_sid;
  const session = rawToken ? activeGuestSession(rawToken) : undefined;
  if (!session) { res.status(410).json({ error: 'This guest invitation has expired or is no longer available. Reopen a valid invitation.' }); return; }
  const cleanName = String((req.body as { name?: unknown }).name ?? '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 80 || /[<>\u0000-\u001f\u007f]/.test(cleanName)) {
    res.status(400).json({ error: 'Enter a name between 2 and 80 characters.' });
    return;
  }
  db.transaction(() => {
    db.prepare(`INSERT INTO guest_members (group_id, source_session_id, display_name)
      SELECT group_id, id, ? FROM guest_sessions WHERE id = ? AND guest_member_id IS NULL
      ON CONFLICT(source_session_id) DO NOTHING`).run(cleanName, session.id);
    db.prepare(`UPDATE guest_sessions SET guest_member_id = (SELECT id FROM guest_members WHERE source_session_id = ?)
      WHERE id = ? AND guest_member_id IS NULL`).run(session.id, session.id);
  })();
  const member = db.prepare('SELECT id, display_name FROM guest_members WHERE source_session_id = ?').get(session.id) as { id: number; display_name: string } | undefined;
  if (!member) { res.status(409).json({ error: 'Unable to join this group. Reopen the invitation and try again.' }); return; }
  db.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, guest_member_id, event_type, event_key)
    VALUES (?, ?, ?, 'accepted', ?)`).run(session.invitation_id, session.group_id, member.id, `accepted-guest:${session.invitation_id}:${member.id}`);
  db.prepare(`INSERT OR IGNORE INTO invitation_events (invitation_id, group_id, guest_member_id, event_type, event_key)
    VALUES (?, ?, ?, 'member_joined', ?)`).run(session.invitation_id, session.group_id, member.id, `joined-guest:${session.invitation_id}:${member.id}`);
  const guestLinked = db.prepare('SELECT linked_user_id FROM guest_members WHERE id = ?').get(member.id) as { linked_user_id: number | null };
  if (guestLinked.linked_user_id === null) {
    const claim = generateOpaqueToken(32);
    db.prepare(`INSERT INTO guest_finance_claims (guest_member_id,token_hash,expires_at)
      VALUES (?,?,datetime('now','+30 days'))
      ON CONFLICT(guest_member_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at
      WHERE guest_finance_claims.consumed_at IS NULL AND guest_finance_claims.reserved_user_id IS NULL`)
      .run(member.id, hashToken(claim));
    const claimIssued = db.prepare('SELECT token_hash FROM guest_finance_claims WHERE guest_member_id = ? AND token_hash = ?').get(member.id, hashToken(claim));
    if (claimIssued) setGuestFinanceClaimCookie(req, res, claim);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, groupId: session.group_id, guest: { id: member.id, name: member.display_name } });
});

groupsRouter.get('/guest-session/view', guestGroupViewLimiter, (req, res) => {
  const rawToken = (req.cookies as Record<string, string> | undefined)?.settleup_guest_sid;
  if (!rawToken) { res.status(401).json({ error: 'Guest session is missing. Reopen your invitation link.' }); return; }
  const session = activeGuestSession(rawToken);
  if (!session) {
    clearGuestSessionCookie(req, res);
    res.status(401).json({ error: 'Guest access has expired or the invitation was revoked.' });
    return;
  }
  const payload = buildGuestGroupPayload(session.group_id, session.guest_member_id);
  if (!payload) { clearGuestSessionCookie(req, res); res.status(404).json({ error: 'The invited group no longer exists.' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json(payload);
});

groupsRouter.post('/guest-session/convert', requireAuth, (req: AuthedRequest, res) => {
  const rawClaim = (req.cookies as Record<string, string> | undefined)?.settleup_guest_finance_claim;
  if (!rawClaim) { res.status(404).json({ error: 'No guest financial claim is available.' }); return; }
  const claimHash = hashToken(rawClaim);
  const userId = req.user!.id;
  const claim = db.prepare(`SELECT c.*,g.group_id,g.display_name,g.linked_user_id
    FROM guest_finance_claims c JOIN guest_members g ON g.id=c.guest_member_id
    WHERE c.token_hash=? AND datetime(c.expires_at)>datetime('now')`).get(claimHash) as
    { guest_member_id: number; group_id: number; display_name: string; linked_user_id: number | null; reserved_user_id: number | null; converted_user_id: number | null; consumed_at: string | null } | undefined;
  if (!claim) { res.status(410).json({ error: 'Guest financial claim has expired or is invalid.' }); return; }
  if (claim.linked_user_id !== null && claim.linked_user_id !== userId) { res.status(409).json({ error: 'This guest identity is already linked to another account.' }); return; }
  if (claim.reserved_user_id !== null && claim.reserved_user_id !== userId) { res.status(409).json({ error: 'This guest claim is reserved for another account.' }); return; }
  if (claim.consumed_at !== null && claim.converted_user_id !== userId) { res.status(409).json({ error: 'This guest claim has already been consumed.' }); return; }
  const existing = getMembership(claim.group_id, userId);
  const converted = db.transaction(() => {
    const control = db.prepare("SELECT phase,settlement_mode,balances_ready FROM group_finance_write_control WHERE group_id=?").get(claim.group_id) as {phase:string;settlement_mode:string;balances_ready:number}|undefined;
    const backfill=db.prepare("SELECT status FROM group_finance_backfill_state WHERE group_id=?").get(claim.group_id) as {status:string}|undefined;
    const canonicalReady=control?.phase==='canonical'&&control.settlement_mode==='canonical'&&control.balances_ready===1&&backfill?.status==='ready';
    const legacyReady=control?.phase==='legacy'&&control.settlement_mode==='legacy';
    if(canonicalReady){
      const idempotencyKey=`guest-conversion:${claim.guest_member_id}`;
      const requestHash=createHash('sha256').update(JSON.stringify({groupId:claim.group_id,guestMemberId:claim.guest_member_id,userId,claimHash})).digest('hex');
      const prior=db.prepare(`SELECT request_hash,result_json FROM group_finance_write_operations
        WHERE group_id=? AND actor_user_id=? AND idempotency_key=? AND operation_type='guest_conversion'`).get(claim.group_id,userId,idempotencyKey) as {request_hash:string;result_json:string|null}|undefined;
      if(prior){
        if(prior.request_hash!==requestHash)throw Object.assign(new Error('Guest conversion operation conflicts with a previous request.'),{status:409});
        if(prior.result_json)return {...JSON.parse(prior.result_json),replayed:true};
        throw Object.assign(new Error('Guest conversion outcome requires reviewed recovery.'),{status:409,code:'GUEST_CONVERSION_REVIEW_REQUIRED'});
      }
      const attempt=randomUUID();
      const operationWhere="group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND attempt_token=? AND operation_type='guest_conversion'";
      const operation=db.prepare(`INSERT INTO group_finance_write_operations(group_id,actor_user_id,idempotency_key,request_hash,attempt_token,operation_type)
        SELECT ?,?,?,?,?,'guest_conversion' WHERE EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
          WHERE c.group_id=? AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
        AND EXISTS(SELECT 1 FROM guest_finance_claims c WHERE c.guest_member_id=? AND c.token_hash=? AND c.consumed_at IS NULL
          AND datetime(c.expires_at)>datetime('now') AND (c.reserved_user_id IS NULL OR c.reserved_user_id=?))
        AND EXISTS(SELECT 1 FROM guest_members g WHERE g.id=? AND g.group_id=? AND (g.linked_user_id IS NULL OR g.linked_user_id=?))
        ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`).run(claim.group_id,userId,idempotencyKey,requestHash,attempt,claim.group_id,claim.guest_member_id,claimHash,userId,claim.guest_member_id,claim.group_id,userId);
      if(operation.changes!==1){
        const replay=db.prepare("SELECT request_hash,result_json FROM group_finance_write_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?").get(claim.group_id,userId,idempotencyKey) as any;
        if(replay?.request_hash===requestHash&&replay.result_json)return {...JSON.parse(replay.result_json),replayed:true};
        throw Object.assign(new Error('Guest claim is no longer available for this account.'),{status:409});
      }
      const memberWhere=`EXISTS(SELECT 1 FROM group_finance_write_operations WHERE ${operationWhere})`;
      db.prepare(`INSERT OR IGNORE INTO group_members(group_id,user_id,role) SELECT ?,?,'member' WHERE ${memberWhere}`)
        .run(claim.group_id,userId,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      db.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot) SELECT ?,?,? WHERE ${memberWhere}
        ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`).run(claim.group_id,userId,req.user!.fullName,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      db.prepare(`INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
        SELECT g.group_id,g.id,g.display_name FROM guest_members g WHERE g.id=? AND g.group_id=? AND ${memberWhere}
        ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`).run(claim.guest_member_id,claim.group_id,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      db.prepare(`UPDATE group_financial_participants SET canonical_participant_id=(SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?),updated_at=datetime('now')
        WHERE group_id=? AND guest_member_id=? AND id<>(SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?) AND ${memberWhere}`)
        .run(claim.group_id,userId,claim.group_id,claim.guest_member_id,claim.group_id,userId,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      const linked=db.prepare(`UPDATE guest_members SET linked_user_id=? WHERE id=? AND group_id=? AND (linked_user_id IS NULL OR linked_user_id=?) AND ${memberWhere}`)
        .run(userId,claim.guest_member_id,claim.group_id,userId,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      if(linked.changes!==1)throw new Error('Guest identity link conflict.');
      const consumed=db.prepare(`UPDATE guest_finance_claims SET reserved_user_id=?,reserved_at=COALESCE(reserved_at,datetime('now')),consumed_at=datetime('now'),converted_user_id=?
        WHERE guest_member_id=? AND token_hash=? AND consumed_at IS NULL AND (reserved_user_id IS NULL OR reserved_user_id=?) AND ${memberWhere}`)
        .run(userId,userId,claim.guest_member_id,claimHash,userId,claim.group_id,userId,idempotencyKey,requestHash,attempt);
      if(consumed.changes!==1)throw new Error('Guest claim was consumed by another conversion.');
      const result={ok:true,groupId:claim.group_id,alreadyMember:Boolean(existing)};
      const valid=db.prepare(`SELECT 1 FROM guest_members g JOIN group_members gm ON gm.group_id=g.group_id AND gm.user_id=g.linked_user_id
        JOIN group_financial_participants gp ON gp.group_id=g.group_id AND gp.guest_member_id=g.id
        JOIN group_financial_participants up ON up.group_id=g.group_id AND up.user_id=g.linked_user_id AND gp.canonical_participant_id=up.id
        JOIN guest_finance_claims c ON c.guest_member_id=g.id AND c.converted_user_id=g.linked_user_id AND c.consumed_at IS NOT NULL
        WHERE g.id=? AND g.group_id=? AND g.linked_user_id=?`).get(claim.guest_member_id,claim.group_id,userId);
      if(!valid)throw new Error('Guest conversion did not reconcile its canonical identities.');
      const saved=db.prepare(`UPDATE group_finance_write_operations SET result_json=? WHERE ${operationWhere}`).run(JSON.stringify(result),claim.group_id,userId,idempotencyKey,requestHash,attempt);
      if(saved.changes!==1)throw new Error('Guest conversion result could not be recorded.');
      return result;
    }
    if(!legacyReady)return false;
    assertLegacyFinanceWritable(claim.group_id);
    const reserved = db.prepare(`UPDATE guest_finance_claims SET reserved_user_id=?,reserved_at=COALESCE(reserved_at,datetime('now'))
      WHERE guest_member_id=? AND token_hash=? AND consumed_at IS NULL AND datetime(expires_at)>datetime('now')
      AND (reserved_user_id IS NULL OR reserved_user_id=?)`).run(userId, claim.guest_member_id, claimHash, userId);
    if (reserved.changes === 0 && claim.consumed_at === null) throw new Error('Guest claim reservation conflict.');
    db.prepare("INSERT OR IGNORE INTO group_members (group_id,user_id,role) VALUES (?,?,'member')").run(claim.group_id,userId);
    db.prepare(`INSERT INTO group_financial_participants(group_id,user_id,display_name_snapshot)
      VALUES (?,?,?) ON CONFLICT(group_id,user_id) WHERE user_id IS NOT NULL DO NOTHING`)
      .run(claim.group_id,userId,req.user!.fullName);
    const canonical = db.prepare('SELECT id FROM group_financial_participants WHERE group_id=? AND user_id=?').get(claim.group_id,userId) as {id:number};
    db.prepare(`INSERT INTO group_financial_participants(group_id,guest_member_id,display_name_snapshot)
      VALUES (?,?,?) ON CONFLICT(group_id,guest_member_id) WHERE guest_member_id IS NOT NULL DO NOTHING`)
      .run(claim.group_id,claim.guest_member_id,claim.display_name);
    db.prepare(`UPDATE group_financial_participants SET canonical_participant_id=?,updated_at=datetime('now')
      WHERE group_id=? AND guest_member_id=? AND id<>?`).run(canonical.id,claim.group_id,claim.guest_member_id,canonical.id);
    const linked = db.prepare(`UPDATE guest_members SET linked_user_id=? WHERE id=? AND group_id=?
      AND (linked_user_id IS NULL OR linked_user_id=?)`).run(userId,claim.guest_member_id,claim.group_id,userId);
    if (linked.changes === 0 && claim.linked_user_id !== userId) throw new Error('Guest identity link conflict.');
    if (claim.consumed_at === null) {
      const consumed = db.prepare(`UPDATE guest_finance_claims SET consumed_at=datetime('now'),converted_user_id=?
        WHERE guest_member_id=? AND token_hash=? AND reserved_user_id=? AND consumed_at IS NULL`).run(userId,claim.guest_member_id,claimHash,userId);
      if (consumed.changes !== 1) throw new Error('Guest claim was consumed by another conversion.');
    }
    return true;
  }).immediate();
  if (!converted) { res.status(409).json({error:'Guest conversion is paused while this group reconciles financial history.',code:'FINANCE_TRANSITION_RETRY'}); return; }
  clearGuestSessionCookie(req, res);
  clearGuestFinanceClaimCookie(req, res);
  res.setHeader('Cache-Control', 'no-store');
  res.json(typeof converted==='object' ? converted : { ok: true, groupId: claim.group_id, alreadyMember: Boolean(existing) });
});

groupsRouter.post('/invite/:token/accept', requireAuth, (req: AuthedRequest, res) => {
  const token = (req.params.token ?? '').trim();
  const userId = req.user!.id;

  const inv = db
    .prepare(`
      SELECT i.*, g.name AS group_name
      FROM invitations i
      JOIN groups g ON g.id = i.group_id
      WHERE i.token = ?
    `)
    .get(token) as
    | {
        id: number;
        group_id: number;
        invited_by: number;
        invitee_email: string | null;
        invitee_phone: string | null;
        channel: string;
        status: string;
        max_uses: number;
        use_count: number;
        expires_at: string;
        group_name: string;
      }
    | undefined;

  if (!inv) {
    res.status(404).json({ error: 'Invitation not found.' });
    return;
  }

  if (inv.status === 'revoked') {
    res.status(400).json({ error: 'This invitation has been revoked by a group admin.' });
    return;
  }
  if (inv.status === 'declined') {
    res.status(400).json({ error: 'This invitation was declined and can no longer be accepted.' });
    return;
  }
  if (inv.status === 'accepted' || inv.use_count >= inv.max_uses) {
    res.status(400).json({ error: 'This invitation has already been accepted or reached its usage limit.' });
    return;
  }
  if (parseSqliteUtcMs(inv.expires_at) <= Date.now()) {
    db.prepare("UPDATE invitations SET status = 'expired' WHERE id = ? AND status = 'pending'").run(inv.id);
    res.status(400).json({ error: 'This invitation link has expired.' });
    return;
  }

  if (inv.invitee_email && inv.invitee_email.toLowerCase() !== req.user!.email.toLowerCase()) {
    res.status(403).json({
      error: `This email invitation was issued for a different email address than your signed-in account (${req.user!.email}). Please sign in with the invited email or ask for a shareable QR/WhatsApp link.`,
    });
    return;
  }

  const existing = getMembership(inv.group_id, userId);
  if (existing) {
    res.json({ groupId: inv.group_id, groupName: inv.group_name, alreadyMember: true });
    return;
  }

  db.transaction(() => {
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')").run(
      inv.group_id,
      userId
    );
    const nextUses = inv.use_count + 1;
    const markAccepted = nextUses >= inv.max_uses;
    db.prepare(`
      UPDATE invitations
      SET use_count = ?,
          status = CASE WHEN ? THEN 'accepted' ELSE status END,
          accepted_by_user_id = ?,
          accepted_at = datetime('now')
      WHERE id = ?
    `).run(nextUses, markAccepted ? 1 : 0, userId, inv.id);

    db.prepare(`
      INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
      VALUES (?, ?, 'member_joined', 'group', ?, ?)
    `).run(
      inv.group_id,
      userId,
      inv.group_id,
      `${req.user!.fullName} joined the group via ${inv.channel} invitation`
    );
    recordInvitationEvent(inv.id, inv.group_id, userId, 'accepted', `accepted:${inv.id}:${userId}`);
    recordInvitationEvent(inv.id, inv.group_id, userId, 'member_joined', `joined:${inv.id}:${userId}`);

    if (inv.invited_by !== userId) {
      db.prepare(`
        INSERT INTO notifications (user_id, group_id, type, title, message, link_path)
        VALUES (?, ?, 'invite_accepted', 'Invitation accepted', ?, '/groups')
      `).run(inv.invited_by, inv.group_id, `${req.user!.fullName} accepted your invitation to join "${inv.group_name}".`);
    }
  })();

  res.json({ groupId: inv.group_id, groupName: inv.group_name, alreadyMember: false });
});

groupsRouter.post('/invite/:token/decline', inviteDeclineLimiter, (req, res) => {
  const token = (req.params.token ?? '').trim();
  const inv = db.prepare('SELECT id, max_uses, use_count, status, expires_at FROM invitations WHERE token = ?').get(token) as
    | { id: number; max_uses: number; use_count: number; status: string; expires_at: string }
    | undefined;

  if (!inv) {
    res.status(404).json({ error: 'Invitation not found.' });
    return;
  }

  if (inv.status !== 'pending' || inv.use_count >= inv.max_uses) {
    res.status(400).json({ error: 'This invitation is no longer pending.' });
    return;
  }
  if (parseSqliteUtcMs(inv.expires_at) <= Date.now()) {
    db.prepare("UPDATE invitations SET status = 'expired' WHERE id = ? AND status = 'pending'").run(inv.id);
    res.status(400).json({ error: 'This invitation has expired.' });
    return;
  }
  // A decline can only be applied to a personal, single-use invitation.
  if (inv.max_uses === 1) {
    db.prepare("UPDATE invitations SET status = 'declined', declined_at = datetime('now') WHERE id = ?").run(inv.id);
  }

  res.json({ ok: true });
});

groupsRouter.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const userId = req.user!.id;

  const membership = getMembership(groupId, userId);
  if (!membership) {
    res.status(403).json({ error: 'Access denied. You are not a member of this group.' });
    return;
  }

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as
    | {
        id: number;
        name: string;
        description: string;
        category: string;
        cover_color: string;
        created_by: number;
        is_archived: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const { members, transfers, totalExpenditurePaise, confirmedSettledPaise } = computeGroupBalances(groupId);

  const memberRoles = db
    .prepare('SELECT user_id, role, joined_at FROM group_members WHERE group_id = ?')
    .all(groupId) as Array<{ user_id: number; role: string; joined_at: string }>;
  const roleMap = new Map(memberRoles.map((r) => [r.user_id, r]));

  const expenses = db
    .prepare(`
      SELECT e.*, payer.full_name AS payer_name, creator.full_name AS creator_name
      FROM expenses e
      JOIN users payer ON payer.id = e.paid_by_user_id
      JOIN users creator ON creator.id = e.created_by_user_id
      WHERE e.group_id = ?
      ORDER BY e.expense_date DESC, e.id DESC
    `)
    .all(groupId) as Array<{
    id: number;
    title: string;
    description: string;
    category: string;
    split_method: string;
    total_paise: number;
    expense_date: string;
    paid_by_user_id: number;
    payer_name: string;
    creator_name: string;
  }>;

  const rawInvitations = db
    .prepare(`
      SELECT id, invitee_email, invitee_phone, channel, token, status, delivery_status,
             delivery_error, max_uses, use_count, expires_at, created_at, last_sent_at
      FROM invitations
      WHERE group_id = ?
      ORDER BY created_at DESC, id DESC
    `)
    .all(groupId) as Array<{
    id: number;
    invitee_email: string | null;
    invitee_phone: string | null;
    channel: string;
    token: string;
    status: string;
    delivery_status: string;
    delivery_error: string | null;
    max_uses: number;
    use_count: number;
    expires_at: string;
    created_at: string;
    last_sent_at: string | null;
  }>;

  const nowMs = Date.now();
  const baseUrl = canonicalAppUrl();
  const invitations = rawInvitations.map((inv) => {
    const expired = inv.status === 'pending' && parseSqliteUtcMs(inv.expires_at) <= nowMs;
    const effectiveStatus = expired ? 'expired' : inv.status;
    return {
      ...inv,
      status: effectiveStatus,
      inviteUrl: baseUrl ? `${baseUrl}/guest-group?invite=${inv.token}` : null,
    };
  });

  const activeQrInvite = invitations.find(
    (inv) =>
      inv.status === 'pending' &&
      !inv.invitee_email &&
      !inv.invitee_phone &&
      Boolean(inv.inviteUrl) &&
      inv.use_count < inv.max_uses
  );

  const inviteQrDataUrl = activeQrInvite
    ? await QRCode.toDataURL(activeQrInvite.inviteUrl!, {
        width: 260,
        margin: 1,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      })
    : null;

  const activities = db
    .prepare(`
      SELECT a.*, u.full_name AS actor_name
      FROM activity_logs a
      JOIN users u ON u.id = a.user_id
      WHERE a.group_id = ?
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 30
    `)
    .all(groupId);

  const settlements = db
    .prepare(`
      SELECT s.*, p.full_name AS payer_name, r.full_name AS receiver_name
      FROM settlements s
      JOIN users p ON p.id = s.payer_user_id
      JOIN users r ON r.id = s.receiver_user_id
      WHERE s.group_id = ?
      ORDER BY s.created_at DESC, s.id DESC
    `)
    .all(groupId);

  const invitationEvents = db.prepare(`
    SELECT ie.id, ie.invitation_id, ie.event_type, ie.created_at,
           ie.actor_user_id, ie.guest_member_id,
           COALESCE(u.full_name, gm.display_name) AS actor_name
    FROM invitation_events ie
    LEFT JOIN users u ON u.id = ie.actor_user_id
    LEFT JOIN guest_members gm ON gm.id = ie.guest_member_id
    WHERE ie.group_id = ? ORDER BY ie.created_at DESC, ie.id DESC LIMIT 100
  `).all(groupId);

  const guestMemberRows = db.prepare(`SELECT id, display_name, joined_at FROM guest_members
    WHERE group_id = ? AND linked_user_id IS NULL ORDER BY joined_at, id`).all(groupId) as Array<{ id: number; display_name: string; joined_at: string }>;
  const workspaceMembers = [
    ...members.map((member) => ({
      ...member,
      role: roleMap.get(member.userId)?.role ?? 'member',
      joinedAt: roleMap.get(member.userId)?.joined_at ?? '',
      isGuest: false,
    })),
    ...guestMemberRows.map((member) => ({
      userId: null, guestMemberId: member.id, fullName: member.display_name, email: '', upiId: null, avatarUrl: null,
      role: 'guest', isGuest: true, joinedAt: member.joined_at,
      paidPaise: 0, owedPaise: 0, netPaise: 0,
      settlementsPaidPaise: 0, settlementsReceivedPaise: 0, pendingIncomingPaise: 0,
    })),
  ];

  res.json({
    group: {
      id: group.id,
      name: group.name,
      description: group.description,
      category: group.category,
      coverColor: group.cover_color,
      isArchived: group.is_archived === 1,
      myRole: membership.role,
      createdAt: group.created_at,
      totalExpenditurePaise,
      confirmedSettledPaise,
    },
    members: workspaceMembers,
    transfers,
    expenses,
    invitations,
    invitationEvents,
    inviteQrDataUrl,
    activeInviteUrl: activeQrInvite?.inviteUrl ?? null,
    activities,
    settlements,
  });
});

groupsRouter.patch('/:id', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const membership = getMembership(groupId, req.user!.id);
  if (!membership || membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can update group settings.' });
    return;
  }

  const { name, description, category, coverColor, isArchived } = req.body as {
    name?: string;
    description?: string;
    category?: string;
    coverColor?: string;
    isArchived?: boolean;
  };

  if (name !== undefined && name.trim().length < 2) {
    res.status(400).json({ error: 'Group name must be at least 2 characters.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as
    | { name: string; description: string; category: string; cover_color: string; is_archived: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  db.prepare(`
    UPDATE groups
    SET name = ?, description = ?, category = ?, cover_color = ?, is_archived = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    name !== undefined ? name.trim() : existing.name,
    description !== undefined ? description.trim() : existing.description,
    category !== undefined ? category : existing.category,
    coverColor !== undefined ? coverColor : existing.cover_color,
    isArchived !== undefined ? (isArchived ? 1 : 0) : existing.is_archived,
    groupId
  );

  db.prepare(`
    INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
    VALUES (?, ?, 'group_updated', 'group', ?, ?)
  `).run(groupId, req.user!.id, groupId, `${req.user!.fullName} updated group settings`);

  res.json({ ok: true });
});

groupsRouter.delete('/:id', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const membership = getMembership(groupId, req.user!.id);
  if (!membership || membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can delete this group.' });
    return;
  }

  const { members } = computeGroupBalances(groupId);
  const unsettled = members.some((m) => m.netPaise !== 0);
  if (unsettled) {
    res.status(400).json({
      error: 'Cannot delete a group with unsettled member balances. Settle balances or archive the group instead.',
    });
    return;
  }

  db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
  res.json({ ok: true });
});

groupsRouter.post('/:id/members', requireAuth, (_req: AuthedRequest, res) => {
  res.status(410).json({ error: 'Email-based member addition is unavailable. Use a group QR invitation or WhatsApp share.' });
});
groupsRouter.patch('/:id/members/:memberId/role', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const memberId = Number(req.params.memberId);
  const { role } = req.body as { role?: string };

  const myMembership = getMembership(groupId, req.user!.id);
  if (!myMembership || myMembership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can change member roles.' });
    return;
  }

  if (role !== 'admin' && role !== 'member') {
    res.status(400).json({ error: 'Invalid role.' });
    return;
  }

  if (memberId === req.user!.id && role !== 'admin') {
    const adminCount = (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ? AND role = 'admin'")
        .get(groupId) as { cnt: number }
    ).cnt;
    if (adminCount <= 1) {
      res.status(400).json({ error: 'Assign another admin before stepping down.' });
      return;
    }
  }

  db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?').run(
    role,
    groupId,
    memberId
  );
  res.json({ ok: true });
});

groupsRouter.delete('/:id/members/:memberId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const memberId = Number(req.params.memberId);

  const myMembership = getMembership(groupId, req.user!.id);
  if (!myMembership || (myMembership.role !== 'admin' && memberId !== req.user!.id)) {
    res.status(403).json({ error: 'Only group admins can remove other members.' });
    return;
  }

  const { members } = computeGroupBalances(groupId);
  const target = members.find((m) => m.userId === memberId);
  if (!target) {
    res.status(404).json({ error: 'Member not found in group.' });
    return;
  }

  if (target.netPaise !== 0) {
    res.status(400).json({
      error: `${target.fullName} has a non-zero balance in this group. Settle balances before removing.`,
    });
    return;
  }

  db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, memberId);
  db.prepare(`
    INSERT INTO activity_logs (group_id, user_id, action, entity_type, entity_id, summary)
    VALUES (?, ?, 'member_removed', 'user', ?, ?)
  `).run(groupId, req.user!.id, memberId, `${target.fullName} left or was removed from the group`);

  res.json({ ok: true });
});

groupsRouter.post('/:id/invitations/email', requireAuth, (_req: AuthedRequest, res) => {
  res.status(410).json({ error: 'Email invitations are unavailable. Use a group QR invitation or WhatsApp share.' });
});
groupsRouter.post('/:id/invitations/:inviteId/events', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const invitationId = Number(req.params.inviteId);
  if (!getMembership(groupId, req.user!.id)) { res.status(403).json({ error: 'Only group members can record invitation events.' }); return; }
  const invitation = db.prepare('SELECT id FROM invitations WHERE id = ? AND group_id = ?').get(invitationId, groupId);
  if (!invitation) { res.status(404).json({ error: 'Invitation not found.' }); return; }
  const eventType = req.body?.eventType;
  if (!['link_generated', 'whatsapp_share_initiated'].includes(eventType)) { res.status(400).json({ error: 'Unsupported invitation event.' }); return; }
  if (eventType === 'whatsapp_share_initiated' && req.body?.handoffInitiated !== true) { res.status(400).json({ error: 'WhatsApp handoff was not initiated.' }); return; }
  const suppliedKey = String(req.body?.eventKey ?? '');
  const eventKey = /^[a-f0-9-]{32,36}$/i.test(suppliedKey) ? `${eventType}:${invitationId}:${req.user!.id}:${suppliedKey}` : `${eventType}:${invitationId}:${req.user!.id}`;
  recordInvitationEvent(invitationId, groupId, req.user!.id, eventType, eventKey);
  res.json({ ok: true });
});

groupsRouter.post('/:id/invitations', requireAuth, async (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const membership = getMembership(groupId, req.user!.id);
  if (!membership) { res.status(403).json({ error: 'Only group members can create invitations.' }); return; }
  const body = req.body as { channel?: unknown; reuseExisting?: unknown; expiresInDays?: unknown };
  const requestedChannel = body.channel ?? 'qr';
  if (requestedChannel !== 'qr' && requestedChannel !== 'whatsapp') {
    res.status(400).json({ error: 'Only QR and WhatsApp invitations are available.' });
    return;
  }
  const group = db.prepare('SELECT name FROM groups WHERE id = ?').get(groupId) as { name: string } | undefined;
  if (!group) { res.status(404).json({ error: 'Group not found.' }); return; }
  const days = Math.min(90, Math.max(1, Number(body.expiresInDays ?? 14) || 14));
  const baseUrl = canonicalAppUrl();
  if (!baseUrl) { res.status(503).json({ error: 'Public APP_URL is not configured. Set it to the verified Cloudflare HTTPS origin before generating invitation links.' }); return; }
  let existing: { id: number; token: string; channel: string } | undefined;
  if (body.reuseExisting === true) {
    existing = db.prepare("SELECT id, token, channel FROM invitations WHERE group_id = ? AND invitee_email IS NULL AND invitee_phone IS NULL AND status = 'pending' AND use_count < max_uses AND datetime(expires_at) > datetime('now') ORDER BY id DESC LIMIT 1")
      .get(groupId) as { id: number; token: string; channel: string } | undefined;
  }
  const channel = requestedChannel;
  let inviteId: number;
  let token: string;
  if (existing) {
    inviteId = existing.id;
    token = existing.token;
    db.prepare("UPDATE invitations SET channel = ?, expires_at = datetime('now', '+' || ? || ' days'), delivery_status = 'manual_share', delivery_error = NULL WHERE id = ?").run(channel, days, inviteId);
  } else {
    token = generateOpaqueToken(16);
    inviteId = Number(db.prepare("INSERT INTO invitations (group_id, invited_by, channel, token, delivery_status, max_uses, expires_at) VALUES (?, ?, ?, ?, 'manual_share', ?, datetime('now', '+' || ? || ' days'))")
      .run(groupId, req.user!.id, channel, token, channel === 'qr' ? 25 : 10, days).lastInsertRowid);
  }
  const inviteUrl = baseUrl + '/guest-group?invite=' + token;
  const qrDataUrl = await QRCode.toDataURL(inviteUrl, { width: 260, margin: 1, color: { dark: '#0F172A', light: '#FFFFFF' } });
  const whatsappShareUrl = buildWhatsAppShareUrl(group.name, inviteUrl);
  res.status(existing ? 200 : 201).json({ invitationId: inviteId, reusedExistingInvite: Boolean(existing), channel, inviteUrl, qrDataUrl, whatsappShareUrl, deliveryStatus: 'manual_share', deliveryError: null });
});
groupsRouter.post('/:id/invitations/:inviteId/resend', requireAuth, async (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const inviteId = Number(req.params.inviteId);
  if (!getMembership(groupId, req.user!.id)) { res.status(403).json({ error: 'Only group members can resend invitations.' }); return; }
  const inv = db.prepare('SELECT i.*, g.name AS group_name FROM invitations i JOIN groups g ON g.id = i.group_id WHERE i.id = ? AND i.group_id = ?')
    .get(inviteId, groupId) as { id: number; invitee_email: string | null; invitee_phone: string | null; token: string; status: string; expires_at: string; group_name: string } | undefined;
  if (!inv) { res.status(404).json({ error: 'Invitation not found.' }); return; }
  if (inv.status !== 'pending' || parseSqliteUtcMs(inv.expires_at) <= Date.now()) {
    res.status(400).json({ error: 'Only active pending invitations can be resent.' }); return;
  }
  if (inv.invitee_email || inv.invitee_phone) {
    res.status(410).json({ error: 'This legacy targeted invitation cannot be resent. Create a new QR or WhatsApp invitation; its history remains preserved.' });
    return;
  }
  const baseUrl = canonicalAppUrl();
  if (!baseUrl) { res.status(503).json({ error: 'Public APP_URL is not configured. Set it to the verified Cloudflare HTTPS origin before resending invitations.' }); return; }
  const inviteUrl = baseUrl + '/guest-group?invite=' + inv.token;
  const qrDataUrl = await QRCode.toDataURL(inviteUrl, { width: 260, margin: 1, color: { dark: '#0F172A', light: '#FFFFFF' } });
  db.prepare("UPDATE invitations SET delivery_status = 'manual_share', delivery_error = NULL WHERE id = ?").run(inv.id);
  res.json({ inviteUrl, qrDataUrl, whatsappShareUrl: buildWhatsAppShareUrl(inv.group_name, inviteUrl), deliveryStatus: 'manual_share' });
});
groupsRouter.post('/:id/invitations/:inviteId/revoke', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.id);
  const inviteId = Number(req.params.inviteId);
  const membership = getMembership(groupId, req.user!.id);
  if (!membership || membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can revoke invitations.' });
    return;
  }

  db.prepare("UPDATE invitations SET status = 'revoked' WHERE id = ? AND group_id = ?").run(
    inviteId,
    groupId
  );
  res.json({ ok: true });
});

