// Turns long SDK / HTTP errors into one readable line,
// e.g. "403: unauthorized: not authorized to use this Copilot feature".
export function shortError(err) {
  const msg = String(err?.message || err || "Unknown error");
  const body = msg.match(/"body"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const status = msg.match(/"status"\s*:\s*(\d{3})/);
  if (body) {
    const text = body[1].replace(/\\\\n|\\n/g, " ").replace(/\\+"/g, '"').trim();
    return status ? `${status[1]}: ${text}` : text;
  }
  return msg.length > 300 ? `${msg.slice(0, 300)}...` : msg;
}
