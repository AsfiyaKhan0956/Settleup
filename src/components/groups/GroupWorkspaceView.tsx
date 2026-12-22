import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Download,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Settings,
  Shield,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../services/api.ts';
import QRCode from 'qrcode';
import { formatINR } from '../../utils/currency.ts';
import { clearPersistentIdempotencyKey, persistentIdempotencyKey } from '../../utils/idempotency.ts';
import { UserAvatar } from '../common/BrandMark.tsx';
import type {
  ActivityRecord,
  AppRoute,
  AuthUser,
  ExpenseRecord,
  GroupInvitationItem,
  MemberNetBalance,
  SettlementRecord,
  SimplifiedTransfer,
} from '../../types/index.ts';

interface GroupWorkspaceViewProps {
  groupId: number;
  currentUser: AuthUser;
  onBack: () => void;
  onNavigate: (route: AppRoute, params?: { groupId?: number; expenseId?: number }) => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
  onOpenQrScanner?: () => void;
  onOpenPayQr: (transfer: {
    groupId: number;
    groupName: string;
    payerUserId: number | null;
    payerName: string;
    receiverUserId: number | null;
    receiverName: string;
    amountPaise: number;
    payer?: SimplifiedTransfer['payer'];
    receiver?: SimplifiedTransfer['receiver'];
    canonical?: boolean;
  }) => void;
}

type WorkspaceMember = Omit<MemberNetBalance, 'userId'> & { userId: number | null; guestMemberId?: number };

