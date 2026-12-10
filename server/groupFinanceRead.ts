import { db } from "./db.ts";
import { summarizeCanonicalGroupFinance } from "../shared/groupFinanceSummary.ts";

export function readCanonicalGroupFinance(groupId:number,includeArchived=false){
  const participants=db.prepare(`SELECT p.*,u.full_name AS user_name,u.email,u.upi_id,u.avatar_url,gm.role,gm.joined_at AS member_joined_at,
      guest.display_name AS guest_name,guest.joined_at AS guest_joined_at
    FROM group_financial_participants p LEFT JOIN users u ON u.id=p.user_id
    LEFT JOIN group_members gm ON gm.group_id=p.group_id AND gm.user_id=p.user_id
    LEFT JOIN guest_members guest ON guest.id=p.guest_member_id WHERE p.group_id=?`).all(groupId) as any[];
  const members=db.prepare(`SELECT gm.user_id,u.full_name,u.email,u.upi_id,u.avatar_url,gm.role,gm.joined_at
    FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.joined_at,gm.user_id`).all(groupId) as any[];
  const guests=db.prepare("SELECT id,display_name,joined_at FROM guest_members WHERE group_id=? AND linked_user_id IS NULL ORDER BY joined_at,id").all(groupId) as any[];
  const expenses=db.prepare(`SELECT e.*,u.full_name AS creator_name FROM group_financial_expenses e JOIN users u ON u.id=e.created_by_user_id
    WHERE e.group_id=? ${includeArchived?"":"AND e.archived_at IS NULL"} ORDER BY e.expense_date DESC,e.id DESC`).all(groupId) as any[];
  for(const expense of expenses){
    expense.revisionRelationships=db.prepare(`SELECT prior_expense_id,replacement_expense_id,operation_id,actor_user_id,created_at FROM group_financial_expense_revisions
      WHERE group_id=? AND (prior_expense_id=? OR replacement_expense_id=?) ORDER BY id`).all(groupId,expense.id,expense.id);
    expense.shares=db.prepare(`SELECT s.*,p.display_name_snapshot,p.user_id,p.guest_member_id,COALESCE(root.user_id,p.user_id) AS canonical_user_id
      FROM group_financial_expense_shares s JOIN group_financial_participants p ON p.id=s.participant_id
      LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id
      WHERE s.group_id=? AND s.expense_id=? ORDER BY s.id`).all(groupId,expense.id) as any[];
    const items=db.prepare("SELECT * FROM group_financial_expense_items WHERE group_id=? AND expense_id=? ORDER BY id").all(groupId,expense.id) as any[];
    expense.items=items.map((item:any)=>({...item,
      payer:db.prepare(`SELECT ip.payer_participant_id,p.display_name_snapshot,p.user_id,p.guest_member_id,COALESCE(root.user_id,p.user_id) AS canonical_user_id
        FROM group_financial_item_payers ip JOIN group_financial_participants p ON p.id=ip.payer_participant_id
        LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id WHERE ip.group_id=? AND ip.item_id=?`).get(groupId,item.id)??null,
      consumers:db.prepare(`SELECT c.participant_id,c.share_weight,c.allocated_paise,c.allocation_status,p.display_name_snapshot,p.user_id,p.guest_member_id
        FROM group_financial_item_consumers c JOIN group_financial_participants p ON p.id=c.participant_id WHERE c.group_id=? AND c.item_id=? ORDER BY c.id`).all(groupId,item.id)}));
  }
  const settlements=db.prepare("SELECT * FROM group_financial_settlements WHERE group_id=? ORDER BY created_at DESC,id DESC").all(groupId) as any[];
  for(const settlement of settlements){
    settlement.events=db.prepare(`SELECT id,event_type,actor_user_id,actor_guest_member_id,payment_reference,evidence_reference,evidence_data_url,created_at
      FROM group_financial_settlement_events WHERE group_id=? AND settlement_id=? ORDER BY created_at,id`).all(groupId,settlement.id);
    settlement.legacyDetails=settlement.source_legacy_settlement_id==null?null:db.prepare(`SELECT s.status AS source_legacy_status,s.confirmed_at AS source_legacy_confirmed_at,
      s.reference_code AS source_legacy_reference_code,COALESCE(d.source_legacy_upi_uri,s.upi_uri,'') AS source_legacy_upi_uri
      FROM group_financial_settlement_legacy_details d JOIN settlements s ON s.id=d.source_legacy_settlement_id
      WHERE d.group_id=? AND d.source_legacy_settlement_id=?`).get(groupId,settlement.source_legacy_settlement_id)??null;
  }
  return summarizeCanonicalGroupFinance({participants,members,guests,expenses,settlements});
}
