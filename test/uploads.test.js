import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { addLocalFile, getAllLocalFiles, getDb } from '../src/db/database.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';

useTempDatabase();
const dashboard = useDashboard();

/** One second of silence as a WAV file. */
function silentWav() {
  const rate = 8000;
  const dataSize = rate * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); // fmt chunk size
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); // bytes per second
  wav.writeUInt16LE(2, 32); // bytes per sample
  wav.writeUInt16LE(16, 34); // bits per sample
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}

function upload(name, content) {
  const form = new FormData();
  form.append('file', new Blob([content]), name);
  return dashboard.request('/api/upload', { method: 'POST', body: form });
}

const remove = (id) => dashboard.request(`/api/upload/${id}`, { method: 'DELETE' });
const storedFiles = () => readdirSync(dashboard.uploadsDir);

afterEach(() => {
  for (const file of storedFiles()) rmSync(join(dashboard.uploadsDir, file));
  getDb().exec('DELETE FROM local_files');
});

describe('uploading', () => {
  it('stores real audio, and deleting it removes the file', async () => {
    const res = await upload('silence.wav', silentWav());
    expect(res.status).toBe(200);
    const record = await res.json();
    expect(record.title).toBe('silence');
    expect(storedFiles()).toEqual([basename(record.filepath)]);

    expect((await remove(record.id)).status).toBe(200);
    expect(storedFiles()).toEqual([]);
    expect(getAllLocalFiles()).toEqual([]);
  });

  it('keeps accents and other alphabets in the name', async () => {
    const record = await (await upload('Café 夜に駆ける.wav', silentWav())).json();
    expect(record.filename).toBe('Café 夜に駆ける.wav');
    expect(record.title).toBe('Café 夜に駆ける');
  });

  it('refuses a request without a body', async () => {
    expect((await dashboard.request('/api/upload', { method: 'POST' })).status).toBe(400);
    expect((await dashboard.request('/api/upload/1/play', { method: 'POST' })).status).toBe(400);
  });

  it('refuses a file type that is not audio', async () => {
    const res = await upload('notes.txt', silentWav());
    expect(res.ok).toBe(false);
    expect(storedFiles()).toEqual([]);
    expect(getAllLocalFiles()).toEqual([]);
  });

  it('refuses and removes a file that only has an audio name', async () => {
    const res = await upload('fake.mp3', 'this is text, not music');
    expect(res.status).toBe(400);
    expect(storedFiles()).toEqual([]);
    expect(getAllLocalFiles()).toEqual([]);
  });

  it('tells the user why a wrong file type is refused', async () => {
    const res = await upload('notes.txt', 'text');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/type.*\.mp3/i);
  });

  it('leaves no file behind when it cannot be saved to the database', async () => {
    getDb().exec(`CREATE TRIGGER refuse_files BEFORE INSERT ON local_files
      BEGIN SELECT RAISE(ABORT, 'refused by test'); END`);
    try {
      expect((await upload('silence.wav', silentWav())).status).toBe(500);
    } finally {
      getDb().exec('DROP TRIGGER refuse_files');
    }
    expect(storedFiles()).toEqual([]);
  });
});

describe('deleting', () => {
  it('works when the file is already gone', async () => {
    const filepath = join(dashboard.uploadsDir, 'gone.mp3');
    const { id } = addLocalFile({ filename: 'gone.mp3', filepath });
    expect((await remove(id)).status).toBe(200);
    expect(getAllLocalFiles()).toEqual([]);
  });

  it('keeps the entry when the file cannot be deleted', async () => {
    // A folder cannot be removed as a file, whoever runs the test.
    const filepath = join(dashboard.uploadsDir, 'stuck.mp3');
    mkdirSync(filepath);
    try {
      const { id } = addLocalFile({ filename: 'stuck.mp3', filepath });
      expect((await remove(id)).status).toBe(500);
      expect(getAllLocalFiles()).toHaveLength(1);
    } finally {
      rmSync(filepath, { recursive: true });
    }
  });

  it('never touches a file outside the uploads folder', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'miyabi-test-outside-'));
    // Same beginning as the uploads folder, but a different folder.
    const lookalike = `${dashboard.uploadsDir}-other`;
    mkdirSync(lookalike);
    try {
      const plain = join(outside, 'song.mp3');
      const similar = join(lookalike, 'song.mp3');
      for (const path of [plain, similar]) writeFileSync(path, 'keep me');

      const climbing = `${dashboard.uploadsDir}/../${basename(outside)}/song.mp3`;
      for (const filepath of [plain, similar, climbing]) {
        const { id } = addLocalFile({ filename: 'song.mp3', filepath });
        expect((await remove(id)).status).toBe(400);
      }
      expect(existsSync(plain)).toBe(true);
      expect(existsSync(similar)).toBe(true);
    } finally {
      rmSync(outside, { recursive: true, force: true });
      rmSync(lookalike, { recursive: true, force: true });
    }
  });
});
