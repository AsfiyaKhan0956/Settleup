type AnalyticsGroup={groupId:number;groupName:string;coverColor:string;expenses:Array<Record<string,any>>;settlements?:Array<Record<string,any>>};

function safeAdd(a:number,b:number){
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))throw new Error('Canonical analytics contains an invalid paise total.');
  const sum=BigInt(a)+BigInt(b);
  if(sum>BigInt(Number.MAX_SAFE_INTEGER)||sum<BigInt(Number.MIN_SAFE_INTEGER))throw new Error('Canonical analytics total exceeds the safe integer range.');
  return Number(sum);
}

function add(target:Map<string,any>,key:string,initial:Record<string,any>,values:Record<string,number>){
  const row=target.get(key)??{...initial};
  for(const [field,value] of Object.entries(values))row[field]=safeAdd(Number(row[field]??0),value);
  target.set(key,row);
}

function weekKey(ymd:string){
  const date=new Date(`${ymd}T00:00:00.000Z`),year=date.getUTCFullYear();
  const first=new Date(Date.UTC(year,0,1));
  const dayOfYear=Math.floor((date.getTime()-first.getTime())/86400000);
  const mondayIndex=(first.getUTCDay()+6)%7;
  const firstMondayOffset=(7-mondayIndex)%7;
  const week=dayOfYear<firstMondayOffset?0:Math.floor((dayOfYear-firstMondayOffset)/7)+1;
  return `${year}-W${String(week).padStart(2,'0')}`;
}

/** Canonical-only analytics contribution; legacy SQL paths exclude the same ready groups. */
export function canonicalAnalytics(groups:AnalyticsGroup[],userId:number,startDate:string,weeklyStartDate:string){
  const monthly=new Map<string,any>(),weekly=new Map<string,any>(),categories=new Map<string,any>(),byGroup=new Map<string,any>(),contributions=new Map<string,any>();
  let settled=0,pending=0;
  for(const group of groups){
    let groupTotal=0,groupCount=0;
    for(const expense of group.expenses){
      if(expense.archived_at!=null||String(expense.expense_date)<startDate)continue;
      const amount=Number(expense.total_paise),date=String(expense.expense_date),category=String(expense.category??'Other');
      if(!Number.isSafeInteger(amount)||amount<0)throw new Error(`Invalid canonical analytics paise amount for expense ${expense.id}.`);
      const myShare=(expense.shares??[]).reduce((sum:number,share:any)=>safeAdd(sum,Number(share.canonical_user_id)===userId?Number(share.owed_paise):0),0);
      const month=date.slice(0,7);
      add(monthly,month,{month,group_total_paise:0,my_share_paise:0,expense_count:0},{group_total_paise:amount,my_share_paise:myShare,expense_count:1});
      add(categories,category,{category,total_paise:0,my_share_paise:0,count:0},{total_paise:amount,my_share_paise:myShare,count:1});
      groupTotal=safeAdd(groupTotal,amount);groupCount++;
      let itemCredits=0;
      for(const item of expense.items??[]){
        if(item.payer){const credit=Number(item.total_paise);itemCredits=safeAdd(itemCredits,credit);const payerUserId=item.payer.canonical_user_id;
          const guestId=item.payer.guest_member_id;
          if(payerUserId!=null||guestId!=null){const key=payerUserId!=null?`member:${payerUserId}`:`guest:${guestId}`;add(contributions,key,{participant_key:key,user_id:payerUserId==null?null:Number(payerUserId),guest_member_id:payerUserId==null?Number(guestId):null,full_name:String(item.payer.display_name_snapshot??item.payer.user_name??'Participant'),paid_paise:0},{paid_paise:credit});}}
      }
      const parentCredit=amount-itemCredits;
      if(parentCredit<0)throw new Error(`Canonical analytics payer credits exceed expense ${expense.id}.`);
      const parent=expense.paidBy;
      if(parentCredit&&parent&&(parent.userId!=null||parent.guestMemberId!=null)){const key=parent.userId!=null?`member:${parent.userId}`:`guest:${parent.guestMemberId}`;add(contributions,key,{participant_key:key,user_id:parent.userId==null?null:Number(parent.userId),guest_member_id:parent.userId==null?Number(parent.guestMemberId):null,full_name:String(expense.payerName??'Participant'),paid_paise:0},{paid_paise:parentCredit});}
    }
    add(byGroup,String(group.groupId),{group_id:group.groupId,group_name:group.groupName,cover_color:group.coverColor,total_paise:0,expense_count:0},{total_paise:groupTotal,expense_count:groupCount});
    for(const settlement of group.settlements??[]){if(settlement.status==='confirmed')settled=safeAdd(settled,Number(settlement.amount_paise));else pending=safeAdd(pending,Number(settlement.amount_paise));}
    for(const expense of group.expenses){
      if(expense.archived_at!=null||String(expense.expense_date)<weeklyStartDate)continue;
      const key=weekKey(String(expense.expense_date));
      const myShare=(expense.shares??[]).reduce((sum:number,share:any)=>safeAdd(sum,Number(share.canonical_user_id)===userId?Number(share.owed_paise):0),0);
      add(weekly,key,{week:key,total_paise:0,my_share_paise:0},{total_paise:Number(expense.total_paise),my_share_paise:myShare});
    }
  }
  return {
    monthlyTrend:[...monthly.values()].sort((a,b)=>a.month.localeCompare(b.month)),
    weeklyTrend:[...weekly.values()].sort((a,b)=>a.week.localeCompare(b.week)),
    byCategory:[...categories.values()].sort((a,b)=>b.total_paise-a.total_paise),
    byGroup:[...byGroup.values()].sort((a,b)=>b.total_paise-a.total_paise),
    memberContributions:[...contributions.values()].sort((a,b)=>b.paid_paise-a.paid_paise),
    settlementStats:{settled_paise:settled,pending_paise:pending},
  };
}
