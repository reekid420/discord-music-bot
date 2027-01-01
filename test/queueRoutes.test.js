import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeQueue, fakeTrack, queues } from './helpers/fakes.js';

useTempDatabase();
const dashboard = useDashboard({ client: fakeClient({ guilds: [fakeGuild('1')] }) });

let queue;
beforeEach(() => {
  queue = fakeQueue({ current: 'Now', tracks: ['A', 'B', 'C', 'D'] });
  queues.set('1', queue);
});
afterEach(() => queues.clear());

describe('removing from the queue', () => {
  const remove = (position, id) =>
    dashboard.request(`/api/queue/${position}?guild=1${id ? `&id=${id}` : ''}`, {
      method: 'DELETE',
    });

  it('refuses when another track has come to that position', async () => {
    const { id } = queue.tracks.store[1];
    queue.tracks.store.shift();
    expect((await remove(2, id)).status).toBe(409);
    expect(queue.titles()).toEqual(['B', 'C', 'D']);
    expect((await remove(1, id)).status).toBe(200);
    expect(queue.titles()).toEqual(['C', 'D']);
  });

  it('removes the track at that position', async () => {
    expect((await remove(2)).status).toBe(200);
    expect(queue.titles()).toEqual(['A', 'C', 'D']);
  });

  it('removes the chosen copy of a track that is queued twice', async () => {
    const twice = fakeTrack('Twice');
    queue = fakeQueue({ tracks: [twice, 'Other', twice] });
    queues.set('1', queue);
    expect((await remove(3)).status).toBe(200);
    expect(queue.titles()).toEqual(['Twice', 'Other']);
  });

  it('refuses positions outside the queue', async () => {
    expect((await remove(0)).status).toBe(400);
    expect((await remove(5)).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('refuses a position that is not a number', async () => {
    expect((await remove('abc')).status).toBe(400);
    expect((await remove('2abc')).status).toBe(400);
    expect((await remove('1.5')).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });
});

describe('moving a track in the queue', () => {
  const send = (body) =>
    dashboard.request('/api/queue/move', { method: 'POST', body: { guild: '1', ...body } });
  const idAt = (position) => queue.tracks.store[position - 1]?.id ?? 'none';
  const move = ({ from, to }) => send({ from, to, id: idAt(from), toId: idAt(to) });

  it('refuses a move from before a song ended', async () => {
    const seen = { from: 3, to: 1, id: idAt(3), toId: idAt(1) };
    queue.tracks.store.shift();
    const res = await send(seen);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('The queue has just changed. Please try again.');
    expect(queue.titles()).toEqual(['B', 'C', 'D']);
  });

  it('refuses when only the place has changed', async () => {
    const seen = { from: 1, to: 3, id: idAt(1), toId: idAt(3) };
    queue.tracks.store.splice(1, 1);
    expect((await send(seen)).status).toBe(409);
    expect(queue.titles()).toEqual(['A', 'C', 'D']);
  });

  it('still works after someone added a track at the end', async () => {
    const seen = { from: 4, to: 1, id: idAt(4), toId: idAt(1) };
    queue.addTrack(fakeTrack('E'));
    expect((await send(seen)).status).toBe(200);
    expect(queue.titles()).toEqual(['D', 'A', 'B', 'C', 'E']);
  });

  it('refuses a move that does not say which tracks it means', async () => {
    expect((await send({ from: 1, to: 2 })).status).toBe(400);
    expect((await send({ from: 1, to: 2, id: idAt(1) })).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('gives every queued copy its own id', async () => {
    queues.set('1', fakeQueue({ tracks: ['Twice', 'Twice'] }));
    const { tracks } = await (await dashboard.request('/api/queue?guild=1')).json();
    expect(tracks[0].url).toBe(tracks[1].url);
    expect(tracks[0].id).not.toBe(tracks[1].id);
  });

  it('refuses positions outside the queue', async () => {
    expect((await move({ from: 0, to: 2 })).status).toBe(400);
    expect((await move({ from: 1, to: 5 })).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('moves the chosen copy of a track that is queued twice', async () => {
    const twice = fakeTrack('Twice');
    queue = fakeQueue({ tracks: [twice, 'A', 'B', twice] });
    queues.set('1', queue);
    expect((await move({ from: 4, to: 2 })).status).toBe(200);
    expect(queue.titles()).toEqual(['Twice', 'Twice', 'A', 'B']);
  });

  it('moves one track and keeps the others in order', async () => {
    await move({ from: 1, to: 3 });
    expect(queue.titles()).toEqual(['B', 'C', 'A', 'D']);
    await move({ from: 4, to: 1 });
    expect(queue.titles()).toEqual(['D', 'B', 'C', 'A']);
  });

  it('refuses a missing position', async () => {
    expect((await move({ from: 1 })).status).toBe(400);
  });

  it('refuses a fractional position', async () => {
    expect((await move({ from: 1.5, to: 3 })).status).toBe(400);
  });

  it('refuses a position that is not a number', async () => {
    expect((await move({ from: 'abc', to: 3 })).status).toBe(400);
  });
});

it('tells the bot about every change, and about nothing that was refused', async () => {
  const edited = vi.fn();
  dashboard.client.on('playerQueueEdited', edited);
  const [a, b] = queue.tracks.store;
  const move = (toId) =>
    dashboard.request('/api/queue/move', {
      method: 'POST',
      body: { guild: '1', from: 1, to: 2, id: a.id, toId },
    });
  await move('other');
  expect(edited).not.toHaveBeenCalled();
  await move(b.id);
  await dashboard.request('/api/queue/1?guild=1', { method: 'DELETE' });
  await dashboard.request('/api/queue/shuffle?guild=1', { method: 'POST' });
  expect(edited.mock.calls).toEqual([[queue], [queue], [queue]]);
});

describe('a request without a body', () => {
  it('is refused when it does not name a server', async () => {
    for (const action of ['move', 'shuffle']) {
      const res = await dashboard.request(`/api/queue/${action}`, { method: 'POST' });
      expect(res.status).toBe(400);
    }
  });

  it('can still shuffle the server named in the address', async () => {
    const res = await dashboard.request('/api/queue/shuffle?guild=1', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(queue.tracks.shuffle).toHaveBeenCalledOnce();
  });
});
