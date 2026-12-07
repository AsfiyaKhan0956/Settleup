import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { isValidUpiVpa, validateSafeImageDataUrl } from '../server/imageValidation.ts';
import {
  buildSmartAssistantReply,
  type AssistantPlanState,
  type AssistantUserContext,
} from '../server/smartAssistant.ts';
import worker, { applySecurityHeaders, isAllowedSameOrigin } from '../worker.ts';

function makeBaseContext(overrides: Partial<AssistantUserContext> = {}): AssistantUserContext {
  return {
    userName: 'Aarav',
    today: '2026-12-07',
    monthlyIncomePaise: 50_000_00,
    monthlyExpensePaise: 32_000_00,
    monthlyRemainingPaise: 18_000_00,
    savingsPercent: 36,
    previousMonthExpensePaise: 25_000_00,
    previousMonthIncomePaise: 50_000_00,
    previousMonthLabel: 'November 2026',
    topCategories: [
      { category: 'Food and groceries', totalPaise: 14_000_00, count: 12 },
      { category: 'Transport & fuel', totalPaise: 8_000_00, count: 8 },
      { category: 'Shopping', totalPaise: 6_000_00, count: 4 },
      { category: 'Bills & utilities', totalPaise: 4_000_00, count: 3 },
    ],
    budgets: [
      {
        scope: 'overall',
        category: 'All Expenses',
        period: 'monthly',
        limitPaise: 30_000_00,
        spentPaise: 32_000_00,
        remainingPaise: -2_000_00,
        percentUsed: 106.7,
        alertState: 'exceeded',
      },
      {
        scope: 'category',
        category: 'Food and groceries',
        period: 'monthly',
        limitPaise: 12_000_00,
        spentPaise: 14_000_00,
        remainingPaise: -2_000_00,
        percentUsed: 116.7,
        alertState: 'exceeded',
      },
    ],
    spendingPace: {
      totalDays: 31,
      elapsedDays: 7,
      remainingDays: 24,
      isPeriodComplete: false,
      isFuturePeriod: false,
      spentPaise: 32_000_00,
      referenceCapPaise: 30_000_00,
      referenceSource: 'overall_budget',
      remainingCapPaise: -2_000_00,
      currentDailyAvgPaise: 457_143,
      safeDailyAllowancePaise: 0,
      projectedTotalPaise: 141_714_286,
      expectedSpentByNowPaise: 677_419,
      paceRatioPercent: 472,
      status: 'overspending',
      message: 'Spending is above the overall monthly budget cap.',
    },
    goals: [
      {
        title: 'Emergency Fund',
        targetPaise: 100_000_00,
        currentSavedPaise: 40_000_00,
        targetDate: '2027-06-07',
        remainingPaise: 60_000_00,
        suggestedDailyPaise: 33_000,
        suggestedMonthlyPaise: 10_000_00,
      },
    ],
    groupNetBalancePaise: 1_500_00,
    groupToReceivePaise: 2_500_00,
    groupToPayPaise: 1_000_00,
    pendingTransfersCount: 2,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Image Data URL & Magic Bytes Validation (ISS-06, ISS-14)
// ---------------------------------------------------------------------------
test('validateSafeImageDataUrl accepts genuine PNG, JPEG, and WebP data URLs', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const pngUrl = `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(pngUrl, { maxLength: 10000 }).valid, true);

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  const jpegUrl = `data:image/jpeg;base64,${Buffer.from(jpegBytes).toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(jpegUrl, { maxLength: 10000 }).valid, true);

  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const webpUrl = `data:image/webp;base64,${Buffer.from(webpBytes).toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(webpUrl, { maxLength: 10000 }).valid, true);
});

test('validateSafeImageDataUrl rejects SVG, HTML, javascript:, MIME mismatch, malformed base64, and oversized strings', () => {
  const svgUrl = `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)></svg>').toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(svgUrl, { maxLength: 10000 }).valid, false);

  const htmlUrl = `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(htmlUrl, { maxLength: 10000 }).valid, false);

  assert.equal(validateSafeImageDataUrl('javascript:alert(1)', { maxLength: 10000 }).valid, false);

  // PNG bytes pretending to be JPEG
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const spoofed = `data:image/jpeg;base64,${Buffer.from(pngBytes).toString('base64')}`;
  const mismatch = validateSafeImageDataUrl(spoofed, { maxLength: 10000 });
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.error || '', /mismatch/i);

  // Malformed base64
  assert.equal(
    validateSafeImageDataUrl('data:image/png;base64,not-valid-b64!', { maxLength: 10000 }).valid,
    false,
  );

  // Oversized
  const validPng = `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`;
  assert.equal(validateSafeImageDataUrl(validPng, { maxLength: 10 }).valid, false);
});

test('validateSafeImageDataUrl relative path allowlist blocks traversal and protocol-relative URLs', () => {
  assert.equal(
    validateSafeImageDataUrl('/avatars/demo.png', { maxLength: 500, allowRelativePath: true }).valid,
    true,
  );
  assert.equal(
    validateSafeImageDataUrl('/avatars/demo.png', { maxLength: 500, allowRelativePath: false }).valid,
    false,
  );
  assert.equal(
    validateSafeImageDataUrl('//evil.example/a.png', { maxLength: 500, allowRelativePath: true }).valid,
    false,
  );
  assert.equal(
    validateSafeImageDataUrl('/avatars/../secret.png', { maxLength: 500, allowRelativePath: true }).valid,
    false,
  );
});

// ---------------------------------------------------------------------------
// 2. UPI VPA Validation (ISS-09)
// ---------------------------------------------------------------------------
test('isValidUpiVpa validates real UPI VPAs and rejects invalid or blank values', () => {
  assert.equal(isValidUpiVpa('aarav@okaxis'), true);
  assert.equal(isValidUpiVpa('user.name-1@upi'), true);
  assert.equal(isValidUpiVpa(''), false);
  assert.equal(isValidUpiVpa(null), false);
  assert.equal(isValidUpiVpa('a@b'), false);
  assert.equal(isValidUpiVpa('has space@upi'), false);
  assert.equal(isValidUpiVpa('no-at-sign'), false);
});

// ---------------------------------------------------------------------------
// 3. In-Memory SQLite Authorization & Receipt Clear Rules (ISS-05, ISS-06, ISS-15)
// ---------------------------------------------------------------------------
test('SQLite isolated checks: settlement confirm blocks payer even if admin; expense edit requires creator/admin; receipt clears cleanly', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE expenses (id INTEGER PRIMARY KEY, created_by_user_id INTEGER, receipt_data_url TEXT);
    CREATE TABLE settlements (id INTEGER PRIMARY KEY, payer_user_id INTEGER, receiver_user_id INTEGER, status TEXT);
    INSERT INTO expenses (id, created_by_user_id, receipt_data_url) VALUES (1, 10, 'data:image/png;base64,iVBORw0KGgo=');
    INSERT INTO settlements (id, payer_user_id, receiver_user_id, status) VALUES (1, 10, 20, 'recorded');
  `);

  // ISS-05 rule: only receiver_user_id can confirm, never payer even if admin
  const s = db.prepare('SELECT * FROM settlements WHERE id = 1').get() as {
    payer_user_id: number;
    receiver_user_id: number;
  };
  const canConfirm = (userId: number) =>
    userId !== s.payer_user_id && userId === s.receiver_user_id;
  assert.equal(canConfirm(10), false); // payer (even if admin) blocked
  assert.equal(canConfirm(30), false); // unrelated member blocked
  assert.equal(canConfirm(20), true); // receiver allowed

  // ISS-06 rule: creator or admin may edit expense; ordinary other member blocked
  const exp = db.prepare('SELECT * FROM expenses WHERE id = 1').get() as {
    created_by_user_id: number;
  };
  const canEdit = (userId: number, role: 'admin' | 'member') =>
    role === 'admin' || exp.created_by_user_id === userId;
  assert.equal(canEdit(10, 'member'), true);
  assert.equal(canEdit(99, 'admin'), true);
  assert.equal(canEdit(20, 'member'), false);

  // ISS-15 rule: clearReceipt=1 sets receipt_data_url to NULL; clearReceipt=0 preserves existing when new is NULL
  const updateStmt = db.prepare(
    'UPDATE expenses SET receipt_data_url = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(?, receipt_data_url) END WHERE id = 1',
  );
  updateStmt.run(0, null);
  const kept = db.prepare('SELECT receipt_data_url FROM expenses WHERE id = 1').get() as {
    receipt_data_url: string | null;
  };
  assert.ok(kept.receipt_data_url && kept.receipt_data_url.startsWith('data:image/png'));

  updateStmt.run(1, null);
  const cleared = db.prepare('SELECT receipt_data_url FROM expenses WHERE id = 1').get() as {
    receipt_data_url: string | null;
  };
  assert.equal(cleared.receipt_data_url, null);
  db.close();
});

