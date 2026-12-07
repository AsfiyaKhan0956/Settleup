/**
 * SettleUp Smart Money Assistant — 100% free, deterministic, local conversational planner.
 * No paid external AI APIs required. Strictly read-only (never modifies records or sends payments).
 * Uses ONLY the authenticated user's own scoped financial context and current conversation turns.
 * All monetary arithmetic uses exact integer paise.
 */

import type { BudgetAlertState, SpendingPaceResult } from './personalAnalytics.ts';

export interface AssistantHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantUserContext {
  userName: string;
  today: string;
  monthlyIncomePaise: number;
  monthlyExpensePaise: number;
  monthlyRemainingPaise: number;
  savingsPercent: number | null;
  previousMonthExpensePaise?: number | null;
  previousMonthIncomePaise?: number | null;
  previousMonthLabel?: string | null;
  topCategories: Array<{ category: string; totalPaise: number; count: number }>;
  budgets: Array<{
    scope: 'overall' | 'category';
    category: string;
    period: 'weekly' | 'monthly';
    limitPaise: number;
    spentPaise: number;
    remainingPaise: number;
    percentUsed: number;
    alertState: BudgetAlertState;
  }>;
  spendingPace: SpendingPaceResult;
  goals: Array<{
    title: string;
    targetPaise: number;
    currentSavedPaise: number;
    targetDate: string | null;
    remainingPaise: number;
    suggestedDailyPaise: number | null;
    suggestedMonthlyPaise: number | null;
  }>;
  groupNetBalancePaise: number;
  groupToReceivePaise: number;
  groupToPayPaise: number;
  pendingTransfersCount: number;
}

export interface AssistantBreakdownRow {
  label: string;
  amountPaise: number;
  percent: number;
  perDayPaise?: number;
  source?: 'user_estimate' | 'suggested';
  key?: string;
}

export interface AssistantPlanState {
  totalAvailablePaise: number;
  periodLabel: string | null;
  days: number | null;
  fixedItems: Array<{
    key: string;
    label: string;
    amountPaise: number;
  }>;
  flexibleKeys: string[];
  explicitSavePercent: number | null;
  lastBreakdown: AssistantBreakdownRow[];
}

export interface AssistantMathSummary {
  startingPaise: number;
  allocatedPaise: number;
  remainingPaise: number;
  isOverBudget: boolean;
  shortfallPaise?: number;
}

export interface SmartAssistantReply {
  answer: string;
  understood?: string[];
  mathSummary?: AssistantMathSummary;
  breakdown?: AssistantBreakdownRow[];
  clarifications?: string[];
  tips?: string[];
  disclaimer: string;
  suggestedRoute?: string;
  planState?: AssistantPlanState;
  mode: 'rule_based';
}

const READ_ONLY_DISCLAIMER =
  'Generated locally using free, transparent rules and exact integer-paise arithmetic. Suggestions are estimates only — never treated as actual spending, and this assistant never edits records or sends payments.';

interface CategoryDef {
  key: string;
  label: string;
  defaultWeight: number;
  isFlexible: boolean;
  isReserve?: boolean;
  pattern: RegExp;
  reason: string;
}

const CATEGORY_DEFS: CategoryDef[] = [
  {
    key: 'rent',
    label: 'Rent / Hostel',
    defaultWeight: 28,
    isFlexible: false,
    pattern: /\b(rent|hostel(?:\s+fee)?|pg(?:\s+fee)?|room\s+rent|accommodation|flat\s+rent)\b/i,
    reason: 'keeps your housing obligation covered first',
  },
  {
    key: 'bills',
    label: 'Bills & Recharge',
    defaultWeight: 10,
    isFlexible: false,
    pattern: /\b(electricity(?:\s+bill)?|water\s+bill|gas\s+bill|wifi|wi-fi|internet|broadband|mobile\s+recharge|phone\s+bill|recharge|utility|utilities|subscription|emi|loan|insurance(?:\s+premium)?)\b/i,
    reason: 'prevents late fees on essential monthly services',
  },
  {
    key: 'food',
    label: 'Food & Groceries',
    defaultWeight: 34,
    isFlexible: true,
    pattern: /\b(grocer(?:y|ies)|food|meal|meals|mess(?:\s+food)?|lunch|dinner|breakfast|canteen|ration|vegetables|veggies|milk|chai|coffee|snack|snacks|tiffin)\b/i,
    reason: 'covers everyday meals and kitchen essentials',
  },
  {
    key: 'travel',
    label: 'Travel & Commute',
    defaultWeight: 16,
    isFlexible: true,
    pattern: /\b(travell?ing|travel|commute|transport|bus(?:\s+pass)?|metro|train|auto|rickshaw|cab|uber|ola|rapido|fuel|petrol|diesel|bike\s+petrol)\b/i,
    reason: 'ensures you can get to college or work smoothly',
  },
  {
    key: 'college',
    label: 'College & Study',
    defaultWeight: 14,
    isFlexible: true,
    pattern: /\b(school\s+fees?|tuition(?:\s+fees?)?|college\s+fees?|college\s+expenses?|college|study|book|books|notebook|print(?:ing|out)?|xerox|lab|stationery|exam(?:\s+fees?)?|course|education(?:\s+expenses?)?|project|assignment)\b/i,
    reason: 'protects study and academic expenses',
  },
  {
    key: 'health',
    label: 'Health & Medicine',
    defaultWeight: 10,
    isFlexible: false,
    pattern: /\b(medicine|medicines|medical|doctor|pharmacy|health|clinic|hospital|tablet|checkup)\b/i,
    reason: 'sets aside care funds for health needs',
  },
  {
    key: 'shopping',
    label: 'Shopping / Dress',
    defaultWeight: 14,
    isFlexible: true,
    pattern: /\b(dress|clothes|clothing|shirt|jeans|kurti|saree|shoes|sneakers|footwear|bag|watch|shopping|buy\s+a\s+[a-z]+|jacket|top|gift|gifts|present|headphones|earphones|gadget|cosmetics|skincare)\b/i,
    reason: 'leaves room for your planned purchase without squeezing essentials',
  },
  {
    key: 'dining',
    label: 'Eating Out / Fun',
    defaultWeight: 10,
    isFlexible: true,
    pattern: /\b(eat(?:ing)?\s+out(?:side)?|restaurant|cafe|zomato|swiggy|pizza|burger|biryani|party|movie|movies|cinema|outing|hangout|entertainment|fun|concert|treat)\b/i,
    reason: 'gives guilt-free discretionary room',
  },
  {
    key: 'emergency',
    label: 'Emergency Reserve',
    defaultWeight: 12,
    isFlexible: false,
    isReserve: true,
    pattern: /\b(emergency(?:\s+(?:money|fund|reserve|buffer))?|unexpected|backup|rainy\s+day|safety\s+net|urgent|buffer)\b/i,
    reason: 'protects you against sudden unexpected costs',
  },
  {
    key: 'savings',
    label: 'Planned Savings',
    defaultWeight: 15,
    isFlexible: false,
    isReserve: true,
    pattern: /\b(save|saving|savings|keep\s+aside|set\s+aside|put\s+aside|goal|invest|piggy\s*bank|fd|rd)\b/i,
    reason: 'helps build steady future reserves (only becomes actual savings once unspent)',
  },
];

const CATEGORY_MAP = new Map<string, CategoryDef>(CATEGORY_DEFS.map((c) => [c.key, c]));

const DEFAULT_FLEX_KEYS = ['food', 'travel', 'college', 'savings', 'emergency'];

function fmtINR(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paise)) / 100;
  return (
    sign +
    '₹' +
    abs.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function fmtBalance(netPaise: number): string {
  if (netPaise > 0) return `To receive ${fmtINR(netPaise)}`;
  if (netPaise < 0) return `To pay ${fmtINR(Math.abs(netPaise))}`;
  return 'Settled';
}

function parseNumberToken(rawNum: string, kSuffix?: string): number | null {
  const cleaned = rawNum.replace(/,/g, '').trim();
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0 || val > 100_000_000) return null;
  const mult = kSuffix && kSuffix.toLowerCase() === 'k' ? 1000 : 1;
  return Math.round(val * mult * 100);
}

