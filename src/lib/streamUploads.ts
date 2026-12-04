// „Neue Videos“ bei YouTube-Kanälen der Stream-Alerts (Bot: systems/youtube_uploads.py, Aktion set-uploads).
// Gemeinsam für SubRow.astro (Server) und src/scripts/pages/stream-alerts.ts (Browser).
import { channelLabel } from './streamPlatforms';

export interface UploadSettings {
  videos: boolean;
  shorts: boolean;
  ping: boolean;
  channel_id: string | null;     // null = derselbe Channel wie die Livestreams
  channel_name: string | null;
  message: string | null;
}

export interface UploadTexts {
  row: string;                   // enthält "{list}"
  videos: string;
  shorts: string;
  channelDeleted: string;
}

export const UPLOADS_OFF: UploadSettings = { videos: false, shorts: false, ping: false, channel_id: null, channel_name: null, message: null };

/** Zweite Zeile im Eintrag, z. B. „📺 Neue Videos: Videos · Shorts → #uploads“ — leer, wenn beides aus ist */
export function uploadsRowText(uploads: UploadSettings | null | undefined, texts: UploadTexts): string {
  if (!uploads || !(uploads.videos || uploads.shorts)) return '';
  const kinds = [uploads.videos && texts.videos, uploads.shorts && texts.shorts].filter(Boolean).join(' · ');
  const target = uploads.channel_id ? ` → ${channelLabel(uploads.channel_name, texts.channelDeleted)}` : '';
  return texts.row.replace('{list}', kinds) + target;
}
