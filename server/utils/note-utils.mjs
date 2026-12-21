import { rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { mkdirSync } from "node:fs";

const IMAGE_PATH_PATTERN = /!\[[^\]]*\]\((images\/[^)]+)\)/g;

export function ensureDirectory(pathString) {
  mkdirSync(pathString, { recursive: true, mode: 0o777 });
}

export function formatDatePath(date = new Date()) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}${month}${day}`;
}

export function toIsoDate(value) {
  if (!value) {
    return value;
  }

  return new Date(value).toISOString();
}

export function serializeNote(noteDocument) {
  if (!noteDocument) {
    return null;
  }

  const object = typeof noteDocument.toObject === "function" ? noteDocument.toObject() : noteDocument;
  const serialized = {
    ...object,
    _id: String(object._id)
  };

  if (serialized.regdate) {
    serialized.regdate = toIsoDate(serialized.regdate);
  }

  if (serialized.moddate) {
    serialized.moddate = toIsoDate(serialized.moddate);
  }

  return serialized;
}

export function toTagArray(input) {
  const array = Array.isArray(input) ? input : input != null ? [input] : [];
  return [...new Set(array.map((value) => String(value).trim().toLowerCase()).filter(Boolean))];
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseSearchTokens(searchString) {
  const raw = (
    Array.isArray(searchString) ? searchString.join(" ") : String(searchString ?? "")
  ).trim();
  if (!raw) {
    return [];
  }

  return [...new Set(raw.split(/[\s,;:]+/).map((token) => token.trim().toLowerCase()).filter(Boolean))];
}

export const ALLOWED_NOTE_SORTS = new Set(["moddate", "regdate", "title"]);

export function normalizeSortKey(sort) {
  if (sort === undefined || sort === null || String(sort).trim() === "") {
    return "moddate";
  }

  const normalized = String(sort).trim().toLowerCase();
  if (!ALLOWED_NOTE_SORTS.has(normalized)) {
    return null;
  }

  return normalized;
}

export function matchesAllSearchTokens(note, tokens) {
  if (!tokens || tokens.length === 0) {
    return true;
  }

  const titleLower = String(note?.title ?? "").toLowerCase();
  const bodyLower = String(note?.note ?? "").toLowerCase();
  const categories = Array.isArray(note?.category)
    ? note.category.map((tag) => String(tag).toLowerCase())
    : [];

  return tokens.every(
    (token) =>
      titleLower.includes(token) ||
      bodyLower.includes(token) ||
      categories.some((tag) => tag.includes(token))
  );
}

export function scoreSearchMatch(note, tokens) {
  if (!tokens || tokens.length === 0) {
    return 0;
  }

  const titleLower = String(note?.title ?? "").toLowerCase();
  const bodyLower = String(note?.note ?? "").toLowerCase();
  const categories = Array.isArray(note?.category)
    ? note.category.map((tag) => String(tag).toLowerCase())
    : [];

  let score = 0;
  let titleHits = 0;
  let tagHits = 0;

  for (const token of tokens) {
    if (titleLower.includes(token)) {
      score += 4;
      titleHits += 1;
    }
    if (categories.some((tag) => tag.includes(token))) {
      score += 2;
      tagHits += 1;
    }
    if (bodyLower.includes(token)) {
      score += 1;
    }
  }

  if (titleHits === tokens.length) {
    score += 10;
  } else if (tagHits === tokens.length) {
    score += 5;
  }

  return score;
}

export function buildNoteSnippet(noteText, tokens, maxLength = 120) {
  if (!tokens || tokens.length === 0) {
    return undefined;
  }

  const collapsed = String(noteText ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim();

  if (!collapsed) {
    return undefined;
  }

  const lower = collapsed.toLowerCase();
  let matchIndex = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }

  if (matchIndex === -1) {
    return undefined;
  }

  const lead = 35;
  const start = Math.max(0, matchIndex - lead);
  const end = Math.min(collapsed.length, start + maxLength);
  const slice = collapsed.slice(start, end).trim();
  const prefix = start > 0 ? "..." : "";
  const suffix = end < collapsed.length ? "..." : "";

  return `${prefix}${slice}${suffix}`;
}

export function compareNotesWithOptions(a, b, options = {}) {
  const { tokens = [], sortKey = "moddate" } = options;

  if (tokens.length > 0) {
    const scoreDiff = scoreSearchMatch(b, tokens) - scoreSearchMatch(a, tokens);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }
  }

  if (Boolean(a.favorite) !== Boolean(b.favorite)) {
    return Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
  }

  if (sortKey === "title") {
    const titleCompare = String(a.title ?? "").localeCompare(String(b.title ?? ""), undefined, {
      sensitivity: "base"
    });
    if (titleCompare !== 0) {
      return titleCompare;
    }
  } else if (sortKey === "regdate") {
    const aReg = toIsoDate(a.regdate) ?? "";
    const bReg = toIsoDate(b.regdate) ?? "";
    if (aReg !== bReg) {
      return bReg.localeCompare(aReg);
    }
  } else {
    const aMod = toIsoDate(a.moddate) ?? "";
    const bMod = toIsoDate(b.moddate) ?? "";
    if (aMod !== bMod) {
      return bMod.localeCompare(aMod);
    }
  }

  return String(b._id ?? "").localeCompare(String(a._id ?? ""));
}

export function extractImagePathsFromNote(note) {
  const source = String(note ?? "");
  const paths = new Set();
  let match = IMAGE_PATH_PATTERN.exec(source);

  while (match) {
    const relativePath = match[1];

    if (relativePath.startsWith("images/")) {
      paths.add(relativePath);
    }

    match = IMAGE_PATH_PATTERN.exec(source);
  }

  return [...paths];
}

export function resolveImageAbsolutePath(imagesRootDir, relativeImagePath) {
  const normalizedRoot = resolve(imagesRootDir);
  const imageSuffix = relativeImagePath.replace(/^images\//, "");
  const absolutePath = resolve(join(normalizedRoot, imageSuffix));

  if (!absolutePath.startsWith(normalizedRoot)) {
    return null;
  }

  return absolutePath;
}

export async function cleanupRemovedImages({
  beforeNote,
  afterNote,
  imagesRootDir,
  logger = console
}) {
  const beforeImages = new Set(extractImagePathsFromNote(beforeNote));
  const afterImages = new Set(extractImagePathsFromNote(afterNote));

  const removeTargets = [...beforeImages].filter((path) => !afterImages.has(path));

  await Promise.all(
    removeTargets.map(async (relativePath) => {
      const absolutePath = resolveImageAbsolutePath(imagesRootDir, relativePath);
      if (!absolutePath) {
        return;
      }

      try {
        await rm(absolutePath, { force: true });
      } catch (error) {
        logger.warn?.(
          JSON.stringify({
            time: new Date().toISOString(),
            level: "warn",
            event: "image_cleanup_failed",
            relativePath,
            message: error?.message ?? String(error)
          })
        );
      }
    })
  );
}

export function ensureImagePathDirectory(imagesRootDir, relativePath) {
  const fullPath = join(imagesRootDir, dirname(relativePath.replace(/^images\//, "")));
  ensureDirectory(fullPath);
}
