import { describe, expect, it } from 'vitest';
import { rankVideos, searchText } from '../src/bot/player/songMatch.js';

const song = (title, author, seconds) => ({ title, author, durationMs: seconds * 1000 });
const video = (title, author, duration) => ({ title, author, duration });
const best = (wanted, ...videos) => rankVideos(wanted, videos)[0]?.title;

describe('rankVideos', () => {
  const hello = song('Hello', 'Adele', 295);

  it.each([
    'Hello (Live at the NRJ Awards)',
    'Hello (Sessions @ AOL)',
    'Hello (Clean Version)',
    'Hello (Cover)',
    'Hello (Karaoke Version)',
    'Hello (Remix)',
    'Hello (Sped Up)',
    'Hello (Slowed + Reverb)',
    'Hello [Nightcore]',
    'Hello (8D Audio)',
  ])('prefers the original to "%s", also on the channel of the artist', (version) => {
    expect(best(hello, video(version, 'Adele', 295), video('Hello', 'Someone', 297))).toBe('Hello');
  });

  it('prefers the version that the song itself is', () => {
    const live = song('Hello - Live at Wembley', 'Adele', 295);
    const videos = [video('Hello', 'Adele', 295), video('Hello (Live)', 'Adele', 300)];
    expect(best(live, ...videos)).toBe('Hello (Live)');
    const remix = song('Hello - Kygo Remix', 'Adele', 295);
    const remixes = [video('Hello', 'Adele', 295), video('Hello (Kygo Remix)', 'Kygo', 296)];
    expect(best(remix, ...remixes)).toBe('Hello (Kygo Remix)');
  });

  it('tells a music video from the song by its length', () => {
    const around = song('Around the World', 'Daft Punk', 430);
    const videos = [
      video('Daft Punk - Around the World (Official Music Video)', 'Daft Punk', 242),
      video('Daft Punk - Around the World (Official Audio)', 'Daft Punk', 430),
    ];
    expect(best(around, ...videos)).toBe(videos[1].title);
  });

  it.each(['Adele', 'Adele - Topic', 'AdeleVEVO'])('prefers the channel %s', (channel) => {
    const upload = video('Adele - Hello (Lyrics)', 'Lyrics Land', 295);
    expect(best(hello, upload, video('Hello', channel, 296))).toBe('Hello');
  });

  it('knows every artist of a song', () => {
    const cold = song('Cold Heart', 'Elton John, Dua Lipa', 203);
    const videos = [video('Cold Heart', 'Someone', 203), video('Cold Heart!', 'Dua Lipa', 203)];
    expect(best(cold, ...videos)).toBe('Cold Heart!');
  });

  it('compares titles in other scripts, and ignores accents', () => {
    const lisa = song('誰我為', 'LiSA', 245);
    expect(best(lisa, video('紅蓮華', 'LiSA', 245), video('誰我為', 'LiSA', 245))).toBe('誰我為');
    const halo = song('Déjà Vu', 'Beyoncé', 240);
    const videos = [video('Halo', 'Beyonce', 240), video('Deja Vu', 'Beyonce', 241)];
    expect(best(halo, ...videos)).toBe('Deja Vu');
  });

  it('takes the closest length when nothing fits', () => {
    const videos = [video('First', 'A', 100), video('Second', 'B', 290), video('Third', 'C', 400)];
    expect(best(hello, ...videos)).toBe('Second');
  });

  it('leaves livestreams out', () => {
    expect(rankVideos(hello, [video('Hello', 'Adele', null)])).toEqual([]);
  });
});

it.each([
  ['Changes - 2013 Remaster', 'Changes'],
  ['Help! - Remastered 2009', 'Help!'],
  ['Creep (Remastered)', 'Creep'],
  ['LITE (feat. Lil Wayne) (remix)', 'LITE (remix)'],
  ['Cold Heart - PNAU Remix', 'Cold Heart - PNAU Remix'],
])('searches for "%s" as "%s"', (title, text) => {
  expect(searchText({ title, author: 'Artist' })).toBe(`Artist ${text}`);
});