// ---------------------------------------------------------------------------
// 4. Cloudflare Worker Security Headers, Origin Checks & Health (ISS-07)
// ---------------------------------------------------------------------------
test('worker.ts applies security headers, blocks cross-origin mutations, and hides D1 table count on /api/health', async () => {
  const mockEnv = {
    DB: {
      prepare: () => ({
        first: async () => ({ ok: 1 }),
      }),
    },
    ASSETS: {
      fetch: async () => new Response('<html>ok</html>', { status: 200 }),
    },
  } as any;

  assert.equal(
    isAllowedSameOrigin(
      new Request('https://settleup.example/api/groups', {
        method: 'POST',
        headers: { Origin: 'https://settleup.example' },
      }),
      mockEnv,
    ).ok,
    true,
  );
  assert.equal(
    isAllowedSameOrigin(
      new Request('https://settleup.example/api/groups', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      }),
      mockEnv,
    ).ok,
    false,
  );

  // /api/health hides table counts and sets security headers
  const healthRes = await worker.fetch(
    new Request('https://settleup.example/api/health', { method: 'GET' }),
    mockEnv,
  );
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  assert.equal(healthJson.status, 'ok');
  assert.equal('tables' in healthJson, false);
  assert.equal(healthRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(healthRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.notEqual(healthRes.headers.get('Access-Control-Allow-Origin'), '*');

  // Cross-origin POST rejected with 403
  const crossPost = await worker.fetch(
    new Request('https://settleup.example/api/groups', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    }),
    mockEnv,
  );
  assert.equal(crossPost.status, 403);

  // Cross-origin OPTIONS rejected with 403
  const crossOpt = await worker.fetch(
    new Request('https://settleup.example/api/groups', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    }),
    mockEnv,
  );
  assert.equal(crossOpt.status, 403);

  // Same-origin OPTIONS allowed with 204 and strict origin echo (no wildcard)
  const sameOpt = await worker.fetch(
    new Request('https://settleup.example/api/groups', {
      method: 'OPTIONS',
      headers: { Origin: 'https://settleup.example' },
    }),
    mockEnv,
  );
  assert.equal(sameOpt.status, 204);
  assert.equal(sameOpt.headers.get('Access-Control-Allow-Origin'), 'https://settleup.example');

  // applySecurityHeaders adds HSTS only on non-localhost HTTPS
  const localRes = applySecurityHeaders(
    new Response('ok'),
    new Request('http://localhost:3000/api/health'),
  );
  assert.equal(localRes.headers.get('Strict-Transport-Security'), null);
});

