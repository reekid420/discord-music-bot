import { $ } from './state.js';

/**
 * Every request to the dashboard API goes through here.
 */

let handleSignedOut = () => {};

/** Set what happens when the server says the session has ended. */
export function onSignedOut(handler) {
  handleSignedOut = handler;
}

/** A failed request. `message` can be shown to the user; `status` is 0 when there was no answer. */
export class RequestError extends Error {
  constructor(message, status, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** The error to report for an unsuccessful answer. A 401 also opens the login form. */
export function failedResponse(status, data, retryAfter) {
  if (status === 401) handleSignedOut();
  const message = data?.error || `The bot could not do that (error ${status}).`;
  return new RequestError(message, status, retryAfter);
}

/**
 * Call the API and return the parsed answer. Throws a RequestError unless it succeeded.
 * @param {string} path
 * @param {{ method?: string, body?: object }} [options]
 */
export async function request(path, { method = 'GET', body } = {}) {
  const options = { method };
  if (body) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new RequestError('Could not reach the bot. Try again in a moment.', 0);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) throw failedResponse(res.status, data, Number(res.headers.get('Retry-After')) || 0);
  return data;
}

/** What the login form says about a failed login. */
export function loginErrorText(err) {
  if (err.status !== 429) return err.message;
  const minutes = Math.ceil(err.retryAfter / 60);
  const wait = minutes > 1 ? `up to ${minutes} minutes` : 'a minute';
  return `Too many attempts. Wait ${wait}, then try again.`;
}

const MESSAGE_MS = 6000;
let messageTimer;

/** Show a failure in the small message at the bottom of the page. */
export function showError(err) {
  if (err.status === 401) return; // the login form is open instead
  showMessage(err.message, false);
}

/** Say there how something went that did not fail. */
export function showNotice(text) {
  showMessage(text, true);
}

function showMessage(text, isNotice) {
  const el = $('#error-message');
  el.textContent = text;
  el.classList.toggle('notice', isNotice);
  el.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(hideError, MESSAGE_MS);
}

export function hideError() {
  $('#error-message').hidden = true;
}
