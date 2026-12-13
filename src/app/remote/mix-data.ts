import { Channel, getSettingsChannels } from '../models/video.model';
import { isValidPlaylistId } from '../utils/youtube-url.utils';

export interface Mix {
  channel: Channel;
  playlists: string[];
}

export interface MixReply extends Mix {
  sequence: number;
  action: 'mixRead' | 'mixSave';
  names: string[];
  error?: string;
}

export function isMixChannel(value: unknown): value is Channel {
  return getSettingsChannels().some(ch => ch.id === value);
}

export function parseMix(value?: string): Mix | null {
  if (!value || new TextEncoder().encode(value).length > 4096) return null;
  try {
    const mix = JSON.parse(value);
    if (!isMixChannel(mix?.channel) || !Array.isArray(mix.playlists)) return null;
    const ids = mix.playlists;
    if (ids.length > 5 || new Set(ids).size !== ids.length ||
        !ids.every((id: string) => isValidPlaylistId(id) && id.length <= 128)) return null;
    return mix;
  } catch {
    return null;
  }
}

export function parseReply(value?: string): MixReply | null {
  const result = parseMix(value) as MixReply | null;
  if (!result || (result.action !== 'mixRead' && result.action !== 'mixSave') ||
      !Array.isArray(result.names) || !result.names.every(name => typeof name === 'string') ||
      (result.error !== undefined && typeof result.error !== 'string')) return null;
  return result;
}
