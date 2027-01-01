import { $ } from './state.js';

/**
 * Lists the user can put in another order: drag the handle of a row with a mouse or a finger,
 * or focus it and press the up and down arrows. The queue and the playlists share this.
 */

const EDGE_PX = 72; // dragging this close to the edge of the screen scrolls
const MAX_SCROLL_PX_PER_S = 1400;

/** A copy of `items` with one of them in another place. */
export function moveItem(items, from, to) {
  const moved = [...items];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
}

/**
 * Where a dragged row would land. It takes a place once it covers half of the row there.
 * @param {{ top: number, bottom: number }[]} boxes The rows before the drag
 * @param {number} from Index of the dragged row
 * @param {number} offset How far it was dragged down
 */
export function dropIndex(boxes, from, offset) {
  const middle = (box) => (box.top + box.bottom) / 2;
  let to = from;
  while (to < boxes.length - 1 && boxes[from].bottom + offset > middle(boxes[to + 1])) to++;
  while (to > 0 && boxes[from].top + offset < middle(boxes[to - 1])) to--;
  return to;
}

/** How fast to scroll, in pixels per second, with the pointer at `y`. Negative is up. */
export function scrollSpeed(y, top, bottom) {
  const depth = Math.max(top + EDGE_PX - y, y - (bottom - EDGE_PX), 0);
  const speed = Math.min(1, depth / EDGE_PX) * MAX_SCROLL_PX_PER_S;
  return y < (top + bottom) / 2 ? -speed : speed;
}

/**
 * The order on the page, and the moves the server has not confirmed yet. Every item has an `id`.
 * While a row is dragged or a move is on its way, new lists from the server wait.
 *
 * @param {object} options
 * @param {(items: object[]) => void} options.draw
 * @param {(key: unknown, move: { from: number, to: number, before: object[] }) => Promise<void>}
 *   options.send Ask the server for a move. `before` is the list as it was before it
 * @param {(key: unknown) => void} options.refresh Ask the server for the list
 * @param {(err: Error) => void} options.onError
 */
export function createOrder({ draw, send, refresh, onError }) {
  let key; // the server or playlist the list belongs to
  let items = [];
  let moves = []; // the first one is on its way
  let held = null; // the newest list that arrived meanwhile
  let dragging = false;
  let outdated = false; // `held` has to replace what is on the page

  function show(next) {
    items = next;
    draw(items);
  }

  /** Show what waited, now that nothing is going on. */
  function settle() {
    if (dragging || moves.length > 0 || held === null) return;
    const next = held;
    held = null;
    outdated = false;
    if (JSON.stringify(next) !== JSON.stringify(items)) show(next);
  }

  async function sendMoves() {
    const mine = moves;
    const listKey = key;
    while (mine.length > 0) {
      mine[0].sent = true;
      try {
        await send(listKey, mine[0]);
      } catch (err) {
        onError(err);
        if (mine !== moves) return; // the page shows another list now
        held = mine[0].before; // put the row back
        outdated = true;
        moves = [];
        settle();
        refresh(listKey);
        return;
      }
      if (mine !== moves) return;
      mine.shift();
    }
    // What arrived meanwhile may be older than the last move, so ask
    if (held === null) return;
    if (!dragging) held = null;
    refresh(listKey);
  }

  return {
    /** Take a list from the server. Another `key` than before means it is a different list. */
    receive(next, nextKey) {
      if (nextKey !== key) {
        key = nextKey;
        moves = [];
        held = null;
        dragging = outdated = false;
        show(next);
        return;
      }
      held = next;
      settle();
    },
    startDrag() {
      dragging = true;
    },
    endDrag() {
      dragging = false;
      settle();
    },
    /** Move a row, on the page right away and then on the server. Returns false if it cannot. */
    move(from, to) {
      const possible = !outdated && from !== to && Boolean(items[from] && items[to]);
      if (possible) {
        const last = moves.at(-1);
        // Holding an arrow key is one move, not one for every row
        if (last && !last.sent && last.before[last.from].id === items[from].id) last.to = to;
        else moves.push({ before: items, from, to });
        show(moveItem(items, from, to));
        if (!moves[0].sent) void sendMoves();
      }
      return possible;
    },
    items: () => items,
  };
}

/** The handle of a row, with its position. `label` in `sortableList` names it. */
export function handleHtml(position, positionClass) {
  return `<button type="button" class="drag-handle" title="Drag to change the order" aria-describedby="reorder-help">
        <svg class="drag-grip" viewBox="0 0 10 16" aria-hidden="true">
          <circle cx="2" cy="2" r="1.5" /><circle cx="8" cy="2" r="1.5" />
          <circle cx="2" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" />
          <circle cx="2" cy="14" r="1.5" /><circle cx="8" cy="14" r="1.5" />
        </svg>
        <span class="${positionClass}">${position}</span>
      </button>`;
}

/**
 * Make the rows of `list` movable.
 * @param {HTMLElement} list
 * @param {object} options `send`, `refresh` and `onError` of `createOrder`, and:
 * @param {(items: object[]) => void} options.drawRows Fill the list, one child for each item
 * @returns {(items: object[], key: unknown) => void} Call with every list the server sends
 */
