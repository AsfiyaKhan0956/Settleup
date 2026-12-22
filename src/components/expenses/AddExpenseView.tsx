import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Loader2, Plus, Receipt, Sparkles, Trash2, Upload } from 'lucide-react';
import { apiRequest, ApiError } from '../../services/api.ts';
import { formatINR, rupeesToPaise } from '../../utils/currency.ts';
import { todayLocalYmd } from '../../utils/date.ts';
import type { AuthUser, GroupSummary, SplitMethod } from '../../types/index.ts';
import { calculateGroupFinanceExpense } from '../../../shared/groupFinance.ts';
import { participantKey, type FinanceParticipantRef } from '../../../shared/paise.ts';

interface AddExpenseViewProps {
  currentUser: AuthUser;
  initialGroupId?: number | null;
  editExpenseId?: number | null;
  onSaved: (groupId: number) => void;
  onCancel: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

interface ItemRow {
  id: string;
  name: string;
  unitPriceStr: string;
  quantity: number | '';
  consumerKeys: string[];
}

interface ExpenseParticipant {
  key: string;
  ref: FinanceParticipantRef;
  userId: number | null;
  guestMemberId: number | null;
  fullName: string;
  email: string;
  upiId: string | null;
  avatarUrl: string | null;
  role?: string;
  isGuest: boolean;
}

const EXPENSE_CATEGORIES = [
  'Food',
  'Travel',
  'Groceries',
  'Accommodation',
  'Utilities',
  'Shopping',
  'Entertainment',
  'Transportation',
  'Other',
];

export const AddExpenseView: React.FC<AddExpenseViewProps> = ({
  currentUser,
  initialGroupId,
  editExpenseId,
  onSaved,
  onCancel,
  onToast,
}) => {
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<number | ''>(initialGroupId ?? '');
  const [members, setMembers] = useState<ExpenseParticipant[]>([]);
  const [canonicalGroup, setCanonicalGroup] = useState(false);
  const [participantsLoaded, setParticipantsLoaded] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [category, setCategory] = useState('Food');
  const [expenseDate, setExpenseDate] = useState(todayLocalYmd());
  const [paidByKey, setPaidByKey] = useState<string>(`member:${currentUser.id}`);
  const [splitMethod, setSplitMethod] = useState<SplitMethod>('itemized');
  const [totalAmountStr, setTotalAmountStr] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState<string | null>(null);

  // Per-participant split inputs
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [exactMap, setExactMap] = useState<Record<string, string>>({});
  const [pctMap, setPctMap] = useState<Record<string, string>>({});
  const [sharesMap, setSharesMap] = useState<Record<string, string>>({});

  // Itemized split state
  const [items, setItems] = useState<ItemRow[]>([
    { id: '1', name: '', unitPriceStr: '', quantity: 1, consumerKeys: [] },
  ]);
  const [taxStr, setTaxStr] = useState('0');
  const [tipStr, setTipStr] = useState('0');
  const [discountStr, setDiscountStr] = useState('0');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expenseIdempotencyKey] = useState(() => crypto.randomUUID());
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState('');
  const [expectedVersion, setExpectedVersion] = useState<number | null>(null);
  const [impactPreview, setImpactPreview] = useState<{ payloadHash: string; preview: any } | null>(null);

  const refForKey = (key: string): FinanceParticipantRef => {
    const member = members.find((candidate) => candidate.key === key);
    if (!member) throw new Error('A selected participant is no longer available in this group.');
    return member.ref;
  };
  const keyForRef = (ref: FinanceParticipantRef) => participantKey(ref);

  useEffect(() => {
    apiRequest<{ groups: GroupSummary[] }>('/api/groups').then((res) => {
      setGroups(res.groups);
      if (initialGroupId) setSelectedGroupId(initialGroupId);
    });
  }, []);

