export interface GroupViewData<Group, Invitation> {
  groups: Group[] | null;
  invitations: Invitation[];
  groupError: unknown | null;
}

export async function loadGroupViewData<Group, Invitation>(
  loadGroups: () => Promise<{ groups: Group[] }>,
  loadInvitations: () => Promise<{ invitations: Invitation[] }>,
): Promise<GroupViewData<Group, Invitation>> {
  const [groupsResult, invitationsResult] = await Promise.allSettled([
    loadGroups(),
    loadInvitations(),
  ]);

  return {
    groups: groupsResult.status === 'fulfilled' ? groupsResult.value.groups : null,
    invitations: invitationsResult.status === 'fulfilled' ? invitationsResult.value.invitations : [],
    groupError: groupsResult.status === 'rejected' ? groupsResult.reason : null,
  };
}
