import { withRequestTimeout } from '../utils/request-timeout';

export interface Clip {id?:string; title:string; artist?:string; song?:string; year?:number; source?:string; bumper?:boolean}
const view = Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16)).join('-');
export interface RoomState {
  code: string;
  version: number;
  play: number;
  round: number;
  phase: 'lobby' | 'loading' | 'break' | 'open' | 'paused' | 'locked' | 'linear' | 'stalled';
  now: Clip;
  backupIds?: string[];
  songInfo?: {
    genius?: { id: number; url: string };
    credits?: { url: string; rows: { role: string; names: string }[] };
  };
  options: string[];
  optionIds?: string[];
  retrying?: boolean;
  hostDelayed?: boolean;
  vote: number | null;
  voteCount?: number;
  canVote?: boolean;
  hostVoting?: boolean;
  voteVersion: number;
  deadline: number | null;
  members: number;
  guests: number;
  participants?: number;
  result: { clip: Clip; title: string; counts: number[]; titles:string[]; winner:number; tied: boolean } | null;
  shaken: boolean;
}
export interface Session {
  code: string;
  token: string;
}
export interface Welcome {
  token: string;
  voterToken?: string;
  state: RoomState;
}
export class PartyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(path: string, method = 'GET', body?: unknown, token?: string, keepalive=false, hostRemote=false): Promise<T> {
  return withRequestTimeout(25000, async signal => {
    const response = await fetch('/api/party/' + path, {
      method, keepalive,
      cache: 'no-store',
      headers: { 'X-Party-View':view, 'X-Party-Visibility': document.hidden ? 'hidden' : 'visible', 'Content-Type': 'application/json', ...(hostRemote ? { 'X-Party-Remote': '1' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new PartyError(response.status, detail.error || 'Request failed. Please try again.');
    }
    return response.json();
  });
}
