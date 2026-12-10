export type FinanceReadParticipant={
  id:number;group_id:number;user_id:number|null;guest_member_id:number|null;display_name_snapshot:string;
  canonical_participant_id:number|null;user_name?:string|null;email?:string|null;upi_id?:string|null;avatar_url?:string|null;
  role?:string|null;member_joined_at?:string|null;guest_name?:string|null;guest_joined_at?:string|null;
};
export type FinanceReadMember={user_id:number;full_name:string;email?:string|null;upi_id?:string|null;avatar_url?:string|null;role:string;joined_at:string};
export type FinanceReadGuest={id:number;display_name:string;joined_at:string};
export type FinanceReadExpense=Record<string,any>&{id:number;group_id:number;paid_by_participant_id:number;total_paise:number;archived_at:string|null;category?:string;items?:Array<Record<string,any>>;shares?:Array<Record<string,any>>};
export type FinanceReadSettlement=Record<string,any>&{id:number;group_id:number;payer_participant_id:number;receiver_participant_id:number;amount_paise:number;status:string};

function safeAdd(a:number,b:number):number{
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))throw new Error("Canonical finance contains a non-integer paise amount.");
  const sum=BigInt(a)+BigInt(b);
  if(sum>BigInt(Number.MAX_SAFE_INTEGER)||sum<BigInt(Number.MIN_SAFE_INTEGER))throw new Error("Canonical finance amount exceeds the safe integer range.");
  return Number(sum);
}

