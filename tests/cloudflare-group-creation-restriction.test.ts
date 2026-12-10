import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker.ts";

type Prepared = {
  sql: string;
  values: unknown[];
  bind: (...values: unknown[]) => Prepared;
  first: <T>() => Promise<T | null>;
  all: <T>() => Promise<{ results: T[] }>;
  run: () => Promise<{ success: boolean; meta: { changes: number; last_row_id?: number } }>;
};

class TestD1 {
  accesses = 0;
  writes: string[] = [];
  failGroupList = false;

  prepare(sql: string): Prepared {
    const statement: Prepared = {
      sql,
      values: [],
      bind: (...values) => {
        statement.values = values;
        return statement;
      },
      first: async <T>() => {
        this.accesses++;
        if (sql.includes("FROM sessions")) return { user_id: 1 } as T;
        if (sql.includes("FROM users WHERE id = ?")) {
          return { id: 1, full_name: "Test Member", email: "test@example.invalid", phone: null } as T;
        }
        return null;
      },
      all: async <T>() => {
        this.accesses++;
        if (this.failGroupList && sql.includes("FROM groups g")) throw new Error("D1 test failure: no such table: group_members");
        return { results: [] as T[] };
      },
      run: async () => {
        this.accesses++;
        this.writes.push(sql);
        return { success: true, meta: { changes: 1, last_row_id: 27 } };
      }
    };
    return statement;
  }

  async batch(statements: Prepared[]) {
    this.accesses++;
    this.writes.push(...statements.map(statement => statement.sql));
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
}

function forbiddenD1(): D1Database {
  return new Proxy({}, {
    get(_target, property) {
      throw new Error(`D1 must not be accessed while group creation is paused (${String(property)}).`);
    }
  }) as D1Database;
}

function request(url: string, method: string, body?: string, headers: Record<string, string> = {}) {
  return new Request(url, {
    method,
    headers,
    ...(body === undefined ? {} : { body })
  });
}

async function fetch(requestValue: Request, DB: D1Database, GROUP_CREATION_PAUSED?: string) {
  return worker.fetch(requestValue, {
    DB,
    SESSION_SECRET: "group-create-test-secret",
    ...(GROUP_CREATION_PAUSED === undefined ? {} : { GROUP_CREATION_PAUSED })
  } as any);
}

test("paused POST is rejected before body parsing and any D1 access", async () => {
  for (const path of ["/api/groups", "/api/groups/", "/api/groups///", "/api/groups?source=test"]) {
    const response = await fetch(
      request(`https://settleup.test${path}`, "POST", "{invalid json", { Cookie: "settleup_sid=any-session" }),
      forbiddenD1(),
      "true"
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "Group creation is temporarily paused for maintenance.",
      code: "GROUP_CREATION_PAUSED"
    });
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Retry-After"), null);
  }
});

test("missing and invalid pause settings fail closed for group creation", async () => {
  for (const value of [undefined, "", "yes", "False"]) {
    const response = await fetch(
      request("https://settleup.test/api/groups", "POST", "not-json"),
      forbiddenD1(),
      value
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json() as any).code, "GROUP_CREATION_PAUSED");
  }
});

test("explicit false preserves authenticated group creation", async () => {
  const DB = new TestD1();
  const response = await fetch(
    request("https://settleup.test/api/groups", "POST", JSON.stringify({ name: "Test Group" }), {
      "Content-Type": "application/json",
      Cookie: "settleup_sid=test-session"
    }),
    DB as unknown as D1Database,
    "false"
  );

  assert.equal(response.status, 201);
  assert.equal((await response.json() as any).groupId, 27);
  assert.ok(DB.writes.some(sql => sql.includes("INSERT INTO groups")));
  assert.equal(DB.writes.filter(sql => sql.includes("INSERT INTO group_members")).length, 1);
  assert.equal(DB.writes.filter(sql => sql.includes("INSERT INTO group_finance_backfill_state")).length, 1);
  assert.equal(DB.writes.filter(sql => sql.includes("INSERT INTO group_finance_write_control")).length, 1);
});

test("GET groups and unrelated Worker routes are not paused", async () => {
  const DB = new TestD1();
  const groupList = await fetch(
    request("https://settleup.test/api/groups", "GET", undefined, { Cookie: "settleup_sid=test-session" }),
    DB as unknown as D1Database,
    "true"
  );
  assert.equal(groupList.status, 200);
  assert.deepEqual(await groupList.json(), { groups: [] });

  const health = await fetch(request("https://settleup.test/api/health", "GET"), DB as unknown as D1Database, "true");
  assert.equal(health.status, 200);
  assert.ok(DB.accesses > 0);
  assert.deepEqual(DB.writes, []);
});

test("GET /api/groups logs server diagnostics without exposing them in the response", async () => {
  const DB = new TestD1();
  DB.failGroupList = true;
  const logged: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    const response = await fetch(
      request("https://settleup.test/api/groups", "GET", undefined, { Cookie: "settleup_sid=test-session" }),
      DB as any
    );
    assert.equal(response.status, 500);
    const responseText = await response.text();
    assert.equal(responseText.includes("no such table"), false);
    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], "SettleUp group request failed");
    assert.equal((logged[0][1] as any).errorMessage, "D1 test failure: no such table: group_members");
    assert.match((logged[0][1] as any).errorStack, /listGroups/);
  } finally {
    console.error = originalError;
  }
});

test("route and method variations cannot reach group creation while paused", async () => {
  for (const { url, expectedStatus } of [
    { url: "https://settleup.test/API/groups", expectedStatus: 404 },
    { url: "https://settleup.test/api/groupsx", expectedStatus: 404 },
    // The encoded separator is routed through the protected group-detail path;
    // without a session it correctly returns 401 instead of 404.
    { url: "https://settleup.test/api/groups/%2f", expectedStatus: 401 }
  ]) {
    const DB = new TestD1();
    const response = await fetch(request(url, "POST", "{}"), DB as unknown as D1Database, "true");
    assert.equal(response.status, expectedStatus);
    assert.deepEqual(DB.writes, []);
  }

  const DB = new TestD1();
  const get = await fetch(request("https://settleup.test/api/groups/", "GET", undefined, {
    Cookie: "settleup_sid=test-session",
    "X-HTTP-Method-Override": "POST"
  }), DB as unknown as D1Database, "true");
  assert.equal(get.status, 200);
  assert.deepEqual(DB.writes, []);
});

test("paused group creation performs no insert or batch", async () => {
  const DB = new TestD1();
  const response = await fetch(
    request("https://settleup.test/api/groups", "POST", "{}", { Cookie: "settleup_sid=test-session" }),
    DB as unknown as D1Database,
    "true"
  );
  assert.equal(response.status, 503);
  assert.equal(DB.accesses, 0);
  assert.deepEqual(DB.writes, []);
});
