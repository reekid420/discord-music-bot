import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  const remove = (position) =>
    dashboard.request(`/api/queue/${position}?guild=1`, { method: 'DELETE' });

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
  const move = (positions) =>
    dashboard.request('/api/queue/move', { method: 'POST', body: { guild: '1', ...positions } });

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