export const GroupWorkspaceView: React.FC<GroupWorkspaceViewProps> = ({
  groupId,
  currentUser,
  onBack,
  onNavigate,
  onToast,
  onOpenQrScanner,
  onOpenPayQr,
}) => {
  const [tab, setTab] = useState<'overview' | 'expenses' | 'members' | 'balances' | 'activity' | 'settings'>('overview');
  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<{
    id: number;
    name: string;
    description: string;
    category: string;
    coverColor: string;
    isArchived: boolean;
    myRole: string;
    createdAt: string;
    totalExpenditurePaise: number;
    confirmedSettledPaise: number;
    financeMode?: 'legacy' | 'canonical';
  } | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [transfers, setTransfers] = useState<SimplifiedTransfer[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [invitations, setInvitations] = useState<GroupInvitationItem[]>([]);
  const [invitationEvents, setInvitationEvents] = useState<Array<{ id: number; invitation_id: number; event_type: string; actor_name: string | null; created_at: string }>>([]);
  const [inviteQr, setInviteQr] = useState<string | null>(null);
  const [qrSourceUrl, setQrSourceUrl] = useState('');
  const [inviteUrl, setInviteUrl] = useState<string>('');
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);

  const [inviteChannel, setInviteChannel] = useState<'whatsapp' | 'qr'>('qr');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [autoLinkAttemptedForGroup, setAutoLinkAttemptedForGroup] = useState<number | null>(null);
  const [lastInviteFeedback, setLastInviteFeedback] = useState<{
    channel: string;
    inviteUrl: string;
    whatsappShareUrl: string;
    deliveryStatus: string;
    deliveryError?: string | null;
    hasExistingAccount?: boolean;
  } | null>(null);

  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  const loadWorkspace = () => {
    setLoading(true);
    apiRequest<{
      group: NonNullable<typeof group>;
      members: WorkspaceMember[];
      transfers: SimplifiedTransfer[];
      expenses: ExpenseRecord[];
      invitations: GroupInvitationItem[];
      invitationEvents?: Array<{ id: number; invitation_id: number; event_type: string; actor_name: string | null; created_at: string }>;
      inviteQrDataUrl: string | null;
      activeInviteUrl: string | null;
      activities: ActivityRecord[];
      settlements: SettlementRecord[];
    }>(`/api/groups/${groupId}`)
      .then(async (res) => {
        let workspace = res;
        try {
          const finance = await apiRequest<any>(`/api/group-finance/groups/${groupId}/summary`);
          const financeByIdentity = new Map<string, any>(finance.members.map((member: any) => [member.kind === 'guest' ? `guest:${member.guestMemberId}` : `member:${member.userId}`, member]));
          const workspaceMembers = res.members.map((member) => {
            const key = member.isGuest ? `guest:${member.guestMemberId}` : `member:${member.userId}`;
            const balance = financeByIdentity.get(key);
            if (!balance) return member;
            financeByIdentity.delete(key);
            return { ...member, paidPaise: balance.paidPaise, owedPaise: balance.owedPaise, netPaise: balance.netPaise,
              settlementsPaidPaise: balance.settlementsPaidPaise, settlementsReceivedPaise: balance.settlementsReceivedPaise,
              pendingIncomingPaise: balance.pendingIncomingPaise, pendingOutgoingPaise: balance.pendingOutgoingPaise };
          });
          for (const balance of financeByIdentity.values()) workspaceMembers.push({
            userId: balance.userId, guestMemberId: balance.guestMemberId, fullName: balance.fullName, email: balance.email ?? '',
            upiId: balance.upiId ?? null, avatarUrl: balance.avatarUrl ?? null, role: balance.role, isGuest: balance.kind === 'guest',
            joinedAt: balance.joinedAt, paidPaise: balance.paidPaise, owedPaise: balance.owedPaise, netPaise: balance.netPaise,
            settlementsPaidPaise: balance.settlementsPaidPaise, settlementsReceivedPaise: balance.settlementsReceivedPaise,
            pendingIncomingPaise: balance.pendingIncomingPaise, pendingOutgoingPaise: balance.pendingOutgoingPaise,
          } as WorkspaceMember);
          const groupName = res.group.name;
          workspace = {
            ...res,
            group: { ...res.group, financeMode: 'canonical', totalExpenditurePaise: finance.totalExpenditurePaise, confirmedSettledPaise: finance.confirmedSettledPaise },
            members: workspaceMembers,
            transfers: finance.transfers.map((transfer: any) => ({ groupId, groupName, fromUserId: transfer.from.userId, fromGuestMemberId: transfer.from.guestMemberId,
              fromName: transfer.from.name, toUserId: transfer.to.userId, toGuestMemberId: transfer.to.guestMemberId, toName: transfer.to.name,
              toUpiId: transfer.to.upiId ?? null, amountPaise: transfer.amountPaise,
              payer: transfer.from.kind === 'member' ? { kind: 'member', userId: transfer.from.userId } : { kind: 'guest', guestMemberId: transfer.from.guestMemberId },
              receiver: transfer.to.kind === 'member' ? { kind: 'member', userId: transfer.to.userId } : { kind: 'guest', guestMemberId: transfer.to.guestMemberId }, canonical:true })),
            expenses: finance.expenses.map((expense: any) => ({ ...expense, id: expense.canonicalId, group_id: groupId, group_name: groupName,
              paid_by_user_id: expense.paidBy.userId, paid_by_guest_member_id: expense.paidBy.guestMemberId, payer_name: expense.payerName,
              created_by_user_id: expense.created_by_user_id, creator_name: expense.creator_name ?? '', participantCount: expense.shares?.length ?? 0,
              myOwedPaise: (expense.shares??[]).find((share:any)=>Number(share.canonical_user_id)===currentUser.id)?.owed_paise??0, version: expense.version })),
            settlements: finance.settlements.map((settlement: any) => ({ ...settlement, id: settlement.canonicalId, group_id: groupId, group_name: groupName,
              payer_user_id: settlement.payer.userId, payer_guest_member_id: settlement.payer.guestMemberId, payer_name: settlement.payerName,
              receiver_user_id: settlement.receiver.userId, receiver_guest_member_id: settlement.receiver.guestMemberId, receiver_name: settlement.receiverName,
              receiver_upi_id: settlement.recipient_upi_id_snapshot ?? null, reference_code: settlement.reference_code ?? '', notes: settlement.notes ?? '', canonical:true })),
          };
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'CANONICAL_FINANCE_NOT_READY') throw error;
          workspace = { ...res, group: { ...res.group, financeMode: 'legacy' } };
        }
        setGroup(workspace.group);
        setEditName(workspace.group.name);
        setEditDesc(workspace.group.description);
        setMembers(workspace.members);
        setTransfers(workspace.transfers);
        setExpenses(workspace.expenses);
        setInvitations(res.invitations);
        setInvitationEvents(res.invitationEvents ?? []);
        if (res.activeInviteUrl) {
          setInviteUrl(res.activeInviteUrl);
        } else {
          const activeInv = res.invitations.find((i) => i.status === 'pending' && !i.invitee_email && !i.invitee_phone);
          setInviteUrl(activeInv?.inviteUrl ?? '');
        }
        setActivities(res.activities);
        setSettlements(workspace.settlements);
      })
      .catch((err) => onToast(err instanceof Error ? err.message : 'Unable to load group', 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setInviteUrl('');
    setInviteQr(null);
    setQrSourceUrl('');
    loadWorkspace();
  }, [groupId]);

  useEffect(() => {
    if (tab !== 'members' || inviteChannel !== 'qr' || !inviteUrl || qrSourceUrl === inviteUrl) return;
    setInviteQr(null);
    let cancelled = false;
    QRCode.toDataURL(inviteUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M' })
      .then((dataUrl) => { if (!cancelled) { setInviteQr(dataUrl); setQrSourceUrl(inviteUrl); } })
      .catch(() => onToast('Could not generate the QR code on this device.', 'error'));
    return () => { cancelled = true; };
  }, [tab, inviteChannel, inviteUrl, qrSourceUrl]);

  const handleGenerateShareInvite = async (channel: 'qr' | 'whatsapp', reuseExisting = false) => {
    const whatsappWindow = channel === 'whatsapp' ? window.open('about:blank', '_blank') : null;
    setInviteBusy(true);
    if (!reuseExisting) setLastInviteFeedback(null);
    try {
      const res = await apiRequest<{
        invitationId: number;
        inviteUrl: string;
        whatsappShareUrl: string;
        deliveryStatus: string;
      }>(`/api/groups/${groupId}/invitations`, {
        method: 'POST',
        body: JSON.stringify({ channel, reuseExisting, expiresInDays: 14 }),
      });
      await apiRequest(`/api/groups/${groupId}/invitations/${res.invitationId}/events`, {
        method: 'POST', body: JSON.stringify({ eventType: 'link_generated' }),
      });
      setInviteUrl(res.inviteUrl);
      setInviteQr(null);
      setQrSourceUrl('');
      if (channel === 'qr') {
        const qrDataUrl = await QRCode.toDataURL(res.inviteUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
        setInviteQr(qrDataUrl);
        setQrSourceUrl(res.inviteUrl);
      }
      if (!reuseExisting) {
        setLastInviteFeedback({
          channel,
          inviteUrl: res.inviteUrl,
          whatsappShareUrl: res.whatsappShareUrl,
          deliveryStatus: res.deliveryStatus,
        });
        if (channel === 'whatsapp') {
          onToast('WhatsApp share handoff started. Choose recipients in WhatsApp.', 'success');
          if (whatsappWindow) {
            whatsappWindow.location.href = res.whatsappShareUrl;
            void apiRequest(`/api/groups/${groupId}/invitations/${res.invitationId}/events`, {
              method: 'POST', keepalive: true, timeoutMs: 0,
              body: JSON.stringify({ eventType: 'whatsapp_share_initiated', handoffInitiated: true, eventKey: crypto.randomUUID() }),
            }).catch(() => undefined);
          } else {
            window.location.href = res.whatsappShareUrl;
            void apiRequest(`/api/groups/${groupId}/invitations/${res.invitationId}/events`, {
              method: 'POST', keepalive: true, timeoutMs: 0,
              body: JSON.stringify({ eventType: 'whatsapp_share_initiated', handoffInitiated: true, eventKey: crypto.randomUUID() }),
            }).catch(() => undefined);
          }
        } else {
          onToast('Fresh QR invite code generated.', 'success');
        }
      }
      loadWorkspace();
    } catch (err) {
      whatsappWindow?.close();
      onToast(err instanceof Error ? err.message : 'Failed to create invite', 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'members' && !loading && group?.id === groupId && !inviteUrl && !inviteBusy && autoLinkAttemptedForGroup !== groupId) {
      setAutoLinkAttemptedForGroup(groupId);
      handleGenerateShareInvite('qr', true);
    }
  }, [tab, group?.id, groupId, loading, inviteUrl, inviteBusy, autoLinkAttemptedForGroup]);

  const handleResendInvite = async (inviteId: number) => {
    try {
      const invitation = invitations.find((item) => item.id === inviteId);
      if (invitation?.invitee_email || invitation?.invitee_phone) {
        onToast('This older targeted invitation cannot be resent. Create a new QR or WhatsApp invitation; its history is preserved.', 'error');
        return;
      }
      const res = await apiRequest<{ inviteUrl: string; whatsappShareUrl: string }>(
        `/api/groups/${groupId}/invitations/${inviteId}/resend`, { method: 'POST' }
      );
      onToast('Starting the WhatsApp share handoff.', 'success');
      window.location.href = res.whatsappShareUrl;
      void apiRequest(`/api/groups/${groupId}/invitations/${inviteId}/events`, {
        method: 'POST', keepalive: true, timeoutMs: 0,
        body: JSON.stringify({ eventType: 'whatsapp_share_initiated', handoffInitiated: true, eventKey: crypto.randomUUID() }),
      }).catch(() => undefined);
      loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Resend failed', 'error');
    }
  };
  const handleRemoveMember = async (memberId: number, name: string) => {
    try {
      await apiRequest(`/api/groups/${groupId}/members/${memberId}`, { method: 'DELETE' });
      onToast(`${name} removed from group.`, 'success');
      loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cannot remove member', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/groups/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName, description: editDesc }),
      });
      onToast('Group settings updated.', 'success');
      loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleArchiveToggle = async () => {
    if (!group) return;
    try {
      await apiRequest(`/api/groups/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isArchived: !group.isArchived }),
      });
      onToast(group.isArchived ? 'Group restored.' : 'Group archived.', 'success');
      loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleDeleteGroup = async () => {
    if (!window.confirm(`Permanently delete "${group?.name ?? 'this group'}" and all of its expenses, splits, settlements (including pending or unpaid ones), invitations, and group activity? Other groups and your personal records will remain unchanged.`)) return;
    try {
      await apiRequest(`/api/groups/${groupId}`, { method: 'DELETE' });
      onToast('Group deleted.', 'success');
      onBack();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cannot delete group', 'error');
    }
  };

  if (loading || !group) {
    return <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />;
  }

  const myBalance = members.find((m) => m.userId === currentUser.id)?.netPaise ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="mt-1 p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
            aria-label="Back to groups"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-slate-900">{group.name}</h1>
              {group.isArchived && <span className="text-xs text-amber-700 font-medium">Archived</span>}
            </div>
            <p className="text-sm text-slate-600 mt-0.5">
              {group.category} · {members.length} members · {group.description || 'Shared expense workspace'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start">
          <button
            type="button"
            onClick={() => setTab('members')}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-semibold text-[#065F46] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Members</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/add-expense', { groupId })}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Expense to Group</span>
          </button>
        </div>
      </div>

      {/* Workspace Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
        {[
          { id: 'overview', label: 'Overview' },
          { id: 'expenses', label: `Expenses (${expenses.length})` },
          { id: 'members', label: `Members & Invites (${members.length})` },
          { id: 'balances', label: 'Balances & Settle' },
          { id: 'activity', label: 'Activity' },
          ...(group.myRole === 'admin' ? [{ id: 'settings', label: 'Settings' }] : []),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
              tab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Overview Tab */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Total Group Expenditure</p>
              <p className="font-mono-num text-2xl font-bold text-slate-900 mt-1">
                {formatINR(group.totalExpenditurePaise)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Confirmed Settlements</p>
              <p className="font-mono-num text-2xl font-bold text-slate-900 mt-1">
                {formatINR(group.confirmedSettledPaise)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Your Net Group Balance</p>
              <p
                className={`font-mono-num text-2xl font-bold mt-1 ${
                  myBalance > 0 ? 'text-[#065F46]' : myBalance < 0 ? 'text-[#B91C1C]' : 'text-slate-900'
                }`}
              >
                {myBalance > 0 ? `+${formatINR(myBalance)}` : formatINR(myBalance)}
              </p>
            </div>
          </div>

          {members.length <= 1 && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Ready to invite your friends?</p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Invite members with a QR code or by sharing through WhatsApp.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('members')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer self-start sm:self-auto"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Members</span>
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-base font-bold text-slate-900 mb-4">
              Member Contributions &amp; Net Position
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="pb-2.5 font-medium">Member</th>
                    <th className="pb-2.5 font-medium text-right">Paid Upfront</th>
                    <th className="pb-2.5 font-medium text-right">Fair Share</th>
                    <th className="pb-2.5 font-medium text-right">Settled Net</th>
                    <th className="pb-2.5 font-medium text-right">Current Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {members.map((m) => (
                    <tr key={m.isGuest ? `guest-${m.guestMemberId}` : `user-${m.userId}`} className="h-11">
                      <td className="py-2">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar name={m.fullName} avatarUrl={m.avatarUrl} size="sm" />
                          <span className="font-medium text-slate-900">
                            {m.fullName} {m.userId === currentUser.id ? '(You)' : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 text-right font-mono-num text-slate-700">{formatINR(m.paidPaise)}</td>
                      <td className="py-2 text-right font-mono-num text-slate-700">{formatINR(m.owedPaise)}</td>
                      <td className="py-2 text-right font-mono-num text-slate-500">
                        {formatINR(m.settlementsPaidPaise - m.settlementsReceivedPaise)}
                      </td>
                      <td
                        className={`py-2 text-right font-mono-num font-semibold ${
                          m.netPaise > 0 ? 'text-[#065F46]' : m.netPaise < 0 ? 'text-[#B91C1C]' : 'text-slate-500'
                        }`}
                      >
                        {m.netPaise > 0 ? `+${formatINR(m.netPaise)}` : formatINR(m.netPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Expenses Tab */}
      {tab === 'expenses' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          {expenses.length === 0 ? (
            <div className="text-center py-10 space-y-3">
              <Receipt className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm text-slate-600">No expenses logged in this group yet.</p>
              <button
                type="button"
                onClick={() => onNavigate('/add-expense', { groupId })}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#065F46] rounded-lg cursor-pointer"
              >
                Log First Expense
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {expenses.map((exp) => (
                <div
                  key={exp.id}
                  onClick={() => onNavigate('/expenses', { expenseId: exp.id, groupId })}
                  className="py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 -mx-2 px-2 rounded-lg cursor-pointer"
                >
                  <div>
                    <p className="font-semibold text-sm text-slate-900">{exp.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {exp.category} · {exp.split_method} split · Paid by {exp.payer_name} · {exp.expense_date}
                    </p>
                  </div>
                  <span className="font-mono-num text-sm font-bold text-slate-900">
                    {formatINR(exp.total_paise)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Members & Invites Tab */}
      {tab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900">Group Members ({members.length})</h2>
              {onOpenQrScanner && (
                <button
                  type="button"
                  onClick={onOpenQrScanner}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#065F46] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Scan Another Invite QR</span>
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {members.map((m) => (
                <div key={m.isGuest ? `guest-${m.guestMemberId}` : `user-${m.userId}`} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar name={m.fullName} avatarUrl={m.avatarUrl} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {m.fullName} {m.userId === currentUser.id ? '(You)' : ''}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {m.isGuest || m.role === 'guest' ? 'Guest · Read only' : `${m.email} · ${m.role === 'admin' ? 'Admin' : 'Member'}`}
                      </p>
                      {m.joinedAt && <p className="text-[11px] text-slate-400">Joined {new Date(m.joinedAt.includes('T') ? m.joinedAt : `${m.joinedAt.replace(' ', 'T')}Z`).toLocaleString()}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {group.myRole === 'admin' && m.userId !== null && m.userId !== currentUser.id && m.role !== 'guest' && !m.isGuest && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/groups/${groupId}/members/${m.userId}/role`, {
                              method: 'PATCH',
                              body: JSON.stringify({ role: m.role === 'admin' ? 'member' : 'admin' }),
                            });
                            loadWorkspace();
                          }}
                          className="text-xs px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
                        >
                          <Shield className="w-3 h-3 inline mr-1" />
                          {m.role === 'admin' ? 'Make Member' : 'Make Admin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => m.userId !== null && handleRemoveMember(m.userId, m.fullName)}
                          className="text-xs px-2 py-1 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          title="Remove member (requires ₹0 balance)"
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">Add Members</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Pick any method below. Recipients review and accept the invite before joining the group.
              </p>
            </div>

            {/* The available invite methods are WhatsApp and QR. */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-semibold">
              {[
                { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
                { id: 'qr', label: 'QR Code', icon: QrCode },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = inviteChannel === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInviteChannel(opt.id as typeof inviteChannel)}
                    className={`py-2 px-2 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {inviteChannel === 'whatsapp' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-900">Share with your WhatsApp contacts</p>
                <p className="text-xs leading-relaxed text-slate-600">We’ll prepare a secure group invitation link and a message with the group name. WhatsApp lets you choose the recipients. SettleUp does not receive delivery or read confirmations.</p>
                <button type="button" disabled={inviteBusy} onClick={() => handleGenerateShareInvite('whatsapp')} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><MessageCircle className="h-4 w-4"/>{inviteBusy ? 'Preparing invitation…' : 'Continue to WhatsApp'}</button>
              </div>
            )}

            {/* QR invitation */}
            {inviteChannel === 'qr' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Scannable Group Invite QR</span>
                  <button
                    type="button"
                    disabled={inviteBusy}
                    onClick={() => handleGenerateShareInvite('qr', false)}
                    className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer"
                  >
                    Generate Fresh QR
                  </button>
                </div>

                {inviteQr ? (
                  <div className="p-4 border border-slate-200 rounded-xl bg-[#F8FAFC] flex flex-col items-center gap-3">
                    <img
                      src={inviteQr}
                      alt="Group invitation QR code"
                      className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-2"
                    />
                    <p className="text-[11px] text-slate-500 text-center max-w-xs">
                      Scanning with your phone camera, WhatsApp QR scanner, or SettleUp&apos;s built-in scanner opens this group invitation directly.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                      <a
                        href={inviteQr}
                        download={`${group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-invite-qr.png`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" /> Save QR PNG
                      </a>
                      {onOpenQrScanner && (
                        <button
                          type="button"
                          onClick={onOpenQrScanner}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#065F46] bg-emerald-50 border border-emerald-200 rounded-lg cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" /> Open Scanner
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={inviteBusy}
                    onClick={() => handleGenerateShareInvite('qr', false)}
                    className="w-full py-6 border border-dashed border-slate-300 rounded-xl text-sm font-medium text-slate-700 hover:bg-slate-50 flex flex-col items-center gap-2 cursor-pointer"
                  >
                    <QrCode className="w-6 h-6 text-[#065F46]" />
                    <span>Create Group Invite QR Code</span>
                  </button>
                )}
              </div>
            )}

            {/* Invitation History with Status Badges and Revoke */}
            {invitations.length > 0 && (
              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">Invitations ({invitations.length})</p>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {invitations.slice(0, 15).map((inv) => {
                    const statusBadge =
                      inv.status === 'accepted'
                        ? 'bg-emerald-50 text-[#065F46] border-emerald-200'
                        : inv.status === 'pending'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200';
                    return (
                      <div
                        key={inv.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs py-2.5 px-3 rounded-lg bg-slate-50 border border-slate-200/70"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-slate-800 truncate">
                              <Link2 className="w-3 h-3 inline mr-1 text-slate-400" />
                              {inv.invitee_email || inv.invitee_phone || (inv.channel === 'link' ? 'Legacy link invitation' : `${inv.channel.toUpperCase()} invitation`)}
                            </p>
                            <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border capitalize shrink-0 ${statusBadge}`}>
                              {inv.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Method: <span className="capitalize">{inv.channel}</span> · Uses {inv.use_count}/{inv.max_uses}
                            {(inv.channel === 'email' || inv.channel === 'phone') && ` · Legacy delivery: ${inv.delivery_status}`}
                            {inv.channel === 'whatsapp' && ' · Share link prepared'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          {inv.status === 'pending' && !inv.invitee_email && !inv.invitee_phone && (
                            <button
                              type="button"
                              onClick={() => handleResendInvite(inv.id)}
                              className="text-[#065F46] hover:underline cursor-pointer"
                            >
                              Share via WhatsApp
                            </button>
                          )}
                          {inv.status === 'pending' && group.myRole === 'admin' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/groups/${groupId}/invitations/${inv.id}/revoke`, {
                                  method: 'POST',
                                });
                                onToast('Invitation revoked.', 'success');
                                loadWorkspace();
                              }}
                              className="text-red-700 hover:underline cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {invitationEvents.length > 0 && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <p className="text-xs font-semibold text-slate-700">Invitation activity</p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {invitationEvents.slice(0, 20).map((event) => (
                    <p key={event.id} className="text-[11px] text-slate-600">
                      <span className="font-medium text-slate-800">{event.actor_name || 'A participant'}</span>{' '}
                      {event.event_type === 'link_generated' ? 'generated an invitation link' :
                       event.event_type === 'whatsapp_share_initiated' ? 'started a WhatsApp share handoff' :
                       event.event_type === 'accepted' ? 'accepted an invitation' : 'joined the group'}
                      {' · '}{new Date(`${event.created_at.replace(' ', 'T')}Z`).toLocaleString()}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Balances & Settle Tab */}
      {tab === 'balances' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              Simplified Settlement Plan (Min Transfers)
            </h2>
            {transfers.length === 0 ? (
              <p className="text-sm text-slate-500 py-6">Everyone in this group is squared up.</p>
            ) : (
              <div className="space-y-3">
                {transfers.map((t, i) => (
                  <div key={i} className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {t.fromName} <ArrowRight className="w-3.5 h-3.5 inline text-slate-400" /> {t.toName}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">Optimal debt-graph transfer</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num font-bold text-slate-900">{formatINR(t.amountPaise)}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPayQr({
                            groupId,
                            groupName: group.name,
                            payerUserId: t.fromUserId,
                            payerName: t.fromName,
                            receiverUserId: t.toUserId,
                            receiverName: t.toName,
                            amountPaise: t.amountPaise,
                            payer: t.payer,
                            receiver: t.receiver,
                            canonical: group.financeMode === 'canonical',
                          })
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-md cursor-pointer"
                      >
                        Settle / UPI QR
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">Group Settlement Ledger</h2>
            {settlements.length === 0 ? (
              <p className="text-sm text-slate-500 py-6">No settlements recorded in this group yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {settlements.map((s) => (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {s.payer_name} paid {s.receiver_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {s.payment_method} {s.reference_code ? `· Ref ${s.reference_code}` : ''} ·{' '}
                        <span className={s.status === 'confirmed' ? 'text-[#065F46] font-medium' : 'text-amber-700 font-medium'}>
                          {s.status === 'confirmed' ? 'Confirmed' : s.status === 'recorded' ? 'Payment reported — awaiting confirmation' : 'Awaiting Confirmation'}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-sm font-semibold text-slate-900">
                        {formatINR(s.amount_paise)}
                      </span>
                      {group.financeMode === 'canonical' && s.status === 'pending' && s.payer_user_id === currentUser.id && (
                        <button type="button" onClick={async()=>{
                          const paymentReference=window.prompt('Enter the UTR or transaction reference for the payment you made:')?.trim();
                          if(!paymentReference)return;
                          const scope=`canonical-settlement-report:${s.canonicalId??s.id}`;
                          try{await apiRequest(`/api/group-finance/settlements/${s.canonicalId??s.id}/report`,{method:'POST',body:JSON.stringify({paymentReference,idempotencyKey:persistentIdempotencyKey(scope)})});
                            clearPersistentIdempotencyKey(scope);onToast('Payment reported. The balance changes only after receipt is confirmed.','success');loadWorkspace();}
                          catch(error){onToast(error instanceof Error?error.message:'Unable to report payment.','error');}
                        }} className="px-2.5 py-1 text-xs font-semibold bg-slate-700 text-white rounded cursor-pointer">Report payment</button>
                      )}
                      {s.status !== 'confirmed' && (s.receiver_user_id === currentUser.id || (group.myRole === 'admin' && s.payer_guest_member_id != null && s.receiver_guest_member_id != null)) && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (group.financeMode === 'canonical') {
                              const evidenceReference = s.payer_guest_member_id != null && s.receiver_guest_member_id != null
                                ? window.prompt('Enter the supporting evidence reference reviewed for this guest-to-guest payment:')?.trim()
                                : undefined;
                              if (s.payer_guest_member_id != null && s.receiver_guest_member_id != null && !evidenceReference) return;
                              const scope=`canonical-settlement-confirm:${s.canonicalId??s.id}`;
                              await apiRequest(`/api/group-finance/settlements/${s.canonicalId??s.id}/confirm`, { method: 'POST', body: JSON.stringify({
                                idempotencyKey: persistentIdempotencyKey(scope), ...(evidenceReference ? { evidenceReference } : {}),
                              }) });
                              clearPersistentIdempotencyKey(scope);
                            } else {
                              await apiRequest(`/api/balances/settlements/${s.id}/confirm`, { method: 'POST' });
                            }
                            onToast('Settlement confirmed.', 'success');
                            loadWorkspace();
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-[#065F46] text-white rounded cursor-pointer inline-flex items-center gap-1"
                        >
                          <Check className="w-3 h-3" /> Confirm
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Activity Tab */}
      {tab === 'activity' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          {activities.map((a) => (
            <div key={a.id} className="py-2.5 border-b border-slate-100 last:border-0">
              <p className="text-sm text-slate-800">{a.summary}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {new Date(a.created_at + 'Z').toLocaleString('en-IN')}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Settings Tab */}
      {tab === 'settings' && group.myRole === 'admin' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-6">
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Settings className="w-4 h-4" /> Group Settings
            </h2>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Group Name</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
              <textarea
                rows={2}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer"
            >
              Save Changes
            </button>
          </form>

          <div className="pt-5 border-t border-slate-200 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleArchiveToggle}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {group.isArchived ? 'Restore Group' : 'Archive Group'}
            </button>
            <button
              type="button"
              onClick={handleDeleteGroup}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg cursor-pointer"
            >
              <Trash2 className="w-4 h-4" /> Delete Group
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
