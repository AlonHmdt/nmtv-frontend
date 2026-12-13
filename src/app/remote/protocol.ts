export type RemoteAction = 'powerOn'|'powerOff'|'watch'|'volumeUp'|'volumeDown'|'mute'|'channelUp'|'channelDown'|'tune'|'fullscreen'|'vcr'|'partyIntro'|'partyCancel'|'partyEnter'|'partyStart'|'partyVote'|'partyShuffle'|'partyEnd'|'mixRead'|'mixSave'|'lyrics'|'setup';
export interface RemoteCommand {action:RemoteAction; value?:string}
export interface RemoteState {
  off?:boolean;
  mode?:'remote'|'intro'|'lobby'|'party';
  device?:'desktop'|'tv'|'apk';
  channel?:string;
  special?:string;
  specialIcon?:string;
  partyEnabled?:boolean;
  setupAvailable?:boolean;
  title?:string;
  videoId?:string;
  muted?:boolean;
  volume?:number;
  fullscreen?:boolean;
  vcr?:boolean;
  notice?:'fullscreen'|'sound'|'play'|'setup'|'';
  participants?:number;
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
