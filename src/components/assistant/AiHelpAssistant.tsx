import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  HelpCircle,
  ListChecks,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api.ts';
import { formatINR } from '../../utils/currency.ts';
import type { AppRoute } from '../../types/index.ts';

interface BreakdownRow {
  label: string;
  amountPaise: number;
  percent: number;
  perDayPaise?: number;
  source?: 'user_estimate' | 'suggested';
  key?: string;
}

interface MathSummary {
  startingPaise: number;
  allocatedPaise: number;
  remainingPaise: number;
  isOverBudget: boolean;
  shortfallPaise?: number;
}

interface PlanState {
  totalAvailablePaise: number;
  periodLabel: string | null;
  days: number | null;
  fixedItems: Array<{ key: string; label: string; amountPaise: number }>;
  flexibleKeys: string[];
  explicitSavePercent: number | null;
  lastBreakdown: BreakdownRow[];
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  understood?: string[];
  mathSummary?: MathSummary;
  breakdown?: BreakdownRow[];
  clarifications?: string[];
  tips?: string[];
  disclaimer?: string;
  suggestedRoute?: AppRoute;
}

interface AssistantApiResponse {
  answer: string;
  understood?: string[];
  mathSummary?: MathSummary;
  breakdown?: BreakdownRow[];
  clarifications?: string[];
  tips?: string[];
  disclaimer?: string;
  suggestedRoute?: AppRoute;
  planState?: PlanState;
  mode?: 'rule_based';
}

const INITIAL_MESSAGE: ChatMessage = {
  role: 'assistant',
  text: 'Hi! Write to me naturally in your own words — a quick question, a messy paragraph with several expenses, or a follow-up correction.\n\nI read only your own SettleUp records, never edit transactions or send payments automatically, and use exact rupee-and-paise math.',
};

const QUICK_PROMPTS = [
  'I have ₹3,000. I need groceries, college travel, emergency money and a dress.',
  'How am I doing this month?',
  'How is my spending pace?',
  'What does net cash flow mean?',
  'I run out of pocket money too fast',
];

function renderFormattedText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

const MoneyAssistantIcon: React.FC = () => (
  <span className="relative inline-flex items-center justify-center shrink-0" aria-hidden="true">
    <Calculator className="w-4 h-4 text-emerald-400" />
    <svg
      viewBox="0 0 12 12"
      className="w-2.5 h-2.5 text-emerald-300 absolute -top-1 -right-1 drop-shadow-[0_0_2px_rgba(16,185,129,0.55)]"
      fill="currentColor"
    >
      <path d="M6 0.5L7.35 4.65L11.5 6L7.35 7.35L6 11.5L4.65 7.35L0.5 6L4.65 4.65L6 0.5Z" />
    </svg>
  </span>
);