/** Largest-remainder integer paise allocation so rows always sum to totalPaise exactly. */
function allocateByWeights(
  totalPaise: number,
  items: Array<{ key: string; label: string; weight: number }>
): Array<{ key: string; label: string; amountPaise: number }> {
  const totalWeight = items.reduce((sum, i) => sum + Math.max(0.01, i.weight), 0);
  if (totalWeight <= 0 || totalPaise <= 0 || items.length === 0) return [];

  const rows = items.map((item, idx) => {
    const w = Math.max(0.01, item.weight);
    const exact = (totalPaise * w) / totalWeight;
    const floored = Math.floor(exact);
    return {
      key: item.key,
      label: item.label,
      idx,
      floored,
      rem: exact - floored,
    };
  });

  let leftover = totalPaise - rows.reduce((s, r) => s + r.floored, 0);
  const byRem = [...rows].sort((a, b) => (Math.abs(b.rem - a.rem) > 1e-9 ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < byRem.length && leftover > 0; i++) {
    byRem[i].floored += 1;
    leftover -= 1;
  }

  return rows.map((r) => ({
    key: r.key,
    label: r.label,
    amountPaise: r.floored,
  }));
}

function extractTimePeriod(text: string): { days: number | null; label: string | null } {
  const dayMatch = text.match(/\b(\d{1,3})\s*(?:day|days)\b/i);
  if (dayMatch) {
    const n = Number(dayMatch[1]);
    if (n >= 1 && n <= 365) return { days: n, label: `${n} ${n === 1 ? 'day' : 'days'}` };
  }
  const weekMatch = text.match(/\b(\d{1,2})\s*(?:week|weeks|wk|wks)\b/i);
  if (weekMatch) {
    const n = Number(weekMatch[1]);
    if (n >= 1 && n <= 52) return { days: n * 7, label: `${n} ${n === 1 ? 'week' : 'weeks'} (${n * 7} days)` };
  }
  const monthMatch = text.match(/\b(\d{1,2})\s*(?:month|months)\b/i);
  if (monthMatch) {
    const n = Number(monthMatch[1]);
    if (n >= 1 && n <= 12) return { days: n * 30, label: `${n} ${n === 1 ? 'month' : 'months'}` };
  }
  if (/\b(today|single day|one day|per day|daily)\b/i.test(text)) {
    return { days: 1, label: 'today / daily' };
  }
  if (/\b(?:a|one|this|next|per)\s+week\b|\bweekly\b/i.test(text)) {
    return { days: 7, label: '1 week (7 days)' };
  }
  if (/\b(?:a|one|this|next|per)\s+month\b|\bmonthly\b|\buntil\s+month\s+end\b|\bend\s+of\s+(?:the\s+)?month\b/i.test(text)) {
    return { days: 30, label: '1 month (30 days)' };
  }
  return { days: null, label: null };
}

function extractExplicitSavePercent(text: string): number | null {
  const m = text.match(/\bsave\s+(\d{1,2})\s*(?:%|percent\b)/i);
  if (m) {
    const pct = Number(m[1]);
    if (pct >= 5 && pct <= 80) return pct;
  }
  return null;
}

interface ExplicitMathCheck {
  operandsPaise: number[];
  claimedSumPaise: number;
  actualSumPaise: number;
  isCorrect: boolean;
}

interface ParsedLongTermGoal {
  label: string;
  amountPaise: number;
  months: number | null;
}

interface ParsedMessage {
  availableCandidatesPaise: number[];
  incomeSourceType: 'combined_household' | 'individual_income' | 'available_money';
  isCorrectionOfTotal: boolean;
  fixedItems: Array<{ key: string; label: string; amountPaise: number }>;
  replacedItems: Array<{ key: string; label: string; oldAmountPaise: number; newAmountPaise: number }>;
  longTermGoals: ParsedLongTermGoal[];
  conflictingItems: Array<{ label: string; amountsPaise: number[] }>;
  mentionedCategoryKeys: string[];
  explicitSavePercent: number | null;
  period: { days: number | null; label: string | null };
  claimedRemainingPaise: number | null;
  claimedSumPaise: number | null;
  explicitMathOperandsPaise: number[] | null;
  explicitMathChecks: ExplicitMathCheck[];
  allAmountsPaise: number[];
}

function detectCategoryInClause(clause: string): CategoryDef | null {
  // Check more specific labels first (e.g. "college travel" -> travel, "mess food" -> food, "eating outside" -> dining)
  const priorityOrder = ['dining', 'bills', 'rent', 'health', 'travel', 'food', 'shopping', 'emergency', 'savings', 'college'];
  for (const key of priorityOrder) {
    const def = CATEGORY_MAP.get(key);
    if (def && def.pattern.test(clause)) return def;
  }
  return null;
}

function niceCustomLabel(clause: string, fallback: string): string {
  if (/\bdress\b/i.test(clause)) return 'Dress / Clothing';
  if (/\bshoes|sneakers|footwear\b/i.test(clause)) return 'Shoes / Footwear';
  if (/\bheadphones|earphones\b/i.test(clause)) return 'Headphones / Gadget';
  if (/\bgift|present\b/i.test(clause)) return 'Gift';
  if (/\bmobile\s+recharge|recharge|phone\s+bill\b/i.test(clause)) return 'Phone / Recharge';
  if (/\belectricity/i.test(clause)) return 'Electricity Bill';
  if (/\bwifi|internet|broadband\b/i.test(clause)) return 'Internet / Wi-Fi';
  if (/\bhostel/i.test(clause)) return 'Hostel Fee';
  if (/\brent/i.test(clause)) return 'Rent';
  if (/\bmovie|cinema\b/i.test(clause)) return 'Movie / Outing';
  if (/\beat(?:ing)?\s+out/i.test(clause)) return 'Eating Outside';
  if (/\bgrocer/i.test(clause)) return 'Groceries & Food';
  if (/\bcollege\s+travel|metro|bus\b/i.test(clause)) return 'College Travel';
  if (/\bschool\s+fees?\b/i.test(clause)) return 'School Fees';
  if (/\btuition(?:\s+fees?)?\b/i.test(clause)) return 'Tuition Fees';
  if (/\beducation(?:\s+expenses?)?\b/i.test(clause)) return 'Education Expenses';
  if (/\binsurance/i.test(clause)) return 'Insurance Premium';
  if (/\blaptop\b/i.test(clause)) return 'Laptop Goal';
  if (/\btrip\b/i.test(clause)) return 'Trip / Vacation Goal';
  if (/\bemergency\s+fund\b/i.test(clause)) return 'Emergency Fund';
  return fallback;
}

function extractFirstCurrencyInClause(clause: string): number | null {
  // Avoid grabbing day/week/percent numbers like "10 days" or "20%"
  const stripped = clause
    .replace(/\b\d+\s*(?:%|percent|days?|weeks?|wks?|months?|years?|yrs?|people|friends?|members?)\b/gi, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');

  const sym = stripped.match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i);
  if (sym) return parseNumberToken(sym[1], sym[2]);

  const bare = stripped.match(/\b([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\b/i);
  if (bare) return parseNumberToken(bare[1], bare[2]);

  return null;
}

function parseFreeFormMessage(text: string): ParsedMessage {
  const period = extractTimePeriod(text);
  const explicitSavePercent = extractExplicitSavePercent(text);

  // Check ALL explicit addition expressions like "₹500 + ₹400 + ₹300 = ₹1,000" or "700 + 800 = 1200"
  const explicitMathChecks: ExplicitMathCheck[] = [];
  const eqRegex =
    /((?:(?:₹|rs\.?|inr)\s*)?[0-9][0-9,]*(?:\.[0-9]+)?(?:\s*\+\s*(?:(?:₹|rs\.?|inr)\s*)?[0-9][0-9,]*(?:\.[0-9]+)?)+)\s*(?:=|equals?|makes?|totals?|\bis\b)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/gi;
  let eqMatch: RegExpExecArray | null;
  while ((eqMatch = eqRegex.exec(text)) !== null) {
    const parts = eqMatch[1]
      .split('+')
      .map((s) => extractFirstCurrencyInClause(s))
      .filter((n): n is number => n !== null);
    const claimed = parseNumberToken(eqMatch[2]);
    if (parts.length >= 2 && claimed !== null) {
      const actualSum = parts.reduce((acc, n) => acc + n, 0);
      explicitMathChecks.push({
        operandsPaise: parts,
        claimedSumPaise: claimed,
        actualSumPaise: actualSum,
        isCorrect: actualSum === claimed,
      });
    }
  }
  const explicitMathOperandsPaise = explicitMathChecks[0]?.operandsPaise ?? null;
  let claimedSumPaise: number | null = explicitMathChecks[0]?.claimedSumPaise ?? null;

  // Check claimed remaining amount ("so I have ₹200 left", "so I should have 800 left right?", "leaving ₹500")
  let claimedRemainingPaise: number | null = null;
  const remMatch =
    text.match(/(?:so\s+(?:i\s+(?:should\s+|will\s+)?have|that\s+leaves)|leaving|leaves\s+me(?:\s+with)?|remaining\s+(?:is|should\s+be|will\s+be))\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i) ||
    text.match(/(?:i\s+(?:should\s+|will\s+)?have|got)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*(?:left|remaining)/i) ||
    text.match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*(?:left|remaining)(?:\s+right|\s*\?|$)/i);
  if (remMatch) {
    claimedRemainingPaise = parseNumberToken(remMatch[1], remMatch[2]);
  }

  // Also check total claim ("total is ₹2,000", "altogether ₹1,500")
  if (claimedSumPaise === null) {
    const totClaim = text.match(/\b(?:total\s+(?:comes\s+to|is|spending\s+is)|adds\s+up\s+to|altogether\s+(?:it\s+is)?)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i);
    if (totClaim) {
      claimedSumPaise = parseNumberToken(totClaim[1], totClaim[2]);
    }
  }

  // Extract all currency amounts in message for reference
  const allAmountsPaise: number[] = [];
  const amtRegex = /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/gi;
  let m: RegExpExecArray | null;
  while ((m = amtRegex.exec(text)) !== null) {
    const p = parseNumberToken(m[1], m[2]);
    if (p !== null) allAmountsPaise.push(p);
  }

  // Strip compound travel phrases like "college travel" before global category scanning
  // so "college travel" maps strictly to travel and does NOT spawn a duplicate "College & Study" bucket.
  const textWithoutCompoundTravel = text.replace(
    /\bcollege\s+(?:travell?ing|travel|commute|transport|bus|metro|auto|rickshaw|cab)\b/gi,
    'commute'
  );

  // Detect all mentioned category needs across the full message
  const mentionedSet = new Set<string>();
  for (const def of CATEGORY_DEFS) {
    const targetText = def.key === 'college' ? textWithoutCompoundTravel : text;
    if (def.pattern.test(targetText)) mentionedSet.add(def.key);
  }

  // Detect income source type for honest labeling
  const incomeSourceType: ParsedMessage['incomeSourceType'] =
    /\b(together(?:\s+we)?\s+earn|combined\s+(?:monthly\s+)?income|husband\s+and\s+i|wife\s+and\s+i|partner\s+and\s+i|household\s+income|our\s+(?:total\s+|combined\s+)?(?:monthly\s+)?(?:income|salary|earnings))\b/i.test(
      text
    )
      ? 'combined_household'
      : /\b(i\s+(?:receive|received|earn|earned|get)|my\s+(?:monthly\s+)?(?:income|salary|stipend|allowance|pocket\s+money))\b/i.test(
          text
        )
      ? 'individual_income'
      : 'available_money';

  // Split into natural clauses on punctuation, newlines, "and", "also", "plus", "but"
  // Require whitespace after commas so thousands separators like "₹3,000" or "₹1,20,000" stay intact!
  // Also preserve "husband and I" / "electricity and wifi" intact when splitting on "and".
  const protectedText = text
    .replace(/\b(husband|wife|partner)\s+and\s+i\b/gi, '$1 & I')
    .replace(/\b(electricity)\s+and\s+(wifi|wi-fi|internet)\b/gi, '$1 & $2')
    .replace(/\b(petrol)\s+and\s+(commute|travel)\b/gi, '$1 & $2');

  const clauses = protectedText
    .split(/(?:\.(?=\s|$)|[!?\n;]+|,\s+|\band\b|\balso\b|\bplus\b|\bbut\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const availableCandidatesPaise: number[] = [];
  const isCorrectionOfTotal = /\b(actually|sorry|wait|correction|update|change|make)\b.*\b(budget|have|got|total|money|income|stipend|salary|pocket\s+money|allowance)\b/i.test(
    text
  );

  const itemBuckets = new Map<string, { label: string; amounts: number[] }>();
  const replacedItems: Array<{ key: string; label: string; oldAmountPaise: number; newAmountPaise: number }> = [];
  const longTermGoals: ParsedLongTermGoal[] = [];

  const availPattern =
    /\b(i\s+(?:just\s+)?(?:have|got|get|receive|received|earned|earn)|we\s+(?:together\s+)?(?:earn|make|get|receive|have)|together\s+(?:we\s+)?(?:earn|make|get|receive)|(?:my|our)\s+(?:total\s+|combined\s+|household\s+)?(?:monthly\s+|weekly\s+)?(?:budget|income|salary|stipend|allowance|pocket\s+money|earnings)\s*(?:is|of|around|about|approx(?:imately)?)?|budget\s+of|plan\s+(?:₹|rs\.?|inr|\d)|manage\s+(?:₹|rs\.?|inr|\d)|divide\s+(?:₹|rs\.?|inr|\d)|split\s+(?:₹|rs\.?|inr|\d)|stretch\s+(?:₹|rs\.?|inr|\d)|available\s+(?:in\s+total|is|money)?|in\s+hand|in\s+total\s+(?:i\s+have|is))\b/i;

  const isPlanHeaderPattern =
    /\b(i\s+(?:just\s+)?(?:have|got|get|receive|received|earn|earned)|we\s+(?:together\s+)?(?:earn|make|get|receive|have)|together\s+(?:we\s+)?(?:earn|make|get|receive)|(?:my|our)\s+(?:total\s+|combined\s+|household\s+)?(?:monthly\s+|weekly\s+)?(?:budget|income|salary|stipend|allowance|pocket\s+money|earnings)|plan|manage|divide|stretch|budget\s+of|available(?:\s+in\s+total)?)\b/i;

  for (const clause of clauses) {
    // Skip explicit addition equation clauses so their operands aren't mistaken for standalone fixed items
    if (/[0-9]\s*\+\s*(?:(?:₹|rs\.?|inr)\s*)?[0-9]/.test(clause) && /(?:=|equals?|makes?|totals?|\bis\b)/i.test(clause)) {
      continue;
    }

    // Skip claimed-remaining clause so "so I have ₹200 left" isn't treated as total available!
    if (/\b(left|remaining)\b/i.test(clause) && /\b(so|right|\?|leaves|leaving|should)\b/i.test(text) && claimedRemainingPaise !== null) {
      const cAmt = extractFirstCurrencyInClause(clause);
      if (cAmt === claimedRemainingPaise) continue;
    }

    // Detect replacement patterns:
    // 1) "from ₹600 to ₹800" / "increased from ₹600 to ₹800" / "changed travel from ₹600 to ₹800"
    const fromToMatch = clause.match(
      /\bfrom\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*to\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i
    );
    if (fromToMatch) {
      const oldAmt = parseNumberToken(fromToMatch[1], fromToMatch[2]);
      const newAmt = parseNumberToken(fromToMatch[3], fromToMatch[4]);
      const cat = detectCategoryInClause(clause);
      if (oldAmt !== null && newAmt !== null && cat) {
        const label = niceCustomLabel(clause, cat.label);
        const bucketKey = cat.key === 'bills' || cat.key === 'shopping' ? `${cat.key}:${label.toLowerCase()}` : cat.key;
        itemBuckets.set(bucketKey, { label, amounts: [newAmt] });
        replacedItems.push({ key: cat.key, label, oldAmountPaise: oldAmt, newAmountPaise: newAmt });
        mentionedSet.add(cat.key);
        continue;
      }
    }

    // 2) "now ₹800 instead of ₹600" / "₹800 instead of ₹600"
    const insteadOfMatch = clause.match(
      /(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*instead\s+of\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?/i
    );
    if (insteadOfMatch) {
      const newAmt = parseNumberToken(insteadOfMatch[1], insteadOfMatch[2]);
      const oldAmt = parseNumberToken(insteadOfMatch[3], insteadOfMatch[4]);
      const cat = detectCategoryInClause(clause);
      if (oldAmt !== null && newAmt !== null && cat) {
        const label = niceCustomLabel(clause, cat.label);
        const bucketKey = cat.key === 'bills' || cat.key === 'shopping' ? `${cat.key}:${label.toLowerCase()}` : cat.key;
        itemBuckets.set(bucketKey, { label, amounts: [newAmt] });
        replacedItems.push({ key: cat.key, label, oldAmountPaise: oldAmt, newAmountPaise: newAmt });
        mentionedSet.add(cat.key);
        continue;
      }
    }

    const amt = extractFirstCurrencyInClause(clause);
    if (amt === null) continue;

    // Detect long-term savings goals / targets / multi-month purchases (ISS-03)
    const goalTimelineMatch = clause.match(/\bin\s+(\d{1,2})\s*(?:months?|mos?)\b/i);
    const goalYearsMatch = clause.match(/\bin\s+(\d{1,2})\s*(?:years?|yrs?)\b/i);
    const goalMonths = goalTimelineMatch
      ? Number(goalTimelineMatch[1])
      : goalYearsMatch
      ? Number(goalYearsMatch[1]) * 12
      : null;

    const isLongTermGoalClause =
      goalMonths !== null ||
      /\b(eventually\s+want|long[- ]?term|goal\s+(?:of|to)|target\s+(?:of|is)|want\s+to\s+build|build\s+an?\s+.*emergency\s+fund|save\s+(?:for\s+)?(?:a\s+|an\s+)?(?:₹|rs\.?|inr)?\s*[0-9][0-9,]*.*(?:emergency\s+fund|fund|laptop|bike|car|trip|vacation|phone|wedding|house)|want\s+to\s+buy\s+a\s+(?:₹|rs\.?|inr)?\s*[0-9][0-9,]*.*(?:laptop|bike|car|phone|tv|camera)|take\s+a\s+(?:₹|rs\.?|inr)?\s*[0-9][0-9,]*.*trip)\b/i.test(
        clause
      ) ||
      (/\b(save|want)\b/i.test(clause) && /\b(emergency\s+fund|laptop|vacation|trip\s+to)\b/i.test(clause));

    if (isLongTermGoalClause && !/\b(per\s+month|every\s+month|monthly\s+contribution|a\s+month)\b/i.test(clause)) {
      const goalCat = detectCategoryInClause(clause);
      const goalLabel = niceCustomLabel(
        clause,
        /\btrip|vacation\b/i.test(clause)
          ? 'Trip / Vacation Goal'
          : /\blaptop\b/i.test(clause)
          ? 'Laptop Goal'
          : /\bemergency\s+fund\b/i.test(clause)
          ? 'Emergency Fund'
          : goalCat?.label ?? 'Savings Goal'
      );
      longTermGoals.push({ label: goalLabel, amountPaise: amt, months: goalMonths });
      continue;
    }

    const cat = detectCategoryInClause(clause);
    const looksLikeAvail = availPattern.test(clause) && !/\b(left|remaining)\b/i.test(clause);
    const isPlanHeader = isPlanHeaderPattern.test(clause);

    if (
      isPlanHeader &&
      !/\b(costs?|pay|paid|need\s+to\s+pay|for\s+my\s+(?:rent|hostel|food|grocer|travel|bill|recharge|dress|shoes|school|tuition)|keep\s+(?:₹|rs\.?|inr|\d)|set\s+aside|goes\s+to|spent)\b/i.test(
        clause
      ) &&
      !/\b(?:my\s+)?(?:monthly\s+|weekly\s+|total\s+)?expenses?\s+(?:are|is|total|come\s+to)\b/i.test(clause)
    ) {
      availableCandidatesPaise.push(amt);
      continue;
    }

    // Handle generic lumped "monthly expenses are ₹25,000" / "expenses are ₹25,000"
    if (
      !cat &&
      /\b(?:monthly\s+|weekly\s+|total\s+|fixed\s+|regular\s+)?expenses?\s+(?:are|is|around|about|approx(?:imately)?|total|come\s+to)\b/i.test(
        clause
      )
    ) {
      const existing = itemBuckets.get('expenses');
      if (existing) existing.amounts.push(amt);
      else itemBuckets.set('expenses', { label: 'Monthly Expenses', amounts: [amt] });
      continue;
    }

    if (cat) {
      const label = niceCustomLabel(clause, cat.label);
      const entryKey = label.toLowerCase();
      // Group by category key so contradictions like "travel ₹500 ... travel ₹900" are caught
      // while distinct bills/education/shopping items stay separate!
      const bucketKey =
        cat.key === 'bills' || cat.key === 'shopping' || cat.key === 'college'
          ? `${cat.key}:${entryKey}`
          : cat.key;
      const existing = itemBuckets.get(bucketKey);
      if (existing) {
        existing.amounts.push(amt);
      } else {
        itemBuckets.set(bucketKey, { label, amounts: [amt] });
      }
      mentionedSet.add(cat.key);
      continue;
    }

    if (looksLikeAvail) {
      availableCandidatesPaise.push(amt);
    }
  }

  // Deduplicate identical available amounts; keep distinct values to detect contradictions
  const uniqueAvail = Array.from(new Set(availableCandidatesPaise));

  const fixedItems: Array<{ key: string; label: string; amountPaise: number }> = [];
  const conflictingItems: Array<{ label: string; amountsPaise: number[] }> = [];

  for (const [bKey, data] of itemBuckets.entries()) {
    const distinct = Array.from(new Set(data.amounts));
    const baseKey = bKey.split(':')[0];
    if (distinct.length > 1) {
      conflictingItems.push({ label: data.label, amountsPaise: distinct });
      fixedItems.push({ key: baseKey, label: data.label, amountPaise: distinct[distinct.length - 1] });
    } else {
      fixedItems.push({ key: baseKey, label: data.label, amountPaise: distinct[0] });
    }
  }

  // Remove long-term-only reserve mentions when user explicitly gave long-term goals and didn't intend a single-month fixed cost
  return {
    availableCandidatesPaise: uniqueAvail,
    incomeSourceType,
    isCorrectionOfTotal,
    fixedItems,
    replacedItems,
    longTermGoals,
    conflictingItems,
    mentionedCategoryKeys: Array.from(mentionedSet),
    explicitSavePercent,
    period,
    claimedRemainingPaise,
    claimedSumPaise,
    explicitMathOperandsPaise,
    explicitMathChecks,
    allAmountsPaise,
  };
}

/** Beginner-friendly financial glossary with everyday Indian examples. */
function matchGlossaryQuestion(q: string): SmartAssistantReply | null {
  const asksMeaning =
    /\b(what\s+(?:is|does|are)|meaning\s+of|explain|define|difference\s+between|what's)\b/i.test(q);
  if (!asksMeaning) return null;

  if (/\bdifference\s+between\b.*\bincome\b.*\bsaving/i.test(q) || /\bincome\s+vs\s+saving/i.test(q)) {
    return {
      answer:
        'Income is the total money you receive (like pocket money, stipend, or salary). Savings is ONLY the portion that actually stays unspent after all your real expenses are paid.\n\nExample: If you receive ₹10,000 (money you receive) and spend ₹8,200 (money you spend), your remaining ₹1,800 is money left over — only what you actually keep aside becomes savings. A leftover budget limit is not savings on its own.',
      tips: [
        'In SettleUp, always log both money you receive and money you spend in Personal Tracker for an accurate picture.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  if (/\b(net\s+cash\s*flow|cash\s*flow|cashflow)\b/i.test(q)) {
    return {
      answer:
        'Net cash flow simply means: money left after your recorded income and expenses (Money you receive − Money you spend).\n\n• Positive example: Received ₹5,000 − Spent ₹3,800 = +₹1,200 left over.\n• Negative example: Received ₹2,000 − Spent ₹2,600 = −₹600 (you spent ₹600 more than the income recorded in that period).\n\nIf you forget to record some income, cash flow can look negative even when you have cash in hand — so it only reflects recorded entries.',
      tips: ['You can see your monthly Recorded Net Cash Flow in Analytics & Reports → Personal Analytics & Pace.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  if (/\b(emergency\s+(?:fund|money|reserve|buffer)|rainy\s+day)\b/i.test(q)) {
    return {
      answer:
        'An emergency reserve is money you keep untouched for sudden, unexpected costs — like a sudden doctor visit, urgent travel home, or a broken phone charger.\n\nExample: Even keeping ₹200–₹300 aside from a ₹3,000 budget prevents one surprise expense from ruining your food or travel money for the rest of the week.',
      tips: ['You can track an Emergency Fund goal inside Personal Tracker → + Goal.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  if (/\b(spending\s+pace|daily\s+allowance|safe\s+daily)\b/i.test(q)) {
    return {
      answer:
        'Spending Pace checks how fast you are spending compared to how many days have passed.\n\nExample: If your monthly limit is ₹6,000 for 30 days, halfway through (day 15) an even pace is around ₹3,000. Your Safe Daily Allowance simply divides your remaining budget by the remaining days — so if ₹2,000 is left with 10 days to go, your safe daily spend is ₹200/day.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  if (/\b(savings?\s+rate)\b/i.test(q)) {
    return {
      answer:
        'Your savings rate is the percentage of money you receive that stays unspent.\n\nFormula: (Money you receive − Money you spend) ÷ Money you receive × 100.\nExample: If you receive ₹10,000 and spend ₹8,000, you kept ₹2,000, which is a 20% savings rate. Without recorded income, a real savings rate cannot be calculated.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  if (/\b(budget|budgeting)\b/i.test(q) && !/\b(my\s+(?:personal\s+)?budget|personal\s+budget|group\s+balance|status|alert)\b/i.test(q)) {
    return {
      answer:
        'A budget is simply a spending plan you decide in advance for the money you have. It tells your rupees where to go (food, travel, bills, fun, emergency reserve) before you spend them — instead of wondering where your money went later.\n\nNote: Having money left inside a budget limit means you stayed under your limit, not automatically that you earned extra savings.',
      tips: ['Want to try one right now? Tell me something like: "I have ₹3,000 for food, travel, and emergency."'],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  if (/\b(net\s+balance|simplified\s+transfer|debt\s+simplif)/i.test(q)) {
    return {
      answer:
        'In shared groups, Net Balance shows your overall position in plain English:\n• "To receive ₹X" — friends owe you ₹X overall.\n• "To pay ₹X" — you owe friends ₹X overall.\n• "Settled" — everything is even (₹0.00).\n\nDebt simplification reduces unnecessary back-and-forth payments so the group settles with the fewest transfers possible.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/balances',
      mode: 'rule_based',
    };
  }

  if (/\b(paise|largest[- ]remainder|rounding)\b/i.test(q)) {
    return {
      answer:
        '1 Rupee = 100 paise. SettleUp stores and calculates every amount as whole integer paise so decimals never drift (for example, splitting ₹100.00 among 3 people gives ₹33.34, ₹33.33, and ₹33.33 — adding up to exactly ₹100.00 with zero lost paise).',
      disclaimer: READ_ONLY_DISCLAIMER,
      mode: 'rule_based',
    };
  }

  if (/\b(utr|upi\s+qr)\b/i.test(q)) {
    return {
      answer:
        'A UTR (Unique Transaction Reference) is the 12-digit receipt number shown by Google Pay, PhonePe, Paytm, or your bank after a UPI transfer. Recording it helps your friend confirm they actually received the payment before SettleUp marks the balance settled.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/settlements',
      mode: 'rule_based',
    };
  }

  return null;
}

/** Check if user is asking "Can I spend ₹X on Y?" / "Can I afford ₹X?" against an active plan or monthly records. */
function handleAffordabilityCheck(
  question: string,
  parsed: ParsedMessage,
  activePlan: AssistantPlanState | null,
  ctx: AssistantUserContext
): SmartAssistantReply | null {
  const q = question.toLowerCase();
  const asksCanSpend =
    /\b(can\s+i\s+(?:spend|afford|buy|pay|use)|is\s+it\s+(?:okay|ok|safe)\s+to\s+spend|what\s+if\s+i\s+spend|will\s+i\s+have\s+enough\s+(?:for|if))\b/i.test(
      q
    );
  if (!asksCanSpend) return null;

  const amtPaise =
    parsed.fixedItems[0]?.amountPaise ?? parsed.allAmountsPaise[0] ?? extractFirstCurrencyInClause(question);
  if (amtPaise === null) return null;

  const cat = detectCategoryInClause(question);
  const itemLabel = niceCustomLabel(question, cat ? cat.label : 'this extra expense');

  if (activePlan) {
    const fixedSum = activePlan.fixedItems.reduce((s, f) => s + f.amountPaise, 0);
    const flexPool = activePlan.totalAvailablePaise - fixedSum;
    const reserveSum = activePlan.lastBreakdown
      .filter((r) => r.key === 'emergency' || r.key === 'savings')
      .reduce((s, r) => s + r.amountPaise, 0);
    const nonReserveFlex = activePlan.totalAvailablePaise - fixedSum - reserveSum;
    const afterSpend = flexPool - amtPaise;
    const afterNonReserve = nonReserveFlex - amtPaise;

    const understood = [
      `Active plan starting amount: ${fmtINR(activePlan.totalAvailablePaise)}${activePlan.periodLabel ? ` (${activePlan.periodLabel})` : ''} [From this conversation]`,
      `Already committed items: ${fmtINR(fixedSum)} · Flexible pool before this: ${fmtINR(Math.max(0, flexPool))}`,
      `Checking extra spend: ${itemLabel} = ${fmtINR(amtPaise)} [User estimate]`,
    ];

    if (amtPaise > flexPool) {
      const shortfall = amtPaise - Math.max(0, flexPool);
      return {
        answer: `Spending ${fmtINR(amtPaise)} on ${itemLabel} would push your ${fmtINR(activePlan.totalAvailablePaise)} plan over budget by ${fmtINR(shortfall)}. I wouldn't recommend adding it unless you lower another item first.`,
        understood,
        mathSummary: {
          startingPaise: activePlan.totalAvailablePaise,
          allocatedPaise: fixedSum + amtPaise,
          remainingPaise: flexPool - amtPaise,
          isOverBudget: true,
          shortfallPaise: shortfall,
        },
        tips: [
          `You currently have ${fmtINR(Math.max(0, flexPool))} left after your fixed items.`,
          `If you still want to include ${itemLabel}, try replying with a smaller amount (for example, "${itemLabel} ₹${Math.max(50, Math.floor(Math.max(0, flexPool) / 200))}") or tell me which category to trim.`,
        ],
        disclaimer: READ_ONLY_DISCLAIMER,
        planState: activePlan,
        mode: 'rule_based',
      };
    }

    const touchesReserves = afterNonReserve < 0;
    return {
      answer: touchesReserves
        ? `Yes, ${fmtINR(amtPaise)} for ${itemLabel} fits inside your ${fmtINR(activePlan.totalAvailablePaise)} plan mathematically, leaving ${fmtINR(afterSpend)} for all other flexible categories — **however**, it would dip ${fmtINR(Math.abs(afterNonReserve))} into your planned savings / emergency reserve.`
        : `Yes, ${fmtINR(amtPaise)} for ${itemLabel} fits comfortably inside your current ${fmtINR(activePlan.totalAvailablePaise)} plan without touching your planned savings or emergency reserve.\n\nAfter setting aside ${fmtINR(amtPaise)}, you would still have ${fmtINR(afterSpend)} remaining for the rest of your flexible needs (including ${fmtINR(reserveSum)} in reserves).`,
      understood,
      mathSummary: {
        startingPaise: activePlan.totalAvailablePaise,
        allocatedPaise: fixedSum + amtPaise,
        remainingPaise: afterSpend,
        isOverBudget: false,
      },
      tips: [
        `Reply "Add ${itemLabel} ${fmtINR(amtPaise)}" if you want me to lock it into the plan and rebalance the remaining categories.`,
        'This check does not record any actual transaction in SettleUp.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      planState: activePlan,
      mode: 'rule_based',
    };
  }

  // Fallback: check against real recorded monthly SettleUp budget/income
  const cap = ctx.spendingPace.referenceCapPaise;
  if (cap !== null && ctx.spendingPace.remainingCapPaise !== null) {
    const rem = ctx.spendingPace.remainingCapPaise;
    const after = rem - amtPaise;
    const sourceText =
      ctx.spendingPace.referenceSource === 'overall_budget'
        ? 'monthly overall budget'
        : 'recorded money received this month';
    return {
      answer:
        after >= 0
          ? `Based on your ${sourceText} (${fmtINR(cap)}), you currently have ${fmtINR(rem)} left after ${fmtINR(ctx.monthlyExpensePaise)} in recorded spending. Spending ${fmtINR(amtPaise)} on ${itemLabel} would leave ${fmtINR(after)} remaining for the rest of the month.`
          : `Spending ${fmtINR(amtPaise)} on ${itemLabel} would exceed your remaining ${sourceText} (${fmtINR(Math.max(0, rem))}) by ${fmtINR(Math.abs(after))}.`,
      understood: [
        `Recorded ${sourceText}: ${fmtINR(cap)} [Recorded in SettleUp]`,
        `Recorded money spent this month: ${fmtINR(ctx.monthlyExpensePaise)} [Recorded in SettleUp]`,
        `Proposed spend: ${itemLabel} = ${fmtINR(amtPaise)} [User estimate]`,
      ],
      mathSummary: {
        startingPaise: cap,
        allocatedPaise: ctx.monthlyExpensePaise + amtPaise,
        remainingPaise: after,
        isOverBudget: after < 0,
        ...(after < 0 ? { shortfallPaise: Math.abs(after) } : {}),
      },
      tips: [
        'Note: I can only see transactions recorded inside SettleUp — not unrecorded cash or bank balances.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  return {
    answer: `I'd love to check if ${fmtINR(amtPaise)} for ${itemLabel} fits safely, but I don't have your available amount yet (and no monthly income or overall budget is recorded in SettleUp).`,
    clarifications: [
      'How much total money do you currently have available to plan with?',
      'Which time period should that money last for (today, this week, or this month)?',
    ],
    disclaimer: READ_ONLY_DISCLAIMER,
    suggestedRoute: '/personal',
    mode: 'rule_based',
  };
}

function reconstructPlanFromHistory(history?: AssistantHistoryItem[]): AssistantPlanState | null {
  if (!history || history.length === 0) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.role !== 'user') continue;
    const p = parseFreeFormMessage(h.text);
    const total = p.availableCandidatesPaise[0] ?? (p.fixedItems.length === 0 ? p.allAmountsPaise[0] ?? null : null);
    if (total !== null) {
      const flexKeys =
        p.mentionedCategoryKeys.length > 0
          ? Array.from(new Set([...p.mentionedCategoryKeys, 'emergency']))
          : [...DEFAULT_FLEX_KEYS];
      return {
        totalAvailablePaise: total,
        periodLabel: p.period.label,
        days: p.period.days,
        fixedItems: p.fixedItems,
        flexibleKeys: flexKeys,
        explicitSavePercent: p.explicitSavePercent,
        lastBreakdown: [],
      };
    }
  }
  return null;
}

function composePlanReply(input: {
  totalAvailablePaise: number;
  periodLabel: string | null;
  days: number | null;
  fixedItems: Array<{ key: string; label: string; amountPaise: number }>;
  flexibleKeys: string[];
  explicitSavePercent: number | null;
  weightAdjustText: string;
  ctx: AssistantUserContext;
  introPrefix?: string;
  extraUnderstood?: string[];
  extraClarifications?: string[];
  mathCorrectionNote?: string;
}): SmartAssistantReply {
  const {
    totalAvailablePaise,
    periodLabel,
    days,
    fixedItems,
    explicitSavePercent,
    weightAdjustText,
    ctx,
  } = input;

  const fixedSum = fixedItems.reduce((s, item) => s + item.amountPaise, 0);
  const remainingAfterFixed = totalAvailablePaise - fixedSum;

  const understood: string[] = [
    `Starting amount: ${fmtINR(totalAvailablePaise)} [User estimate]`,
    periodLabel
      ? `Time period: ${periodLabel} [User provided]`
      : 'Time period: Not specified yet (not assuming weekly, monthly, or daily) [Missing info]',
  ];

  if (fixedItems.length > 0) {
    const summaryList = fixedItems.map((f) => `${f.label}: ${fmtINR(f.amountPaise)}`).join(', ');
    understood.push(`Named expenses / reserves (${fixedItems.length}): ${summaryList} — subtotal ${fmtINR(fixedSum)} [User estimates]`);
  }
  if (input.extraUnderstood?.length) {
    understood.push(...input.extraUnderstood);
  }

  // Case A: User's fixed amounts EXCEED total available money — NEVER recommend overspending!
  if (remainingAfterFixed < 0) {
    const shortfall = Math.abs(remainingAfterFixed);
    const breakdown: AssistantBreakdownRow[] = fixedItems.map((f) => ({
      key: f.key,
      label: f.label,
      amountPaise: f.amountPaise,
      percent: totalAvailablePaise > 0 ? Math.round((f.amountPaise / totalAvailablePaise) * 100) : 0,
      source: 'user_estimate',
      ...(days && days > 1 ? { perDayPaise: Math.floor(f.amountPaise / days) } : {}),
    }));

    const largestFixed = [...fixedItems].sort((a, b) => b.amountPaise - a.amountPaise)[0];
    const clarifications: string[] = [];
    if (!periodLabel) {
      clarifications.push('Are all of these expenses for the same time period (for example, all in one week or one month)?');
    }
    clarifications.push('Which of these items are strict essentials, and which can be trimmed or delayed?');
    if (input.extraClarifications?.length) clarifications.push(...input.extraClarifications);

    const planState: AssistantPlanState = {
      totalAvailablePaise,
      periodLabel,
      days,
      fixedItems,
      flexibleKeys: input.flexibleKeys,
      explicitSavePercent,
      lastBreakdown: breakdown,
    };

    const parts: string[] = [];
    if (input.mathCorrectionNote) parts.push(input.mathCorrectionNote);
    parts.push(
      `Your listed expenses add up to ${fmtINR(fixedSum)}, which is **${fmtINR(shortfall)} more** than your available ${fmtINR(totalAvailablePaise)}. To keep your plan safe, I will not recommend spending more than you have.`
    );
    parts.push(
      `Next step: look at trimming or postponing ${fmtINR(shortfall)} across your flexible items${
        largestFixed ? ` (your largest listed item is ${largestFixed.label} at ${fmtINR(largestFixed.amountPaise)})` : ''
      }, or tell me if you have extra money coming in.`
    );

    return {
      answer: parts.join('\n\n'),
      understood,
      mathSummary: {
        startingPaise: totalAvailablePaise,
        allocatedPaise: fixedSum,
        remainingPaise: remainingAfterFixed,
        isOverBudget: true,
        shortfallPaise: shortfall,
      },
      breakdown,
      clarifications,
      tips: [
        'Reply with an updated amount (for example, "Actually shopping is ₹300" or "Actually I have ₹3,500") and I will recalculate right away.',
        'These are planning estimates only — your actual SettleUp transactions remain untouched.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      planState,
      mode: 'rule_based',
    };
  }

  // Case B: Balanced or surplus after fixed items — allocate remaining cleanly across flexible needs
  const fixedKeySet = new Set(fixedItems.map((f) => f.key));
  const candidateFlexKeys = input.flexibleKeys.filter((k) => !fixedKeySet.has(k));

  // If user listed fixed items AND still has leftover money with no extra needs named, show "Unallocated / Flexible Reserve"
  const weights: Array<{ key: string; label: string; weight: number; reason: string }> = [];
  if (remainingAfterFixed > 0) {
    if (candidateFlexKeys.length === 0) {
      if (fixedItems.length > 0) {
        weights.push({
          key: 'savings',
          label: 'Remaining Flexible / Buffer',
          weight: 100,
          reason: 'keeps your leftover money unspent as a cushion until you decide how to use it',
        });
      } else {
        for (const k of DEFAULT_FLEX_KEYS) {
          const def = CATEGORY_MAP.get(k)!;
          weights.push({ key: def.key, label: def.label, weight: def.defaultWeight, reason: def.reason });
        }
      }
    } else {
      for (const k of candidateFlexKeys) {
        const def = CATEGORY_MAP.get(k);
        if (!def) continue;
        const customLbl =
          k === 'shopping' && /\bdress\b/i.test(weightAdjustText)
            ? 'Dress / Clothing'
            : k === 'shopping' && /\bshoes|sneakers\b/i.test(weightAdjustText)
            ? 'Shoes / Footwear'
            : def.label;
        weights.push({ key: def.key, label: customLbl, weight: def.defaultWeight, reason: def.reason });
      }
      // If user named only unpriced needs without an emergency reserve, include a small emergency buffer when >= 2 needs
      if (!fixedKeySet.has('emergency') && !weights.some((w) => w.key === 'emergency')) {
        weights.push({
          key: 'emergency',
          label: 'Emergency Buffer',
          weight: 10,
          reason: 'protects against small surprise costs',
        });
      }
    }
  }

  // Apply qualitative weight tweaks ("more for food", "cut travel", "without entertainment", "save 25%")
  const q = weightAdjustText.toLowerCase();
  if (/\b(more|increase|extra|higher|prioriti[sz]e)\b.*\b(food|grocer|meal)/i.test(q)) {
    const w = weights.find((x) => x.key === 'food');
    if (w) w.weight += 15;
  }
  if (/\b(cut|less|reduce)\b.*\b(travel|commute)/i.test(q)) {
    const w = weights.find((x) => x.key === 'travel');
    if (w) w.weight = Math.max(4, w.weight - 8);
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(travel|commute)/i.test(q)) {
    const w = weights.find((x) => x.key === 'travel');
    if (w) w.weight += 12;
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(college|study|book)/i.test(q)) {
    const w = weights.find((x) => x.key === 'college');
    if (w) w.weight += 12;
  }
  if (/\b(more|increase|extra|prioriti[sz]e)\b.*\b(save|saving|savings|emergency)/i.test(q)) {
    const w = weights.find((x) => x.key === 'savings' || x.key === 'emergency');
    if (w) w.weight += 15;
  }
  if (/\b(cut|no|without|skip)\b.*\b(fun|entertainment|outing|movie|eat(?:ing)?\s+out)/i.test(q)) {
    const idx = weights.findIndex((x) => x.key === 'dining');
    if (idx >= 0 && weights.length > 1) weights.splice(idx, 1);
  }

  if (explicitSavePercent !== null && remainingAfterFixed > 0) {
    const targetSavePaise = Math.round((totalAvailablePaise * explicitSavePercent) / 100);
    if (targetSavePaise <= remainingAfterFixed) {
      const saveWeight = (targetSavePaise / remainingAfterFixed) * 100;
      const saveItem = weights.find((x) => x.key === 'savings');
      const others = weights.filter((x) => x.key !== 'savings');
      const otherSum = others.reduce((s, x) => s + x.weight, 0) || 1;
      const targetOther = Math.max(0.01, 100 - saveWeight);
      others.forEach((o) => {
        o.weight = (o.weight / otherSum) * targetOther;
      });
      if (saveItem) {
        saveItem.weight = saveWeight;
      } else {
        weights.push({
          key: 'savings',
          label: 'Planned Savings',
          weight: saveWeight,
          reason: `matches your ${explicitSavePercent}% savings preference`,
        });
      }
    }
  }

  const allocatedFlex = remainingAfterFixed > 0 ? allocateByWeights(remainingAfterFixed, weights) : [];

  const breakdown: AssistantBreakdownRow[] = [
    ...fixedItems.map((f) => ({
      key: f.key,
      label: f.label,
      amountPaise: f.amountPaise,
      percent: totalAvailablePaise > 0 ? Math.round((f.amountPaise / totalAvailablePaise) * 100) : 0,
      source: 'user_estimate' as const,
      ...(days && days > 1 ? { perDayPaise: Math.floor(f.amountPaise / days) } : {}),
    })),
    ...allocatedFlex.map((r) => ({
      key: r.key,
      label: r.label,
      amountPaise: r.amountPaise,
      percent: totalAvailablePaise > 0 ? Math.round((r.amountPaise / totalAvailablePaise) * 100) : 0,
      source: 'suggested' as const,
      ...(days && days > 1 ? { perDayPaise: Math.floor(r.amountPaise / days) } : {}),
    })),
  ];

  const totalAllocated = breakdown.reduce((s, r) => s + r.amountPaise, 0);
  const unallocated = totalAvailablePaise - totalAllocated;

  const clarifications: string[] = [];
  if (!periodLabel) {
    clarifications.push('How many days or weeks should this amount cover (e.g., 1 week, 10 days, or a full month)?');
  }
  if (candidateFlexKeys.includes('shopping')) {
    clarifications.push('Do you already have an estimated price for the shopping item / dress?');
  }
  if (fixedItems.length === 0) {
    clarifications.push('Do you already know any fixed cost (for example, "travel costs ₹800") so I can lock it in first?');
  }
  if (input.extraClarifications?.length) {
    clarifications.push(...input.extraClarifications);
  }

  const reasons: string[] = [];
  if (fixedItems.length > 0) {
    reasons.push(`Your own estimated costs (${fmtINR(fixedSum)}) are locked in first before splitting the remaining ${fmtINR(remainingAfterFixed)}.`);
  } else {
    reasons.push('Essentials like food and travel are weighted higher so daily needs stay protected, while a reserve cushions surprise expenses.');
  }
  if (days && days > 1) {
    const spendable = breakdown
      .filter((r) => r.key !== 'savings' && r.key !== 'emergency')
      .reduce((s, r) => s + r.amountPaise, 0);
    reasons.push(
      `Across ${days} days, try keeping everyday spending around ${fmtINR(Math.floor(spendable / days))}/day so your planned reserve stays intact.`
    );
  }
  if (ctx.topCategories.length > 0) {
    const top = ctx.topCategories[0];
    reasons.push(
      `From your recorded SettleUp history this month, your highest spending category is "${top.category}" (${fmtINR(top.totalPaise)}).`
    );
  }
  if (ctx.groupToPayPaise > 0) {
    reasons.push(
      `Reminder from your shared groups: you currently have ${fmtINR(ctx.groupToPayPaise)} to pay — keep that separate from this personal plan.`
    );
  }
  reasons.push(
    'You can tweak any line anytime — try saying "Actually my travel costs ₹800", "save 25%", or "Can I spend ₹300 on eating outside?".'
  );

  const perDayTotal = days && days > 1 ? Math.floor(totalAvailablePaise / days) : null;
  const headerLine = input.introPrefix
    ? input.introPrefix
    : periodLabel && perDayTotal !== null
    ? `Here is a suggested ${periodLabel} plan for ${fmtINR(totalAvailablePaise)} (about ${fmtINR(perDayTotal)}/day average):`
    : `Here is a suggested starting plan for ${fmtINR(totalAvailablePaise)}:`;

  const answerParts: string[] = [];
  if (input.mathCorrectionNote) answerParts.push(input.mathCorrectionNote);
  answerParts.push(
    `${headerLine} Every rupee is checked using exact integer-paise arithmetic so all parts add up to ${fmtINR(totalAllocated)} (remaining unallocated: ${fmtINR(unallocated)}).`
  );
  answerParts.push(
    'These numbers are suggestions to help you plan — not your actual spending. Planned savings or leftover budget only become real savings when the money stays unspent.'
  );

  const nextPlanState: AssistantPlanState = {
    totalAvailablePaise,
    periodLabel,
    days,
    fixedItems,
    flexibleKeys: Array.from(new Set([...input.flexibleKeys, ...allocatedFlex.map((a) => a.key)])),
    explicitSavePercent,
    lastBreakdown: breakdown,
  };

  return {
    answer: answerParts.join('\n\n'),
    understood,
    mathSummary: {
      startingPaise: totalAvailablePaise,
      allocatedPaise: totalAllocated,
      remainingPaise: unallocated,
      isOverBudget: false,
    },
    breakdown,
    clarifications: clarifications.length > 0 ? clarifications : undefined,
    tips: reasons,
    disclaimer: READ_ONLY_DISCLAIMER,
    suggestedRoute: '/personal',
    planState: nextPlanState,
    mode: 'rule_based',
  };
}

export function buildSmartAssistantReply(input: {
  question: string;
  history?: AssistantHistoryItem[];
  planState?: AssistantPlanState | null;
  context: AssistantUserContext;
}): SmartAssistantReply {
  const question = input.question.trim();
  const q = question.toLowerCase();
  const ctx = input.context;
  const activePlan = input.planState ?? reconstructPlanFromHistory(input.history);

  // 1. Strict read-only safety guardrail for write / payment commands
  if (
    /\b(auto[- ]?pay|send money|transfer now|pay\s+\w+\s+for\s+me|delete my|remove my|edit my transaction|update my transaction|log this expense for me|add an expense for me|mark settled for me|change my budget in db)\b/i.test(
      q
    )
  ) {
    return {
      answer:
        'I am strictly read-only — I can never add, edit, or delete your transactions, modify saved budgets/goals, or send payments automatically. Any change to your records requires you to confirm and save it yourself in the right screen.',
      tips: [
        'For individual entries, open Personal Tracker and click "Add Personal Expense" or "Add Income".',
        'For shared bills, open Add Group Expense and review the split preview before saving.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: q.includes('group') ? '/add-expense' : '/personal',
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  // Parse the user's free-form message first so compound calculation + glossary queries both work
  const parsed = parseFreeFormMessage(question);

  // 2. Standalone glossary check (skip if message also includes explicit math equations so both are answered below)
  const glossaryReply = matchGlossaryQuestion(q);
  if (glossaryReply && parsed.explicitMathChecks.length === 0) {
    return {
      ...glossaryReply,
      ...(activePlan ? { planState: activePlan } : {}),
    };
  }

  // 3. Explicit arithmetic check(s) ("₹700 + ₹800 = ₹1,200, right?", multiple equations, or with starting budget)
  if (parsed.explicitMathChecks.length > 0) {
    const lines: string[] = [];
    let anyIncorrect = false;
    let totalCheckedSum = 0;

    for (const check of parsed.explicitMathChecks) {
      const expr = check.operandsPaise.map((n) => fmtINR(n)).join(' + ');
      totalCheckedSum += check.actualSumPaise;
      if (!check.isCorrect) {
        anyIncorrect = true;
        const diff = check.actualSumPaise - check.claimedSumPaise;
        lines.push(
          `• **Incorrect:** ${expr} actually adds up to **${fmtINR(check.actualSumPaise)}**, not ${fmtINR(check.claimedSumPaise)} (off by ${fmtINR(Math.abs(diff))} ${diff > 0 ? 'higher' : 'lower'}).`
        );
      } else {
        lines.push(`• **Correct:** ${expr} = **${fmtINR(check.actualSumPaise)}**.`);
      }
    }

    const startingAvail =
      parsed.availableCandidatesPaise.length === 1 ? parsed.availableCandidatesPaise[0] : null;
    let remainingPaise = 0;
    let isOver = false;
    if (startingAvail !== null) {
      remainingPaise = startingAvail - totalCheckedSum;
      isOver = remainingPaise < 0;
      if (parsed.claimedRemainingPaise !== null && parsed.claimedRemainingPaise !== remainingPaise) {
        lines.push(
          remainingPaise >= 0
            ? `• **Remaining balance check:** ${fmtINR(startingAvail)} − ${fmtINR(totalCheckedSum)} leaves **${fmtINR(remainingPaise)}**, not ${fmtINR(parsed.claimedRemainingPaise)}.`
            : `• **Remaining balance check:** ${fmtINR(totalCheckedSum)} exceeds ${fmtINR(startingAvail)} by **${fmtINR(Math.abs(remainingPaise))}** (instead of ${fmtINR(parsed.claimedRemainingPaise)} left).`
        );
      } else {
        lines.push(
          remainingPaise >= 0
            ? `• From ${fmtINR(startingAvail)}, that leaves **${fmtINR(remainingPaise)}** remaining.`
            : `• That exceeds ${fmtINR(startingAvail)} by **${fmtINR(Math.abs(remainingPaise))}**.`
        );
      }
    }

    if (glossaryReply) {
      lines.push('');
      lines.push(`**Also, about the term you asked:** ${glossaryReply.answer}`);
    }

    const header = anyIncorrect
      ? 'Good catch checking the math!'
      : parsed.explicitMathChecks.length > 1
      ? 'All of your calculations are spot on!'
      : 'Your calculation is spot on!';

    return {
      answer: `${header}\n\n${lines.join('\n')}`,
      mathSummary: {
        startingPaise: startingAvail ?? totalCheckedSum,
        allocatedPaise: totalCheckedSum,
        remainingPaise: startingAvail !== null ? remainingPaise : 0,
        isOverBudget: isOver,
        ...(isOver ? { shortfallPaise: Math.abs(remainingPaise) } : {}),
      },
      tips:
        startingAvail === null
          ? ['Share your starting money too if you would like me to check how much stays left over.']
          : ['You can also tell me what categories you want to divide the remaining amount across.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  // 4. Detect contradictory amounts in the SAME message (without clear single correction)
  if (parsed.availableCandidatesPaise.length > 1 && !parsed.isCorrectionOfTotal) {
    const listed = parsed.availableCandidatesPaise.map((a) => fmtINR(a)).join(' and ');
    return {
      answer: `I noticed two different total available amounts in your message: **${listed}**. To avoid guessing your budget incorrectly, could you confirm which starting amount I should use?`,
      understood: [
        `Conflicting available amounts found: ${listed} [Needs confirmation]`,
        ...(parsed.fixedItems.length > 0
          ? [`Named expenses noted: ${parsed.fixedItems.map((f) => `${f.label} (${fmtINR(f.amountPaise)})`).join(', ')} [User estimates]`]
          : []),
        ...(parsed.period.label ? [`Time period: ${parsed.period.label} [User provided]`] : []),
      ],
      clarifications: [
        `Should I plan around ${fmtINR(parsed.availableCandidatesPaise[0])} or ${fmtINR(parsed.availableCandidatesPaise[1])} (or combine them)?`,
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  if (parsed.conflictingItems.length > 0 && !/\b(actually|changed|now|instead|not)\b/i.test(q)) {
    const conflictText = parsed.conflictingItems
      .map((c) => `${c.label}: ${c.amountsPaise.map((a) => fmtINR(a)).join(' vs ')}`)
      .join('; ');
    return {
      answer: `I spotted conflicting amounts for the same item (${conflictText}). Could you confirm which figure is right so my math stays accurate?`,
      understood: [`Conflicting item estimates: ${conflictText} [Needs confirmation]`],
      clarifications: ['Reply with the right figure (for example, "Travel is ₹900") and I will build the full plan immediately.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  // 5. "Can I spend ₹300 on eating outside?" affordability check
  const affordReply = handleAffordabilityCheck(question, parsed, activePlan, ctx);
  if (affordReply) return affordReply;

  // 6. Follow-up updates to an ACTIVE plan ("Actually, my travelling costs ₹800", "save 30%", "more for food", "Actually I have ₹4,000", "for 14 days")
  const isFollowUpAdjustment =
    Boolean(activePlan) &&
    parsed.availableCandidatesPaise.length === 0 &&
    (parsed.fixedItems.length > 0 ||
      parsed.explicitSavePercent !== null ||
      /\b(actually|instead|change|update|make|set|add|more for|less for|cut|increase|reduce|adjust|shift|prioriti[sz]e|without|skip|extra for)\b/i.test(
        q
      ) ||
      (parsed.period.days !== null && question.length <= 45));

  if (isFollowUpAdjustment && activePlan) {
    const mergedFixed = [...activePlan.fixedItems];
    const updatedLabels: string[] = [];

    for (const incoming of parsed.fixedItems) {
      const idx = mergedFixed.findIndex(
        (f) => f.label.toLowerCase() === incoming.label.toLowerCase() || (f.key === incoming.key && f.key !== 'bills' && f.key !== 'shopping')
      );
      if (idx >= 0) {
        mergedFixed[idx] = incoming;
      } else {
        mergedFixed.push(incoming);
      }
      updatedLabels.push(`${incoming.label} set to ${fmtINR(incoming.amountPaise)}`);
    }

    const nextPeriodLabel = parsed.period.label ?? activePlan.periodLabel;
    const nextDays = parsed.period.days ?? activePlan.days;
    const nextSavePct = parsed.explicitSavePercent ?? activePlan.explicitSavePercent;
    const nextFlexKeys = Array.from(new Set([...activePlan.flexibleKeys, ...parsed.mentionedCategoryKeys]));

    const changeDesc =
      updatedLabels.length > 0
        ? `Updated your ${fmtINR(activePlan.totalAvailablePaise)} plan (${updatedLabels.join(', ')}) and recalculated the remaining categories:`
        : nextSavePct !== null && parsed.explicitSavePercent !== null
        ? `Updated your ${fmtINR(activePlan.totalAvailablePaise)} plan to set aside ${nextSavePct}% for planned savings:`
        : `Rebalanced your ${fmtINR(activePlan.totalAvailablePaise)} plan based on your update:`;

    return composePlanReply({
      totalAvailablePaise: activePlan.totalAvailablePaise,
      periodLabel: nextPeriodLabel,
      days: nextDays,
      fixedItems: mergedFixed,
      flexibleKeys: nextFlexKeys,
      explicitSavePercent: nextSavePct,
      weightAdjustText: question,
      ctx,
      introPrefix: changeDesc,
      extraUnderstood: ['Kept your previous conversation details — no need to repeat them.'],
    });
  }

  // Follow-up correcting ONLY the total available amount ("Actually I have ₹4,000 instead")
  if (activePlan && parsed.availableCandidatesPaise.length === 1 && parsed.isCorrectionOfTotal && parsed.fixedItems.length === 0) {
    const newTotal = parsed.availableCandidatesPaise[0];
    return composePlanReply({
      totalAvailablePaise: newTotal,
      periodLabel: parsed.period.label ?? activePlan.periodLabel,
      days: parsed.period.days ?? activePlan.days,
      fixedItems: activePlan.fixedItems,
      flexibleKeys: activePlan.flexibleKeys,
      explicitSavePercent: parsed.explicitSavePercent ?? activePlan.explicitSavePercent,
      weightAdjustText: question,
      ctx,
      introPrefix: `Updated your starting amount from ${fmtINR(activePlan.totalAvailablePaise)} to ${fmtINR(newTotal)} while keeping your earlier items:`,
    });
  }

  // 7. New budget / multi-expense plan when user provides an available total (or single amount)
  const totalAvailable =
    parsed.availableCandidatesPaise.length > 0
      ? parsed.availableCandidatesPaise[parsed.availableCandidatesPaise.length - 1]
      : parsed.fixedItems.length === 0 && parsed.allAmountsPaise.length === 1
      ? parsed.allAmountsPaise[0]
      : null;

  if (totalAvailable !== null) {
    // Check if the user made a calculation mistake on claimed remaining or claimed total
    let mathCorrectionNote: string | undefined;
    if (parsed.fixedItems.length > 0) {
      const actualExpenseSum = parsed.fixedItems.reduce((s, f) => s + f.amountPaise, 0);
      const actualRemaining = totalAvailable - actualExpenseSum;

      if (parsed.claimedSumPaise !== null && parsed.claimedSumPaise !== actualExpenseSum) {
        mathCorrectionNote = `Quick math check: your listed items actually add up to **${fmtINR(actualExpenseSum)}**, not ${fmtINR(parsed.claimedSumPaise)} (a difference of ${fmtINR(Math.abs(actualExpenseSum - parsed.claimedSumPaise))}).`;
      } else if (parsed.claimedRemainingPaise !== null && parsed.claimedRemainingPaise !== actualRemaining) {
        mathCorrectionNote =
          actualRemaining >= 0
            ? `Quick math check: ${fmtINR(totalAvailable)} − ${fmtINR(actualExpenseSum)} leaves **${fmtINR(actualRemaining)}**, not ${fmtINR(parsed.claimedRemainingPaise)}.`
            : `Quick math check: your listed items add up to **${fmtINR(actualExpenseSum)}**, so instead of having ${fmtINR(parsed.claimedRemainingPaise)} left, you are actually **${fmtINR(Math.abs(actualRemaining))} short** of ${fmtINR(totalAvailable)}.`;
      }
    }

    const flexKeys =
      parsed.longTermGoals.length > 0 && parsed.fixedItems.length > 0
        ? []
        : parsed.mentionedCategoryKeys.length > 0
        ? parsed.mentionedCategoryKeys
        : parsed.fixedItems.length === 0
        ? [...DEFAULT_FLEX_KEYS]
        : [];

    const extraUnderstood: string[] = [];
    const extraClarifications: string[] = [];
    if (parsed.incomeSourceType === 'combined_household') {
      extraUnderstood.push('Source type: Combined household income [User estimate]');
    } else if (parsed.incomeSourceType === 'individual_income') {
      extraUnderstood.push('Source type: Individual income [User estimate]');
    }

    let goalsNote = '';
    if (parsed.longTermGoals.length > 0) {
      const goalLines = parsed.longTermGoals.map((g) => {
        if (g.months && g.months > 0) {
          const perMonth = Math.ceil(g.amountPaise / g.months);
          return `• **${g.label}**: ${fmtINR(g.amountPaise)} target over ${g.months} months (~${fmtINR(perMonth)}/month)`;
        }
        return `• **${g.label}**: ${fmtINR(g.amountPaise)} long-term target (timeline not specified — not subtracted from this month's balance)`;
      });
      extraUnderstood.push(
        `Long-term goals separated from monthly expenses (${parsed.longTermGoals.length}): ${parsed.longTermGoals
          .map((g) => `${g.label} (${fmtINR(g.amountPaise)}${g.months ? ` in ${g.months} mo` : ''})`)
          .join(', ')} [Target estimates]`
      );
      if (parsed.longTermGoals.some((g) => !g.months)) {
        extraClarifications.push(
          'What target timeline (number of months) or monthly contribution would you like for your long-term savings goal(s)?'
        );
      }
      const monthlySurplus = totalAvailable - parsed.fixedItems.reduce((s, f) => s + f.amountPaise, 0);
      const datedMonthlyNeed = parsed.longTermGoals
        .filter((g) => g.months && g.months > 0)
        .reduce((s, g) => s + Math.ceil(g.amountPaise / g.months!), 0);
      goalsNote =
        `\n\n**Long-term goals (kept separate from this month's expenses):**\n${goalLines.join('\n')}` +
        (datedMonthlyNeed > 0 && monthlySurplus > 0
          ? datedMonthlyNeed > monthlySurplus
            ? `\nNote: Your dated goals require ~${fmtINR(datedMonthlyNeed)}/month, which is ${fmtINR(datedMonthlyNeed - monthlySurplus)} above your current ${fmtINR(monthlySurplus)} monthly surplus.`
            : `\nYour dated goals need ~${fmtINR(datedMonthlyNeed)}/month, leaving ${fmtINR(monthlySurplus - datedMonthlyNeed)}/month for undated goals or buffer.`
          : '');
    }

    const reply = composePlanReply({
      totalAvailablePaise: totalAvailable,
      periodLabel: parsed.period.label,
      days: parsed.period.days,
      fixedItems: parsed.fixedItems,
      flexibleKeys: flexKeys,
      explicitSavePercent: parsed.explicitSavePercent,
      weightAdjustText: question,
      ctx,
      extraUnderstood: extraUnderstood.length > 0 ? extraUnderstood : undefined,
      extraClarifications: extraClarifications.length > 0 ? extraClarifications : undefined,
      mathCorrectionNote,
    });

    if (goalsNote) {
      reply.answer += goalsNote;
    }
    return reply;
  }

  // 7b. Replacement update with NO active plan yet ("I changed my travel expense from ₹600 to ₹800. Please update the plan.")
  if (!activePlan && parsed.replacedItems.length > 0) {
    const desc = parsed.replacedItems
      .map((r) => `${r.label}: ${fmtINR(r.oldAmountPaise)} → **${fmtINR(r.newAmountPaise)}**`)
      .join(', ');
    return {
      answer: `I noted your updated estimate (${desc}), but there is no active budget plan in this conversation yet to recalculate. Share your total available amount and I will build the updated plan with ${parsed.replacedItems.map((r) => `${r.label} at ${fmtINR(r.newAmountPaise)}`).join(', ')} locked in.`,
      understood: [
        ...parsed.replacedItems.map(
          (r) => `Updated ${r.label} from ${fmtINR(r.oldAmountPaise)} to ${fmtINR(r.newAmountPaise)} [User replacement]`
        ),
        'Total available money: Not provided yet [Missing info]',
      ],
      clarifications: ['How much total money do you currently have available for this plan?'],
      tips: ['Example: "My total budget is ₹3,000 for this month."'],
      disclaimer: READ_ONLY_DISCLAIMER,
      mode: 'rule_based',
    };
  }

  // 8. User listed expenses/needs WITHOUT telling us total available money (incomplete info!)
  const wantsPlanWithoutTotal =
    (parsed.fixedItems.length > 0 || parsed.mentionedCategoryKeys.length >= 2) &&
    /\b(budget|plan|manage|divide|help|need|want|how|handle|afford|spend|cost)\b/i.test(q);

  if (wantsPlanWithoutTotal) {
    const fixedSum = parsed.fixedItems.reduce((s, f) => s + f.amountPaise, 0);
    const namedLabels = parsed.mentionedCategoryKeys
      .map((k) => CATEGORY_MAP.get(k)?.label)
      .filter((x): x is string => Boolean(x));

    const understood: string[] = [];
    if (parsed.fixedItems.length > 0) {
      understood.push(
        `Expenses with amounts: ${parsed.fixedItems.map((f) => `${f.label} (${fmtINR(f.amountPaise)})`).join(', ')} — subtotal ${fmtINR(fixedSum)} [User estimates]`
      );
    }
    if (namedLabels.length > 0) {
      understood.push(`Needs / categories mentioned: ${namedLabels.join(', ')} [User provided]`);
    }
    understood.push('Total available money: Not mentioned yet [Missing info]');
    understood.push(
      parsed.period.label
        ? `Time period: ${parsed.period.label} [User provided]`
        : 'Time period: Not mentioned yet [Missing info]'
    );

    const clarifications = [
      'How much total money do you currently have available to cover these?',
      ...(parsed.period.label ? [] : ['Should this plan cover a day, a week, a month, or a specific number of days?']),
      ...(parsed.fixedItems.length === 0 ? ['Do you already know the rough cost of any one of these items?'] : []),
    ];

    return {
      answer:
        parsed.fixedItems.length > 0
          ? `I noted your listed expenses adding up to **${fmtINR(fixedSum)}**, along with the needs you mentioned. I don't want to guess your starting budget or invent missing numbers — once you share how much money you have available, I'll divide everything cleanly for you.`
          : `I noted the needs you want to plan for (${namedLabels.join(', ')}). Before I suggest any rupee split, I need to know how much money you have available — I won't guess or invent amounts.`,
      understood,
      clarifications,
      tips: [
        'For example, reply: "I have ₹3,000 for 2 weeks" and I will calculate an exact plan.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      mode: 'rule_based',
    };
  }

  // 8b. Compound question: BOTH Group Balances AND Personal Budget / Summary (ISS-11)
  const asksGroupPart = /\b(who owes|owe me|i owe|group balance|my groups|shared group|group debt)\b/i.test(q);
  const asksPersonalBudgetPart = /\b(personal budget|my budget|personal spending|budget status|over budget|overspend)\b/i.test(q);
  if (asksGroupPart && asksPersonalBudgetPart) {
    const flagged = ctx.budgets.filter((b) => b.alertState !== 'ok');
    const budgetSummary =
      ctx.budgets.length === 0
        ? `No personal budget limits are saved yet. Recorded personal spending this month is ${fmtINR(ctx.monthlyExpensePaise)}${ctx.monthlyIncomePaise > 0 ? ` out of ${fmtINR(ctx.monthlyIncomePaise)} recorded income` : ' (no income recorded yet)'}.`
        : flagged.length > 0
        ? `Recorded spending is ${fmtINR(ctx.monthlyExpensePaise)}. Flagged budgets: ${flagged
            .map((b) => `${b.scope === 'overall' ? 'Overall' : b.category} at ${b.percentUsed}% (${fmtINR(b.spentPaise)} / ${fmtINR(b.limitPaise)})`)
            .join('; ')}.`
        : `All ${ctx.budgets.length} personal budgets are currently under 75% usage (recorded spending: ${fmtINR(ctx.monthlyExpensePaise)}).`;

    return {
      answer:
        `**1. Shared Group Balances:** Your net group position is **${fmtBalance(ctx.groupNetBalancePaise)}** (To receive: ${fmtINR(ctx.groupToReceivePaise)} · To pay: ${fmtINR(ctx.groupToPayPaise)} · ${ctx.pendingTransfersCount} simplified ${ctx.pendingTransfersCount === 1 ? 'transfer' : 'transfers'}).\n\n` +
        `**2. Personal Budget (strictly separate):** ${budgetSummary}`,
      tips: [
        'Group balances and Personal Tracker entries are stored separately so shared bills never double-count your private budget.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/balances',
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  // 8c. Month-over-Month Spending Comparison (ISS-02)
  if (
    /\b(month[- ]over[- ]month|mom\b|compar(?:e|ed|ing)\s+(?:my\s+spend(?:ing)?\s+)?(?:to|with)\s+last\s+month|vs\.?\s+last\s+month|versus\s+last\s+month|previous\s+month|last\s+month(?:'s)?\s+spend|spending\s+change)\b/i.test(
      q
    )
  ) {
    const prevExp = ctx.previousMonthExpensePaise;
    const prevLabel = ctx.previousMonthLabel || 'last month';
    if (prevExp === undefined || prevExp === null) {
      return {
        answer: `I don't have enough recorded personal transactions from **${prevLabel}** to calculate a reliable month-over-month change. So far this month, your recorded personal expenditure is **${fmtINR(ctx.monthlyExpensePaise)}**${ctx.monthlyIncomePaise > 0 ? ` (recorded income: ${fmtINR(ctx.monthlyIncomePaise)} — kept separate from spending)` : ''}.`,
        understood: [
          `Current month recorded spending: ${fmtINR(ctx.monthlyExpensePaise)} [Recorded in SettleUp]`,
          `Previous month (${prevLabel}) records: Unavailable / none recorded [Missing info]`,
        ],
        tips: [
          'Once you have expenses recorded across two consecutive months, I can compare the exact rupee and percentage difference automatically.',
          'You can also inspect multi-month trends in Analytics & Reports → Personal Analytics & Pace.',
        ],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/analytics',
        ...(activePlan ? { planState: activePlan } : {}),
        mode: 'rule_based',
      };
    }

    const diffPaise = ctx.monthlyExpensePaise - prevExp;
    const pctText =
      prevExp > 0
        ? ` (${diffPaise >= 0 ? '+' : ''}${((diffPaise / prevExp) * 100).toFixed(1)}%)`
        : ' (no recorded expenses in the previous period to compute a percentage)';
    const direction =
      diffPaise > 0
        ? `**${fmtINR(diffPaise)} higher**${pctText}`
        : diffPaise < 0
        ? `**${fmtINR(Math.abs(diffPaise))} lower**${pctText}`
        : 'the **exact same** as';
    const top = ctx.topCategories[0];

    return {
      answer:
        `Comparing recorded **expenses only** (income is excluded so it is never confused with spending):\n` +
        `• This month: **${fmtINR(ctx.monthlyExpensePaise)}**\n` +
        `• Previous period (${prevLabel}): **${fmtINR(prevExp)}**\n` +
        `• Change: ${direction}${diffPaise === 0 ? ` ${prevLabel}` : ` than ${prevLabel}`}.` +
        (top ? `\n\nYour largest expense category this month is **${top.category}** (${fmtINR(top.totalPaise)}).` : ''),
      understood: [
        `Current month recorded expenses: ${fmtINR(ctx.monthlyExpensePaise)} [Recorded in SettleUp]`,
        `Previous month (${prevLabel}) recorded expenses: ${fmtINR(prevExp)} [Recorded in SettleUp]`,
      ],
      mathSummary: {
        startingPaise: prevExp,
        allocatedPaise: ctx.monthlyExpensePaise,
        remainingPaise: prevExp - ctx.monthlyExpensePaise,
        isOverBudget: diffPaise > 0,
        ...(diffPaise > 0 ? { shortfallPaise: diffPaise } : {}),
      },
      tips: [
        'Remember: if the current month is still in progress, its total reflects month-to-date spending rather than a finished month.',
        'Open Analytics & Reports → Personal Analytics & Pace for the category-by-category comparison table.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      ...(activePlan ? { planState: activePlan } : {}),
      mode: 'rule_based',
    };
  }

  // 9. Spending Pace, Over-Budget Analysis & Safe Daily Allowance (ISS-02)
  if (
    /\b(pace|daily allowance|spend today|how much can i spend|safe to spend|overspend(?:ing)?|over[- ]?budget|exceed(?:ed|ing)?\s+(?:my\s+)?budget|spent\s+more\s+than\s+(?:my\s+budget|i\s+planned|expected)|spending\s+too\s+much|where\s+i\s+went\s+wrong|on track|budget status|budget alert|remaining budget)\b/i.test(
      q
    )
  ) {
    const p = ctx.spendingPace;
    const tips: string[] = [];
    const flagged = ctx.budgets.filter((b) => b.alertState !== 'ok');
    const exceeded = ctx.budgets.filter((b) => b.alertState === 'exceeded' || b.spentPaise > b.limitPaise);
    if (flagged.length > 0) {
      flagged.forEach((b) => {
        const name = b.scope === 'overall' ? `Overall (${b.period})` : `${b.category} (${b.period})`;
        const overAmt = b.spentPaise > b.limitPaise ? ` — ${fmtINR(b.spentPaise - b.limitPaise)} over` : '';
        tips.push(`${name}: ${b.percentUsed}% used (${fmtINR(b.spentPaise)} of ${fmtINR(b.limitPaise)})${overAmt}.`);
      });
    } else if (ctx.budgets.length > 0) {
      tips.push(`All ${ctx.budgets.length} personal budgets are currently below 75% usage.`);
    } else {
      tips.push('No saved personal budget limits found — I will not invent one. You can add an overall or category limit in Personal Tracker.');
    }
    if (ctx.topCategories.length > 0) {
      const topList = ctx.topCategories
        .slice(0, 3)
        .map((c) => `${c.category} (${fmtINR(c.totalPaise)})`)
        .join(', ');
      tips.push(`Top recorded spending categories this month: ${topList}.`);
    }
    tips.push('Remember: money remaining inside a budget limit is remaining spending room, not automatically actual savings.');

    const breakdown: AssistantBreakdownRow[] = ctx.topCategories.slice(0, 5).map((c) => ({
      label: c.category,
      amountPaise: c.totalPaise,
      percent: ctx.monthlyExpensePaise > 0 ? Math.round((c.totalPaise / ctx.monthlyExpensePaise) * 100) : 0,
    }));

    if (p.referenceCapPaise === null || p.referenceCapPaise === undefined) {
      const top = ctx.topCategories[0];
      const exceededText =
        exceeded.length > 0
          ? `You have ${exceeded.length} exceeded ${exceeded.length === 1 ? 'budget' : 'budgets'}: ${exceeded
              .map((b) => `**${b.scope === 'overall' ? 'Overall' : b.category}** (${fmtINR(b.spentPaise)} of ${fmtINR(b.limitPaise)}, ${b.percentUsed}%)`)
              .join(', ')}. `
          : '';
      return {
        answer: `${exceededText}So far this month, your recorded money spent is **${fmtINR(ctx.monthlyExpensePaise)}**${top ? `, led by **${top.category}** (${fmtINR(top.totalPaise)})` : ''}.${exceeded.length === 0 ? ' No monthly overall budget limit is saved yet, so I will not guess your cap.' : ''}`,
        breakdown: breakdown.length > 0 ? breakdown : undefined,
        tips,
        clarifications: ['Would you like to tell me your target budget amount so I can suggest a safe daily limit?'],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/analytics',
        mode: 'rule_based',
      };
    }

    const dailyText =
      p.remainingDays > 0
        ? `Safe daily spend: ${fmtINR(p.safeDailyAllowancePaise ?? 0)}/day across ${p.remainingDays} remaining ${p.remainingDays === 1 ? 'day' : 'days'}.`
        : 'No days remain in this period (remaining days = 0).';

    const driverText =
      ctx.topCategories.length > 0
        ? `\n\nBiggest spending driver: **${ctx.topCategories[0].category}** at ${fmtINR(ctx.topCategories[0].totalPaise)}.`
        : '';

    return {
      answer: `${p.message ?? 'Here is your recorded budget check:'} Recorded money spent: **${fmtINR(p.spentPaise)}** of **${fmtINR(p.referenceCapPaise)}** (${p.remainingCapPaise! >= 0 ? `${fmtINR(p.remainingCapPaise!)} remaining room` : `**${fmtINR(Math.abs(p.remainingCapPaise!))} over limit**`}). Current daily average: ${fmtINR(p.currentDailyAvgPaise)}/day. ${dailyText}${driverText}`,
      mathSummary: {
        startingPaise: p.referenceCapPaise,
        allocatedPaise: p.spentPaise,
        remainingPaise: p.remainingCapPaise!,
        isOverBudget: p.remainingCapPaise! < 0,
        ...(p.remainingCapPaise! < 0 ? { shortfallPaise: Math.abs(p.remainingCapPaise!) } : {}),
      },
      breakdown: breakdown.length > 0 ? breakdown : undefined,
      tips,
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 10. Savings Goals & Saving Advice (honest when zero income is recorded!)
  if (/\b(goal|goals|save money|saving rate|how to save|savings|my saving|how much did i save|did i save)\b/i.test(q)) {
    const hasIncome = ctx.monthlyIncomePaise > 0;
    const rateNote = hasIncome
      ? `This month's recorded money left after income and expenses is ${fmtINR(ctx.monthlyRemainingPaise)} (${ctx.savingsPercent}% of recorded money received).`
      : `No money received (income) is recorded in SettleUp this month (recorded money spent: ${fmtINR(ctx.monthlyExpensePaise)}). I cannot compute an actual savings rate without recorded income, and I cannot see unrecorded cash or bank balances.`;

    if (ctx.goals.length === 0) {
      return {
        answer: `You have no active savings goals in SettleUp yet.\n\n${rateNote}`,
        tips: [
          'Start with a small, realistic target (like an emergency reserve or course fee) and add a target date for daily/monthly guidance.',
          'Try asking: "I have ₹2,000 for 10 days and want to save 20%".',
        ],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/personal',
        mode: 'rule_based',
      };
    }

    const lines = ctx.goals.slice(0, 4).map((g) => {
      const pct = g.targetPaise > 0 ? Math.min(100, Math.round((g.currentSavedPaise / g.targetPaise) * 100)) : 0;
      const guide =
        g.remainingPaise === 0
          ? 'Completed!'
          : g.suggestedDailyPaise !== null
          ? `Need ${fmtINR(g.remainingPaise)} more (~${fmtINR(g.suggestedDailyPaise)}/day or ${fmtINR(g.suggestedMonthlyPaise ?? 0)}/month).`
          : `Need ${fmtINR(g.remainingPaise)} more (add a target date for daily guidance).`;
      return `• ${g.title}: ${pct}% (${fmtINR(g.currentSavedPaise)} / ${fmtINR(g.targetPaise)}) — ${guide}`;
    });

    return {
      answer: `Here is your recorded savings goal progress:\n${lines.join('\n')}\n\n${rateNote}`,
      tips: ['Update saved deposits anytime inside Personal Tracker → Savings Goals.'],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  // 11. Personal Spending Summary / "How am I doing?" (zero-income honest!)
  if (
    /\b(where am i spending|top category|highest|most|summary|overview|income|my expenses|my spending|cashflow|report|how am i doing)\b/i.test(
      q
    )
  ) {
    if (ctx.monthlyExpensePaise === 0 && ctx.monthlyIncomePaise === 0) {
      return {
        answer:
          'You have no personal money received (income) or money spent (expenses) recorded in SettleUp this month yet. I cannot see unrecorded cash or bank accounts — add a few entries in Personal Tracker, or paste your numbers here and I will help you plan.',
        tips: ['Try: "I have ₹3,000. I need groceries, college travel, emergency money, and a dress."'],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/personal',
        mode: 'rule_based',
      };
    }

    const breakdown: AssistantBreakdownRow[] = ctx.topCategories.slice(0, 5).map((c) => ({
      label: c.category,
      amountPaise: c.totalPaise,
      percent: ctx.monthlyExpensePaise > 0 ? Math.round((c.totalPaise / ctx.monthlyExpensePaise) * 100) : 0,
    }));

    const top = ctx.topCategories[0];
    const hasIncome = ctx.monthlyIncomePaise > 0;

    if (!hasIncome) {
      return {
        answer: `Here is what is **recorded in SettleUp** this month:\n• Money you received (income): ${fmtINR(0)} *(none recorded yet)*\n• Money you spent (expenses): ${fmtINR(ctx.monthlyExpensePaise)}${top ? `\n• Highest category: ${top.category} (${fmtINR(top.totalPaise)})` : ''}\n\nBecause no income is recorded yet, I have not claimed a savings figure or net savings rate — and I cannot see unrecorded cash or bank balances.`,
        understood: [
          `Recorded money spent: ${fmtINR(ctx.monthlyExpensePaise)} [Recorded in SettleUp]`,
          'Recorded money received (income): ₹0.00 [Missing / unrecorded in SettleUp]',
        ],
        breakdown: breakdown.length > 0 ? breakdown : undefined,
        tips: [
          'Log your allowance, stipend, or salary under "Add Income" in Personal Tracker to unlock money-left-over and savings-rate calculations.',
        ],
        disclaimer: READ_ONLY_DISCLAIMER,
        suggestedRoute: '/personal',
        mode: 'rule_based',
      };
    }

    return {
      answer: `Here is your **recorded** personal summary this month:\n• Money you received (income): ${fmtINR(ctx.monthlyIncomePaise)}\n• Money you spent (expenses): ${fmtINR(ctx.monthlyExpensePaise)}\n• Money left after recorded income and expenses: ${fmtINR(ctx.monthlyRemainingPaise)}${ctx.savingsPercent !== null ? ` (${ctx.savingsPercent}%)` : ''}${top ? `\n• Highest category: ${top.category} (${fmtINR(top.totalPaise)})` : ''}`,
      understood: [
        `Recorded money received: ${fmtINR(ctx.monthlyIncomePaise)} [Recorded in SettleUp]`,
        `Recorded money spent: ${fmtINR(ctx.monthlyExpensePaise)} [Recorded in SettleUp]`,
      ],
      mathSummary: {
        startingPaise: ctx.monthlyIncomePaise,
        allocatedPaise: ctx.monthlyExpensePaise,
        remainingPaise: ctx.monthlyRemainingPaise,
        isOverBudget: ctx.monthlyRemainingPaise < 0,
      },
      breakdown: breakdown.length > 0 ? breakdown : undefined,
      tips: [
        ctx.spendingPace.message,
        'Open Analytics & Reports → Personal Analytics & Pace to explore the interactive progress graph and printable summary.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 12. Beginner / everyday stress / non-jargon money help
  if (
    /\b(run(?:ning)?\s+out\s+of\s+money|finish(?:ed|ing)?\s+(?:all\s+)?my\s+(?:money|pocket\s+money|cash)|where\s+(?:does|did)\s+(?:all\s+)?my\s+(?:money|cash)\s+go|stressed|worried|confused|broke|tight\s+on\s+(?:money|cash)|handle\s+my\s+(?:money|cash)|bad\s+with\s+money|don't\s+know\s+(?:where|how)|no\s+money\s+left|pocket\s+money)\b/i.test(
      q
    )
  ) {
    const firstName = ctx.userName.split(' ')[0];
    const hasRecordedExpenses = ctx.monthlyExpensePaise > 0;
    const top = ctx.topCategories[0];
    return {
      answer: `It's completely normal to feel that way, ${firstName} — you don't need any finance terms to get back in control. We can take it one small step at a time.\n\n${
        hasRecordedExpenses
          ? `From your recorded SettleUp entries this month, you've spent **${fmtINR(ctx.monthlyExpensePaise)}**${
              top ? `, with the biggest chunk going to **${top.category}** (${fmtINR(top.totalPaise)})` : ''
            }.${ctx.monthlyIncomePaise === 0 ? ' (No money received is recorded yet, so I only see your expenses.)' : ` Money received recorded: ${fmtINR(ctx.monthlyIncomePaise)}.`}`
          : 'You haven’t recorded any personal expenses this month yet, so start by telling me what you have in hand right now.'
      }`,
      clarifications: [
        'How much money do you have in hand right now?',
        'How many days until you receive money again?',
        'What are the 2–3 must-pay things coming up (like food, travel, or a bill)?',
      ],
      tips: [
        'Just write naturally in one message — for example: "I have ₹1,500 for 10 days, I need mess food, bus pass, and a little backup."',
        'No judgement here — small, realistic plans are much easier to stick to than strict ones.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/personal',
      mode: 'rule_based',
    };
  }

  // 13. Group Balances & Who Owes Whom
  if (/\b(owe|owed|who owes|balance|formula|group debt|net balance|receivable|payable|to pay|to receive)\b/i.test(q)) {
    return {
      answer: `Your current shared group position is **${fmtBalance(ctx.groupNetBalancePaise)}** (To receive: ${fmtINR(ctx.groupToReceivePaise)} · To pay: ${fmtINR(ctx.groupToPayPaise)} · ${ctx.pendingTransfersCount} simplified ${ctx.pendingTransfersCount === 1 ? 'transfer' : 'transfers'}). In plain terms: what you paid upfront minus your share of group bills, adjusted for confirmed settlements.`,
      tips: [
        'Personal Tracker entries are strictly separated from group balances to prevent double-counting.',
        'Open Group Balances to see each friend’s exact share and minimum-transfer settlement path.',
      ],
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/balances',
      mode: 'rule_based',
    };
  }

  // 14. Feature Guidance (Groups, Invites, Item-wise Splits, UPI QR, Trip Ledger, Exports)
  if (q.includes('group') && (q.includes('create') || q.includes('make') || q.includes('new'))) {
    return {
      answer:
        'Go to My Groups from the left sidebar and click "New Group". Choose a name, category (e.g., Friends, Travel, Home), and optionally send email invitations right away.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/groups',
      mode: 'rule_based',
    };
  }
  if (q.includes('invite') || q.includes('guest') || (q.includes('qr') && !q.includes('upi') && !q.includes('pay'))) {
    return {
      answer:
        'Open any group workspace → "Members & Invites". You can invite friends via Email, Phone (WhatsApp / SMS), a secure shareable link, or a scannable QR code. Invitees can join as read-only guests to view expenses and balances before creating an account.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/groups',
      mode: 'rule_based',
    };
  }
  if (q.includes('item') || q.includes('split') || q.includes('tea') || q.includes('coffee') || q.includes('gst') || q.includes('tax')) {
    return {
      answer:
        'Click "Add Group Expense", choose your group and payer, then pick "Item-wise" (or Equal / Exact / Percentage / Shares). For each item, check only who consumed it. Tax/GST, tip, and discounts are distributed proportionally in exact integer paise.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/add-expense',
      mode: 'rule_based',
    };
  }
  if (q.includes('settle') || q.includes('upi') || q.includes('utr') || (q.includes('pay') && q.includes('group'))) {
    return {
      answer:
        'Open Settlements & QR and click "Pay via UPI QR" next to a suggested transfer. Pay inside Google Pay, PhonePe, or Paytm, then record your 12-digit UTR reference. Balances update only after the recipient clicks "Confirm Receipt" (two-step verification).',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/settlements',
      mode: 'rule_based',
    };
  }
  if (q.includes('trip ledger') || q.includes('quick split')) {
    return {
      answer:
        'Quick Split (Trip Ledger) lets you split an itemized trip among named participants without requiring anyone to register accounts. Rename Person A / Person B, add bills with consumer checkboxes, and record or undo settlements.',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/trip-ledger',
      mode: 'rule_based',
    };
  }
  if (q.includes('csv') || q.includes('export') || q.includes('pdf') || q.includes('print')) {
    return {
      answer:
        'You can export formula-safe UTF-8 CSV files (with newest/oldest order) from Personal Tracker (all or current filter), Group Analytics, and Quick Split. For a printable PDF report, open Analytics & Reports and click "Print / PDF Summary".',
      disclaimer: READ_ONLY_DISCLAIMER,
      suggestedRoute: '/analytics',
      mode: 'rule_based',
    };
  }

  // 15. Friendly default conversational snapshot
  const firstName = ctx.userName.split(' ')[0];
  const personalSnapshot =
    ctx.monthlyIncomePaise > 0
      ? `This month your recorded money received is ${fmtINR(ctx.monthlyIncomePaise)} and money spent is ${fmtINR(ctx.monthlyExpensePaise)} (leaving ${fmtINR(ctx.monthlyRemainingPaise)}).`
      : ctx.monthlyExpensePaise > 0
      ? `This month your recorded money spent is ${fmtINR(ctx.monthlyExpensePaise)} (no money received recorded yet).`
      : 'You have no personal entries recorded this month yet.';

  return {
    answer: `Hi ${firstName}! Write to me naturally in your own words — a short question or a full paragraph both work.\n\n${personalSnapshot} Your shared group position is ${fmtBalance(ctx.groupNetBalancePaise)}. Tell me how much money you have and what you need to cover, or ask what any money term means.`,
    tips: [
      'Example: "I have ₹3,000. I need groceries, college travel, some emergency money and I want to buy a dress."',
      'Follow-up example: "Actually, my travelling costs ₹800" or "Can I spend ₹300 on eating outside?"',
      'Plain-English term example: "What does net cash flow mean?"',
    ],
    disclaimer: READ_ONLY_DISCLAIMER,
    suggestedRoute: '/help',
    ...(activePlan ? { planState: activePlan } : {}),
    mode: 'rule_based',
  };
}
