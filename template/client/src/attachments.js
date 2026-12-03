// Turns files the user picks, pastes or drops into attachments the local API understands.
//   Images (PNG, JPEG, WebP, GIF)  -> sent as images (large ones are resized first)
//   PDF, Word (.docx), text files  -> text is extracted here in the browser and sent as text
// The heavy PDF/Word readers load only when such a file is attached.

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_SIDE = 2048;
const MAX_FILE_BYTES = 30 * 1024 * 1024;

export const ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.txt,.md,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.cs,.go,.rb,.php,.sql,.log,.ini,.toml,.sh";

/**
 * @typedef {{ id: string, name: string, size: number, mimeType: string, kind: "image" | "text",
 *             data?: string, text?: string, previewUrl?: string, note?: string }} Attachment
 */

/** Reads one File into an Attachment. Throws an Error with a friendly message if it can't. */
export async function prepareFile(file) {
  const name = file.name || "pasted-file";
  const lower = name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  const base = { id: crypto.randomUUID(), name, size: file.size };

  if (file.size > MAX_FILE_BYTES) throw new Error(`"${name}" is larger than 30 MB.`);

  if (IMAGE_TYPES.includes(type)) {
    const { blob, mimeType, note } = await shrinkImage(file, type);
    const data = await toBase64(blob);
    return { ...base, kind: "image", mimeType, data, previewUrl: URL.createObjectURL(blob), note };
  }
  if (type.startsWith("image/") || /\.(heic|heif|bmp|tiff?|svg)$/.test(lower)) {
    throw new Error(`"${name}" is an image format Copilot can't read. Use PNG, JPEG, WebP or GIF.`);
  }
  if (type === "application/pdf" || lower.endsWith(".pdf")) {
    const text = await pdfToText(file);
    if (!text.trim()) throw new Error(`No text found in "${name}". If it's a scanned PDF, attach screenshots of the pages instead.`);
    return { ...base, kind: "text", mimeType: "application/pdf", text };
  }
  if (lower.endsWith(".docx") || type.includes("wordprocessingml")) {
    const text = await docxToText(file);
    return { ...base, kind: "text", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", text };
  }
  if (lower.endsWith(".doc") || lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".pptx")) {
    throw new Error(`"${name}" isn't supported yet. Save Word files as .docx, and spreadsheets as .csv.`);
  }
  const text = await readText(file);
  if (text == null) throw new Error(`"${name}" doesn't look like a text file. Supported: images, PDF, Word (.docx) and text files.`);
  return { ...base, kind: "text", mimeType: type || "text/plain", text };
}

/** The JSON shape sent to /api/ask and /api/chat. */
export function toApiAttachment(a) {
  return a.kind === "image" ? { name: a.name, mimeType: a.mimeType, data: a.data } : { name: a.name, mimeType: a.mimeType, text: a.text };
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---- readers -----------------------------------------------------------------------

async function readText(file) {
  const buf = await file.arrayBuffer();
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

async function pdfToText(file) {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("");
      pages.push(`--- Page ${n} ---\n${text.trim()}`);
    }
    return pages.join("\n\n");
  } finally {
    task.destroy();
  }
}

async function docxToText(file) {
  const mod = await import("mammoth/mammoth.browser.js");
  const mammoth = mod.default || mod;
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value;
}

/** Resizes big images so they stay well under the API's 5 MB limit. GIFs are left as they are. */
async function shrinkImage(file, type) {
  if (type === "image/gif") {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(`GIF "${file.name}" is larger than 4 MB.`);
    return { blob: file, mimeType: type };
  }
  const bitmap = await createImageBitmap(file);
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= MAX_IMAGE_SIDE && file.size <= MAX_IMAGE_BYTES) {
    bitmap.close();
    return { blob: file, mimeType: type };
  }
  const scale = Math.min(1, MAX_IMAGE_SIDE / side);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return { blob, mimeType: "image/jpeg", note: `resized to ${canvas.width}×${canvas.height}` };
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
