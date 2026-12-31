import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { castVote, clearVotes, getVoteState } from '../src/bot/utils/voteSkip.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  clearVotes('1');
  vi.useRealTimers();
});

it('forgets skip votes after 60 seconds', () => {
  const channel = { members: { filter: () => ({ size: 3 }) } };
  const skip = vi.fn();
  castVote('1', 'first', 'song', channel, 0.51, skip);

  vi.advanceTimersByTime(59_999);
  expect(getVoteState('1').votes.size).toBe(1);

  vi.advanceTimersByTime(1);
  expect(getVoteState('1')).toBeNull();
  expect(castVote('1', 'second', 'song', channel, 0.51, skip).status).toBe('voted');
  expect(skip).not.toHaveBeenCalled();
});