export const AiHelpAssistant: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const [planState, setPlanState] = useState<PlanState | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const resetChat = () => {
    setMessages([INITIAL_MESSAGE]);
    setPlanState(null);
    setInput('');
  };

  const askQuestion = async (q: string) => {
    const clean = q.trim();
    if (!clean || loading) return;

    const historyPayload = messages
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: 'user', text: clean }]);
    setInput('');
    setLoading(true);
    try {
      const res = await apiRequest<AssistantApiResponse>('/api/assistant', {
        method: 'POST',
        body: JSON.stringify({
          question: clean,
          history: historyPayload,
          planState,
        }),
      });
      if (res.planState !== undefined) {
        setPlanState(res.planState);
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          understood: res.understood,
          mathSummary: res.mathSummary,
          breakdown: res.breakdown,
          clarifications: res.clarifications,
          tips: res.tips,
          disclaimer: res.disclaimer,
          suggestedRoute: res.suggestedRoute,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: 'I could not compute a reply right now. You can open Help Centre, Personal Tracker, or Analytics from the sidebar.',
          suggestedRoute: '/help',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      askQuestion(input);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-40 no-print">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-full shadow-lg cursor-pointer transition-transform hover:scale-[1.02]"
          aria-label="Open SettleUp Smart Money Assistant"
        >
          <MoneyAssistantIcon />
          <span>Money Assistant</span>
        </button>
      ) : (
        <div
          className="w-[calc(100vw-2rem)] sm:w-[440px] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[640px]"
          role="dialog"
          aria-label="SettleUp Smart Money Assistant"
        >
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MoneyAssistantIcon />
                <span className="font-display text-sm font-bold truncate">Money Assistant</span>
                {planState && (
                  <span className="text-[10px] font-mono-num bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 px-1.5 py-0.5 rounded">
                    Plan: {formatINR(planState.totalAvailablePaise)}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-300 flex items-center gap-1 mt-0.5">
                <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>Free local planner · Read-only · Your data only</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={resetChat}
                title="Start fresh conversation"
                aria-label="Start fresh conversation"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close money assistant"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="p-3.5 space-y-3 overflow-y-auto flex-1 bg-[#F8FAFC]">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-xl text-xs leading-relaxed space-y-2.5 ${
                  m.role === 'user'
                    ? 'bg-[#065F46] text-white ml-8'
                    : 'bg-white border border-slate-200 text-slate-700 mr-1'
                }`}
              >
                {/* Organised facts understood */}
                {m.understood && m.understood.length > 0 && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <ListChecks className="w-3 h-3 text-[#065F46]" />
                      <span>What I understood</span>
                    </p>
                    <ul className="space-y-0.5 text-[11px] text-slate-600 list-disc pl-4">
                      {m.understood.map((u, uIdx) => (
                        <li key={uIdx}>{u}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <p className="whitespace-pre-line">
                  {m.role === 'assistant' ? renderFormattedText(m.text) : m.text}
                </p>

                {/* Exact integer-paise math summary strip */}
                {m.mathSummary && (
                  <div
                    className={`grid grid-cols-3 gap-2 rounded-lg border p-2 text-[10.5px] font-mono-num ${
                      m.mathSummary.isOverBudget
                        ? 'bg-red-50/80 border-red-200'
                        : 'bg-emerald-50/50 border-emerald-200/80'
                    }`}
                  >
                    <div>
                      <span className="block text-slate-500 font-sans text-[10px]">Starting</span>
                      <strong className="text-slate-900">{formatINR(m.mathSummary.startingPaise)}</strong>
                    </div>
                    <div>
                      <span className="block text-slate-500 font-sans text-[10px]">Allocated</span>
                      <strong className="text-slate-900">{formatINR(m.mathSummary.allocatedPaise)}</strong>
                    </div>
                    <div>
                      <span className="block text-slate-500 font-sans text-[10px]">
                        {m.mathSummary.isOverBudget ? 'Shortfall' : 'Remaining'}
                      </span>
                      <strong className={m.mathSummary.isOverBudget ? 'text-[#B91C1C]' : 'text-[#065F46]'}>
                        {m.mathSummary.isOverBudget
                          ? `-${formatINR(Math.abs(m.mathSummary.remainingPaise))}`
                          : formatINR(m.mathSummary.remainingPaise)}
                      </strong>
                    </div>
                  </div>
                )}

                {/* Allocation table */}
                {m.breakdown && m.breakdown.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/80 overflow-hidden">
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 text-left">
                          <th className="px-2.5 py-1.5 font-medium">Category</th>
                          <th className="px-2 py-1.5 font-medium text-right">%</th>
                          <th className="px-2.5 py-1.5 font-medium text-right">Amount</th>
                          {m.breakdown.some((r) => r.perDayPaise !== undefined) && (
                            <th className="px-2 py-1.5 font-medium text-right">/day</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70">
                        {m.breakdown.map((row) => (
                          <tr key={`${row.label}-${row.source ?? ''}`}>
                            <td className="px-2.5 py-1.5 font-medium text-slate-800">
                              <span>{row.label}</span>
                              {row.source === 'user_estimate' && (
                                <span className="ml-1 text-[9px] text-slate-500 font-normal">(yours)</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono-num text-slate-500">
                              {row.percent}%
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-num font-semibold text-slate-900">
                              {formatINR(row.amountPaise)}
                            </td>
                            {m.breakdown!.some((r) => r.perDayPaise !== undefined) && (
                              <td className="px-2 py-1.5 text-right font-mono-num text-slate-600">
                                {row.perDayPaise !== undefined ? formatINR(row.perDayPaise) : '—'}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Clarifying questions when info is missing */}
                {m.clarifications && m.clarifications.length > 0 && (
                  <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 p-2.5 space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-amber-900 flex items-center gap-1">
                      <HelpCircle className="w-3 h-3 text-amber-700" />
                      <span>Helpful details to clarify</span>
                    </p>
                    <ul className="space-y-0.5 text-[11px] text-amber-950 list-disc pl-4">
                      {m.clarifications.map((c, cIdx) => (
                        <li key={cIdx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {m.tips && m.tips.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-slate-600 list-disc pl-4">
                    {m.tips.map((tip, tIdx) => (
                      <li key={tIdx}>{tip}</li>
                    ))}
                  </ul>
                )}

                {m.suggestedRoute && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate(m.suggestedRoute!);
                      setOpen(false);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-[#065F46] hover:underline cursor-pointer"
                  >
                    <span>Open relevant screen</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}

                {m.disclaimer && (
                  <p className="text-[10px] text-slate-400 border-t border-slate-100 pt-1.5">
                    {m.disclaimer}
                  </p>
                )}
              </div>
            ))}
            {loading && (
              <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-500 mr-8 inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Organising &amp; calculating…</span>
              </div>
            )}
          </div>

          {/* Optional starter prompts (never required) */}
          <div className="px-3 py-1.5 border-t border-slate-200 bg-white flex gap-1.5 overflow-x-auto no-scrollbar">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => askQuestion(qp)}
                className="px-2.5 py-1 text-[10.5px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md whitespace-nowrap cursor-pointer"
              >
                {qp}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askQuestion(input);
            }}
            className="p-2.5 border-t border-slate-200 bg-white flex items-end gap-2"
          >
            <textarea
              rows={2}
              maxLength={2000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Write in your own words — e.g., describe your money, bills, goals, or follow-up changes (Enter to send, Shift+Enter for new line)..."
              className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:border-[#065F46] focus:outline-none resize-none leading-snug"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="p-2.5 bg-[#065F46] text-white rounded-lg hover:bg-[#047857] disabled:opacity-50 cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
