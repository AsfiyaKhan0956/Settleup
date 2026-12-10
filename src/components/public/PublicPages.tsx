import React, { useState } from 'react';
import { ArrowLeft, Search, ShieldAlert, Clock, FileQuestion } from 'lucide-react';
import { BrandMark } from '../common/BrandMark.tsx';
import type { AppRoute } from '../../types/index.ts';

interface HelpArticle {
  id: string;
  category: string;
  title: string;
  body: string;
  keywords: string[];
  route?: AppRoute;
  routeLabel?: string;
}

const HELP_ARTICLES: HelpArticle[] = [
  {
    id: 'getting-started',
    category: 'Getting Started',
    title: 'How SettleUp Is Organised (Shared Bills vs. Personal Finance)',
    body: 'SettleUp separates shared group expenses from your individual money so nothing is ever double-counted. Use "Personal Tracker" for your own income, daily expenses, budgets, and savings goals. Use "My Groups" for ongoing roommate or friend groups, and "Quick Split" (Trip Ledger) for one-off itemised trips without requiring accounts.',
    keywords: ['start', 'overview', 'separate', 'double counting', 'demo', 'tour'],
    route: '/dashboard',
    routeLabel: 'Go to Overview',
  },
  {
    id: 'demo-and-auth',
    category: 'Account & Auth',
    title: 'Creating an Account, Live Demo Workspace & Password Security',
    body: 'Click "Create Free Account" to start with a completely clean ledger — newly registered accounts never inherit sample demo entries. Click "Explore Live Demo Workspace" on the home page to inspect a pre-populated cohort (Aarav Sharma) safely. Passwords are salted and hashed using cryptographic scrypt digests; sessions use HTTP-only cookies.',
    keywords: ['register', 'login', 'password', 'forgot', 'reset', 'demo', 'aarav', 'scrypt', 'cookie'],
    route: '/profile',
    routeLabel: 'Profile & Settings',
  },
  {
    id: 'groups-invites',
    category: 'Groups & Invites',
    title: 'All 4 Ways to Invite Members (Email, Phone, Link & QR Code)',
    body: 'Open any Group Workspace → "Members & Invites". You can invite friends via Email (direct delivery when SMTP or Apps Script is configured, otherwise a ready-to-send email link), Phone number (WhatsApp or SMS share link, plus optional Twilio SMS), a secure expiring Invite Link, or a scannable QR code. Members are added only after they explicitly accept.',
    keywords: ['email', 'whatsapp', 'sms', 'twilio', 'link', 'qr', 'scan', 'invite', 'consent', 'revoke'],
    route: '/groups',
    routeLabel: 'Open My Groups',
  },
  {
    id: 'guest-access',
    category: 'Groups & Invites',
    title: 'Read-Only Guest Access & Converting to a Full Account',
  body: 'When someone opens a group invitation link without registering, they can enter a display name and view the group as a read-only guest — seeing expenses, balances, analytics, and settlement history. Guests cannot create or edit expenses, invite members, or record settlements. If they later sign up or log in from the same session, SettleUp links their guest identity to their account without replacing their financial history.',
    keywords: ['guest', 'read only', 'no account', 'convert', 'preview'],
    route: '/groups',
    routeLabel: 'Open My Groups',
  },
  {
    id: 'five-split-modes',
    category: 'Splits & Tax/GST',
    title: 'The 5 Split Modes (Equal, Exact, Percentage, Shares & Item-Wise)',
    body: 'SettleUp supports Equal splits (₹100 ÷ 3 handled deterministically in paise), Exact rupee amounts, Percentage splits (validated to sum to 100%), Weight/Shares splits (e.g., 2 shares vs. 1 share), and Item-Wise splits where each line item is assigned only to the members who consumed it.',
    keywords: ['equal', 'exact', 'percentage', 'shares', 'itemized', 'split', 'mode'],
    route: '/add-expense',
    routeLabel: 'Add Group Expense',
  },
  {
    id: 'item-wise-gst',
    category: 'Splits & Tax/GST',
    title: 'How Item-Wise Splitting & Proportional Tax / GST / Tip Work',
    body: 'Choose "Item-wise" when logging a restaurant or canteen bill (like Tea, Coffee & Samosas). Add each item with unit price and quantity, and tick only the people who had it. Any shared GST/tax, service charge, tip, or discount is allocated proportionally to each member’s item subtotal using exact integer-paise arithmetic and the Largest-Remainder method — zero paise is ever lost.',
    keywords: ['tea', 'coffee', 'samosa', 'gst', 'tax', 'tip', 'discount', 'paise', 'rounding', 'largest remainder'],
    route: '/add-expense',
    routeLabel: 'Try Item-Wise Split',
  },
  {
    id: 'balance-labels',
    category: 'Balances & Settlements',
    title: 'Understanding "To receive", "To pay" & "Settled" Labels',
    body: 'Across Dashboard, Groups, Group Workspace, Guest View, Balances, Quick Split, and Manual Balances, SettleUp displays plain-English balance labels: green "To receive ₹..." when your net balance is positive, red "To pay ₹..." when negative, and neutral "Settled" when your balance is exactly ₹0.00. Behind the scenes, exact signed integer-paise balances power every calculation.',
    keywords: ['net balance', 'to receive', 'to pay', 'settled', 'positive', 'negative', 'formula'],
    route: '/balances',
    routeLabel: 'View Group Balances',
  },
  {
    id: 'debt-simplification',
    category: 'Balances & Settlements',
    title: 'How Net Balance & Greedy Debt Simplification Work',
    body: 'Formula: Net Balance = (Total Paid Upfront) − (Total Splits Owed) + (Confirmed Settlements Paid) − (Confirmed Settlements Received). SettleUp pairs the largest creditor with the largest debtor iteratively so a group of N friends settles in at most N − 1 minimum transfers.',
    keywords: ['greedy', 'minimum transfers', 'simplify', 'debt', 'who owes whom', 'graph'],
    route: '/balances',
    routeLabel: 'Who Owes Whom',
  },
  {
    id: 'upi-qr-settlements',
    category: 'Balances & Settlements',
    title: 'Two-Step UPI QR Settlements & Why Scanning Does Not Auto-Settle',
  body: 'SettleUp is an accounting ledger, not a banking payment processor. Direct recipient UPI Intent and QR payments go to the recipient; opening a UPI app or returning to SettleUp does not confirm payment. The payer reports payment and it remains pending until an authorized recipient confirms receipt. If a registered member pays an unregistered guest, that guest must register or sign in and personally confirm; an admin cannot bypass this. For payments between two unregistered guests, an authorized group admin may confirm only after reviewing supporting evidence.',
    keywords: ['upi', 'qr', 'utr', 'gpay', 'phonepe', 'paytm', 'confirm', 'two step', 'recorded'],
    route: '/settlements',
    routeLabel: 'Open Settlements & QR',
  },
  {
    id: 'trip-ledger',
    category: 'Trip Ledger & Manual',
    title: 'Quick Split (Trip Ledger): Itemised Trips Without Accounts',
    body: 'Create a Quick Split and SettleUp adds Person A and Person B automatically. Rename them, add more people anytime, log item-by-item bills with consumer checkboxes, and review visual pie/bar shares plus minimum transfers. Adding a participant later never alters earlier bills. To edit or delete a bill after settling, undo the recorded settlement first.',
    keywords: ['quick split', 'trip ledger', 'undo', 'person a', 'offline', 'no login'],
    route: '/trip-ledger',
    routeLabel: 'Open Quick Split',
  },
  {
    id: 'manual-balances',
    category: 'Trip Ledger & Manual',
    title: 'Manual Trip Balances for Large Trips & External Participants',
    body: 'Manual Trip Balances tracks who has to pay or receive on large trips where some people are outside SettleUp. Switch between Mode 1 (Manual Management with partial payments and duplicate warnings) and Mode 2 (Simplify with SettleUp). You can also link an external participant to a registered SettleUp user later.',
    keywords: ['manual', 'external', 'partial', 'imbalance', 'link participant', 'large trip'],
    route: '/manual-balances',
    routeLabel: 'Open Manual Balances',
  },
  {
    id: 'personal-tracker',
    category: 'Personal Finance',
    title: 'Personal Expense Tracker: Filters, Categories, Budgets & Goals',
    body: 'Log personal income and expenses strictly separate from shared group bills. Filter by Daily, Weekly, Monthly, Yearly (with accurate leap-year boundaries), or Custom date ranges, and narrow results by search text, type (income/expense), payment method, or category. Create and delete custom categories, set optional weekly/monthly budgets, and track editable savings goals with custom deposits and target-date saving rates.',
    keywords: ['personal', 'income', 'expense', 'yearly', 'leap year', 'custom category', 'delete category', 'deposit', 'goal'],
    route: '/personal',
    routeLabel: 'Open Personal Tracker',
  },
  {
    id: 'spending-pace',
    category: 'Analytics & Pace',
    title: 'Personal Analytics, Period Comparisons & Spending Pace',
    body: 'Open Analytics & Reports and switch to the "Personal Analytics & Pace" tab. Compare your current period against the previous day, week, month, year, or equal-length custom window. Spending Pace tracks elapsed vs. remaining days, projected end-of-period spend, and safe daily allowance (safely showing ₹0/day when 0 days remain). Budget alerts highlight 75% (Approaching), 90% (Critical), and 100%+ (Exceeded) without notification spam.',
    keywords: ['analytics', 'pace', 'safe daily allowance', '75%', '90%', '100%', 'compare', 'trend', 'projected'],
    route: '/analytics',
    routeLabel: 'Open Analytics & Reports',
  },
  {
    id: 'smart-assistant',
    category: 'Smart Assistant',
    title: 'Using the Free, Rule-Based Smart Money Assistant',
    body: 'Click the floating "Money Assistant" button at the bottom-right when signed in. It runs 100% locally using deterministic rules and zero paid AI APIs. Try asking "I have ₹500. How should I manage it?" or "Plan ₹3,000 for 10 days for food, travel, college, and savings", then follow up with "save 25%" or "more for food". It reads only your own records and is strictly read-only — it never edits transactions or sends payments.',
    keywords: ['assistant', 'planner', '500', '10 days', 'free', 'rule based', 'read only', 'no api'],
    route: '/personal',
    routeLabel: 'Open Personal Tracker',
  },
  {
    id: 'exports-reports',
    category: 'Exports & Reports',
    title: 'Exporting Formula-Safe CSVs & Printable PDF Reports',
    body: 'Export UTF-8 CSV files (with Excel BOM, CRLF line endings, DD-MM-YYYY dates, and spreadsheet formula-injection protection) in newest-first or oldest-first order from Personal Tracker (either active filtered view or all entries), Group Analytics, and Quick Split. Click "Print / PDF Summary" in Analytics & Reports to save a clean A4 report via your browser.',
    keywords: ['csv', 'excel', 'pdf', 'print', 'report', 'bom', 'formula', 'export', 'filtered'],
    route: '/analytics',
    routeLabel: 'Open Reports',
  },
  {
    id: 'security-troubleshooting',
    category: 'Security & Troubleshooting',
    title: 'Data Isolation, Backups & Common Troubleshooting',
    body: 'Every authenticated query is scoped by your session user ID so no user can view another user’s private personal entries. If a demo workspace says unavailable, verify SEED_DEMO_DATA is not set to "false" and the server has read/write access to settleup.db. If email invitations show "Ready to send from your app", SMTP or Google Apps Script is not configured yet — use the copy link, WhatsApp, or SMS fallback buttons.',
    keywords: ['security', 'isolation', 'privacy', 'backup', 'demo unavailable', 'smtp', 'error', 'troubleshoot', 'csrf'],
  },
];

