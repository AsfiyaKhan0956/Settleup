import assert from "node:assert/strict";
import test from "node:test";
import { handleGroupFinance } from "../cloudflare/groupFinance.ts";
import { hashToken } from "../cloudflare/security.ts";

class FakeStatement {
  values: unknown[] = [];
  constructor(private readonly database: FakeD1, private readonly sql: string) {}
  bind(...values: unknown[]) { this.values = values; return this; }
  first<T>() { return this.database.first<T>(this.sql, this.values); }
  all<T>() { return this.database.all<T>(this.sql); }
}

class FakeD1 {
  prepare(sql: string) { return new FakeStatement(this, sql); }
  first<T>(sql: string, values: unknown[]): T | null {
    if (sql.includes("FROM sessions")) return ({ user_id: 7 } as T);
    if (sql.includes("SELECT id,full_name AS fullName FROM users")) return ({ id: 7, fullName: "Member" } as T);
    if (sql.includes("FROM group_members WHERE group_id")) return ({ role: "member" } as T);
    return null;
  }
  all<T>(sql: string): { results: T[] } {
    if (sql.includes("FROM group_members gm")) return { results: [{ user_id: 7, full_name: "Member", role: "admin", joined_at: "2026-11-01" }] as T[] };
    if (sql.includes("FROM guest_members")) return { results: [{ id: 23, display_name: "Guest", joined_at: "2026-11-02" }] as T[] };
    return { results: [] };
  }
}

test("Worker participant list uses typed guest identities and requires registered membership", async () => {
  const secret = "test-secret";
  const token = "session-token";
  const tokenHash = await hashToken(token, secret);
  assert.ok(tokenHash);
  const env = { DB: new FakeD1() as unknown as D1Database, SESSION_SECRET: secret };
  const response = await handleGroupFinance(new Request("https://app.test/api/group-finance/groups/4/participants", {
    headers: { Authorization: `Bearer ${token}` },
  }), env);
  assert.equal(response?.status, 200);
  const body = await response!.json() as { participants: Array<any> };
  assert.deepEqual(body.participants[0].ref, { kind: "member", userId: 7 });
  assert.deepEqual(body.participants[1].ref, { kind: "guest", guestMemberId: 23 });
  assert.equal(body.participants[1].readOnly, true);
  assert.equal(JSON.stringify(body).includes("-23"), false);

  const denied = new FakeD1();
  denied.first = function<T>(sql: string): T | null {
    if (sql.includes("FROM sessions")) return ({ user_id: 7 } as T);
    if (sql.includes("SELECT id,full_name AS fullName FROM users")) return ({ id: 7, fullName: "Member" } as T);
    return null;
  };
  const forbidden = await handleGroupFinance(new Request("https://app.test/api/group-finance/groups/4/participants", {
    headers: { Authorization: `Bearer ${token}` },
  }), { DB: denied as unknown as D1Database, SESSION_SECRET: secret });
  assert.equal(forbidden?.status, 403);
});

