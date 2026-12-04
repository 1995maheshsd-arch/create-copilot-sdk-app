// Keeps Copilot requests at a human pace, so a script or batch job pointed at this local API
// can't flood your GitHub account. GitHub's abuse detection watches for excessive automated
// bulk activity, and tripping it can mean a warning or a temporary Copilot suspension.
//
// Two limits, both changeable in .env (0 turns a limit off):
//   RATE_LIMIT_PER_MINUTE  - Copilot requests allowed per minute (default 20). Over it: HTTP 429
//                            with a Retry-After header. OpenAI clients wait and retry on their own.
//   RATE_LIMIT_CONCURRENT  - requests answered at the same time (default 2). Extra ones wait in line.
//
// The defaults are conservative guesses for prototyping, not numbers published by GitHub.
// Used by both the CLI-mode server (server/index.mjs) and VS Code mode (bridge-server.js),
// so this file only uses Node built-ins.

"use strict";

const DEFAULTS = { perMinute: 20, concurrent: 2 };
const WINDOW_MS = 60 * 1000;
const MAX_QUEUE = 50;

/** A non-negative whole number from a setting, or the fallback if it's empty or invalid. */
function toLimit(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/**
 * @param {{ perMinute?: number|string, concurrent?: number|string, log?: (m: string) => void, now?: () => number }} [opts]
 */
function createRateLimiter(opts = {}) {
  const perMinute = toLimit(opts.perMinute, DEFAULTS.perMinute);
  const concurrent = toLimit(opts.concurrent, DEFAULTS.concurrent);
  const now = opts.now || Date.now;
  const log = opts.log || (() => {});

  /** Start times of requests in the last minute. */
  const stamps = [];
  /** @type {{ resolve: () => void, reject: (e: Error) => void }[]} */
  const queue = [];
  let active = 0;
  let lastWarned = 0;

  const tooFast = (retryAfter) =>
    Object.assign(
      new Error(
        `Slow down: this local API allows ${perMinute} Copilot requests a minute, to keep your GitHub account clear of ` +
          `Copilot's abuse detection. Try again in ${retryAfter}s, or change RATE_LIMIT_PER_MINUTE in .env.`,
      ),
      { status: 429, retryAfter },
    );

  function next() {
    while (queue.length && (!concurrent || active < concurrent)) {
      active++;
      queue.shift().resolve();
    }
  }

  return {
    limits: { perMinute, concurrent },

    /**
     * Call before each Copilot request. Resolves with a release() function to call when the answer is done.
     * Rejects with { status: 429, retryAfter } when the per-minute limit is used up.
     * @param {AbortSignal} [signal]  stops waiting in line if the caller disconnects
     * @returns {Promise<() => void>}
     */
    async acquire(signal) {
      const t = now();
      while (stamps.length && t - stamps[0] >= WINDOW_MS) stamps.shift();
      if (perMinute && stamps.length >= perMinute) {
        const retryAfter = Math.max(1, Math.ceil((WINDOW_MS - (t - stamps[0])) / 1000));
        if (t - lastWarned > WINDOW_MS) {
          lastWarned = t;
          log(`Rate limit: ${perMinute} requests in the last minute. Extra requests get HTTP 429 (change RATE_LIMIT_PER_MINUTE in .env).`);
        }
        throw tooFast(retryAfter);
      }
      stamps.push(t);

      if (concurrent && active >= concurrent) {
        if (queue.length >= MAX_QUEUE) throw tooFast(5);
        await new Promise((resolve, reject) => {
          const entry = { resolve, reject };
          queue.push(entry);
          signal?.addEventListener(
            "abort",
            () => {
              const i = queue.indexOf(entry);
              if (i !== -1) queue.splice(i, 1);
              reject(Object.assign(new Error("Request cancelled"), { aborted: true }));
            },
            { once: true },
          );
        });
      } else {
        active++;
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
        next();
      };
    },
  };
}

/** Sends the 429 answer. OpenAI-style body for /v1 routes, { error } for /api routes. */
function sendRateLimited(res, err, { openai = false } = {}) {
  const body = openai
    ? { error: { message: err.message, type: "rate_limit_error", param: null, code: "rate_limit_exceeded" } }
    : { error: err.message };
  res.writeHead(429, { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(err.retryAfter || 5) });
  res.end(JSON.stringify(body));
}

/**
 * Runs `handler` inside the limiter for one HTTP request: waits for a slot, answers 429 when over
 * the limit, and frees the slot when the response closes (finished or cancelled).
 * @param {ReturnType<typeof createRateLimiter>} limiter
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {() => Promise<unknown>} handler
 * @param {{ openai?: boolean }} [opts]
 */
async function withRateLimit(limiter, req, res, handler, opts) {
  const waiting = new AbortController();
  const onClose = () => waiting.abort();
  res.once("close", onClose);
  let release;
  try {
    release = await limiter.acquire(waiting.signal);
  } catch (err) {
    res.off("close", onClose);
    if (err.aborted) return;
    return sendRateLimited(res, err, opts);
  }
  res.off("close", onClose);
  if (res.destroyed || res.writableEnded) return release();
  res.once("close", release);
  try {
    return await handler();
  } finally {
    if (res.writableEnded) release();
  }
}

module.exports = { createRateLimiter, withRateLimit, sendRateLimited, DEFAULTS };
