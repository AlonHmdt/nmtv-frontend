import { withRequestTimeout } from '../utils/request-timeout';
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { VideoBlock, Channel } from '../models/video.model';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class YoutubeService {
  private http = inject(HttpClient);
  private backendUrl = environment.backendUrl;
  
  // Store special event data from initial ready check
  public specialEventData = signal<any>(null);

  getChannelVideos(channel: Channel, customPlaylists: string[] = []): Observable<VideoBlock> {
    let params = [];

    if (customPlaylists.length > 0) {
      params.push(`custom=${customPlaylists.join(',')}`);
    }

    const queryString = params.length > 0 ? `?${params.join('&')}` : '';
    return this.http.get<VideoBlock>(`${this.backendUrl}/channel/${channel}${queryString}`);
  }

  getNextVideos(channel: Channel, excludeVideoIds: string[], excludePlaylistIds: string[], customPlaylists: string[] = [], preferCustom: boolean = false): Observable<VideoBlock> {
    return this.http.post<VideoBlock>(`${this.backendUrl}/channel/${channel}/next`, {
      excludeIds: excludeVideoIds,
      excludePlaylistIds: excludePlaylistIds,
      customPlaylistIds: customPlaylists,
      preferCustom: preferCustom
    });
  }

  getVideoYear(title: string, videoId?: string, artist?: string, song?: string): Observable<{ year: number | null }> {
    const params: any = { title };
    if (videoId) params.videoId = videoId;
    if (artist) params.artist = artist;
    if (song) params.song = song;
    return this.http.get<{ year: number | null }>(`${this.backendUrl}/video/year`, { params });
  }

  async checkBackendReady(): Promise<boolean | { ready: boolean; cacheSize: number; bumpersLoaded: boolean; bumpersCount: number }> {
    try {
      return await withRequestTimeout(5000, async signal => {
        const response = await fetch(`${this.backendUrl}/ready`, { signal });
        return response.ok ? response.json() : false;
      });
    } catch (error) {
      return false;
    }
  }
}
