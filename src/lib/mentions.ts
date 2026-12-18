// Discord-Erwähnungen (<@&id>, <#id>, <@id>) mit Namen statt IDs — für Vorschauen im Dashboard,
// auf dem Server (Astro) und im Browser.
import { splitCustomEmojis, type EmojiPart } from './emoji';

/** Namen nach ID, so wie die Seite sie vom Bot bekommt (guild/roles, guild/channels) */
export interface MentionNames {
  roles: Record<string, string>;
  channels: Record<string, string>;
}

/** Texte für Erwähnungen ohne Namen: Nutzer kennt das Dashboard nicht, Rollen/Channels können gelöscht sein */
export interface MentionLabels {
  user: string;
  unknownRole: string;
  unknownChannel: string;
}

// Rolle <@&id>, Nutzer <@id> oder <@!id>, Channel <#id> — IDs sind Snowflakes
const MENTION = /<(@&|@!?|#)(\d{15,20})>/g;
/** Dasselbe in schon HTML-escaptem Text (renderDiscordMarkdown) */
export const ESCAPED_MENTION = /&lt;(@&amp;|@!?|#)(\d{15,20})&gt;/g;

/** „@Rolle“, „#channel“ oder „@Nutzer“ für eine Erwähnung. kind: '@&' / '&amp;'-escapt, '@', '@!' oder '#' */
export function mentionLabel(kind: string, id: string, names: MentionNames, labels: MentionLabels): string {
  if (kind === '#') return `#${names.channels[id] ?? labels.unknownChannel}`;
  if (kind === '@&' || kind === '@&amp;') return `@${names.roles[id] ?? labels.unknownRole}`;
  return `@${labels.user}`;
}

export const resolveMentions = (text: string, names: MentionNames, labels: MentionLabels) =>
  text.replace(MENTION, (_code, kind, id) => mentionLabel(kind, id, names, labels));

/**
 * Kurze Vorschau eines Discord-Texts für Listen: Erwähnungen mit Namen, ohne Markdown-Zeichen, Links nur mit
 * ihrem Text, alles in einer Zeile. Server-Emojis bleiben als eigene Teile (zum Darstellen als Bild, ohne innerHTML).
 */
export function previewParts(text: string, names: MentionNames, labels: MentionLabels): (string | EmojiPart)[] {
  const lines = text
    .replace(/```(?:\w+\n)?([\s\S]*?)```/g, '$1')                          // Codeblock: nur der Inhalt
    .split('\n')
    .map((line) => line
      .replace(/^\s*(?:#{1,3}|-#|>>>|>)\s+/, '')                           // Überschrift, Kleintext, Zitat
      .replace(/^\s*[-*]\s+/, '• '));                                       // Listenpunkt
  // Server-Emojis herauslösen: Namen dürfen „__“ enthalten
  const emojis: string[] = [];
  const plain = lines.join(' ')
    .replace(/\[([^\]\n]+)\]\(<?https?:\/\/[^)\s]+>?\)/g, '$1')             // [Text](Link) → Text
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')                               // <Link> ohne Vorschau
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<a?:\w{2,32}:\d{15,20}>/g, (code) => `\u0000${emojis.push(code) - 1}\u0000`)
    // Formatierung nur paarweise, wie renderDiscordMarkdown — „__“ mitten im Wort bleibt
    .replace(/\*\*\*(.+?)\*\*\*/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/(?<!\w)_(.+?)_(?!\w)/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\|\|(.+?)\|\|/g, '$1')                                         // Spoiler
    .replace(/\s+/g, ' ')
    .trim();
  // Erwähnungen erst jetzt: Rollennamen mit „*“ oder „__“ bleiben, wie sie sind
  return splitCustomEmojis(resolveMentions(plain, names, labels).replace(/\u0000(\d+)\u0000/g, (_m, i) => emojis[Number(i)]));
}

/** Dieselbe Vorschau als reiner Text — für die Suche */
export const previewText = (text: string, names: MentionNames, labels: MentionLabels) =>
  previewParts(text, names, labels).map((part) => (typeof part === 'string' ? part : `:${part.name}:`)).join('').trim();