export function sortableList(list, { drawRows, ...options }) {
  const order = createOrder({ ...options, draw });
  let shown = []; // ids of the rows
  let drag = null;

  function draw(items) {
    // A button that had the focus keeps it, also when its row moved
    const active = list.contains(document.activeElement) ? document.activeElement : null;
    const activeId = shown[rowIndex(active)];
    const activeClass = active?.classList[0];

    drawRows(items);
    shown = items.map((item) => item.id);
    items.forEach((item, i) =>
      list.children[i]
        .querySelector('.drag-handle')
        .setAttribute('aria-label', `Move ${item.title}`)
    );
    if (activeId === undefined) return;
    const row = list.children[shown.indexOf(activeId)];
    row?.querySelector(`.${activeClass}`)?.focus({ preventScroll: true });
  }

  function rowIndex(element) {
    return [...list.children].findIndex((row) => row.contains(element));
  }

  function move(from, to) {
    const { title } = order.items()[from];
    if (!order.move(from, to)) return;
    $('#reorder-status').textContent = `${title}: position ${to + 1} of ${shown.length}`;
  }

  // ─── Keyboard ───
  list.addEventListener('keydown', (e) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step || drag || !e.target.closest('.drag-handle')) return;
    e.preventDefault(); // the page would scroll
    const from = rowIndex(e.target);
    move(from, from + step);
    document.activeElement.scrollIntoView({ block: 'nearest' });
  });

  // ─── Mouse and touch ───
  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || drag || !e.isPrimary || e.button !== 0) return;
    const rows = [...list.children];
    const from = rowIndex(handle);
    drag = {
      pointerId: e.pointerId,
      rows,
      from,
      to: from,
      boxes: rows.map((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        return { top: top + window.scrollY, bottom: bottom + window.scrollY };
      }),
      startY: e.clientY,
      startScroll: window.scrollY,
      y: e.clientY,
      time: performance.now(),
    };
    handle.setPointerCapture(e.pointerId); // keeps the drag when the finger leaves the handle
    order.startDrag();
    rows[from].classList.add('dragging');
    list.classList.add('sorting');
    document.addEventListener('keydown', cancelOnEscape);
    drag.frame = requestAnimationFrame(tick);
  });
  list.addEventListener('pointermove', (e) => {
    if (e.pointerId === drag?.pointerId) drag.y = e.clientY;
  });
  list.addEventListener('pointerup', (e) => {
    if (e.pointerId !== drag?.pointerId) return;
    drag.y = e.clientY;
    follow();
    endDrag(true);
  });
  const cancel = (e) => {
    if (e.pointerId === drag?.pointerId) endDrag(false);
  };
  list.addEventListener('pointercancel', cancel);
  list.addEventListener('lostpointercapture', cancel);
  list.addEventListener('contextmenu', (e) => {
    if (drag) e.preventDefault(); // a long press
  });
  function cancelOnEscape(e) {
    if (e.key === 'Escape') endDrag(false);
  }

  /** Runs on every frame of a drag, because the page also scrolls while the finger is still. */
  function tick(time) {
    if (!drag.rows[drag.from].isConnected) return endDrag(false); // another list was opened
    const seconds = Math.min(0.05, Math.max(0, time - drag.time) / 1000);
    drag.time = time;

    // styles.css keeps the bars at the top and the bottom in scroll-padding
    const padding = getComputedStyle(document.documentElement);
    const top = parseFloat(padding.scrollPaddingTop) || 0;
    const bottom = window.innerHeight - (parseFloat(padding.scrollPaddingBottom) || 0);
    const speed = scrollSpeed(drag.y, top, bottom);
    // Not when a row near the edge was only just picked up
    if (speed * (drag.y - drag.startY) > 0) window.scrollBy(0, speed * seconds);

    follow();
    drag.frame = requestAnimationFrame(tick);
  }

  /** Draw the row under the pointer, and make room where it would land. */
  function follow() {
    const { rows, boxes, from } = drag;
    const wanted = drag.y - drag.startY + window.scrollY - drag.startScroll;
    const offset = Math.max(
      boxes[0].top - boxes[from].top,
      Math.min(boxes.at(-1).bottom - boxes[from].bottom, wanted)
    );
    drag.to = dropIndex(boxes, from, offset);
    const room = rows.length > 1 ? boxes[1].top - boxes[0].top : 0;
    rows.forEach((row, i) => {
      let shift = 0;
      if (i === from) shift = offset;
      else if (i > from && i <= drag.to) shift = -room;
      else if (i < from && i >= drag.to) shift = room;
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  function endDrag(drop) {
    const { rows, from, to, frame } = drag;
    const sameList = rows[from].isConnected;
    drag = null;
    cancelAnimationFrame(frame);
    document.removeEventListener('keydown', cancelOnEscape);
    list.classList.remove('sorting');
    rows[from].classList.remove('dragging');
    for (const row of rows) row.style.transform = '';
    if (drop && sameList) move(from, to);
    order.endDrag();
  }

  return order.receive;
}
