import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Calculator, Loader2, RotateCcw, Send, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../../services/api.ts';
import { formatINR } from '../../utils/currency.ts';
import type { AppRoute } from '../../types/index.ts';

interface BreakdownRow {
  label: string;
  amountPaise: number;
  percent: number;
  perDayPaise?: number;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  breakdown?: BreakdownRow[];
  tips?: string[];
  disclaimer?: string;
  suggestedRoute?: AppRoute;
}

interface AssistantApiResponse {
  answer: string;
  breakdown?: BreakdownRow[];
  tips?: string[];
  disclaimer?: string;
  suggestedRoute?: AppRoute;
  mode?: 'rule_based';
}

const INITIAL_MESSAGE: ChatMessage = {
  role: 'assistant',
  text: 'Hi! I am your free, rule-based Smart Money Assistant. I read only your own SettleUp records and never auto-edit transactions or send payments. Ask me to plan a budget, check your spending pace, review savings goals, or explain any feature.',
};

const QUICK_PROMPTS = [
  'I have ₹500. How should I manage it?',
  'Plan ₹3,000 for 10 days for food, travel, college, and savings',
  'How is my spending pace?',
  'Where am I spending most?',
  'How are my savings goals?',
  'What is my group balance?',
];

export const AiHelpAssistant: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const askQuestion = async (q: string) => {
    const clean = q.trim();
    if (!clean || loading) return;

    const historyPayload = messages
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: 'user', text: clean }]);
    setInput('');
    setLoading(true);
    try {
      const res = await apiRequest<AssistantApiResponse>('/api/assistant', {
        method: 'POST',
        body: JSON.stringify({ question: clean, history: historyPayload }),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          breakdown: res.breakdown,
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

  return (
    <div className="fixed bottom-5 right-5 z-40 no-print">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-full shadow-lg cursor-pointer transition-transform hover:scale-[1.02]"
          aria-label="Open SettleUp Smart Money Assistant"
        >
          <Calculator className="w-4 h-4 text-emerald-400" />
          <span>Money Assistant</span>
        </button>
      ) : (
        <div
          className="w-[348px] sm:w-[410px] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[580px]"
          role="dialog"
          aria-label="SettleUp Smart Money Assistant"
        >
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="font-display text-sm font-bold truncate">Smart Money Assistant</span>
              </div>
              <p className="text-[10px] text-slate-300 flex items-center gap-1 mt-0.5">
                <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>Free rule-based · Read-only · Your data only</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMessages([INITIAL_MESSAGE])}
                title="Reset conversation"
                aria-label="Reset conversation"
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
                className={`p-3 rounded-xl text-xs leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-[#065F46] text-white ml-8'
                    : 'bg-white border border-slate-200 text-slate-700 mr-2'
                }`}
              >
                <p className="whitespace-pre-line">{m.text}</p>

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
                          <tr key={row.label}>
                            <td className="px-2.5 py-1.5 font-medium text-slate-800">{row.label}</td>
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
                <span>Calculating plan...</span>
              </div>
            )}
          </div>

          {/* Quick prompts */}
          <div className="px-3 py-2 border-t border-slate-200 bg-white flex gap-1.5 overflow-x-auto no-scrollbar">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => askQuestion(qp)}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md whitespace-nowrap cursor-pointer"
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
            className="p-2.5 border-t border-slate-200 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Try "I have ₹500" or "save 25%"...'
              className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:border-[#065F46] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send question"
              className="p-2 bg-[#065F46] text-white rounded-lg hover:bg-[#047857] disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