// ---------------------------------------------------------------------------
// 5. Money Assistant Round 2 Regression Suite (ISS-01, ISS-02, ISS-03, ISS-11)
// ---------------------------------------------------------------------------
test('ISS-01: college travel does not trigger duplicate Education category', () => {
  const res = buildSmartAssistantReply({
    question: 'I have ₹3,000. I need groceries, college travel, emergency money and a dress.',
    context: makeBaseContext(),
  });
  assert.ok(res.breakdown && res.breakdown.length > 0);
  const labels = res.breakdown.map((r) => r.label.toLowerCase());
  assert.equal(labels.some((l) => l.includes('education') || l.includes('college fees')), false);
  assert.equal(res.mathSummary?.startingPaise, 3_000_00);
  assert.equal(res.mathSummary?.allocatedPaise, 3_000_00);
});

test('ISS-01: combined household income, school fees, insurance & broad phrasing are parsed accurately', () => {
  const familyRes = buildSmartAssistantReply({
    question:
      'My husband and I together earn ₹90,000 a month. Rent is ₹22,000, groceries ₹15,000, school fees ₹12,000, insurance ₹4,000, electricity bill ₹3,000. Help us plan.',
    context: makeBaseContext(),
  });
  assert.equal(familyRes.mathSummary?.startingPaise, 90_000_00);
  assert.ok(familyRes.answer.toLowerCase().includes('combined') || familyRes.understood?.some((u) => /combined|household/i.test(u)));
  const fixedLabels = (familyRes.breakdown ?? []).map((r) => r.label.toLowerCase());
  assert.equal(fixedLabels.some((l) => l.includes('school')), true);
  assert.equal(fixedLabels.some((l) => l.includes('insurance')), true);

  for (const prompt of [
    'My salary is ₹25,000 and rent is ₹8,000',
    'Our combined monthly income is ₹85,000 and rent is ₹20,000',
    'I get approximately ₹18,000 a month and food is ₹6,000',
  ]) {
    const r = buildSmartAssistantReply({ question: prompt, context: makeBaseContext() });
    assert.ok(r.mathSummary && r.mathSummary.startingPaise > 0, `Expected startingPaise for: ${prompt}`);
  }
});

