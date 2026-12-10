export type FinanceParticipantRef =
  | { kind: "member"; userId: number }
  | { kind: "guest"; guestMemberId: number };

export type PaiseSplitMethod = "equal" | "exact" | "percentage" | "itemized";

export interface WeightedPaiseEntry {
  key: string;
  weight: bigint;
}

export const MAX_SAFE_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

function compareKeys(a: string, b: string): number {
  const rank = (value: string) => value.startsWith("member:") ? 0 : value.startsWith("guest:") ? 1 : 2;
  const kindOrder = rank(a) - rank(b);
  if (kindOrder) return kindOrder;
  const aId = a.match(/^(?:member|guest):(\d+)$/)?.[1];
  const bId = b.match(/^(?:member|guest):(\d+)$/)?.[1];
  if (aId && bId) {
    const left = BigInt(aId), right = BigInt(bId);
    if (left !== right) return left < right ? -1 : 1;
  }
  return a.localeCompare(b);
}

export function participantKey(ref: FinanceParticipantRef): string {
  if (!Number.isSafeInteger(ref.kind === "member" ? ref.userId : ref.guestMemberId) ||
      (ref.kind === "member" ? ref.userId : ref.guestMemberId) <= 0) {
    throw new Error("Invalid financial participant reference.");
  }
  return ref.kind === "member" ? `member:${ref.userId}` : `guest:${ref.guestMemberId}`;
}

