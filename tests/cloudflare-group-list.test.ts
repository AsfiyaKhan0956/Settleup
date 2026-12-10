import assert from 'node:assert/strict';
import test from 'node:test';
import { handleGroups } from '../cloudflare/group.ts';

type UserRow = { id: number; full_name: string; email: string; phone: string | null; avatar_url: string | null };
type GroupRow = { id: number; name: string; description: string; category: string; cover_color: string; is_archived: number; created_at: string; updated_at: string };
type Membership = { group_id: number; user_id: number; role: string; joined_at: string };

class GroupListD1 {
  users = new Map<number, UserRow>();
  groups = new Map<number, GroupRow>();
  memberships: Membership[] = [];
  financeStates = new Map<number, { status: string }>();
  financeControls = new Map<number, { phase: string; settlement_mode: string; balances_ready: number }>();
  currentUserId = 1;
  nextGroupId = 1;

  prepare(sql: string) {
    const statement = {
      sql,
      values: [] as unknown[],
      bind: (...values: unknown[]) => { statement.values = values; return statement; },
      first: async <T,>() => this.first<T>(sql, statement.values),
      all: async <T,>() => ({ results: this.all<T>(sql, statement.values) }),
      run: async () => this.run(sql, statement.values),
    };
    return statement;
  }

  async batch(statements: Array<{ sql: string; values: unknown[] }>) {
    for (const statement of statements) await this.run(statement.sql, statement.values);
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }

  private async first<T>(sql: string, values: unknown[]): Promise<T | null> {
    if (sql.includes('FROM sessions')) return { user_id: this.currentUserId } as T;
    if (sql.includes('FROM users WHERE id = ?')) return (this.users.get(Number(values[0])) ?? null) as T | null;
    if (sql.includes('COUNT(*) AS cnt FROM expenses')) return { cnt: 0 } as T;
    if (sql.includes('SUM(total_paise) AS total FROM expenses')) return { total: null } as T;
    if (sql.includes('SUM(amount_paise) AS total FROM settlements')) return { total: null } as T;
    return null;
  }

  private async all<T>(sql: string, values: unknown[]): Promise<T[]> {
    if (sql.includes('FROM groups g') && sql.includes('JOIN group_members gm')) {
      return this.memberships
        .filter((member) => member.user_id === Number(values[0]))
        .map((member) => ({ ...this.groups.get(member.group_id), my_role: member.role })) as T[];
    }
    if (sql.includes('FROM group_members gm') && sql.includes('JOIN users u')) {
      return this.memberships
        .filter((member) => member.group_id === Number(values[0]))
        .map((member) => ({
          user_id: member.user_id,
          full_name: this.users.get(member.user_id)?.full_name,
          avatar_url: this.users.get(member.user_id)?.avatar_url,
          role: member.role,
          joined_at: member.joined_at,
        })) as T[];
    }
    return [];
  }

