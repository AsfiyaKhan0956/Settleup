import { calculateParticipantPayerCredits } from "./groupFinance.ts";
import { participantKey, type FinanceParticipantRef } from "./paise.ts";

export interface ExpenseContribution {
  participant: FinanceParticipantRef;
  paidPaise: number;
  owedPaise: number;
}

export interface ImpactMember {
  kind: "member" | "guest";
  userId: number | null;
  guestMemberId: number | null;
  fullName: string;
  netPaise: number;
}

function add(a: number, b: number, label: string): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw new Error(`${label} must be an integer paise amount.`);
  const result = BigInt(a) + BigInt(b);
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error(`${label} exceeds the safe integer range.`);
  return Number(result);
}

/** Derive payer credits and participant debt from the same paise helpers as expense writes. */
export function expenseContributions(input: {
  totalPaise: number;
  payer: FinanceParticipantRef;
  itemPayers: Array<{ payer: FinanceParticipantRef; amountPaise: number }>;
  shares: Array<{ participant: FinanceParticipantRef; owedPaise: number }>;
}): ExpenseContribution[] {
  const rows = new Map<string, ExpenseContribution>();
  const ensure = (participant: FinanceParticipantRef) => {
    const key = participantKey(participant);
    let row = rows.get(key);
    if (!row) { row = { participant, paidPaise: 0, owedPaise: 0 }; rows.set(key, row); }
    return row;
  };
  for (const credit of calculateParticipantPayerCredits(input.totalPaise, input.payer, input.itemPayers).values()) {
    ensure(credit.participant).paidPaise = credit.amountPaise;
  }
  for (const share of input.shares) {
    const row = ensure(share.participant);
    row.owedPaise = add(row.owedPaise, share.owedPaise, "Expense share");
  }
  return [...rows.values()];
}

/** Calculate a read-only before/after preview. Existing settlements are deliberately untouched. */
export function previewExpenseBalanceImpact(input: {
  members: ImpactMember[];
  totalExpenditurePaise: number;
  previousTotalPaise: number;
  previous: ExpenseContribution[];
  replacementTotalPaise: number;
  replacement: ExpenseContribution[];
}) {
  const deltaByKey = new Map<string, number>();
  const refByKey = new Map<string, FinanceParticipantRef>();
  const apply = (rows: ExpenseContribution[], sign: 1 | -1) => {
    for (const row of rows) {
      const key = participantKey(row.participant);
      refByKey.set(key, row.participant);
      const netEffect = add(row.paidPaise, -row.owedPaise, "Expense net effect");
      deltaByKey.set(key, add(deltaByKey.get(key) ?? 0, sign * netEffect, "Balance impact"));
    }
  };
  apply(input.previous, -1);
  apply(input.replacement, 1);
  const membersByKey = new Map(input.members.map(member => {
    const ref: FinanceParticipantRef = member.kind === "member"
      ? { kind: "member", userId: Number(member.userId) }
      : { kind: "guest", guestMemberId: Number(member.guestMemberId) };
    return [participantKey(ref), member] as const;
  }));
  const keys = new Set([...membersByKey.keys(), ...deltaByKey.keys()]);
  const participantImpacts = [...keys].map(key => {
    const member = membersByKey.get(key);
    const ref = refByKey.get(key);
    const before = member?.netPaise ?? 0;
    const delta = deltaByKey.get(key) ?? 0;
    return {
      participant: ref ?? (member!.kind === "member"
        ? { kind: "member" as const, userId: Number(member!.userId) }
        : { kind: "guest" as const, guestMemberId: Number(member!.guestMemberId) }),
      name: member?.fullName ?? "Participant",
      netBeforePaise: before,
      netAfterPaise: add(before, delta, "Projected participant balance"),
      deltaPaise: delta,
    };
  }).filter(row => row.deltaPaise !== 0).sort((a, b) => participantKey(a.participant).localeCompare(participantKey(b.participant)));
  const totalAfter = add(add(input.totalExpenditurePaise, -input.previousTotalPaise, "Projected expenditure"), input.replacementTotalPaise, "Projected expenditure");
  return {
    totalExpenditureBeforePaise: input.totalExpenditurePaise,
    totalExpenditureAfterPaise: totalAfter,
    participantImpacts,
    settlementsChanged: false,
    settlementRecordsChanged: 0,
  };
}
