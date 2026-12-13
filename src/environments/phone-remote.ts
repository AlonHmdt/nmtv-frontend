import { environment } from './environment';

// Angular build override: --define=REMOTE_ENABLED=false (or true).
// Keep the local preview open. Hosted clients require an enabled WebSocket server.
declare const REMOTE_ENABLED: boolean;
export const phoneRemoteEnabled = typeof REMOTE_ENABLED === 'undefined'
  ? !environment.production
  : REMOTE_ENABLED === true;