const HELP_CATEGORIES = ['All', ...Array.from(new Set(HELP_ARTICLES.map((a) => a.category)))];

export const HelpCentrePage: React.FC<{
  onNavigate: (route: AppRoute) => void;
  isAuthenticated?: boolean;
}> = ({ onNavigate, isAuthenticated = false }) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const cleanQuery = query.trim().toLowerCase();
  const filtered = HELP_ARTICLES.filter((a) => {
    if (selectedCategory !== 'All' && a.category !== selectedCategory) return false;
    if (!cleanQuery) return true;
    return (
      a.title.toLowerCase().includes(cleanQuery) ||
      a.body.toLowerCase().includes(cleanQuery) ||
      a.category.toLowerCase().includes(cleanQuery) ||
      a.keywords.some((k) => k.toLowerCase().includes(cleanQuery))
    );
  });

  const backRoute: AppRoute = isAuthenticated ? '/dashboard' : '/';
  const backLabel = isAuthenticated ? 'Back to Workspace' : 'Back to Home';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between sticky top-0 z-20">
        <button
          type="button"
          onClick={() => onNavigate(backRoute)}
          className="flex items-center gap-2 font-display font-bold text-slate-900 cursor-pointer"
        >
          <BrandMark size={26} />
          <span>SettleUp Help Centre</span>
        </button>
        <div className="flex items-center gap-4">
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => onNavigate('/personal')}
              className="hidden sm:inline-flex text-xs font-semibold text-[#065F46] hover:underline cursor-pointer"
            >
              Personal Tracker
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate(backRoute)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold text-slate-900">How can we help?</h1>
          <p className="text-slate-600 mt-1 text-sm">
            Search guides on group splitting, invites &amp; guest access, UPI QR settlements, Quick Split, Personal Tracker, Spending Pace, Smart Money Assistant, and CSV/PDF reports.
          </p>
          <div className="relative mt-5">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search topics (item-wise, GST, UPI QR, spending pace, ₹500 plan, yearly, CSV)..."
              aria-label="Search Help Centre articles"
              className="w-full pl-10 pr-20 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#065F46] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Help categories">
          {HELP_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#065F46] text-white border-[#065F46]'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-500">
          Showing <strong className="text-slate-800">{filtered.length}</strong> of {HELP_ARTICLES.length} articles
          {selectedCategory !== 'All' ? ` in ${selectedCategory}` : ''}
          {cleanQuery ? ` matching "${query.trim()}"` : ''}.
        </p>

        {filtered.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-3">
            <FileQuestion className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="font-display text-base font-bold text-slate-900">No matching articles found</h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Try searching a broader keyword like &ldquo;split&rdquo;, &ldquo;invite&rdquo;, &ldquo;budget&rdquo;, &ldquo;pace&rdquo;, or &ldquo;UPI&rdquo;, or clear the category filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSelectedCategory('All');
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer"
            >
              Show All Articles
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((art) => (
              <article key={art.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#065F46]">{art.category}</p>
                  {isAuthenticated && art.route && art.routeLabel && (
                    <button
                      type="button"
                      onClick={() => onNavigate(art.route!)}
                      className="text-xs font-semibold text-slate-600 hover:text-[#065F46] hover:underline cursor-pointer"
                    >
                      {art.routeLabel} →
                    </button>
                  )}
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900">{art.title}</h2>
                <p className="text-sm text-slate-600 leading-relaxed">{art.body}</p>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};

export const LegalPage: React.FC<{
  mode: 'privacy' | 'terms';
  onNavigate: (route: AppRoute) => void;
}> = ({ mode, onNavigate }) => (
  <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
    <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="flex items-center gap-2 font-display font-bold text-slate-900 cursor-pointer"
      >
        <BrandMark size={26} />
        <span>SettleUp</span>
      </button>
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </button>
    </header>

    <main className="max-w-3xl mx-auto px-6 py-12 bg-white border border-slate-200 rounded-xl my-8 space-y-5">
      <h1 className="font-display text-3xl font-bold text-slate-900">
        {mode === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions'}
      </h1>
      <p className="text-xs text-slate-500">Effective Date: November 2026</p>

      {mode === 'privacy' ? (
        <div className="space-y-4 text-sm text-slate-600 leading-relaxed">
          <p>
            <strong>1. Data Isolation &amp; Group Access:</strong> SettleUp stores your name, email address, optional profile photo, optional UPI VPA, and group expense entries strictly to compute shared balances among members of groups you explicitly join.
          </p>
          <p>
            <strong>2. Password &amp; Session Security:</strong> Passwords are hashed using salted cryptographic <code className="font-mono-num text-xs bg-slate-100 px-1 py-0.5 rounded">scrypt</code> digests and never stored in plain text. Sessions are managed via HTTP-only cookies; session tokens are not stored in browser local storage. Group invitation links provide time-limited, read-only access to the specifically invited group and can be revoked by a group admin.
          </p>
          <p>
            <strong>3. AI Help Assistant Privacy:</strong> Queries sent to the SettleUp AI Help Assistant are routed server-side and restricted to feature guidance without exposing private financial records of other users.
          </p>
        </div>
      ) : (
        <div className="space-y-4 text-sm text-slate-600 leading-relaxed">
          <p>
            <strong>1. Nature of Service:</strong> SettleUp is an expense tracking and shared bill calculation tool. It is not a bank, wallet provider, or regulated payment aggregator.
          </p>
          <p>
          <strong>2. Settlement Verification:</strong> Direct recipient UPI Intent and QR codes facilitate external payments in user-installed UPI apps; opening the payment app is not confirmation. Payers report payment and authorized recipients confirm receipt. A registered member paying an unregistered guest remains pending until that guest registers or signs in and confirms. For two unregistered guests, an authorized admin may verify supporting evidence. Historical settlements with missing confirmation details remain marked as legacy/unknown.
          </p>
          <p>
            <strong>3. Audit Trail Integrity:</strong> Deleting an expense or removing a member is safeguarded when unsettled financial balances exist so group ledgers remain mathematically consistent.
          </p>
        </div>
      )}
    </main>
  </div>
);

export const ErrorStatusPage: React.FC<{
  code: '403' | '404' | 'expired';
  onNavigate: (route: AppRoute) => void;
}> = ({ code, onNavigate }) => {
  const config = {
    '403': {
      icon: ShieldAlert,
      title: '403 — Access Denied',
      desc: 'You do not have permission to view this group or financial record.',
      ctaLabel: 'Return to Dashboard',
      ctaRoute: '/dashboard' as AppRoute,
    },
    '404': {
      icon: FileQuestion,
      title: '404 — Page Not Found',
      desc: 'The page or group workspace you requested does not exist or has been moved.',
      ctaLabel: 'Go Home',
      ctaRoute: '/' as AppRoute,
    },
    expired: {
      icon: Clock,
      title: 'Session Expired',
      desc: 'For your financial security, your active session timed out. Please sign in again to continue.',
      ctaLabel: 'Sign In Again',
      ctaRoute: '/login' as AppRoute,
    },
  }[code];

  const Icon = config.icon;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center px-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
          <Icon className="w-6 h-6" />
        </div>
        <h1 className="font-display text-2xl font-bold text-slate-900">{config.title}</h1>
        <p className="text-sm text-slate-600 leading-relaxed">{config.desc}</p>
        <div className="pt-2 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(config.ctaRoute)}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#065F46] hover:bg-[#047857] rounded-lg cursor-pointer"
          >
            {config.ctaLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
