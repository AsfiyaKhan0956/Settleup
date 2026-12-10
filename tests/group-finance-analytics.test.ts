import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalAnalytics } from '../shared/groupFinanceAnalytics.ts';

test('canonical analytics retains guest payer credits, converted member shares and confirmed-only settlements',()=>{
  const result=canonicalAnalytics([{groupId:4,groupName:'Trip',coverColor:'#123456',expenses:[
    {id:1,archived_at:null,expense_date:'2026-11-20',category:'Food',total_paise:1001,payerName:'Guest payer',paidBy:{userId:null,guestMemberId:9},
      shares:[{canonical_user_id:2,owed_paise:600},{canonical_user_id:null,owed_paise:401}],
      items:[{total_paise:301,payer:{canonical_user_id:2,guest_member_id:null,display_name_snapshot:'Member'}}]},
    {id:2,archived_at:'2026-11-21',expense_date:'2026-11-21',category:'Food',total_paise:9000,payerName:'Ignored',paidBy:{userId:2},shares:[],items:[]},
  ],settlements:[{status:'confirmed',amount_paise:75},{status:'recorded',amount_paise:25}]}],2,'2026-01-01','2026-10-01');
  assert.deepEqual(result.monthlyTrend,[{month:'2026-11',group_total_paise:1001,my_share_paise:600,expense_count:1}]);
  assert.deepEqual(result.byCategory,[{category:'Food',total_paise:1001,my_share_paise:600,count:1}]);
  assert.equal(result.byGroup[0].total_paise,1001);
  assert.equal(result.memberContributions.find(row=>row.user_id===2)?.paid_paise,301);
  assert.equal(result.memberContributions.find(row=>row.guest_member_id===9)?.paid_paise,700);
  assert.deepEqual(result.settlementStats,{settled_paise:75,pending_paise:25});
});