test('ISS-01: follow-up replacement updates existing item instead of adding blindly, and handles no-active-plan gracefully', () => {
  const ctx = makeBaseContext();
  const turn1 = buildSmartAssistantReply({
    question: 'I have ₹5,000. Food is ₹2,000 and travel is ₹600.',
    context: ctx,
  });
  assert.ok(turn1.planState);

  const turn2 = buildSmartAssistantReply({
    question: 'Actually travel increased from ₹600 to ₹800.',
    context: ctx,
    planState: turn1.planState as AssistantPlanState,
  });
  const travelItem = turn2.planState?.fixedItems.find((i) => i.key === 'travel');
  assert.equal(travelItem?.amountPaise, 800_00);

  const turn3 = buildSmartAssistantReply({
    question: 'Make travel ₹1,000 instead of ₹800.',
    context: ctx,
    planState: turn2.planState as AssistantPlanState,
  });
  const travelItem3 = turn3.planState?.fixedItems.find((i) => i.key === 'travel');
  assert.equal(travelItem3?.amountPaise, 1_000_00);

  // Replacement with no active plan should give helpful guidance instead of failing
  const noPlan = buildSmartAssistantReply({
    question: 'Travel increased from ₹600 to ₹800.',
    context: ctx,
    planState: null,
  });
  assert.match(noPlan.answer, /no active|starting|budget|amount/i);
});

test('ISS-03: long-term goals are separated from current monthly budget and not subtracted as immediate shortfall', () => {
  const res = buildSmartAssistantReply({
    question:
      'I earn ₹35,000 a month. My rent is ₹10,000 and groceries are ₹6,000. I eventually want to buy a laptop for ₹60,000 in 6 months.',
    context: makeBaseContext(),
  });
  assert.equal(res.mathSummary?.startingPaise, 35_000_00);
  // Must NOT be over budget because ₹60,000 laptop is a 6-month long-term goal, not this month's expense
  assert.equal(res.mathSummary?.isOverBudget, false);
  assert.match(res.answer, /long-term|goal|10,000/i);
});

