/** DG-114: the node a capability box stands for, when it stands for exactly one. */
export const soleMemberOf = (data: {
  members: readonly { id: string }[];
  aside?: unknown;
}): string | undefined =>
  data.members.length === 1 && !data.aside ? data.members[0]?.id : undefined;
