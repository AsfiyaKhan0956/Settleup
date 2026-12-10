import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { csvDocument, formatCsvDate } from '../csv.ts';
import { shiftYmd, todayYmd } from '../date.ts';
import { readCanonicalGroupFinance } from '../groupFinanceRead.ts';
import { canonicalAnalytics } from '../../shared/groupFinanceAnalytics.ts';

export const analyticsRouter = Router();

analyticsRouter.get('/summary', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const groupId = req.query.groupId ? Number(req.query.groupId) : null;
  const days = req.query.days ? Number(req.query.days) : 180;

  const safeDays = Math.max(7, Math.min(365, Number.isFinite(days) ? Math.trunc(days) : 180));
  const dateFilter = `date('${shiftYmd(todayYmd(), -safeDays)}')`;
  const weeklyDateFilter = `date('${shiftYmd(todayYmd(), -56)}')`;
  const groupCondition = groupId ? 'AND e.group_id = ?' : '';
  const params: Array<number> = groupId ? [userId, groupId] : [userId];
  const legacyOnly = `AND NOT EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
    WHERE c.group_id=e.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')`;

  const monthlyTrend = db
    .prepare(`
      SELECT strftime('%Y-%m', e.expense_date) AS month,
             SUM(e.total_paise) AS group_total_paise,
             SUM(COALESCE(es.owed_paise, 0)) AS my_share_paise,
             COUNT(e.id) AS expense_count
      FROM expenses e
      JOIN group_members gm ON gm.group_id = e.group_id AND gm.user_id = ?
      LEFT JOIN expense_splits es ON es.expense_id = e.id AND es.user_id = gm.user_id
      WHERE e.archived_at IS NULL AND date(e.expense_date) >= ${dateFilter} ${groupCondition} ${legacyOnly}
      GROUP BY strftime('%Y-%m', e.expense_date)
      ORDER BY month ASC
    `)
    .all(...params);

  const weeklyTrend = db
    .prepare(`
      SELECT strftime('%Y-W%W', e.expense_date) AS week,
             SUM(e.total_paise) AS total_paise,
             SUM(COALESCE(es.owed_paise, 0)) AS my_share_paise
      FROM expenses e
      JOIN group_members gm ON gm.group_id = e.group_id AND gm.user_id = ?
      LEFT JOIN expense_splits es ON es.expense_id = e.id AND es.user_id = gm.user_id
      WHERE e.archived_at IS NULL AND date(e.expense_date) >= ${weeklyDateFilter} ${groupCondition} ${legacyOnly}
      GROUP BY strftime('%Y-W%W', e.expense_date)
      ORDER BY week ASC
    `)
    .all(...params);

  const byCategory = db
    .prepare(`
      SELECT e.category,
             SUM(e.total_paise) AS total_paise,
             SUM(COALESCE(es.owed_paise, 0)) AS my_share_paise,
             COUNT(e.id) AS count
      FROM expenses e
      JOIN group_members gm ON gm.group_id = e.group_id AND gm.user_id = ?
      LEFT JOIN expense_splits es ON es.expense_id = e.id AND es.user_id = gm.user_id
      WHERE e.archived_at IS NULL AND date(e.expense_date) >= ${dateFilter} ${groupCondition} ${legacyOnly}
      GROUP BY e.category
      ORDER BY total_paise DESC
    `)
    .all(...params);

  const byGroup = db
    .prepare(`
      SELECT g.id AS group_id, g.name AS group_name, g.cover_color,
             COALESCE(SUM(e.total_paise), 0) AS total_paise,
             COUNT(e.id) AS expense_count
      FROM groups g
      JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
      LEFT JOIN expenses e ON e.group_id = g.id AND e.archived_at IS NULL AND date(e.expense_date) >= ${dateFilter}
        AND NOT EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
          WHERE c.group_id=e.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
      WHERE g.is_archived = 0 ${groupId ? 'AND g.id = ?' : ''}
      GROUP BY g.id
      ORDER BY total_paise DESC
    `)
    .all(...params);

  const memberContributions = db
    .prepare(`
      SELECT u.id AS user_id, u.full_name,
             COALESCE(SUM(e.total_paise), 0) AS paid_paise
      FROM expenses e
      JOIN group_members gm ON gm.group_id = e.group_id AND gm.user_id = ?
      JOIN users u ON u.id = e.paid_by_user_id
      WHERE e.archived_at IS NULL AND date(e.expense_date) >= ${dateFilter} ${groupCondition} ${legacyOnly}
      GROUP BY u.id
      ORDER BY paid_paise DESC
    `)
    .all(...params);

  const settlementStats = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN s.status = 'confirmed' THEN s.amount_paise ELSE 0 END), 0) AS settled_paise,
        COALESCE(SUM(CASE WHEN s.status IN ('pending', 'recorded') THEN s.amount_paise ELSE 0 END), 0) AS pending_paise
      FROM settlements s
      JOIN group_members gm ON gm.group_id = s.group_id AND gm.user_id = ?
      WHERE NOT EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
        WHERE c.group_id=s.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
      ${groupId ? 'AND s.group_id = ?' : ''}
    `)
    .get(...params) as { settled_paise: number; pending_paise: number };

  const canonicalRows=db.prepare(`SELECT g.id AS group_id,g.name AS group_name,g.cover_color FROM groups g
    JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
    JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready'
    WHERE g.is_archived=0 ${groupId?'AND g.id=?':''} ORDER BY g.id`).all(...(groupId?[userId,groupId]:[userId])) as any[];
  const canonicalData=canonicalAnalytics(canonicalRows.map(group=>({...group,groupId:group.group_id,groupName:group.group_name,coverColor:group.cover_color,
    ...readCanonicalGroupFinance(group.group_id)})),userId,shiftYmd(todayYmd(),-safeDays),shiftYmd(todayYmd(),-56));
  const merge=(base:any[],extra:any[],key:string,numeric:string[])=>{
    const keyOf=(row:any)=>String(key==='participant_key'?(row.participant_key??`member:${row.user_id}`):row[key]);
    const map=new Map(base.map(row=>[keyOf(row),{...row}]));
    for(const row of extra){const k=keyOf(row),prior=map.get(k);if(prior){for(const field of numeric)prior[field]=Number(prior[field]??0)+Number(row[field]??0);}else map.set(k,{...row});}
    return [...map.values()];
  };
  const outputSettlementStats={settled_paise:Number(settlementStats.settled_paise)+canonicalData.settlementStats.settled_paise,
    pending_paise:Number(settlementStats.pending_paise)+canonicalData.settlementStats.pending_paise};
  res.json({
    monthlyTrend:merge(monthlyTrend as any[],canonicalData.monthlyTrend,'month',['group_total_paise','my_share_paise','expense_count']).sort((a,b)=>a.month.localeCompare(b.month)),
    weeklyTrend:merge(weeklyTrend as any[],canonicalData.weeklyTrend,'week',['total_paise','my_share_paise']).sort((a,b)=>a.week.localeCompare(b.week)),
    byCategory:merge(byCategory as any[],canonicalData.byCategory,'category',['total_paise','my_share_paise','count']).sort((a,b)=>b.total_paise-a.total_paise),
    byGroup:merge(byGroup as any[],canonicalData.byGroup,'group_id',['total_paise','expense_count']).sort((a,b)=>b.total_paise-a.total_paise),
    memberContributions:merge(memberContributions as any[],canonicalData.memberContributions,'participant_key',['paid_paise']).sort((a,b)=>b.paid_paise-a.paid_paise),
    settlementStats:outputSettlementStats,
  });
});

analyticsRouter.get('/export.csv', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const groupId = req.query.groupId ? Number(req.query.groupId) : null;
  const order = req.query.order === 'oldest' ? 'ASC' : 'DESC';

  const rows = db
    .prepare(`
      SELECT e.id, e.expense_date, g.name AS group_name, e.title, e.category,
             e.split_method, payer.full_name AS paid_by, e.total_paise,
             COALESCE(es.owed_paise, 0) AS my_share_paise
      FROM expenses e
      JOIN groups g ON g.id = e.group_id
      JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
      JOIN users payer ON payer.id = e.paid_by_user_id
      LEFT JOIN expense_splits es ON es.expense_id = e.id AND es.user_id = ?
      WHERE NOT EXISTS(SELECT 1 FROM group_finance_write_control c JOIN group_finance_backfill_state b ON b.group_id=c.group_id
        WHERE c.group_id=e.group_id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1 AND b.status='ready')
      ${groupId ? 'AND e.group_id = ?' : ''}
      ORDER BY e.expense_date ${order}, e.id ${order}
    `)
    .all(...(groupId ? [userId, userId, groupId] : [userId, userId])) as Array<{
    id: number;
    expense_date: string;
    group_name: string;
    title: string;
    category: string;
    split_method: string;
    paid_by: string;
    total_paise: number;
    my_share_paise: number;
  }>;

  const canonicalGroups=db.prepare(`SELECT g.id AS group_id,g.name AS group_name FROM groups g
    JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    JOIN group_finance_write_control c ON c.group_id=g.id AND c.phase='canonical' AND c.settlement_mode='canonical' AND c.balances_ready=1
    JOIN group_finance_backfill_state b ON b.group_id=g.id AND b.status='ready'
    WHERE g.is_archived=0 ${groupId?'AND g.id=?':''} ORDER BY g.id`).all(...(groupId?[userId,groupId]:[userId])) as any[];
  const exportRows:any[]=[...rows];
  for(const group of canonicalGroups){
    const finance=readCanonicalGroupFinance(group.group_id,true);
    for(const expense of finance.expenses as any[]){
      exportRows.push({id:`C-${expense.canonicalId}`,expense_date:expense.expense_date,group_name:group.group_name,title:expense.title,category:expense.category,
        split_method:expense.split_method,paid_by:expense.payerName,total_paise:expense.total_paise,
        my_share_paise:(expense.shares??[]).reduce((sum:number,share:any)=>sum+(Number(share.canonical_user_id)===userId?Number(share.owed_paise):0),0)});
    }
  }

  const header = ['Expense ID', 'Date', 'Group', 'Title', 'Category', 'Split Method', 'Paid By', 'Total (INR)', 'My Share (INR)'];
  const lines = [
    header,
    ...exportRows.map((r) => [
      r.id,
      formatCsvDate(r.expense_date),
      r.group_name,
      r.title,
      r.category,
      r.split_method,
      r.paid_by,
      (r.total_paise / 100).toFixed(2),
      (r.my_share_paise / 100).toFixed(2),
    ]),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="settleup-expenses-report.csv"');
  res.send(csvDocument(lines));
});