  useEffect(() => {
    if (!selectedGroupId) return;
    let active = true;
    setParticipantsLoaded(false);
    const load = async () => {
      let nextMembers: ExpenseParticipant[] = [], isCanonical = false;
      try {
        const finance = await apiRequest<any>(`/api/group-finance/groups/${selectedGroupId}/summary`);
        isCanonical = true;
        nextMembers = finance.members.map((member: any) => {
          const ref: FinanceParticipantRef = member.kind === 'guest' ? { kind: 'guest', guestMemberId: member.guestMemberId } : { kind: 'member', userId: member.userId };
          return { key: participantKey(ref), ref, userId: member.userId, guestMemberId: member.guestMemberId, fullName: member.fullName,
            email: member.email ?? '', upiId: member.upiId ?? null, avatarUrl: member.avatarUrl ?? null, role: member.role, isGuest: member.kind === 'guest' };
        });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'CANONICAL_FINANCE_NOT_READY') throw error;
        const legacy = await apiRequest<{ members: Array<any> }>(`/api/groups/${selectedGroupId}`);
        nextMembers = legacy.members.filter((member) => member.userId != null).map((member) => {
          const ref: FinanceParticipantRef = { kind: 'member', userId: member.userId };
          return { key: participantKey(ref), ref, userId: member.userId, guestMemberId: null, fullName: member.fullName, email: member.email ?? '',
            upiId: member.upiId ?? null, avatarUrl: member.avatarUrl ?? null, role: member.role, isGuest: false };
        });
      }
      if (!active) return;
      const allKeys = nextMembers.map((member) => member.key);
      setCanonicalGroup(isCanonical);setMembers(nextMembers);setParticipantsLoaded(true);setSelectedParticipants(allKeys);
      const initialPayer = allKeys.includes(paidByKey) ? paidByKey : allKeys[0] ?? '';
      setPaidByKey(initialPayer);
      const eqPct = allKeys.length ? (100 / allKeys.length).toFixed(2) : '0';
      const nextPct: Record<string,string>={},nextShares:Record<string,string>={},nextExact:Record<string,string>={};
      allKeys.forEach((key)=>{nextPct[key]=eqPct;nextShares[key]='1';nextExact[key]='0';});
      setPctMap(nextPct);setSharesMap(nextShares);setExactMap(nextExact);
      setItems((prev)=>prev.map((item)=>({ ...item, consumerKeys:item.consumerKeys.length?item.consumerKeys:allKeys })));
    };
    void load().catch((error)=>{if(active)setError(error instanceof Error?error.message:'Unable to load group participants.');}).finally(()=>{if(active)setParticipantsLoaded(true);});
    return ()=>{active=false;};
  }, [selectedGroupId]);

  useEffect(() => {
    if (!editExpenseId || !selectedGroupId || !participantsLoaded) return;
    let active = true;
    const load = async () => {
      if (canonicalGroup) {
        const { expense: e } = await apiRequest<{ expense: any }>(`/api/group-finance/expenses/${editExpenseId}`);
        if (!active) return;
        setExpectedVersion(Number(e.version));setExpectedUpdatedAt('');setTitle(e.title);setDescription(e.description??'');setNotes(e.notes??'');setCategory(e.category??'Other');
        setSplitMethod(e.split_method);setTotalAmountStr((e.total_paise/100).toFixed(2));setExpenseDate(e.expense_date);setReceiptDataUrl(e.receipt_data_url??null);
        setTaxStr((Number(e.tax_paise??0)/100).toString());setTipStr((Number(e.tip_paise??0)/100).toString());setDiscountStr((Number(e.discount_paise??0)/100).toString());
        setPaidByKey(keyForRef(e.paidBy as FinanceParticipantRef));
        const shares=e.shares??[];setSelectedParticipants(shares.map((share:any)=>keyForRef(share.user_id!=null?{kind:'member',userId:share.user_id}:{kind:'guest',guestMemberId:share.guest_member_id})));
        const nextExact:Record<string,string>={},nextPct:Record<string,string>={},nextShares:Record<string,string>={};
        shares.forEach((share:any)=>{const ref:FinanceParticipantRef=share.user_id!=null?{kind:'member',userId:share.user_id}:{kind:'guest',guestMemberId:share.guest_member_id};const key=keyForRef(ref);
          nextExact[key]=(Number(share.owed_paise)/100).toFixed(2);const meta=String(share.share_meta??'');const bps=meta.match(/^bps:(\d+)$/)?.[1];if(bps)nextPct[key]=(Number(bps)/100).toString();const weight=meta.match(/^shares:(\d+)$/)?.[1];if(weight)nextShares[key]=weight;});
        setExactMap(nextExact);setPctMap(nextPct);setSharesMap(nextShares);
        setItems((e.items??[]).map((item:any,index:number)=>({id:item.client_key||String(index+1),name:item.name,unitPriceStr:(Number(item.unit_price_paise)/100).toFixed(2),quantity:Number(item.quantity),
          consumerKeys:(item.consumers??[]).map((consumer:any)=>keyForRef(consumer.user_id!=null?{kind:'member',userId:consumer.user_id}:{kind:'guest',guestMemberId:consumer.guest_member_id}))})));
        return;
      }
      const res=await apiRequest<any>(`/api/expenses/${editExpenseId}`),e=res.expense;
      if(!active)return;
      setExpectedVersion(Number(e.version??1));setExpectedUpdatedAt(e.updated_at);setTitle(e.title);setDescription(e.description||'');setNotes(e.notes||'');setCategory(e.category);setSplitMethod(e.split_method);
      setTotalAmountStr((e.total_paise/100).toFixed(2));setExpenseDate(e.expense_date);setReceiptDataUrl(e.receipt_data_url);setTaxStr((e.tax_paise/100).toString());setTipStr((e.tip_paise/100).toString());setDiscountStr((e.discount_paise/100).toString());
      const payerKey=`member:${e.paid_by_user_id}`;setPaidByKey(payerKey);setSelectedParticipants(res.splits.map((share:any)=>`member:${share.user_id}`));
      const nextExact:Record<string,string>={};res.splits.forEach((share:any)=>{nextExact[`member:${share.user_id}`]=(share.owed_paise/100).toFixed(2);});setExactMap(nextExact);
      if(res.items.length)setItems(res.items.map((item:any,index:number)=>({id:String(index+1),name:item.name,unitPriceStr:(item.unit_price_paise/100).toString(),quantity:item.quantity,
        consumerKeys:item.consumers.map((consumer:any)=>`member:${consumer.user_id}`)})));
    };
    void load().catch((error)=>{if(active)setError(error instanceof Error?error.message:'Unable to load expense.');});
    return ()=>{active=false;};
  }, [editExpenseId, selectedGroupId, participantsLoaded, canonicalGroup]);

  const loadTeaCoffeeSamosaExample = () => {
    const ids = members.map((m) => m.key);
    const firstFour = ids.slice(0, Math.max(1, ids.length - 1));
    const fifthOnly = ids.length > 1 ? [ids[ids.length - 1]] : ids;

    setTitle('Cafe Tea, Coffee & Samosas');
    setDescription('4 friends had tea, 1 ordered coffee, and everyone shared samosas.');
    setCategory('Food');
    setSplitMethod('itemized');
    setTaxStr('0');
    setTipStr('0');
    setDiscountStr('0');
    setItems([
      {
        id: 'tea',
        name: 'Masala Chai',
        unitPriceStr: '25',
        quantity: 4,
        consumerKeys: firstFour,
      },
      {
        id: 'coffee',
        name: 'Iced Espresso Coffee',
        unitPriceStr: '120',
        quantity: 1,
        consumerKeys: fifthOnly,
      },
      {
        id: 'samosa',
        name: 'Crispy Samosas',
        unitPriceStr: '30',
        quantity: 5,
        consumerKeys: ids,
      },
    ]);
  };

  // Keep percentage inputs synchronized with the current item-wise allocation.
  // This runs only while Item-wise is active, so manually edited percentages are
  // preserved after switching to Percentage mode.
  useEffect(() => {
    if (splitMethod !== 'itemized' || !members.length) return;
    try {
      const activeKeys = Array.from(new Set(items.flatMap((item) => item.consumerKeys)));
      if (!activeKeys.length) return;
      const itemized = calculateGroupFinanceExpense({
        splitMethod: 'itemized',
        taxPaise: rupeesToPaise(taxStr || '0'),
        tipPaise: rupeesToPaise(tipStr || '0'),
        discountPaise: rupeesToPaise(discountStr || '0'),
        participants: activeKeys.map((key) => ({ participant: refForKey(key) })),
        items: items.map((item) => ({
          key: item.id,
          name: item.name,
          unitPricePaise: rupeesToPaise(item.unitPriceStr || '0'),
          quantity: Math.max(1, Math.round(Number(item.quantity || 1))),
          payer: refForKey(paidByKey),
          consumers: item.consumerKeys.map(refForKey),
        })),
      });
      if (itemized.totalPaise <= 0) return;
      const sharesByKey = new Map(itemized.shares.map((share) => [share.key, share.owedPaise]));
      const nextPct: Record<string, string> = {};
      activeKeys.forEach((key) => {
        const sharePaise = sharesByKey.get(key) ?? 0;
        nextPct[key] = ((sharePaise / itemized.totalPaise) * 100).toFixed(2);
      });
      setPctMap((previous) => {
        const unchanged = activeKeys.every((key) => previous[key] === nextPct[key]);
        return unchanged ? previous : { ...previous, ...nextPct };
      });
    } catch {
      // Incomplete item rows are normal while a user is entering an expense.
      // Keep the last valid percentages until the item-wise allocation is valid.
    }
  }, [splitMethod, members, items, taxStr, tipStr, discountStr, paidByKey]);

  const preview = useMemo(() => {
    try {
      const activeKeys=splitMethod==='itemized'?Array.from(new Set(items.flatMap((item)=>item.consumerKeys))):selectedParticipants;
      const calculation=calculateGroupFinanceExpense({splitMethod,totalPaise:rupeesToPaise(totalAmountStr),
        taxPaise:rupeesToPaise(taxStr||'0'),tipPaise:rupeesToPaise(tipStr||'0'),discountPaise:rupeesToPaise(discountStr||'0'),
        participants:activeKeys.map((key)=>({participant:refForKey(key),exactPaise:rupeesToPaise(exactMap[key]||'0'),basisPoints:Math.round((Number(pctMap[key]||'0')||0)*100),shares:Number(sharesMap[key]||'1')||0})),
        items:splitMethod==='itemized'?items.map((item)=>({key:item.id,name:item.name,unitPricePaise:rupeesToPaise(item.unitPriceStr||'0'),quantity:Math.max(1,Math.round(Number(item.quantity||1)),),
          payer:refForKey(paidByKey),consumers:item.consumerKeys.map(refForKey)})):[]});
      return {valid:calculation.totalPaise>0,error:calculation.totalPaise>0?'':'Expense total must be greater than zero.',totalPaise:calculation.totalPaise,
        perParticipantPaise:new Map(calculation.shares.map((share)=>[participantKey(share.participant),share.owedPaise]))};
    }catch(error){return {valid:false,error:error instanceof Error?error.message:'Invalid expense split.',totalPaise:0,perParticipantPaise:new Map<string,number>()};}
  }, [splitMethod,totalAmountStr,selectedParticipants,exactMap,pctMap,sharesMap,items,taxStr,tipStr,discountStr,members,paidByKey]);
  const displayPayerKey=paidByKey;
  const formPreviewKey=JSON.stringify({selectedGroupId,title,description,notes,category,expenseDate,paidByKey,splitMethod,totalAmountStr,receiptDataUrl,
    selectedParticipants,exactMap,pctMap,sharesMap,items,taxStr,tipStr,discountStr});

  const handleReceiptUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_400_000) {
      setError('Receipt file must be under 1.4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setReceiptDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!selectedGroupId) {
      setError('Please select a group first.');
      return;
    }
    if (!preview.valid) {
      setError(preview.error || 'Please fix the split breakdown before saving.');
      return;
    }

    const activeKeys = splitMethod==='itemized'?Array.from(new Set(items.flatMap((item)=>item.consumerKeys))):selectedParticipants;
    const expensePayerKey=paidByKey;
    const expenseCategory=category;
    const common={idempotencyKey:expenseIdempotencyKey,groupId:Number(selectedGroupId),title:title.trim(),description:description.trim(),notes:notes.trim(),category:expenseCategory,splitMethod,
      totalPaise:preview.totalPaise,taxPaise:splitMethod==='itemized'?rupeesToPaise(taxStr||'0'):0,tipPaise:splitMethod==='itemized'?rupeesToPaise(tipStr||'0'):0,
      discountPaise:splitMethod==='itemized'?rupeesToPaise(discountStr||'0'):0,expenseDate,receiptDataUrl};
    const canonicalPayload={...common,payer:refForKey(expensePayerKey),participants:activeKeys.map((key)=>({participant:refForKey(key),exactPaise:rupeesToPaise(exactMap[key]||'0'),
      basisPoints:Math.round((Number(pctMap[key]||'0')||0)*100),shares:Number(sharesMap[key]||'1')||0})),
      items:splitMethod==='itemized'?items.map((item)=>({key:item.id,name:item.name.trim(),unitPricePaise:rupeesToPaise(item.unitPriceStr||'0'),quantity:Math.max(1,Math.round(Number(item.quantity||1))),
        payer:refForKey(paidByKey),consumers:item.consumerKeys.map(refForKey),category})):[]};
    const legacyPayload={...common,...(editExpenseId?{expectedUpdatedAt,expectedVersion:expectedVersion??1}:{}),paidByUserId:members.find((member)=>member.key===expensePayerKey)?.userId,
      participants:activeKeys.map((key)=>({userId:members.find((member)=>member.key===key)?.userId,exactPaise:rupeesToPaise(exactMap[key]||'0'),
        percentage:Number(pctMap[key]||'0')||0,shares:Number(sharesMap[key]||'1')||0})),
      items:splitMethod==='itemized'?items.map((item)=>({key:item.id,name:item.name.trim(),unitPricePaise:rupeesToPaise(item.unitPriceStr||'0'),quantity:Math.max(1,Math.round(Number(item.quantity||1))),
        consumerUserIds:item.consumerKeys.map((key)=>members.find((member)=>member.key===key)?.userId),paidByUserId:members.find((member)=>member.key===paidByKey)?.userId,category})):undefined};

    setLoading(true);
    try {
      if (canonicalGroup) {
        if (editExpenseId) {
          if (expectedVersion == null) throw new Error('Refresh the expense before editing it.');
          if(impactPreview?.payloadHash!==formPreviewKey){
            const result=await apiRequest<any>(`/api/group-finance/expenses/${editExpenseId}/impact-preview`,{method:'POST',body:JSON.stringify({...canonicalPayload,mode:'replace',expectedVersion})});
            setImpactPreview({payloadHash:formPreviewKey,preview:result.preview});return;
          }
          await apiRequest(`/api/group-finance/expenses/${editExpenseId}`,{method:'PUT',body:JSON.stringify({...canonicalPayload,expectedVersion})});
          onToast('Expense revision saved. Previous expense history and settlements are preserved.','success');
        } else {
          await apiRequest('/api/group-finance/expenses',{method:'POST',body:JSON.stringify(canonicalPayload)});
          onToast('Expense logged and participant shares saved atomically.','success');
        }
      } else if (editExpenseId) {
        await apiRequest(`/api/expenses/${editExpenseId}`, { method: 'PUT', body: JSON.stringify(legacyPayload) });
        onToast('Expense updated and balances recalculated.', 'success');
      } else {
        await apiRequest('/api/expenses', { method: 'POST', body: JSON.stringify(legacyPayload) });
        onToast('Expense logged and splits saved atomically.', 'success');
      }
      setImpactPreview(null);
      onSaved(Number(selectedGroupId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setLoading(false);
    }
  };

  if (groups.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto space-y-3">
        <Receipt className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="font-display text-lg font-bold text-slate-900">Create a group first</h2>
        <p className="text-sm text-slate-600">Expenses belong to a shared group. Create a group to start splitting bills.</p>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm font-semibold text-white bg-[#065F46] rounded-lg cursor-pointer"
        >
          Go to Groups
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button type="button" onClick={onCancel} className="mb-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100" aria-label="Back">
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {editExpenseId ? 'Edit Expense' : 'Add Shared Expense'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Exact integer-paise split calculator with item-wise bill attribution.
          </p>
        </div>

        <button
          type="button"
          onClick={loadTeaCoffeeSamosaExample}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#065F46] bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg cursor-pointer self-start"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Load Tea, Coffee &amp; Samosas Example</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {/* Core Details */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">1. Expense Details</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Group</label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value ? Number(e.target.value) : '')}
                  disabled={Boolean(editExpenseId)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Choose a group</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Who paid this bill?</label>
                <select value={paidByKey} onChange={(e) => setPaidByKey(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                  {members.map((member) => <option key={member.key} value={member.key}>{member.fullName}{member.userId === currentUser.id ? ' (You)' : ''}{member.isGuest ? ' (Guest)' : ''}</option>)}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Expense Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Udupi Cafe Evening Break"
                  required
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                  {EXPENSE_CATEGORIES.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description / Purpose</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional context for group members"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Splitting Method */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="font-display text-base font-bold text-slate-900">2. Choose Split Method</h2>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'itemized', label: 'Item-wise' },
                    { id: 'equal', label: 'Equal' },
                    { id: 'exact', label: 'Exact ₹' },
                    { id: 'percentage', label: 'Percent %' },
                  ] as Array<{ id: SplitMethod; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setSplitMethod(mode.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      splitMethod === mode.id
                        ? 'bg-[#065F46] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {splitMethod !== 'itemized' ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Total Expense Amount (₹ INR)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={totalAmountStr}
                    onChange={(e) => setTotalAmountStr(e.target.value)}
                    className="w-full sm:w-64 px-3.5 py-2 text-base font-mono-num font-semibold border border-slate-300 rounded-lg"
                    required
                  />
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {members.map((m) => {
                    const checked = selectedParticipants.includes(m.key);
                    return (
                      <div key={m.key} className="px-4 py-3 flex items-center justify-between gap-3">
                        <label className="flex items-center gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedParticipants((prev) =>
                                prev.includes(m.key)
                                  ? prev.filter((key) => key !== m.key)
                                  : [...prev, m.key]
                              )
                            }
                            className="rounded border-slate-300 text-[#065F46]"
                          />
                          <span className="text-sm font-medium text-slate-900">
                            {m.fullName} {m.userId === currentUser.id ? '(You)' : ''}{m.isGuest ? ' (Guest)' : ''}
                          </span>
                        </label>

                        {checked && splitMethod === 'exact' && (
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={exactMap[m.key] ?? '0'}
                            onChange={(e) => setExactMap({ ...exactMap, [m.key]: e.target.value })}
                            aria-label={`Exact amount for ${m.fullName}`}
                            className="w-28 px-2.5 py-1 text-sm font-mono-num text-right border border-slate-300 rounded"
                          />
                        )}
                        {checked && splitMethod === 'percentage' && (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="100"
                              value={pctMap[m.key] ?? '0'}
                              onChange={(e) => setPctMap({ ...pctMap, [m.key]: e.target.value })}
                              aria-label={`Percentage for ${m.fullName}`}
                              className="w-20 px-2.5 py-1 text-sm font-mono-num text-right border border-slate-300 rounded"
                            />
                            <span className="text-xs text-slate-500">%</span>
                          </div>
                        )}
                        {checked && splitMethod === 'shares' && (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={sharesMap[m.key] ?? '1'}
                              onChange={(e) => setSharesMap({ ...sharesMap, [m.key]: e.target.value })}
                              aria-label={`Shares for ${m.fullName}`}
                              className="w-16 px-2.5 py-1 text-sm font-mono-num text-right border border-slate-300 rounded"
                            />
                            <span className="text-xs text-slate-500">shares</span>
                          </div>
                        )}
                        {checked && splitMethod === 'equal' && (
                          <span className="font-mono-num text-sm text-slate-600">
                            {formatINR(preview.perParticipantPaise.get(m.key) ?? 0)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Itemized Bill Interface */
              <div className="space-y-4">
                {items.map((item, idx) => (
                  <div key={item.id} className="border border-slate-200 rounded-xl p-4 bg-[#F8FAFC] space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-5">
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Item #{idx + 1} Name
                        </label>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row) => (row.id === item.id ? { ...row, name: e.target.value } : row))
                            )
                          }
                          placeholder="e.g., Masala Chai"
                          className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Unit Price (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={item.unitPriceStr}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row) =>
                                row.id === item.id ? { ...row, unitPriceStr: e.target.value } : row
                              )
                            )
                          }
                          placeholder="25.00"
                          className="w-full px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Qty</label>
                        <input
                          type="number"
                          min="1"
                          value={item.quantity}
                          onFocus={() => setItems((prev) => prev.map((row) => row.id === item.id && row.quantity === 1 ? { ...row, quantity: '' } : row))}
                          onBlur={() => setItems((prev) => prev.map((row) => row.id === item.id && row.quantity === '' ? { ...row, quantity: 1 } : row))}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row) =>
                                row.id === item.id
                                  ? { ...row, quantity: e.target.value === '' ? '' : Math.max(1, Number(e.target.value) || 1) }
                                  : row
                              )
                            )
                          }
                          className="w-full px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-center justify-end">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((row) => row.id !== item.id))}
                            aria-label="Remove item"
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex justify-end rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <span className="font-mono-num text-sm font-semibold text-slate-800">
                        {formatINR(rupeesToPaise(item.unitPriceStr || '0') * Number(item.quantity || 1))}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-medium text-slate-600">Who consumed this item?</span>
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev.map((row) =>
                                row.id === item.id
                                  ? { ...row, consumerKeys: members.map((m) => m.key) }
                                  : row
                              )
                            )
                          }
                          className="text-xs font-medium text-[#065F46] hover:underline cursor-pointer"
                        >
                          Select all
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {members.map((m) => {
                          const active = item.consumerKeys.includes(m.key);
                          return (
                            <button
                              key={m.key}
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.map((row) => {
                                    if (row.id !== item.id) return row;
                                    const exists = row.consumerKeys.includes(m.key);
                                    return {
                                      ...row,
                                      consumerKeys: exists
                                        ? row.consumerKeys.filter((key) => key !== m.key)
                                        : [...row.consumerKeys, m.key],
                                    };
                                  })
                                )
                              }
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#065F46] text-white border-[#065F46]'
                                  : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'
                              }`}
                            >
                              {active && <Check className="w-3 h-3 inline mr-1" />}
                              {m.fullName.split(' ')[0]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        name: '',
                        unitPriceStr: '',
                        quantity: 1,
                        consumerKeys: members.map((m) => m.key),
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Another Bill Item</span>
                </button>

                {/* Shared Charges: Tax, Tip, Discount */}
                <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-200">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Tax / GST (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={taxStr}
                      onFocus={() => { if (taxStr === '0') setTaxStr(''); }}
                      onBlur={() => { if (!taxStr.trim()) setTaxStr('0'); }}
                      onChange={(e) => setTaxStr(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Tip / Service (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={tipStr}
                      onFocus={() => { if (tipStr === '0') setTipStr(''); }}
                      onBlur={() => { if (!tipStr.trim()) setTipStr('0'); }}
                      onChange={(e) => setTipStr(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Discount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={discountStr}
                      onFocus={() => { if (discountStr === '0') setDiscountStr(''); }}
                      onBlur={() => { if (!discountStr.trim()) setDiscountStr('0'); }}
                      onChange={(e) => setDiscountStr(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Notes & Receipt Upload */}
            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Optional Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Bill number or extra details"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Attachment</label>
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{receiptDataUrl ? 'Receipt attached (click to replace)' : 'Attach receipt photo'}</span>
                  <input type="file" accept="image/*" onChange={handleReceiptUpload} className="sr-only" />
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Live Calculation Preview Panel */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-5 sticky top-20">
          <div className="border-b border-slate-200 pb-4">
            <p className="text-xs font-medium text-slate-500">Live Paise Verification</p>
            <div className="flex items-baseline justify-between mt-1">
              <span className="font-display text-lg font-bold text-slate-900">Bill Total</span>
              <span className="font-mono-num text-2xl font-bold text-[#065F46]">
                {formatINR(preview.totalPaise)}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-700">Individual Fair Shares</p>
            {members.map((m) => {
              const owed = preview.perParticipantPaise.get(m.key) ?? 0;
              return (
                <div key={m.key} className="flex items-center justify-between text-sm py-1">
                  <span className="text-slate-700">
                    {m.fullName} {m.key === displayPayerKey ? '(Payer)' : ''}
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900">{formatINR(owed)}</span>
                </div>
              );
            })}
          </div>

          <div
            className={`p-3 rounded-lg text-xs border ${
              preview.valid
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {preview.valid
              ? `Verified: Sum of splits equals ${formatINR(preview.totalPaise)} with zero floating-point drift.`
              : preview.error}
          </div>

          <div className="flex flex-col gap-2.5 pt-2">
            {editExpenseId && canonicalGroup && impactPreview?.payloadHash===formPreviewKey && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-semibold">Balance impact preview</p>
              <p className="mt-1">Group expenditure: {formatINR(impactPreview.preview.totalExpenditureBeforePaise)} → {formatINR(impactPreview.preview.totalExpenditureAfterPaise)}.</p>
              <div className="mt-2 space-y-1">{impactPreview.preview.participantImpacts.map((impact:any)=><p key={`${impact.participant.kind}-${impact.participant.userId??impact.participant.guestMemberId}`}>
                {impact.name}: {formatINR(impact.netBeforePaise)} → {formatINR(impact.netAfterPaise)}
              </p>)}</div>
              <p className="mt-2">Existing settlements and confirmation records remain unchanged. If any expense or settlement changes, refresh and review again.</p>
            </div>}
            <button
              type="submit"
              disabled={loading || !preview.valid || !participantsLoaded}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editExpenseId ? (canonicalGroup ? (impactPreview?.payloadHash===formPreviewKey ? 'Confirm Balance Impact & Save' : 'Preview Balance Impact') : 'Save Changes') : 'Save Expense'}</span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="w-full py-2 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