export function assertPaise(value: number, label = "Amount"): bigint {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative whole number of paise.`);
  return BigInt(value);
}

export function toSafePaise(value: bigint, label = "Amount"): number {
  if (value < 0n || value > MAX_SAFE_PAISE) throw new Error(`${label} is outside the supported paise range.`);
  return Number(value);
}

/** Parse a rupee decimal without passing through binary floating-point arithmetic. */
export function rupeesTextToPaise(input: string): number {
  const text = input.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error("Enter a valid amount with no more than two decimal places.");
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  return toSafePaise(whole * 100n + fraction);
}

/** Decimal percentage text to basis points (1 bp = 0.01%). */
export function percentageTextToBasisPoints(input: string): number {
  const text = input.trim();
  const match = /^(?:0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error("Enter a percentage with no more than two decimal places.");
  const [wholeText, fractionalText = ""] = text.split(".");
  const value = BigInt(wholeText) * 100n + BigInt(fractionalText.padEnd(2, "0"));
  if (value > 10_000n) throw new Error("A participant percentage cannot exceed 100%.");
  return Number(value);
}

/**
 * Exact Hamilton/largest-remainder apportionment. Ties resolve by normalized,
 * stable participant key, never by request or database row order.
 */
export function allocatePaiseByWeights(totalPaise: number, entries: WeightedPaiseEntry[]): Map<string, number> {
  const total = assertPaise(totalPaise);
  if (!entries.length) throw new Error("At least one participant is required.");
  const seen = new Set<string>();
  let weightTotal = 0n;
  for (const entry of entries) {
    if (!entry.key || seen.has(entry.key) || entry.weight < 0n) throw new Error("Invalid or duplicate allocation participant.");
    seen.add(entry.key);
    weightTotal += entry.weight;
  }
  if (weightTotal <= 0n) throw new Error("Total allocation weight must be greater than zero.");
  const rows = entries.map(entry => {
    const numerator = total * entry.weight;
    return { key: entry.key, value: numerator / weightTotal, remainder: numerator % weightTotal };
  });
  let left = total - rows.reduce((sum, row) => sum + row.value, 0n);
  rows.sort((a, b) => a.remainder === b.remainder ? compareKeys(a.key, b.key) : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; left > 0n; i++, left--) rows[i].value++;
  return new Map(rows.map(row => [row.key, toSafePaise(row.value)]));
}

export function calculateEqualPaise(totalPaise: number, refs: FinanceParticipantRef[]): Map<string, number> {
  const keys = refs.map(participantKey);
  if (new Set(keys).size !== keys.length) throw new Error("A participant may only be included once in a split.");
  return allocatePaiseByWeights(totalPaise, keys.map(key => ({ key, weight: 1n })));
}

export function calculateExactPaise(totalPaise: number, entries: Array<{ ref: FinanceParticipantRef; amountPaise: number }>): Map<string, number> {
  const total = assertPaise(totalPaise, "Expense total");
  const out = new Map<string, number>();
  let sum = 0n;
  for (const entry of entries) {
    const key = participantKey(entry.ref);
    if (out.has(key)) throw new Error("A participant may only be included once in a split.");
    const amount = assertPaise(entry.amountPaise, "Exact share");
    out.set(key, Number(amount));
    sum += amount;
  }
  if (sum !== total) throw new Error("Exact shares must sum to the expense total.");
  return out;
}

export function calculatePercentagePaise(totalPaise: number, entries: Array<{ ref: FinanceParticipantRef; basisPoints: number }>): Map<string, number> {
  const totalBps = entries.reduce((sum, entry) => sum + entry.basisPoints, 0);
  if (totalBps < 9_995 || totalBps > 10_005) throw new Error("Percentages must total between 99.95% and 100.05%.");
  return allocatePaiseByWeights(totalPaise, entries.map(entry => ({ key: participantKey(entry.ref), weight: BigInt(entry.basisPoints) })));
}

export interface ItemAllocationInput {
  key: string;
  totalPaise: number;
  consumers: FinanceParticipantRef[];
}

export function calculateItemwisePaise(items: ItemAllocationInput[], taxPaise: number, tipPaise: number, discountPaise: number) {
  if (!items.length) throw new Error("Item-wise split requires at least one item.");
  const subtotals = new Map<string, bigint>();
  let subtotal = 0n;
  const itemAllocations = new Map<string, Map<string, number>>();
  for (const item of items) {
    const amount = assertPaise(item.totalPaise, "Item total");
    if (amount === 0n) throw new Error("Item totals must be greater than zero.");
    const keys = item.consumers.map(participantKey);
    if (!keys.length || new Set(keys).size !== keys.length) throw new Error("Each item requires unique consumers.");
    subtotal += amount;
    const allocated = allocatePaiseByWeights(Number(amount), keys.map(key => ({ key, weight: 1n })));
    itemAllocations.set(item.key, allocated);
    for (const [key, value] of allocated) subtotals.set(key, (subtotals.get(key) ?? 0n) + BigInt(value));
  }
  const adjustment = assertPaise(taxPaise, "Tax") + assertPaise(tipPaise, "Tip") - assertPaise(discountPaise, "Discount");
  const expenseTotal = subtotal + adjustment;
  if (expenseTotal <= 0n) throw new Error("Final expense total must be greater than zero.");
  const active = [...subtotals.entries()].filter(([, weight]) => weight > 0n);
  const absAdjust = adjustment < 0n ? -adjustment : adjustment;
  const adjustAllocation = absAdjust === 0n ? new Map<string, number>() : allocatePaiseByWeights(Number(absAdjust), active.map(([key, weight]) => ({ key, weight })));
  const shares = new Map<string, number>();
  let sum = 0n;
  for (const [key, base] of subtotals) {
    const adj = BigInt(adjustAllocation.get(key) ?? 0) * (adjustment < 0n ? -1n : 1n);
    const amount = base + adj;
    if (amount < 0n) throw new Error("Discount cannot exceed a participant's item subtotal.");
    shares.set(key, toSafePaise(amount, "Participant share"));
    sum += amount;
  }
  if (sum !== expenseTotal) throw new Error("Item-wise shares do not reconcile to the expense total.");
  return { subtotalPaise: toSafePaise(subtotal), totalPaise: toSafePaise(expenseTotal), shares, itemAllocations };
}
