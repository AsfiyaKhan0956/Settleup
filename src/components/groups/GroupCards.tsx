import React from 'react';
import { formatBalanceDisplay, formatINR } from '../../utils/currency.ts';
import { UserAvatar } from '../common/BrandMark.tsx';
import type { GroupSummary } from '../../types/index.ts';

export const GroupCards: React.FC<{
  groups: GroupSummary[];
  onSelectGroup: (groupId: number) => void;
}> = ({ groups, onSelectGroup }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
    {groups.map((g) => (
      <div
        key={g.id}
        onClick={() => onSelectGroup(g.id)}
        className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
      >
        <div>
          <div className="flex items-start justify-between gap-3">
            <div
              className="w-11 h-11 rounded-xl text-white font-display font-bold text-sm flex items-center justify-center shrink-0"
              style={{ backgroundColor: g.coverColor }}
            >
              {g.name.slice(0, 2).toUpperCase()}
            </div>
            <span className="text-xs text-slate-500">
              {g.category} {g.isArchived ? '· Archived' : ''}
            </span>
          </div>

          <h2 className="font-display text-lg font-bold text-slate-900 mt-3.5">{g.name}</h2>
          <p className="text-xs text-slate-600 mt-1 line-clamp-2 min-h-[2rem]">
            {g.description || 'Shared expense workspace'}
          </p>

          <div className="flex items-center gap-1.5 mt-4">
            <div className="flex -space-x-2">
              {g.members.slice(0, 5).map((m) => (
                <UserAvatar key={m.userId} name={m.fullName} avatarUrl={m.avatarUrl} size="sm" />
              ))}
            </div>
            <span className="text-xs text-slate-500 ml-1">
              {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
            </span>
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
          <div>
            <span className="text-slate-500 block">Total spent</span>
            <span className="font-mono-num font-semibold text-slate-900">
              {formatINR(g.totalExpenditurePaise)}
            </span>
          </div>
          {(() => {
            const groupBalance = formatBalanceDisplay(g.myNetBalancePaise);
            return (
              <div className="text-right">
                <span className="text-slate-500 block">Your balance</span>
                <span className={`font-mono-num font-semibold ${groupBalance.toneClass}`}>
                  {groupBalance.text}
                </span>
              </div>
            );
          })()}
        </div>
      </div>
    ))}
  </div>
);
