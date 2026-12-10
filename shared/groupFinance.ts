import {
  allocatePaiseByWeights,
  assertPaise,
  calculateEqualPaise,
  calculateExactPaise,
  calculateItemwisePaise,
  calculatePercentagePaise,
  participantKey,
  toSafePaise,
  type FinanceParticipantRef,
  type PaiseSplitMethod,
} from "./paise.ts";

export interface FinanceExpenseItemInput {
  key: string;
  name: string;
  unitPricePaise: number;
  quantity: number;
  payer: FinanceParticipantRef;
  consumers: FinanceParticipantRef[];
  category?: string;
}

export interface FinanceShareInput {
  participant: FinanceParticipantRef;
  exactPaise?: number;
  basisPoints?: number;
  shares?: number;
}

export interface FinanceExpenseInput {
  splitMethod: PaiseSplitMethod | "shares";
  totalPaise?: number;
  taxPaise?: number;
  tipPaise?: number;
  discountPaise?: number;
  participants: FinanceShareInput[];
  items: FinanceExpenseItemInput[];
}

export interface FinanceExpenseCalculation {
  subtotalPaise: number;
  taxPaise: number;
  tipPaise: number;
  discountPaise: number;
  totalPaise: number;
  shares: Array<{ participant: FinanceParticipantRef; key: string; owedPaise: number; itemSubtotalPaise: number; sharedChargesPaise: number; shareMeta: string }>;
  items: Array<{ key: string; totalPaise: number; consumerAllocations: Array<{ participant: FinanceParticipantRef; key: string; allocatedPaise: number }> }>;
}

export function calculateGroupFinanceExpense(input: FinanceExpenseInput): FinanceExpenseCalculation {
  const tax = assertPaise(input.taxPaise ?? 0, "Tax");
  const tip = assertPaise(input.tipPaise ?? 0, "Tip");
  const discount = assertPaise(input.discountPaise ?? 0, "Discount");
  const uniqueParticipants = new Map<string, FinanceShareInput>();
  for (const row of input.participants ?? []) {
    const key = participantKey(row.participant);
    if (uniqueParticipants.has(key)) throw new Error("A participant may only appear once in an expense split.");
    uniqueParticipants.set(key, row);
  }

  if (input.splitMethod === "itemized") {
    if (new Set(input.items.map(item => item.key)).size !== input.items.length) throw new Error("Each expense item needs a unique stable key.");
    const itemEntries = input.items.map(item => {
      if (!item.key || item.name.trim().length < 1 || item.name.trim().length > 120) throw new Error("Each expense item needs a name.");
      if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) throw new Error("Item quantity must be a positive whole number.");
      const unit = assertPaise(item.unitPricePaise, "Item unit price");
      if (unit <= 0n) throw new Error("Item unit price must be greater than zero.");
      const total = toSafePaise(unit * BigInt(item.quantity), "Item total");
      return { key: item.key, totalPaise: total, consumers: item.consumers };
    });
    const result = calculateItemwisePaise(itemEntries, Number(tax), Number(tip), Number(discount));
    const allRefs = new Map<string, FinanceParticipantRef>();
    input.items.forEach(item => item.consumers.forEach(ref => allRefs.set(participantKey(ref), ref)));
    const shares = [...result.shares.entries()].map(([key, owedPaise]) => {
      const ref = allRefs.get(key)!;
      const itemSubtotalPaise = [...result.itemAllocations.values()].reduce((sum, alloc) => sum + (alloc.get(key) ?? 0), 0);
      return { participant: ref, key, owedPaise, itemSubtotalPaise, sharedChargesPaise: owedPaise - itemSubtotalPaise,
        shareMeta: `items:${itemSubtotalPaise},adj:${owedPaise - itemSubtotalPaise}` };
    });
    const items = input.items.map(item => ({
      key: item.key,
      totalPaise: itemEntries.find(entry => entry.key === item.key)!.totalPaise,
      consumerAllocations: [...(result.itemAllocations.get(item.key) ?? new Map()).entries()].map(([key, allocatedPaise]) => ({
        key, participant: item.consumers.find(ref => participantKey(ref) === key)!, allocatedPaise,
      })),
    }));
    return { subtotalPaise: result.subtotalPaise, taxPaise: Number(tax), tipPaise: Number(tip), discountPaise: Number(discount), totalPaise: result.totalPaise, shares, items };
  }

  if (input.items.length) throw new Error("Items can only be supplied for an item-wise split.");
  const entries = [...uniqueParticipants.values()];
  let splitMap: Map<string, number>;
  const total = input.totalPaise ?? 0;
  if (input.splitMethod === "equal") splitMap = calculateEqualPaise(total, entries.map(row => row.participant));
  else if (input.splitMethod === "exact") splitMap = calculateExactPaise(total, entries.map(row => ({ ref: row.participant, amountPaise: row.exactPaise ?? 0 })));
  else if (input.splitMethod === "percentage") splitMap = calculatePercentagePaise(total, entries.map(row => ({ ref: row.participant, basisPoints: row.basisPoints ?? 0 })));
  else {
    splitMap = allocatePaiseByWeights(total, entries.map(row => ({
      key: participantKey(row.participant),
      weight: BigInt(row.shares ?? 0),
    })));
  }
  const sum = [...splitMap.values()].reduce((acc, value) => acc + BigInt(value), 0n);
  if (sum !== assertPaise(total, "Expense total")) throw new Error("Expense shares do not reconcile to the expense total.");
  const shares = entries.map(row => {
    const key = participantKey(row.participant);
    const owedPaise = splitMap.get(key) ?? 0;
    const meta = input.splitMethod === "equal" ? `equal:${entries.length}`
      : input.splitMethod === "exact" ? `exact:${owedPaise}`
      : input.splitMethod === "percentage" ? `bps:${row.basisPoints ?? 0}`
      : `shares:${row.shares ?? 0}`;
    return { participant: row.participant, key, owedPaise, itemSubtotalPaise: owedPaise, sharedChargesPaise: 0, shareMeta: meta };
  });
  return { subtotalPaise: total, taxPaise: 0, tipPaise: 0, discountPaise: 0, totalPaise: total, shares, items: [] };
}

export function calculateParticipantPayerCredits(totalPaise: number, billPayer: FinanceParticipantRef,
  itemPayments: Array<{ payer: FinanceParticipantRef; amountPaise: number }>): Map<string, { participant: FinanceParticipantRef; amountPaise: number }> {
  const total = assertPaise(totalPaise, "Expense total");
  const credits = new Map<string, { participant: FinanceParticipantRef; amount: bigint }>();
  let explicit = 0n;
  for (const payment of itemPayments) {
    const key = participantKey(payment.payer);
    const amount = assertPaise(payment.amountPaise, "Item payer credit");
    explicit += amount;
    const previous = credits.get(key);
    credits.set(key, { participant: payment.payer, amount: (previous?.amount ?? 0n) + amount });
  }
  if (explicit > total) throw new Error("Item payer credits exceed the expense total.");
  const fallbackKey = participantKey(billPayer);
  const fallback = credits.get(fallbackKey);
  credits.set(fallbackKey, { participant: billPayer, amount: (fallback?.amount ?? 0n) + total - explicit });
  return new Map([...credits].map(([key, value]) => [key, { participant: value.participant, amountPaise: toSafePaise(value.amount, "Payer credit") }]));
}
