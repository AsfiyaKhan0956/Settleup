import assert from "node:assert/strict";
import test from "node:test";
import { calculateGroupFinanceExpense, calculateParticipantPayerCredits } from "../shared/groupFinance.ts";

const m1 = { kind: "member" as const, userId: 1 };
const m2 = { kind: "member" as const, userId: 2 };
const g1 = { kind: "guest" as const, guestMemberId: 11 };
const g2 = { kind: "guest" as const, guestMemberId: 12 };

test("guest-aware Equal, Exact Amount, and Percentage splits conserve integer paise", () => {
  const equal = calculateGroupFinanceExpense({ splitMethod: "equal", totalPaise: 10, participants: [
    { participant: m1 }, { participant: g1 }, { participant: g2 },
  ], items: [] });
  assert.equal(equal.shares.reduce((sum,row)=>sum+row.owedPaise,0),10);
  assert.deepEqual(Object.fromEntries(equal.shares.map(row=>[row.key,row.owedPaise])), { "member:1":4,"guest:11":3,"guest:12":3 });

  const exact = calculateGroupFinanceExpense({ splitMethod: "exact", totalPaise: 17, participants: [
    { participant: m1, exactPaise: 5 }, { participant: g1, exactPaise: 7 }, { participant: g2, exactPaise: 5 },
  ], items: [] });
  assert.deepEqual(exact.shares.map(row=>row.owedPaise),[5,7,5]);
  assert.throws(()=>calculateGroupFinanceExpense({ splitMethod:"exact",totalPaise:17,participants:[{participant:m1,exactPaise:16}],items:[] }));

  const percentage = calculateGroupFinanceExpense({ splitMethod:"percentage",totalPaise:101,participants:[
    {participant:m1,basisPoints:3333},{participant:g1,basisPoints:3333},{participant:g2,basisPoints:3334},
  ],items:[] });
  assert.equal(percentage.shares.reduce((sum,row)=>sum+row.owedPaise,0),101);
  assert.equal(percentage.shares.length,3);
});

test("item-wise guest consumers and distinct guest item payers are supported", () => {
  const result = calculateGroupFinanceExpense({ splitMethod:"itemized",participants:[],taxPaise:5,tipPaise:3,discountPaise:2,items:[
    {key:"meal",name:"Meal",unitPricePaise:101,quantity:1,payer:g1,consumers:[m1,g1]},
    {key:"drink",name:"Drink",unitPricePaise:99,quantity:1,payer:g2,consumers:[g1,g2]},
  ]});
  assert.equal(result.totalPaise,206);
  assert.equal(result.shares.reduce((sum,row)=>sum+row.owedPaise,0),206);
  assert.deepEqual(result.items.map(item=>item.totalPaise),[101,99]);
  assert.equal(result.items[0].consumerAllocations.reduce((sum,row)=>sum+row.allocatedPaise,0),101);
  assert.equal(result.items[1].consumerAllocations.reduce((sum,row)=>sum+row.allocatedPaise,0),99);
});

test("payer credits include different item payers and bill-payer adjustment without exceeding total", () => {
  const credits = calculateParticipantPayerCredits(206,m1,[
    {payer:g1,amountPaise:101},{payer:g2,amountPaise:99},
  ]);
  assert.equal(credits.get("guest:11")?.amountPaise,101);
  assert.equal(credits.get("guest:12")?.amountPaise,99);
  assert.equal(credits.get("member:1")?.amountPaise,6);
  assert.equal([...credits.values()].reduce((sum,row)=>sum+row.amountPaise,0),206);
  assert.throws(()=>calculateParticipantPayerCredits(100,m1,[{payer:g1,amountPaise:101}]));
});

test("canonical participant duplicates fail instead of silently overwriting one share", () => {
  assert.throws(()=>calculateGroupFinanceExpense({splitMethod:"equal",totalPaise:5,participants:[
    {participant:g1},{participant:g1},
  ],items:[]}));
  assert.throws(()=>calculateGroupFinanceExpense({splitMethod:"itemized",participants:[],items:[
    {key:"x",name:"x",unitPricePaise:100,quantity:1,payer:m1,consumers:[g1,g1]},
  ]}));
});
