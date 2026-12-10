import React, { useEffect, useState } from 'react';
import { ArrowLeft, BarChart3, CalendarDays, LockKeyhole, ReceiptText, Users } from 'lucide-react';
import { apiRequest } from '../../services/api.ts';
import { formatINR } from '../../utils/currency.ts';

interface GuestGroupData {
  group: { id: number; name: string; description: string; category: string };
  members: Array<{ id: number | null; guest_member_id?: number; full_name: string; role: string; joined_at: string; is_guest?: number }>;
  guestMember?: { name: string } | null;
  expenses: Array<{ id: number; title: string; description: string; notes: string; category: string; split_method: string; total_paise: number; expense_date: string; payer_name: string; creator_name: string; shares: Array<{ full_name: string; owed_paise: number }>; items: Array<{ id: number; name: string; unit_price_paise: number; quantity: number; total_paise: number; consumers: string | null }> }>;
  balances: { members: Array<{ fullName: string; paidPaise: number; owedPaise: number; netPaise: number }>; transfers: Array<{ fromName: string; toName: string; amountPaise: number }>; totalExpenditurePaise: number; confirmedSettledPaise: number };
  settlements: Array<{ id: number; amount_paise: number; status: string; created_at: string; payer_name: string; receiver_name: string }>;
  activity: Array<{ action: string; summary: string; created_at: string; actor_name: string }>;
  analytics: { expenseCount: number; categoryTotals: Array<{ category: string; total_paise: number }> };
  readOnly: true;
}