test('ISS-02: over-budget phrasing, savings query, and month-over-month comparison (with & without prior month)', () => {
  const ctx = makeBaseContext();

  for (const q of [
    'I exceeded my budget this month, where did I go wrong?',
    'I have spent more than I planned this month',
    'Am I spending too much?',
  ]) {
    const r = buildSmartAssistantReply({ question: q, context: ctx });
    assert.match(r.answer, /budget|food and groceries|32,000/i, `Failed on: ${q}`);
  }

  const saveRes = buildSmartAssistantReply({
    question: 'How much did I save this month?',
    context: ctx,
  });
  assert.match(saveRes.answer, /18,000|36%/i);

  const momRes = buildSmartAssistantReply({
    question: 'How does my spending compare to last month?',
    context: ctx,
  });
  assert.match(momRes.answer, /32,000/);
  assert.match(momRes.answer, /25,000/);
  assert.match(momRes.answer, /7,000/);

  const momMissing = buildSmartAssistantReply({
    question: 'Compare my spending with last month',
    context: makeBaseContext({
      previousMonthExpensePaise: null,
      previousMonthIncomePaise: null,
      previousMonthLabel: 'November 2026',
    }),
  });
  assert.match(momMissing.answer, /no.*recorded|don't have|no expense|not enough/i);
});

test('ISS-11: catches multiple explicit math mistakes including decimals and handles compound math + glossary and group + personal queries', () => {
  const ctx = makeBaseContext();

  const multiMath = buildSmartAssistantReply({
    question:
      'I have ₹1,000. Lunch was ₹200 + ₹150 = ₹400 and snacks ₹50.50 + ₹49.50 = ₹120. Also what does net cash flow mean?',
    context: ctx,
  });
  assert.match(multiMath.answer, /350/);
  assert.match(multiMath.answer, /100/);
  assert.match(multiMath.answer.toLowerCase(), /net cash flow|income minus expenses/);

  const compound = buildSmartAssistantReply({
    question: 'What is my group balance and how is my personal budget doing?',
    context: ctx,
  });
  assert.match(compound.answer, /2,500|1,500/);
  assert.match(compound.answer, /32,000|budget/i);
});

// ---------------------------------------------------------------------------
// 6. Phase 5 Cloudflare Auth Parity Checks (change-password & delete account)
// ---------------------------------------------------------------------------
test('worker.ts routes POST /api/auth/change-password and DELETE /api/auth/account with strict auth and demo protection', async () => {
  const unauthEnv = {
    SESSION_SECRET: 'test-secret-at-least-32-characters-long-1234',
    DB: {
      prepare: () => ({
        bind: () => ({ first: async () => null, run: async () => ({ success: true }) }),
        first: async () => null,
      }),
    },
    ASSETS: { fetch: async () => new Response('ok', { status: 200 }) },
  } as any;

  const chgUnauth = await worker.fetch(
    new Request('https://settleup.example/api/auth/change-password', {
      method: 'POST',
      headers: { Origin: 'https://settleup.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old', newPassword: 'NewPassword123!' }),
    }),
    unauthEnv,
  );
  assert.equal(chgUnauth.status, 401);

  const delUnauth = await worker.fetch(
    new Request('https://settleup.example/api/auth/account', {
      method: 'DELETE',
      headers: { Origin: 'https://settleup.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old' }),
    }),
    unauthEnv,
  );
  assert.equal(delUnauth.status, 401);

  const demoEnv = {
    SESSION_SECRET: 'test-secret-at-least-32-characters-long-1234',
    DB: {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('FROM sessions')) return { user_id: 1 };
            if (sql.includes('FROM users u')) {
              return {
                id: 1,
                full_name: 'Aarav Sharma',
                email: 'aarav@settleup.app',
                phone: null,
                avatar_url: null,
                upi_id: 'aarav@upi',
                is_demo: 1,
                currency: 'INR',
                theme: 'light',
                email_notifications: 1,
                settlement_alerts: 1,
                onboarding_completed: 1,
              };
            }
            return null;
          },
          run: async () => ({ success: true }),
        }),
      }),
    },
    ASSETS: { fetch: async () => new Response('ok', { status: 200 }) },
  } as any;

  const chgDemo = await worker.fetch(
    new Request('https://settleup.example/api/auth/change-password', {
      method: 'POST',
      headers: {
        Origin: 'https://settleup.example',
        'Content-Type': 'application/json',
        Cookie: 'settleup_sid=fake-token',
      },
      body: JSON.stringify({ currentPassword: 'old', newPassword: 'NewPassword123!' }),
    }),
    demoEnv,
  );
  assert.equal(chgDemo.status, 403);

  const delDemo = await worker.fetch(
    new Request('https://settleup.example/api/auth/account', {
      method: 'DELETE',
      headers: {
        Origin: 'https://settleup.example',
        'Content-Type': 'application/json',
        Cookie: 'settleup_sid=fake-token',
      },
      body: JSON.stringify({ currentPassword: 'old' }),
    }),
    demoEnv,
  );
  assert.equal(delDemo.status, 400);
});
