import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GroupCards } from '../src/components/groups/GroupCards.tsx';
import { loadGroupViewData } from '../src/components/groups/groupViewData.ts';
import type { GroupSummary } from '../src/types/index.ts';

const group = (id: number, name: string): GroupSummary => ({
  id, name, description: '', category: 'Friends', coverColor: '#065F46', isArchived: false,
  myRole: 'admin', createdAt: '2026-12-09', memberCount: 1, expenseCount: 0,
  totalExpenditurePaise: 0, myNetBalancePaise: 0,
  members: [{ userId: 1, fullName: 'Creator', avatarUrl: null, netPaise: 0 }],
});

test('group results are retained when loading pending invitations fails', async () => {
  const result = await loadGroupViewData(
    async () => ({ groups: [group(1, 'Saved group')] }),
    async () => { throw new Error('Invitation list unavailable'); },
  );
  assert.deepEqual(result.groups?.map((item) => item.name), ['Saved group']);
  assert.deepEqual(result.invitations, []);
  assert.equal(result.groupError, null);
});

test('group-list cards display every returned group', () => {
  const html = renderToStaticMarkup(React.createElement(GroupCards, {
    groups: [group(1, 'First group'), group(2, 'Second group')],
    onSelectGroup: () => {},
  }));
  assert.match(html, /First group/);
  assert.match(html, /Second group/);
  assert.doesNotMatch(html, /No groups found/);
});