export const GuestGroupView: React.FC<{ token: string | null; isAuthenticated?: boolean; onJoin: (token: string) => void; onGuestJoined?: (token: string) => void; onAuthNavigation?: (route: 'login' | 'register') => void; onBack: () => void }> = ({ token, isAuthenticated = false, onJoin, onGuestJoined, onAuthNavigation, onBack }) => {
  const [data, setData] = useState<GuestGroupData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [guestName, setGuestName] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinedName, setJoinedName] = useState('');
  useEffect(() => {
    if (!token) { setError('The invitation link is missing. Open the original group invitation again.'); setLoading(false); return; }
    apiRequest('/api/groups/invite/' + encodeURIComponent(token) + '/guest-session', { method: 'POST', body: JSON.stringify({}) })
      .then(() => apiRequest<GuestGroupData>('/api/groups/guest-session/view'))
      .then((groupData) => { setData(groupData); setJoinedName(groupData.guestMember?.name ?? ''); })
      .catch((err) => setError(err instanceof Error ? err.message : 'This guest invitation is no longer available.'))
      .finally(() => setLoading(false));
  }, [token]);

  const joinAsGuest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || joining) return;
    setJoining(true);
    setError('');
    try {
      await apiRequest('/api/groups/guest-session/join', { method: 'POST', body: JSON.stringify({ name: guestName }) });
      const groupData = await apiRequest<GuestGroupData>('/api/groups/guest-session/view');
      setData(groupData);
      setJoinedName(groupData.guestMember?.name ?? guestName.trim());
      setGuestName('');
      if (token) onGuestJoined?.(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join this group.');
    } finally { setJoining(false); }
  };

  if (loading) return <div className="mx-auto max-w-5xl p-8 text-sm text-slate-500">Opening the invited group…</div>;
  if (error || !data) return <div className="mx-auto max-w-xl p-6"><div className="rounded-2xl border border-red-200 bg-white p-6"><h1 className="text-lg font-bold text-slate-900">Guest link unavailable</h1><p className="mt-2 text-sm text-red-700">{error}</p><button type="button" onClick={onBack} className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm">Back</button></div></div>;

  return <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
    <div className="rounded-2xl border border-emerald-200 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Guest view · {data.group.category}</p><h1 className="mt-1 font-display text-2xl font-bold text-slate-900">{data.group.name}</h1><p className="mt-2 max-w-2xl text-sm text-slate-600">{data.group.description || 'Shared group workspace'}</p></div><span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600"><LockKeyhole className="h-3.5 w-3.5"/> Read only</span></div>
      {isAuthenticated ? <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => token && onJoin(token)} className="rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-semibold text-white">Join Group</button><button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700"><ArrowLeft className="h-4 w-4"/> Back</button></div> : joinedName ? <div className="mt-4 rounded-xl bg-emerald-50 p-4"><p className="text-sm font-semibold text-emerald-900">Joined as {joinedName} (Guest)</p><p className="mt-1 text-xs text-emerald-800">Guest access is read-only. Create an account or log in to participate and make changes.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => onAuthNavigation?.('register')} className="rounded-lg bg-[#065F46] px-4 py-2 text-sm font-semibold text-white">Sign Up</button><button type="button" onClick={() => onAuthNavigation?.('login')} className="rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Log In</button></div></div> : <form onSubmit={joinAsGuest} className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end"><label className="flex-1 text-xs font-semibold text-slate-700">Your name<input required minLength={2} maxLength={80} value={guestName} onChange={(event) => setGuestName(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" autoComplete="name" /></label><button type="submit" disabled={joining} className="rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{joining ? 'Joining…' : 'Join Group'}</button><button type="button" onClick={onBack} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700"><ArrowLeft className="h-4 w-4"/> Back</button></form>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <p className="mt-3 text-xs text-slate-500">You can view expenses, balances, analytics and settlement history. Guests cannot create groups, edit expenses, change balances, manage members, send invitations, or record settlements.</p>
    </div>

    <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Total group expenses</p><p className="mt-1 text-xl font-bold text-slate-900">{formatINR(data.balances.totalExpenditurePaise)}</p></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Members</p><p className="mt-1 text-xl font-bold text-slate-900">{data.members.length}</p></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Expenses</p><p className="mt-1 text-xl font-bold text-slate-900">{data.analytics.expenseCount}</p></div></div>

    <section className="grid gap-5 lg:grid-cols-2"><div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><Users className="h-4 w-4 text-emerald-700"/> Group members</h2><div className="mt-3 space-y-2">{data.members.map((member) => <div key={member.is_guest ? `guest-${member.guest_member_id}` : `member-${member.id}`} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"><span className="font-medium text-slate-800">{member.full_name}</span><span className="text-xs capitalize text-slate-500">{member.role}</span></div>)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><BarChart3 className="h-4 w-4 text-emerald-700"/> Spending by category</h2><div className="mt-3 space-y-3">{data.analytics.categoryTotals.map((item) => { const max = Math.max(1, ...data.analytics.categoryTotals.map((v) => v.total_paise)); return <div key={item.category}><div className="mb-1 flex justify-between text-xs"><span className="text-slate-700">{item.category}</span><strong>{formatINR(item.total_paise)}</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${item.total_paise / max * 100}%` }}/></div></div>; })}{data.analytics.categoryTotals.length === 0 && <p className="text-sm text-slate-500">No spending recorded yet.</p>}</div></div></section>

    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Who owes whom</h2><div className="mt-3 grid gap-3 sm:grid-cols-2">{data.balances.members.map((member) => <div key={member.fullName} className="rounded-xl bg-slate-50 p-3"><p className="font-semibold text-sm text-slate-900">{member.fullName}</p><p className="mt-1 text-xs text-slate-500">Paid {formatINR(member.paidPaise)} · Share {formatINR(member.owedPaise)}</p><p className={`mt-1 text-sm font-bold ${member.netPaise >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{member.netPaise >= 0 ? `Receivable ${formatINR(member.netPaise)}` : `Payable ${formatINR(-member.netPaise)}`}</p></div>)}</div>{data.balances.transfers.length > 0 && <div className="mt-4 space-y-2">{data.balances.transfers.map((transfer, index) => <div key={index} className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-100 p-3 text-sm"><span>{transfer.fromName} pays {transfer.toName}</span><strong>{formatINR(transfer.amountPaise)}</strong></div>)}</div>}</section>

    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><ReceiptText className="h-4 w-4 text-emerald-700"/> Expense history</h2>{data.expenses.length === 0 ? <p className="mt-3 text-sm text-slate-500">No expenses have been recorded yet.</p> : <div className="mt-3 space-y-3">{data.expenses.map((expense) => <article key={expense.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{expense.title}</h3><p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500"><CalendarDays className="h-3 w-3"/>{expense.expense_date} · Paid by {expense.payer_name} · Added by {expense.creator_name}</p>{expense.description && <p className="mt-1 text-xs text-slate-600">{expense.description}</p>}</div><strong className="text-sm">{formatINR(expense.total_paise)}</strong></div>{expense.items.length > 0 && <div className="mt-3 space-y-1.5">{expense.items.map((item) => <div key={item.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"><span>{item.name} × {item.quantity} <span className="text-slate-500">({item.consumers || '—'})</span></span><strong>{formatINR(item.total_paise)}</strong></div>)}</div>}<div className="mt-3 flex flex-wrap gap-2">{expense.shares.map((share) => <span key={share.full_name} className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] text-emerald-800">{share.full_name}: {formatINR(share.owed_paise)}</span>)}</div></article>)}</div>}</section>

    <section className="grid gap-5 lg:grid-cols-2"><div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Settlement history</h2>{data.settlements.length === 0 ? <p className="mt-3 text-sm text-slate-500">No settlements recorded.</p> : <div className="mt-3 space-y-2">{data.settlements.map((item) => <div key={item.id} className="flex justify-between gap-2 border-b border-slate-100 pb-2 text-sm"><span>{item.payer_name} → {item.receiver_name}<span className="ml-2 text-xs capitalize text-slate-500">{item.status}</span></span><strong>{formatINR(item.amount_paise)}</strong></div>)}</div>}</div><div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Recent group activity</h2>{data.activity.length === 0 ? <p className="mt-3 text-sm text-slate-500">No activity yet.</p> : <div className="mt-3 space-y-2">{data.activity.map((item, index) => <div key={`${item.action}-${index}`} className="border-b border-slate-100 pb-2"><p className="text-xs font-medium text-slate-800">{item.summary}</p><p className="mt-1 text-[11px] text-slate-500">{item.actor_name} · {item.created_at}</p></div>)}</div>}</div></section>
  </div>;
};
