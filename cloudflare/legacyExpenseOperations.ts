import type { CloudflareEnv } from "./db.ts";
import { dbAll, dbFirst } from "./db.ts";
import { detectItemCategory } from "../shared/itemCategory.ts";
import { calculateSplits, formatINR, type ExpenseItemInput, type SplitMethod, type SplitParticipantInput } from "../server/math.ts";

type Payload={groupId?:number;paidByUserId?:number;title?:string;description?:string;notes?:string;category?:string;splitMethod?:SplitMethod;totalPaise?:number;taxPaise?:number;tipPaise?:number;discountPaise?:number;expenseDate?:string;receiptDataUrl?:string|null;participants?:SplitParticipantInput[];items?:ExpenseItemInput[];idempotencyKey?:string;expectedUpdatedAt?:string;expectedVersion?:number};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function digest(value:unknown){const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,"0")).join("");}
function validDate(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const date=new Date(`${value}T00:00:00Z`);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;}

export async function writeLegacyExpenseAtomically(request:Request,env:CloudflareEnv,user:{id:number;fullName:string},expenseId?:number):Promise<Response>{
  let body:Payload;try{body=await request.json() as Payload;}catch{return json({error:"Invalid request body."},400);}
  const key=String(body.idempotencyKey??request.headers.get("Idempotency-Key")??"").trim();
  if(key.length<8||key.length>128)return json({error:"An expense idempotency key is required."},400);
  let old:any=null;
  if(expenseId){old=await dbFirst<any>(env.DB,"SELECT * FROM expenses WHERE id=?",[expenseId]);if(!old)return json({error:"Expense not found."},404);}
  const groupId=expenseId?Number(old.group_id):Number(body.groupId);
  const member=await dbFirst<any>(env.DB,"SELECT role FROM group_members WHERE group_id=? AND user_id=?",[groupId,user.id]);
  if(!member)return json({error:"Only registered members of this group can change its expenses."},403);
  if(expenseId&&!body.expectedUpdatedAt&&!Number.isSafeInteger(body.expectedVersion))return json({error:"Expense version is required. Refresh and try again.",code:"STALE_EXPENSE_VERSION"},409);
  const title=String(body.title??"").trim(),date=String(body.expenseDate??"");
  if(title.length<2||title.length>120||!validDate(date))return json({error:"Enter a valid expense title and date."},400);
  if(!["equal","exact","percentage","shares","itemized"].includes(String(body.splitMethod)))return json({error:"Choose a supported split method."},400);
  if(body.receiptDataUrl&&body.receiptDataUrl.length>2_000_000)return json({error:"Receipt attachment is too large."},400);
  const payerId=Number(body.paidByUserId),items=body.items??[],participants=body.participants??[];
  const itemKeys=items.map((item,index)=>String((item as any).key??index));
  if(new Set(itemKeys).size!==itemKeys.length)return json({error:"Each expense item must have a unique key."},400);
  const participantIds=[...new Set([payerId,...participants.map(p=>Number(p.userId)),...items.flatMap(i=>[...(i.consumerUserIds??[]),Number(i.paidByUserId??payerId)])])];
  if(participantIds.some(id=>!Number.isSafeInteger(id)||id<=0))return json({error:"Expense has an invalid participant."},400);
  const valid=await dbAll<any>(env.DB,`SELECT user_id FROM group_members WHERE group_id=? AND user_id IN (${participantIds.map(()=>"?").join(",")})`,[groupId,...participantIds]);
  if(valid.length!==participantIds.length)return json({error:"Payer and all consumers must belong to this group."},400);
  let computed:any;try{computed=calculateSplits({splitMethod:body.splitMethod!,totalPaise:body.totalPaise,participants,items,taxPaise:body.taxPaise,tipPaise:body.tipPaise,discountPaise:body.discountPaise});}catch(error){return json({error:error instanceof Error?error.message:"Invalid split."},400);}
  const normalized={...body,groupId,paidByUserId:payerId,title,expenseDate:date,participants,items};
  const requestHash=await digest(normalized),opType=expenseId?"expense_edit":"expense_create";
  const prior=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
  if(prior)return prior.request_hash===requestHash&&prior.result_json?json({...JSON.parse(prior.result_json),replayed:true}):json({error:"This expense idempotency key was reused with different details."},409);
  const expectedVersion=expenseId?Number(body.expectedVersion??old.version??1):null;
  if(expenseId&&((body.expectedUpdatedAt&&body.expectedUpdatedAt!==old.updated_at)||expectedVersion!==Number(old.version??1)))return json({error:"Expense changed since it was loaded. Refresh and try again.",code:"STALE_EXPENSE_VERSION"},409);
  const idsJson=JSON.stringify(participantIds);
  const opWhere=`group_id=? AND actor_user_id=? AND idempotency_key=? AND request_hash=? AND operation_type=? AND completed_at IS NULL`;
  const statements:D1PreparedStatement[]=[];
  statements.push(env.DB.prepare(`INSERT INTO group_legacy_financial_operations(group_id,actor_user_id,idempotency_key,request_hash,operation_type,target_expense_id,planned_expense_id)
    SELECT ?,?,?,?, ?, ?, NULL WHERE EXISTS(SELECT 1 FROM group_finance_write_control c WHERE c.group_id=? AND c.phase='legacy' AND c.settlement_mode='legacy')
      AND NOT EXISTS(SELECT 1 FROM group_finance_writer_leases WHERE group_id=?)
      AND EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.user_id=CAST(j.value AS INTEGER)))
      AND (? IS NULL OR EXISTS(SELECT 1 FROM expenses e WHERE e.id=? AND e.group_id=? AND e.updated_at=? AND e.version=? AND e.archived_at IS NULL))
    ON CONFLICT(group_id,actor_user_id,idempotency_key) DO NOTHING`)
    .bind(groupId,user.id,key,requestHash,opType,expenseId??null,groupId,groupId,groupId,user.id,idsJson,groupId,expenseId??null,expenseId??null,groupId,body.expectedUpdatedAt??old?.updated_at??null,expectedVersion));
  if(expenseId){
    statements.push(env.DB.prepare(`INSERT INTO legacy_expense_revision_snapshots(group_id,expense_id,prior_version,operation_id,actor_user_id,expense_json,children_json)
      SELECT e.group_id,e.id,e.version,o.id,?,
        json_object('id',e.id,'group_id',e.group_id,'paid_by_user_id',e.paid_by_user_id,'created_by_user_id',e.created_by_user_id,
          'title',e.title,'description',e.description,'notes',e.notes,'category',e.category,'split_method',e.split_method,
          'subtotal_paise',e.subtotal_paise,'tax_paise',e.tax_paise,'tip_paise',e.tip_paise,'discount_paise',e.discount_paise,
          'total_paise',e.total_paise,'currency',e.currency,'expense_date',e.expense_date,'receipt_data_url',e.receipt_data_url,
          'financial_operation_id',e.financial_operation_id,'created_at',e.created_at,'updated_at',e.updated_at,
          'archived_at',e.archived_at,'archived_by_user_id',e.archived_by_user_id,'archive_reason',e.archive_reason,'version',e.version),
        json_object(
          'items',json(COALESCE((SELECT json_group_array(json_object(
            'id',i.id,'client_key',i.client_key,'name',i.name,'unit_price_paise',i.unit_price_paise,'quantity',i.quantity,
            'total_paise',i.total_paise,'category',i.category,
            'payers',json(COALESCE((SELECT json_group_array(json_object('item_id',p.item_id,'paid_by_user_id',p.paid_by_user_id))
              FROM expense_item_payers p WHERE p.item_id=i.id),'[]')),
            'consumers',json(COALESCE((SELECT json_group_array(json_object('id',c.id,'item_id',c.item_id,'user_id',c.user_id,'share_weight',c.share_weight))
              FROM item_consumers c WHERE c.item_id=i.id),'[]'))
          )) FROM expense_items i WHERE i.expense_id=e.id),'[]')),
          'splits',json(COALESCE((SELECT json_group_array(json_object('id',s.id,'expense_id',s.expense_id,'user_id',s.user_id,
            'owed_paise',s.owed_paise,'item_subtotal_paise',s.item_subtotal_paise,'shared_charges_paise',s.shared_charges_paise,'share_meta',s.share_meta))
            FROM expense_splits s WHERE s.expense_id=e.id),'[]'))
        )
      FROM expenses e JOIN group_legacy_financial_operations o ON o.group_id=e.group_id AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.operation_type=? AND o.completed_at IS NULL
      WHERE e.id=? AND e.group_id=? AND e.updated_at=? AND e.version=? AND e.archived_at IS NULL`)
      .bind(user.id,user.id,key,requestHash,opType,expenseId,groupId,body.expectedUpdatedAt??old.updated_at,expectedVersion));
    statements.push(env.DB.prepare(`UPDATE expenses SET paid_by_user_id=?,title=?,description=?,notes=?,category=?,split_method=?,subtotal_paise=?,tax_paise=?,tip_paise=?,discount_paise=?,total_paise=?,expense_date=?,receipt_data_url=COALESCE(?,receipt_data_url),updated_at=datetime('now'),version=version+1
      WHERE id=? AND group_id=? AND updated_at=? AND version=? AND archived_at IS NULL AND EXISTS(SELECT 1 FROM legacy_expense_revision_snapshots r JOIN group_legacy_financial_operations o ON o.id=r.operation_id WHERE r.expense_id=? AND r.operation_id=(SELECT id FROM group_legacy_financial_operations WHERE ${opWhere}))`)
      .bind(payerId,title,(body.description??"").trim(),(body.notes??"").trim(),body.category||"Food",body.splitMethod,computed.subtotalPaise,computed.taxPaise,computed.tipPaise,computed.discountPaise,computed.totalPaise,date,body.receiptDataUrl??null,expenseId,groupId,body.expectedUpdatedAt??old.updated_at,expectedVersion,expenseId,groupId,user.id,key,requestHash,opType));
    statements.push(env.DB.prepare("DELETE FROM item_consumers WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id=?) AND EXISTS(SELECT 1 FROM legacy_expense_revision_snapshots r JOIN group_legacy_financial_operations o ON o.id=r.operation_id WHERE r.expense_id=? AND o.group_id=? AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.operation_type=? AND o.completed_at IS NULL)").bind(expenseId,expenseId,groupId,user.id,key,requestHash,opType));
    statements.push(env.DB.prepare("DELETE FROM expense_item_payers WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id=?) AND EXISTS(SELECT 1 FROM legacy_expense_revision_snapshots r JOIN group_legacy_financial_operations o ON o.id=r.operation_id WHERE r.expense_id=? AND o.group_id=? AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.operation_type=? AND o.completed_at IS NULL)").bind(expenseId,expenseId,groupId,user.id,key,requestHash,opType));
    statements.push(env.DB.prepare("DELETE FROM expense_items WHERE expense_id=? AND EXISTS(SELECT 1 FROM legacy_expense_revision_snapshots r JOIN group_legacy_financial_operations o ON o.id=r.operation_id WHERE r.expense_id=? AND o.group_id=? AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.operation_type=? AND o.completed_at IS NULL)").bind(expenseId,expenseId,groupId,user.id,key,requestHash,opType));
    statements.push(env.DB.prepare("DELETE FROM expense_splits WHERE expense_id=? AND EXISTS(SELECT 1 FROM legacy_expense_revision_snapshots r JOIN group_legacy_financial_operations o ON o.id=r.operation_id WHERE r.expense_id=? AND o.group_id=? AND o.actor_user_id=? AND o.idempotency_key=? AND o.request_hash=? AND o.operation_type=? AND o.completed_at IS NULL)").bind(expenseId,expenseId,groupId,user.id,key,requestHash,opType));
  }else{
    statements.push(env.DB.prepare(`INSERT INTO expenses(financial_operation_id,group_id,paid_by_user_id,created_by_user_id,title,description,notes,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,expense_date,receipt_data_url)
      SELECT o.id,?,?,?, ?,?,?,?,?,?,?,?,?,?,?,? FROM group_legacy_financial_operations o WHERE ${opWhere}`)
      .bind(groupId,payerId,user.id,title,(body.description??"").trim(),(body.notes??"").trim(),body.category||"Food",body.splitMethod,computed.subtotalPaise,computed.taxPaise,computed.tipPaise,computed.discountPaise,computed.totalPaise,date,body.receiptDataUrl??null,groupId,user.id,key,requestHash,opType));
  }
  if(body.splitMethod==="itemized")for(let index=0;index<items.length;index++){
    const item=items[index],itemKey=itemKeys[index];
    const expenseExpr=expenseId?"?":"(SELECT id FROM expenses WHERE financial_operation_id=(SELECT id FROM group_legacy_financial_operations WHERE "+opWhere+"))";
    const expenseBindings=expenseId?[expenseId]:[groupId,user.id,key,requestHash,opType];
    statements.push(env.DB.prepare(`INSERT INTO expense_items(expense_id,client_key,name,unit_price_paise,quantity,total_paise,category)
      SELECT ${expenseExpr},?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
      .bind(...expenseBindings,itemKey,item.name.trim(),Math.round(item.unitPricePaise),Math.round(item.quantity),Math.round(item.unitPricePaise)*Math.round(item.quantity),detectItemCategory(item.name),groupId,user.id,key,requestHash,opType));
    const itemLookup=`SELECT i.id FROM expense_items i WHERE i.expense_id=${expenseExpr} AND i.client_key=?`;
    const itemBaseBindings=[...expenseBindings,itemKey];
    statements.push(env.DB.prepare(`INSERT INTO expense_item_payers(item_id,paid_by_user_id) SELECT (${itemLookup}),? WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
      .bind(...itemBaseBindings,Number(item.paidByUserId??payerId),groupId,user.id,key,requestHash,opType));
    for(const consumerId of [...new Set(item.consumerUserIds??[])])statements.push(env.DB.prepare(`INSERT INTO item_consumers(item_id,user_id,share_weight) SELECT (${itemLookup}),?,1 WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
      .bind(...itemBaseBindings,consumerId,groupId,user.id,key,requestHash,opType));
  }
  const expenseLookup=expenseId?"?":"(SELECT id FROM expenses WHERE financial_operation_id=(SELECT id FROM group_legacy_financial_operations WHERE "+opWhere+"))";
  const expenseLookupBindings=expenseId?[expenseId]:[groupId,user.id,key,requestHash,opType];
  for(const share of computed.splits)statements.push(env.DB.prepare(`INSERT INTO expense_splits(expense_id,user_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta)
    SELECT ${expenseLookup},?,?,?,?,? WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
    .bind(...expenseLookupBindings,share.userId,share.owedPaise,share.itemSubtotalPaise,share.sharedChargesPaise,share.shareMeta,groupId,user.id,key,requestHash,opType));
  const activityExpenseId=expenseId?"?":"(SELECT e.id FROM expenses e WHERE e.financial_operation_id=(SELECT id FROM group_legacy_financial_operations WHERE "+opWhere+"))";
  const activityExpenseBindings=expenseId?[expenseId]:[groupId,user.id,key,requestHash,opType];
  statements.push(env.DB.prepare(`INSERT INTO activity_logs(group_id,user_id,action,entity_type,entity_id,summary)
    SELECT ?,?,?, 'expense',${activityExpenseId},? WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
    .bind(groupId,user.id,expenseId?"expense_updated":"expense_created",...activityExpenseBindings,`${user.fullName} ${expenseId?"updated":"added"} "${title}" (${formatINR(computed.totalPaise)})`,groupId,user.id,key,requestHash,opType));
  for(const share of computed.splits)if(!expenseId&&share.userId!==user.id&&share.owedPaise>0)statements.push(env.DB.prepare(`INSERT INTO notifications(user_id,group_id,type,title,message,link_path)
    SELECT ?,?,'expense_added',?,?, '/expenses' WHERE EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`)
    .bind(share.userId,groupId,`New expense: ${title}`,`${user.fullName} logged "${title}". Your share is ${formatINR(share.owedPaise)}.`,groupId,user.id,key,requestHash,opType));
  statements.push(env.DB.prepare(`UPDATE groups SET updated_at=datetime('now') WHERE id=? AND EXISTS(SELECT 1 FROM group_legacy_financial_operations WHERE ${opWhere})`).bind(groupId,groupId,user.id,key,requestHash,opType));
  const resultingExpense=expenseId?"?":"(SELECT id FROM expenses WHERE financial_operation_id=(SELECT id FROM group_legacy_financial_operations WHERE "+opWhere+"))";
  const resultingBindings=expenseId?[expenseId]:[groupId,user.id,key,requestHash,opType];
  statements.push(env.DB.prepare(`UPDATE group_legacy_financial_operations SET result_expense_id=${resultingExpense},result_json=json_object('expenseId',${resultingExpense},'computed',json(?)),completed_at=datetime('now')
    WHERE ${opWhere} AND EXISTS(SELECT 1 FROM expenses e WHERE e.id=${resultingExpense})`)
    .bind(...resultingBindings,...resultingBindings,JSON.stringify(computed),groupId,user.id,key,requestHash,opType,...resultingBindings));
  try{await env.DB.batch(statements);}catch{
    const outcome=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
    if(outcome?.request_hash===requestHash&&outcome.result_json)return json({...JSON.parse(outcome.result_json),replayed:true});
    if(outcome)return json({error:"Idempotency key conflict."},409);
    return json({error:"Expense was not committed. Retry using the same idempotency key.",code:"EXPENSE_WRITE_RETRY"},409);
  }
  const saved=await dbFirst<any>(env.DB,"SELECT request_hash,result_json FROM group_legacy_financial_operations WHERE group_id=? AND actor_user_id=? AND idempotency_key=?",[groupId,user.id,key]);
  if(saved?.request_hash!==requestHash||!saved.result_json)return json({error:"Group state changed before the write committed. Refresh and retry.",code:"FINANCE_WRITE_RETRY"},409);
  return json(JSON.parse(saved.result_json),expenseId?200:201);
}
