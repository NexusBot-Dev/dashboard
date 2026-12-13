import { test, expect } from '@playwright/test';
import { renderDiscordMarkdown } from '../../src/lib/discordMarkdown';
import { plainEmojiText, splitCustomEmojis } from '../../src/lib/emoji';

// Reine Funktionen — ohne Browser
const URL = 'https://cdn.discordapp.com/emojis/1558920153163370596';

test.describe('Server-Emojis im Text', () => {
  test('zerlegt Text in Textstücke und Emojis', () => {
    expect(splitCustomEmojis('<:nexus_ticket:1558920153163370596> Support <a:dance:1558920153163370597>!')).toEqual([
      { name: 'nexus_ticket', url: `${URL}.png` },
      ' Support ',
      { name: 'dance', url: 'https://cdn.discordapp.com/emojis/1558920153163370597.gif' },
      '!',
    ]);
    expect(splitCustomEmojis('Kein Emoji <:x:1> <b>')).toEqual(['Kein Emoji <:x:1> <b>']);   // Name zu kurz, keine ID
    expect(splitCustomEmojis('')).toEqual([]);
  });

  test('ohne Bilder: :name:', () => {
    expect(plainEmojiText('<:nexus_ticket:1558920153163370596> Support Center')).toBe(':nexus_ticket: Support Center');
  });

  test('Markdown-Vorschau: Bild statt Code, Unterstriche im Namen bleiben', () => {
    const html = renderDiscordMarkdown('Hallo <:nexus__ticket_:1558920153163370596> **fett**');
    expect(html).toBe(`Hallo <img src="${URL}.png" alt=":nexus__ticket_:" title=":nexus__ticket_:" class="emoji-inline"> <strong>fett</strong>`);
  });

  test('Markdown-Vorschau: im Codeblock bleibt der Code, HTML bleibt escaped', () => {
    expect(renderDiscordMarkdown('```<:nexus_ticket:1558920153163370596>```'))
      .toContain('<code>&lt;:nexus_ticket:1558920153163370596&gt;</code>');
    expect(renderDiscordMarkdown('<:a" onerror="x:1558920153163370596>')).not.toContain('<img');
    expect(renderDiscordMarkdown('<img src=x>')).toBe('&lt;img src=x&gt;');
  });
});