  private async run(sql: string, values: unknown[]) {
    if (sql.includes('INSERT INTO groups')) {
      const id = this.nextGroupId++;
      const now = '2026-12-09 00:00:00';
      this.groups.set(id, {
        id, name: String(values[0]), description: String(values[1]), category: String(values[2]),
        cover_color: String(values[3]), is_archived: 0, created_at: now, updated_at: now,
      });
      return { success: true, meta: { changes: 1, last_row_id: id } };
    }
    if (sql.includes('INSERT INTO group_members')) {
      this.memberships.push({
        group_id: Number(values[0]), user_id: Number(values[1]), role: 'admin', joined_at: '2026-12-09 00:00:00',
      });
    }
    if (sql.includes('INSERT INTO group_finance_backfill_state')) {
      this.financeStates.set(Number(values[0]), { status: String(values[1] ?? (sql.includes("'ready'") ? 'ready' : '')) });
    }
    if (sql.includes('INSERT INTO group_finance_write_control')) {
      const phase = values[1] ?? sql.match(/VALUES\s*\(\s*\?\s*,\s*'([^']+)'/i)?.[1];
      const settlementMode = values[2] ?? sql.match(/'canonical'\s*,\s*'([^']+)'/i)?.[1];
      const balancesReady = values[3] ?? sql.match(/'canonical'\s*,\s*'canonical'\s*,\s*(\d+)/i)?.[1];
      this.financeControls.set(Number(values[0]), {
        phase: String(phase), settlement_mode: String(settlementMode), balances_ready: Number(balancesReady),
      });
    }
    return { success: true, meta: { changes: 1, last_row_id: 0 } };
  }

  addUser(id: number, name = `Member ${id}`) {
    this.users.set(id, { id, full_name: name, email: `member${id}@example.test`, phone: null, avatar_url: null });
  }

  addGroup(id: number, name: string, userId: number, role = 'admin') {
    const now = '2026-12-09 00:00:00';
    this.groups.set(id, { id, name, description: '', category: 'Friends', cover_color: '#065F46', is_archived: 0, created_at: now, updated_at: now });
    this.memberships.push({ group_id: id, user_id: userId, role, joined_at: now });
    this.nextGroupId = Math.max(this.nextGroupId, id + 1);
  }
}

function groupRequest(db: GroupListD1, path = '/api/groups', method = 'GET', body?: unknown) {
  return handleGroups(new Request(`https://settleup.test${path}`, {
    method,
    headers: { Cookie: 'settleup_sid=test-session', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { DB: db as any, SESSION_SECRET: 'group-list-test-secret', GROUP_CREATION_PAUSED: 'false' });
}

function makeDatabase() {
  const db = new GroupListD1();
  db.addUser(1, 'Creator');
  db.addUser(2, 'Invited member');
  db.addUser(3, 'Unrelated member');
  return db;
}

test('creator can create a group and retrieve it through GET /api/groups', async () => {
  const db = makeDatabase();
  db.currentUserId = 1;
  const created = await groupRequest(db, '/api/groups', 'POST', { name: 'New group' });
  assert.equal(created?.status, 201);
  const groupId = (await created?.json() as any).groupId;
  assert.equal(db.memberships.find((member) => member.group_id === groupId)?.role, 'admin');
  assert.deepEqual(db.financeStates.get(groupId), { status: 'ready' });
  assert.deepEqual(db.financeControls.get(groupId), { phase: 'canonical', settlement_mode: 'canonical', balances_ready: 1 });

  const response = await groupRequest(db);
  assert.equal(response?.status, 200);
  assert.deepEqual((await response?.json() as any).groups.map((group: any) => group.name), ['New group']);
});

test('previously existing member groups remain retrievable', async () => {
  const db = makeDatabase();
  db.addGroup(14, 'Existing history', 1);
  const response = await groupRequest(db);
  assert.deepEqual((await response?.json() as any).groups.map((group: any) => group.id), [14]);
});

test('a joined invited member can retrieve the group through their membership', async () => {
  const db = makeDatabase();
  db.addGroup(25, 'Joined group', 2, 'member');
  db.currentUserId = 2;
  const response = await groupRequest(db);
  const groups = (await response?.json() as any).groups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 25);
  assert.equal(groups[0].myRole, 'member');
});

test('an unrelated user cannot retrieve another member group', async () => {
  const db = makeDatabase();
  db.addGroup(35, 'Private group', 1);
  db.currentUserId = 3;
  const response = await groupRequest(db);
  assert.deepEqual((await response?.json() as any).groups, []);
});

test('all groups belonging to one user are returned', async () => {
  const db = makeDatabase();
  db.addGroup(41, 'First history', 1);
  db.addGroup(42, 'Second history', 1, 'member');
  db.addGroup(43, 'Other user group', 2);
  const response = await groupRequest(db);
  assert.deepEqual(new Set((await response?.json() as any).groups.map((group: any) => group.id)), new Set([41, 42]));
});