/** Shared, integer-only rollup for Worker/D1, Express/SQLite and read-only guest views. */
export function summarizeCanonicalGroupFinance(input:{participants:FinanceReadParticipant[];members:FinanceReadMember[];guests:FinanceReadGuest[];expenses:FinanceReadExpense[];settlements:FinanceReadSettlement[]}){
  const byId=new Map(input.participants.map(row=>[row.id,row]));
  const rootId=(id:number)=>byId.get(id)?.canonical_participant_id??id;
  const rootRow=(id:number)=>byId.get(rootId(id))??byId.get(id);
  const metrics=new Map<number,{paid:number;owed:number;settledPaid:number;settledReceived:number;pendingIn:number;pendingOut:number}>();
  const ensure=(id:number)=>{if(!metrics.has(id))metrics.set(id,{paid:0,owed:0,settledPaid:0,settledReceived:0,pendingIn:0,pendingOut:0});return metrics.get(id)!;};
  input.participants.forEach(row=>{if(row.canonical_participant_id===null)ensure(row.id);});
  const activeExpenses=input.expenses.filter(expense=>expense.archived_at==null);
  let totalExpenditurePaise=0;
  for(const expense of activeExpenses){
    if(!Number.isSafeInteger(expense.total_paise)||expense.total_paise<=0)throw new Error(`Invalid paise amount in canonical expense ${expense.id}.`);
    totalExpenditurePaise=safeAdd(totalExpenditurePaise,expense.total_paise);
    let itemPaid=0;
    for(const item of expense.items??[]){
      if(item.payer){const payer=ensure(rootId(Number(item.payer.payer_participant_id)));const amount=Number(item.total_paise);payer.paid=safeAdd(payer.paid,amount);itemPaid=safeAdd(itemPaid,amount);}
    }
    if(itemPaid>expense.total_paise)throw new Error(`Payer-credit reconciliation failed for canonical expense ${expense.id}.`);
    const parentPayer=ensure(rootId(expense.paid_by_participant_id));parentPayer.paid=safeAdd(parentPayer.paid,expense.total_paise-itemPaid);
  }
  for(const expense of activeExpenses)for(const share of expense.shares??[]){
    const row=ensure(rootId(Number(share.participant_id)));row.owed=safeAdd(row.owed,Number(share.owed_paise));
  }
  let confirmedSettledPaise=0;
  for(const settlement of input.settlements){
    const payer=ensure(rootId(settlement.payer_participant_id)),receiver=ensure(rootId(settlement.receiver_participant_id));
    if(settlement.status==="confirmed"){
      confirmedSettledPaise=safeAdd(confirmedSettledPaise,settlement.amount_paise);
      payer.settledPaid=safeAdd(payer.settledPaid,settlement.amount_paise);receiver.settledReceived=safeAdd(receiver.settledReceived,settlement.amount_paise);
    }else{payer.pendingOut=safeAdd(payer.pendingOut,settlement.amount_paise);receiver.pendingIn=safeAdd(receiver.pendingIn,settlement.amount_paise);}
  }
  const values=(id:number)=>ensure(id);
  const members=[
    ...input.members.map(member=>{const participant=input.participants.find(row=>row.user_id===member.user_id&&row.canonical_participant_id===null);const m=participant?values(participant.id):{paid:0,owed:0,settledPaid:0,settledReceived:0,pendingIn:0,pendingOut:0};
      return {userId:member.user_id,guestMemberId:null,kind:"member",fullName:member.full_name,email:member.email??"",upiId:member.upi_id??null,avatarUrl:member.avatar_url??null,role:member.role,joinedAt:member.joined_at,
        paidPaise:m.paid,owedPaise:m.owed,settlementsPaidPaise:m.settledPaid,settlementsReceivedPaise:m.settledReceived,pendingIncomingPaise:m.pendingIn,pendingOutgoingPaise:m.pendingOut,netPaise:safeAdd(safeAdd(m.paid,-m.owed),safeAdd(m.settledPaid,-m.settledReceived))};}),
    ...input.guests.map(guest=>{const participant=input.participants.find(row=>row.guest_member_id===guest.id&&row.canonical_participant_id===null);const m=participant?values(participant.id):{paid:0,owed:0,settledPaid:0,settledReceived:0,pendingIn:0,pendingOut:0};
      return {userId:null,guestMemberId:guest.id,kind:"guest",fullName:guest.display_name,email:"",upiId:null,avatarUrl:null,role:"guest",isGuest:true,readOnly:true,joinedAt:guest.joined_at,
        paidPaise:m.paid,owedPaise:m.owed,settlementsPaidPaise:m.settledPaid,settlementsReceivedPaise:m.settledReceived,pendingIncomingPaise:m.pendingIn,pendingOutgoingPaise:m.pendingOut,netPaise:safeAdd(safeAdd(m.paid,-m.owed),safeAdd(m.settledPaid,-m.settledReceived))};}),
  ];
  const debtors=members.filter(row=>row.netPaise<0).map(row=>({row,remaining:-row.netPaise}));
  const creditors=members.filter(row=>row.netPaise>0).map(row=>({row,remaining:row.netPaise}));
  const transfers:any[]=[];let di=0,ci=0;
  while(di<debtors.length&&ci<creditors.length){const amount=Math.min(debtors[di].remaining,creditors[ci].remaining);const from=debtors[di].row,to=creditors[ci].row;
    transfers.push({from:{kind:from.kind,userId:from.userId,guestMemberId:from.guestMemberId,name:from.fullName},to:{kind:to.kind,userId:to.userId,guestMemberId:to.guestMemberId,name:to.fullName,upiId:to.upiId},amountPaise:amount});
    debtors[di].remaining-=amount;creditors[ci].remaining-=amount;if(!debtors[di].remaining)di++;if(!creditors[ci].remaining)ci++;
  }
  const expenses=input.expenses.map(expense=>{const payer=rootRow(expense.paid_by_participant_id);return {...expense,canonicalId:expense.id,id:`finance:${expense.id}`,payerName:payer?.user_name??payer?.guest_name??payer?.display_name_snapshot??"Participant",
    paidBy:{kind:payer?.user_id!==null?"member":"guest",userId:payer?.user_id??null,guestMemberId:payer?.guest_member_id??null}};});
  const settlements=input.settlements.map(settlement=>{const payer=rootRow(settlement.payer_participant_id),receiver=rootRow(settlement.receiver_participant_id);return {...settlement,canonicalId:settlement.id,id:`finance:${settlement.id}`,
    payerName:payer?.user_name??payer?.guest_name??payer?.display_name_snapshot??"Participant",receiverName:receiver?.user_name??receiver?.guest_name??receiver?.display_name_snapshot??"Participant",
    payer:{kind:payer?.user_id!==null?"member":"guest",userId:payer?.user_id??null,guestMemberId:payer?.guest_member_id??null},
    receiver:{kind:receiver?.user_id!==null?"member":"guest",userId:receiver?.user_id??null,guestMemberId:receiver?.guest_member_id??null},
    confirmationProvenance:settlement.source_legacy_settlement_id!=null&&settlement.confirmed_by_user_id==null?"legacy_unknown":settlement.confirmed_by_user_id!=null?"recorded":"not_confirmed"};});
  return {members,transfers,totalExpenditurePaise,confirmedSettledPaise,expenses,settlements};
}
