import type { RemoteState } from '../remote/protocol';
import type { RoomState } from './party-api';

export interface HandsetBallot {
  phase: RoomState['phase'] | 'closed';
  code: string;
  round: string;
  title: string;
  year?: number;
  deadline: number | null;
  count: number;
  vote: number | null;
  allowed: boolean;
  shuffled: boolean;
  options: string[];
  ids: string[];
  result: Pick<NonNullable<RoomState['result']>, 'titles' | 'counts' | 'winner'> & {id?: string} | null;
  status?: RemoteState['partyStatus'];
}

export function guestBallot(room: RoomState): HandsetBallot {
  return {
    phase: room.phase, code: room.code, round: String(room.round),
    title: room.now.title, year: room.now.year, deadline: room.deadline,
    count: room.voteCount ?? 0, vote: room.vote, allowed: room.canVote !== false,
    shuffled: room.shaken, options: room.options, ids: room.optionIds ?? [],
    result: room.result ? {...room.result, id:room.result.clip.id} : null,
    status: room.hostDelayed ? 'offline' : room.retrying ? 'retrying' : '',
  };
}

export function hostBallot(state: RemoteState): HandsetBallot {
  const {winner, resultTitles, resultCounts} = state;
  return {
    phase: state.partyPhase || (state.mode === 'lobby' ? 'lobby' : state.ballot ? 'open' : 'closed'),
    code: state.roomCode ?? '', round: state.ballot?.split(':')[1] ?? '',
    year: state.partyYear ?? undefined, title: state.title || '', deadline: state.deadline ?? null,
    count: state.voteCount ?? 0, vote: state.vote ?? null, allowed: !!state.ballot,
    options: state.options ?? [], ids: state.optionIds ?? [],
    shuffled: state.partyPhase === 'open' && !!state.shuffled,
    status: state.partyStatus,
    result: winner != null && resultTitles?.length === 2 && resultCounts?.length === 2
      ? {winner, titles: resultTitles, counts: resultCounts, id:state.winnerId} : null,
  };
}

// Send only presentation fields. Empty values also clear the relay's previous snapshot.
export function partyDisplay(room: RoomState | null, status: RemoteState['partyStatus'] = ''): RemoteState {
  const year = Number(room?.now.year);
  const result = room && (room.phase === 'locked' || room.phase === 'break') ? room.result : null;
  return {
    partyYear: Number.isInteger(year) && year >= 1000 && year <= 9999 ? year : null,
    partyPhase: room?.phase ?? '', partyStatus: status || (room?.retrying ? 'retrying' : ''),
    deadline: room?.deadline == null ? null : Math.round(room.deadline), optionIds: room?.optionIds ?? [],
    resultTitles: result?.titles.map(t => t.slice(0, 200)) ?? [],
    resultCounts: result?.counts ?? [], winner: result?.winner ?? null, winnerId: result?.clip.id ?? '',
  };
}
