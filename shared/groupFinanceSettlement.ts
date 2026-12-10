/** SQL fragments used by both settlement writers. All values are integer paise. */
export const SETTLEMENT_BALANCE_CTES = `
  args(group_id,payer_id,receiver_id,amount_paise) AS (VALUES(?,?,?,?)),
  roots AS (
    SELECT id,COALESCE(canonical_participant_id,id) AS root_id
    FROM group_financial_participants WHERE group_id=(SELECT group_id FROM args)
  ),
  active_expenses AS (
    SELECT * FROM group_financial_expenses
    WHERE group_id=(SELECT group_id FROM args) AND archived_at IS NULL
  ),
  item_paid AS (
    SELECT payer.root_id,SUM(i.total_paise) AS amount
    FROM group_financial_item_payers ip
    JOIN group_financial_expense_items i ON i.id=ip.item_id AND i.group_id=ip.group_id
    JOIN active_expenses e ON e.id=i.expense_id
    JOIN roots payer ON payer.id=ip.payer_participant_id
    GROUP BY payer.root_id
  ),
  bill_paid AS (
    SELECT payer.root_id,SUM(e.total_paise-COALESCE((
      SELECT SUM(i.total_paise) FROM group_financial_item_payers ip
      JOIN group_financial_expense_items i ON i.id=ip.item_id AND i.group_id=ip.group_id
      WHERE i.expense_id=e.id
    ),0)) AS amount
    FROM active_expenses e JOIN roots payer ON payer.id=e.paid_by_participant_id
    GROUP BY payer.root_id
  ),
  credit_rows AS (
    SELECT root_id,amount FROM item_paid UNION ALL SELECT root_id,amount FROM bill_paid
  ),
  credits AS (SELECT root_id,SUM(amount) AS amount FROM credit_rows GROUP BY root_id),
  owed AS (
    SELECT participant.root_id,SUM(s.owed_paise) AS amount
    FROM group_financial_expense_shares s JOIN active_expenses e ON e.id=s.expense_id
    JOIN roots participant ON participant.id=s.participant_id GROUP BY participant.root_id
  ),
  confirmed AS (
    SELECT root_id,SUM(paid) AS paid,SUM(received) AS received FROM (
      SELECT payer.root_id,SUM(s.amount_paise) AS paid,0 AS received
      FROM group_financial_settlements s JOIN roots payer ON payer.id=s.payer_participant_id
      WHERE s.group_id=(SELECT group_id FROM args) AND s.status='confirmed' GROUP BY payer.root_id
      UNION ALL
      SELECT receiver.root_id,0,SUM(s.amount_paise)
      FROM group_financial_settlements s JOIN roots receiver ON receiver.id=s.receiver_participant_id
      WHERE s.group_id=(SELECT group_id FROM args) AND s.status='confirmed' GROUP BY receiver.root_id
    ) GROUP BY root_id
  ),
  pending AS (
    SELECT root_id,SUM(outgoing) AS outgoing,SUM(incoming) AS incoming FROM (
      SELECT payer.root_id,SUM(s.amount_paise) AS outgoing,0 AS incoming
      FROM group_financial_settlements s JOIN roots payer ON payer.id=s.payer_participant_id
      WHERE s.group_id=(SELECT group_id FROM args) AND s.status IN ('pending','recorded') GROUP BY payer.root_id
      UNION ALL
      SELECT receiver.root_id,0,SUM(s.amount_paise)
      FROM group_financial_settlements s JOIN roots receiver ON receiver.id=s.receiver_participant_id
      WHERE s.group_id=(SELECT group_id FROM args) AND s.status IN ('pending','recorded') GROUP BY receiver.root_id
    ) GROUP BY root_id
  ),
  nets AS (
    SELECT ids.root_id,COALESCE(c.amount,0)-COALESCE(o.amount,0)+COALESCE(s.paid,0)-COALESCE(s.received,0) AS net
    FROM (SELECT DISTINCT root_id FROM roots) ids
    LEFT JOIN credits c ON c.root_id=ids.root_id LEFT JOIN owed o ON o.root_id=ids.root_id
    LEFT JOIN confirmed s ON s.root_id=ids.root_id
  )`;

export const SETTLEMENT_AVAILABLE_PAISE = `(
  SELECT MAX(0,MIN(
    MAX(0,-payer.net-COALESCE(pending_payer.outgoing,0)),
    MAX(0,receiver.net-COALESCE(pending_receiver.incoming,0))
  ))
  FROM nets payer CROSS JOIN nets receiver
  LEFT JOIN pending pending_payer ON pending_payer.root_id=payer.root_id
  LEFT JOIN pending pending_receiver ON pending_receiver.root_id=receiver.root_id
  WHERE payer.root_id=(SELECT root_id FROM roots WHERE id=(SELECT payer_id FROM args))
    AND receiver.root_id=(SELECT root_id FROM roots WHERE id=(SELECT receiver_id FROM args))
)`;

export function settlementReference(groupId: number, token: string): string {
  const suffix = token.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toUpperCase();
  return `SU-${groupId}-${suffix}`;
}

export function buildDirectUpiUri(input: {
  upiId: string | null;
  recipientName: string;
  amountPaise: number;
  reference: string;
}): string | null {
  if (!input.upiId?.trim()) return null;
  const params = new URLSearchParams({
    pa: input.upiId.trim(),
    pn: input.recipientName,
    am: (input.amountPaise / 100).toFixed(2),
    cu: "INR",
    tr: input.reference,
    tn: `SettleUp ${input.reference}`,
  });
  return `upi://pay?${params.toString()}`;
}
