import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';

/** Make a short file with ffmpeg. `args` choose the format; the last one is where it goes. */
export function makeMedia(...args) {
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3'];
  const { status, stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-y', ...tone, ...args]);
  if (status !== 0) throw new Error(`ffmpeg: ${stderr}`);
  return stdout;
}

/**
 * A web server on this computer that answers with the files it is given.
 *
 * @returns {Promise<{ url: (path: string) => string, files: Map<string, object>,
 *   requests: { path: string, range?: string }[], close: () => Promise<void> }>}
 */
export async function startMediaServer() {
  const files = new Map();
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ path: req.url, range: req.headers.range });
    const file = files.get(req.url);
    if (!file) return res.writeHead(404).end();
    if (file.handle) return file.handle(req, res);
    res.writeHead(200, {
      ...(file.type && { 'content-type': file.type }),
      'content-length': file.body.length,
      ...file.headers,
    });
    res.end(file.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: (path) => `http://127.0.0.1:${server.address().port}${path}`,
    files,
    requests,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
