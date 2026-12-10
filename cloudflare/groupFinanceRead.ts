import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst } from "./db.ts";
import { summarizeCanonicalGroupFinance } from "../shared/groupFinanceSummary.ts";

export async function readCanonicalGroupFinance(DB:CloudflareEnv["DB"],groupId:number,includeArchived=false){
  const participants=await dbAll<any>(DB,`SELECT p.*,u.full_name AS user_name,u.email,u.upi_id,u.avatar_url,gm.role,gm.joined_at AS member_joined_at,
      guest.display_name AS guest_name,guest.joined_at AS guest_joined_at
    FROM group_financial_participants p LEFT JOIN users u ON u.id=p.user_id
    LEFT JOIN group_members gm ON gm.group_id=p.group_id AND gm.user_id=p.user_id
    LEFT JOIN guest_members guest ON guest.id=p.guest_member_id WHERE p.group_id=?`,[groupId]);
  const members=await dbAll<any>(DB,`SELECT gm.user_id,u.full_name,u.email,u.upi_id,u.avatar_url,gm.role,gm.joined_at
    FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.joined_at,gm.user_id`,[groupId]);
  const guests=await dbAll<any>(DB,"SELECT id,display_name,joined_at FROM guest_members WHERE group_id=? AND linked_user_id IS NULL ORDER BY joined_at,id",[groupId]);
  const expenses=await dbAll<any>(DB,`SELECT e.*,u.full_name AS creator_name FROM group_financial_expenses e JOIN users u ON u.id=e.created_by_user_id
    WHERE e.group_id=? ${includeArchived?"":"AND e.archived_at IS NULL"} ORDER BY e.expense_date DESC,e.id DESC`,[groupId]);
  for(const expense of expenses){
    expense.revisionRelationships=await dbAll<any>(DB,`SELECT prior_expense_id,replacement_expense_id,operation_id,actor_user_id,created_at FROM group_financial_expense_revisions
      WHERE group_id=? AND (prior_expense_id=? OR replacement_expense_id=?) ORDER BY id`,[groupId,expense.id,expense.id]);
    expense.shares=await dbAll<any>(DB,`SELECT s.*,p.display_name_snapshot,p.user_id,p.guest_member_id,COALESCE(root.user_id,p.user_id) AS canonical_user_id
      FROM group_financial_expense_shares s JOIN group_financial_participants p ON p.id=s.participant_id
      LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id
      WHERE s.group_id=? AND s.expense_id=? ORDER BY s.id`,[groupId,expense.id]);
    const items=await dbAll<any>(DB,"SELECT * FROM group_financial_expense_items WHERE group_id=? AND expense_id=? ORDER BY id",[groupId,expense.id]);
    for(const item of items){
      item.payer=await dbFirst<any>(DB,`SELECT ip.payer_participant_id,p.display_name_snapshot,p.user_id,p.guest_member_id,COALESCE(root.user_id,p.user_id) AS canonical_user_id
        FROM group_financial_item_payers ip JOIN group_financial_participants p ON p.id=ip.payer_participant_id
        LEFT JOIN group_financial_participants root ON root.id=p.canonical_participant_id WHERE ip.group_id=? AND ip.item_id=?`,[groupId,item.id]);
      item.consumers=await dbAll<any>(DB,`SELECT c.participant_id,c.share_weight,c.allocated_paise,c.allocation_status,p.display_name_snapshot,p.user_id,p.guest_member_id
        FROM group_financial_item_consumers c JOIN group_financial_participants p ON p.id=c.participant_id WHERE c.group_id=? AND c.item_id=? ORDER BY c.id`,[groupId,item.id]);
    }
    expense.items=items;
  }
  const settlements=await dbAll<any>(DB,"SELECT * FROM group_financial_settlements WHERE group_id=? ORDER BY created_at DESC,id DESC",[groupId]);
  for(const settlement of settlements){
    settlement.events=await dbAll<any>(DB,`SELECT id,event_type,actor_user_id,actor_guest_member_id,payment_reference,evidence_reference,evidence_data_url,created_at
      FROM group_financial_settlement_events WHERE group_id=? AND settlement_id=? ORDER BY created_at,id`,[groupId,settlement.id]);
    settlement.legacyDetails=settlement.source_legacy_settlement_id==null?null:await dbFirst<any>(DB,`SELECT s.status AS source_legacy_status,s.confirmed_at AS source_legacy_confirmed_at,
      s.reference_code AS source_legacy_reference_code,COALESCE(d.source_legacy_upi_uri,s.upi_uri,'') AS source_legacy_upi_uri
      FROM group_financial_settlement_legacy_details d JOIN settlements s ON s.id=d.source_legacy_settlement_id
      WHERE d.group_id=? AND d.source_legacy_settlement_id=?`,[groupId,settlement.source_legacy_settlement_id]);
  }
  return summarizeCanonicalGroupFinance({participants,members,guests,expenses,settlements});
}
