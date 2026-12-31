import { QueryType } from 'discord-player';
import { WebFileExtractor } from '../../src/bot/player/WebFileExtractor.js';
import { startMediaServer } from './mediaServer.js';

/** The link of a web page that the player has just refused, because it only claims to be a song. */
export async function refusedLink() {
  const server = await startMediaServer();
  const link = server.url('/page.mp3');
  server.files.set('/page.mp3', { type: 'audio/mpeg', body: '<html>A page</html>' });
  await new WebFileExtractor({ player: {} }).handle(link, { type: QueryType.ARBITRARY });
  await server.close();
  return link;
}
