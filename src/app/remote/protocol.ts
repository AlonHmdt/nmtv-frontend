import type { RoomState } from '../party/party-api';
export type RemoteAction = 'powerOn'|'powerOff'|'watch'|'volumeUp'|'volumeDown'|'mute'|'channelUp'|'channelDown'|'tune'|'fullscreen'|'vcr'|'partyIntro'|'partyToggle'|'partyCancel'|'partyEnter'|'partyStart'|'partyCaptions'|'partyVote'|'partyShuffle'|'partyEnd'|'mixRead'|'mixSave'|'lyrics'|'setup';
export interface RemoteCommand {action:RemoteAction; value?:string}
export const PLAYBACK_CONFIRMATION_TEXT = {
  fullscreen: 'for fullscreen',
  sound: 'for sound',
  play: 'to play',
} as const;
export type PlaybackNotice = keyof typeof PLAYBACK_CONFIRMATION_TEXT;

export interface RemoteState {
  off?:boolean;
  mode?:'remote'|'intro'|'lobby'|'party';
  device?:'desktop'|'tv'|'apk';
  channel?:string;
  special?:string;
  specialIcon?:string;
  partyEnabled?:boolean;
  partyChannels?:string[];
  setupAvailable?:boolean;
  title?:string;
  videoId?:string;
  muted?:boolean;
  volume?:number;
  fullscreen?:boolean;
  vcr?:boolean;
  partyCaptions?:boolean;
  notice?:PlaybackNotice|'setup'|'';
  participants?:number;
  voteCount?:number;
  tuning?:boolean;
  partyYear?: number | null;
  partyPhase?: RoomState['phase'] | '';
  partyStatus?: '' | 'offline' | 'retrying' | 'refresh';
  deadline?: number | null;
  optionIds?: string[];
  resultTitles?: string[];
  resultCounts?: number[];
  winner?: number | null;
  winnerId?: string;
  roomCode?:string;
  invite?:string;
  options?:string[];
  shuffled?:boolean;
  ballot?:string;
  vote?:number|null;
  mix?:string;
  lyrics?:string;
  feedback?:string;
}

export function remoteConfirmKey(device: RemoteState['device']): 'SELECT' | 'ENTER' {
  return device === 'apk' || device === 'tv' ? 'SELECT' : 'ENTER';
}
