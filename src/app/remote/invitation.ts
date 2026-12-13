// Read once before Angular bootstraps. Never expose the invitation to route analytics.
let invitation = '';
if (location.pathname === '/remote' && location.hash) {
  invitation = new URLSearchParams(location.hash.slice(1)).get('pair') ?? '';
  history.replaceState(history.state, '', '/remote');
}

export function consumeInvitation(): string {
  const value = invitation;
  invitation = '';
  return value;
}
