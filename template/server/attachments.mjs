// Checks attachments sent to /api/ask and /api/chat, and folds document text into the prompt.
//
// Accepted shapes (JSON):
//   { name: "photo.png", mimeType: "image/png", data: "<base64>" }   images: PNG, JPEG, WebP, GIF
//   { name: "notes.md", text: "..." }                                  any document as text
//   { name: "data.csv", mimeType: "text/csv", data: "<base64>" }     text files as base64
// The React helpers (client/src/copilot.js) turn PDF and Word files into text before sending.
// (VS Code mode has the same rules in vscode-bridge/bridge-server.js.)

export const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export const LIMITS = {
  files: 10,
  imageBytes: 5 * 1024 * 1024,
  charsPerFile: 120_000,
  charsTotal: 300_000,
};

const bad = (message) => Object.assign(new Error(message), { status: 400 });

function decodeText(buf) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

/**
 * @returns {{ images: {name:string, mimeType:string, data:string}[], files: {name:string, text:string, truncated:boolean}[] }}
 */
export function normalizeAttachments(list) {
  if (list == null) return { images: [], files: [] };
  if (!Array.isArray(list)) throw bad('"attachments" must be an array.');
  if (list.length > LIMITS.files) throw bad(`Too many attachments (max ${LIMITS.files}).`);

  const images = [];
  const files = [];
  let total = 0;

  list.forEach((a, i) => {
    const name = String(a?.name || `attachment-${i + 1}`).slice(0, 200);
    const mimeType = String(a?.mimeType || "").toLowerCase();
    let text;

    if (typeof a?.text === "string") {
      text = a.text;
    } else if (typeof a?.data === "string") {
      const data = a.data.replace(/^data:[^,]*,/, "");
      const buf = Buffer.from(data, "base64");
      if (IMAGE_TYPES.has(mimeType)) {
        if (buf.length > LIMITS.imageBytes) throw bad(`Image "${name}" is larger than ${LIMITS.imageBytes / 1024 / 1024} MB.`);
        images.push({ name, mimeType, data });
        return;
      }
      if (mimeType.startsWith("image/")) throw bad(`Image "${name}" is ${mimeType}. Use PNG, JPEG, WebP or GIF.`);
      text = decodeText(buf);
      if (text == null)
        throw bad(`"${name}" isn't a supported image or a text file. Send PDF and Word files as extracted text ({ name, text }).`);
    } else {
      throw bad(`Attachment "${name}" needs either "text" or base64 "data".`);
    }

    let truncated = false;
    const room = Math.max(0, LIMITS.charsTotal - total);
    const max = Math.min(LIMITS.charsPerFile, room);
    if (text.length > max) {
      text = text.slice(0, max);
      truncated = true;
    }
    total += text.length;
    files.push({ name, text, truncated });
  });

  return { images, files };
}

/** Puts attached documents in front of the user's message, clearly labelled. */
export function buildPrompt(message, files, images = []) {
  const msg = message?.trim() || (images.length || files.length ? "Please look at the attached file(s)." : "");
  if (!files.length) return msg;
  const blocks = files.map(
    (f) => `<attached_file name="${f.name.replace(/"/g, "'")}"${f.truncated ? ' truncated="true"' : ""}>\n${f.text}\n</attached_file>`,
  );
  return `The user attached ${files.length === 1 ? "this file" : "these files"}:\n\n${blocks.join("\n\n")}\n\nUser's message:\n${msg}`;
}
