/**
 * Finds the original recording of a song among YouTube search results.
 */

// Versions that are not the original, unless the song's own title says so
const VERSIONS = [
  /\blive\b|\bconcert\b|\bunplugged\b|\bsessions?\b/,
  /\bcovers?\b|\bcovered by\b|\btribute (band|version)\b|\bin the style of\b/,
  /\bkaraoke\b|\binstrumental\b|\bbacking track\b|\bno vocals\b/,
  /\bremix\b|\bmashup\b|\bbootleg\b|\bedit\b|\brework\b/,
  /\bsped up\b|\bspeed up\b|\bspeed\b|\bnightcore\b|\bfast version\b/,
  /\bslowed\b|\breverb\b|\bdaycore\b/,
  /\b8d\b|\b16d\b|\bbass boosted\b|\breversed?\b/,
  /\bacoustic\b|\bpiano\b|\borchestral\b/,
  /\bloop\b|\b\d+ hours?\b/,
  /\btutorial\b|\blesson\b|\breaction\b|\bhow to\b|\btrailer\b|\bteaser\b/,
  /\bdemo\b/,
  /\bclean (version|edit|lyrics?)\b|\bcensored\b/,
];
const LYRICS = /\blyrics?\b|\bletras?\b|\bparoles\b/;
// The short version for radio is the original recording too. The length tells them apart
const RADIO_EDIT = /\b(radio|single|album) (edit|version|mix)\b/g;

// "- Remastered 2011" and "(feat. X)" are often missing on YouTube
const REMASTER = /\s*[-([][^-([\])]*\bremaster(ed)?\b[^-([\])]*[)\]]?/gi;
const FEATURING = /\s*[([](feat|ft|with)\b[^)\]]*[)\]]|\s+(feat|ft)\.?\s.*$/gi;

// A music video that is this much longer or shorter is usually not the song as released
const LENGTH_GAP_MS = 15_000;
const GOOD_MATCH = 60;

/** Lower case, without accents and punctuation. */
function simplify(text) {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const wordsOf = (text) => simplify(text).split(' ').filter(Boolean);
const contains = (text, part) => part !== '' && ` ${text} `.includes(` ${part} `);

/** The channel of an artist is called "Artist", "Artist - Topic", "ArtistVEVO" and so on. */
const channelName = (name) =>
  simplify(name)
    .replace(/ topic$|vevo$| official( channel)?$|^official /g, '')
    .replace(/^the /, '')
    .replace(/ /g, '');

const artistsOf = (author) => {
  const all = [author, ...(author ?? '').split(/,|;|&|\bfeat\b|\bx\b/i)];
  return [...new Set(all.map(simplify).filter(Boolean))];
};

/** The title without what YouTube often leaves out. @param {string} title */
const coreTitle = (title) => title.replace(REMASTER, '').replace(FEATURING, '').trim() || title;

/** @param {{ title: string, author: string }} song */
export const searchText = ({ title, author }) => `${author} ${coreTitle(title)}`.trim();

function lengthGap(song, video) {
  return song.durationMs > 0 ? Math.abs(video.duration * 1000 - song.durationMs) : 0;
}

function rate(song, video) {
  const title = simplify(video.title).replace(RADIO_EDIT, '');
  const ownTitle = simplify(song.title).replace(RADIO_EDIT, '');
  const artists = artistsOf(song.author);

  const words = wordsOf(coreTitle(song.title));
  const found = words.filter((word) => contains(title, word)).length;
  let score = words.length ? (40 * found) / words.length : 0;

  const channel = channelName(video.author);
  const isArtistChannel = artists.some((artist) => channelName(artist) === channel);
  const namesArtist = artists.some(
    (artist) => contains(title, artist) || contains(simplify(video.author), artist)
  );
  if (isArtistChannel) score += 35;
  else if (namesArtist) score += 15;
  if (/\bofficial audio\b/.test(title) || / - Topic$/.test(video.author ?? '')) score += 5;

  const gap = lengthGap(song, video);
  score += 30 * (1 - Math.min(gap / LENGTH_GAP_MS, 2));

  for (const version of VERSIONS) {
    if (version.test(title) !== version.test(ownTitle)) score -= 40;
  }
  if (!isArtistChannel && LYRICS.test(title)) score -= 10;
  return score;
}

/**
 * @param {{ title: string, author: string, durationMs: number }} song
 * @param {{ url: string, title: string, author: string, duration: number | null }[]} videos
 *   Search results, best first, with their length in seconds
 * @returns {object[]} the same videos, the best match first. Livestreams are left out
 */
export function rankVideos(song, videos) {
  const rated = videos
    .filter((video) => video.duration > 0)
    .map((video) => ({ video, score: rate(song, video), gap: lengthGap(song, video) }));
  rated.sort((a, b) => b.score - a.score);
  // Nothing fits well, so the length is the best hint left
  if (rated.length && rated[0].score < GOOD_MATCH) rated.sort((a, b) => a.gap - b.gap);
  return rated.map(({ video }) => video);
}
