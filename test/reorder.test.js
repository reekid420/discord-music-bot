import { describe, expect, it, vi } from 'vitest';
import { createOrder, dropIndex, moveItem, scrollSpeed } from '../src/web/public/js/reorder.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const list = (names) => [...names].map((id) => ({ id }));
const names = (items) => items.map((item) => item.id).join('');

it('moves one item and keeps the others in order', () => {
  expect(names(moveItem(list('abcd'), 0, 2))).toBe('bcad');
  expect(names(moveItem(list('abcd'), 3, 1))).toBe('adbc');
});

it('lands where the row covers half of another', () => {
  const boxes = [0, 50, 100, 150].map((top) => ({ top, bottom: top + 40 }));
  expect(dropIndex(boxes, 1, 0)).toBe(1);
  expect(dropIndex(boxes, 1, 29)).toBe(1);
  expect(dropIndex(boxes, 1, 31)).toBe(2);
  expect(dropIndex(boxes, 1, 500)).toBe(3);
  expect(dropIndex(boxes, 1, -29)).toBe(1);
  expect(dropIndex(boxes, 1, -31)).toBe(0);
});

it('scrolls near the edges, faster the closer it gets', () => {
  expect(scrollSpeed(400, 60, 700)).toBeCloseTo(0);
  expect(scrollSpeed(100, 60, 700)).toBeLessThan(0);
  expect(scrollSpeed(690, 60, 700)).toBeGreaterThan(scrollSpeed(640, 60, 700));
  expect(scrollSpeed(5000, 60, 700)).toBe(scrollSpeed(700, 60, 700));
});

describe('the order on the page', () => {
  /** An order whose requests are answered by hand. */
  function setup() {
    const sent = [];
    const page = { shown: '', draws: 0, sent };
    page.refresh = vi.fn();
    page.onError = vi.fn();
    page.order = createOrder({
      draw(items) {
        page.shown = names(items);
        page.draws++;
      },
      send: (key, { before, from, to }) =>
        new Promise((resolve, reject) =>
          sent.push({ key, move: [names(before), from, to], resolve, reject })
        ),
      refresh: page.refresh,
      onError: page.onError,
    });
    page.order.receive(list('abcd'), 'one');
    return page;
  }

  it('shows a move right away and keeps it when the server agrees', async () => {
    const page = setup();
    expect(page.order.move(0, 2)).toBe(true);
    expect(page.shown).toBe('bcad');
    expect(page.sent[0]).toMatchObject({ key: 'one', move: ['abcd', 0, 2] });
    page.sent[0].resolve();
    await settle();
    expect(page.shown).toBe('bcad');
    expect(page.refresh).not.toHaveBeenCalled();
  });

  it('does nothing for a move to the same place or past the end', () => {
    const page = setup();
    expect([page.order.move(1, 1), page.order.move(0, -1), page.order.move(3, 4)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(page.sent).toEqual([]);
  });

  it('puts the row back, shows the error and asks for the list when it fails', async () => {
    const page = setup();
    page.order.move(0, 2);
    const error = new Error('changed');
    page.sent[0].reject(error);
    await settle();
    expect(page.shown).toBe('abcd');
    expect(page.onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(page.refresh).toHaveBeenCalledExactlyOnceWith('one');
    page.order.receive(list('bcd'), 'one');
    expect(page.shown).toBe('bcd');
    expect(page.order.move(0, 1)).toBe(true);
  });

  it('does not redraw during a drag, and shows the newest list after it', () => {
    const page = setup();
    page.order.startDrag();
    page.order.receive(list('bcd'), 'one');
    page.order.receive(list('bcde'), 'one');
    expect(page.draws).toBe(1);
    page.order.endDrag();
    expect(page.shown).toBe('bcde');
  });

  it('sends the tracks the user saw when the queue changed during the drag', () => {
    const page = setup();
    page.order.startDrag();
    page.order.receive(list('bcd'), 'one');
    page.order.move(2, 0);
    page.order.endDrag();
    expect(page.sent[0].move).toEqual(['abcd', 2, 0]);
    expect(page.shown).toBe('cabd');
  });

  it('asks for the list after a move when another arrived meanwhile', async () => {
    const page = setup();
    page.order.move(0, 1);
    page.order.receive(list('abcde'), 'one'); // sent before the move
    expect(page.shown).toBe('bacd');
    page.sent[0].resolve();
    await settle();
    expect(page.shown).toBe('bacd');
    expect(page.refresh).toHaveBeenCalledOnce();
  });

  it('joins the steps of a held arrow key into one move', async () => {
    const page = setup();
    page.order.move(0, 1);
    page.order.move(1, 2);
    page.order.move(2, 3);
    expect(page.shown).toBe('bcda');
    page.sent[0].resolve();
    await settle();
    expect(page.sent.map((s) => s.move)).toEqual([
      ['abcd', 0, 1],
      ['bacd', 1, 3],
    ]);
  });

  it('sends moves of two rows one after the other', async () => {
    const page = setup();
    page.order.move(0, 1);
    page.order.move(3, 0);
    expect(page.sent).toHaveLength(1);
    page.sent[0].resolve();
    await settle();
    expect(page.sent[1].move).toEqual(['bacd', 3, 0]);
  });

  it('drops a second drag when the first move fails during it', async () => {
    const page = setup();
    page.order.move(0, 1);
    page.order.startDrag();
    page.sent[0].reject(new Error('changed'));
    await settle();
    expect(page.shown).toBe('bacd'); // not redrawn under the finger
    expect(page.order.move(3, 0)).toBe(false);
    page.order.endDrag();
    expect(page.shown).toBe('abcd');
    expect(page.sent).toHaveLength(1);
  });

  it('forgets everything when another list opens', async () => {
    const page = setup();
    page.order.move(0, 1);
    page.order.startDrag();
    page.order.receive(list('xyz'), 'two');
    expect(page.shown).toBe('xyz');
    page.sent[0].reject(new Error('late'));
    await settle();
    expect(page.shown).toBe('xyz');
    expect(page.refresh).not.toHaveBeenCalled();
    page.order.receive(list('xy'), 'two');
    expect(page.shown).toBe('xy');
  });

  it('does not redraw a list that is the same', () => {
    const page = setup();
    page.order.receive(list('abcd'), 'one');
    expect(page.draws).toBe(1);
  });
});
