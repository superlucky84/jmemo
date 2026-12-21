import { createApiError } from "../errors.mjs";

function toIsoDate(value) {
  if (!value) {
    return new Date().toISOString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return String(value);
}

export function ensureRequiredService(service) {
  if (typeof service !== "string" || !service.trim()) {
    throw createApiError("MISSING_REQUIRED_FIELD", {
      message: "service is required",
      details: { field: "service" }
    });
  }
}

export function normalizeVaultFavorite(value) {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) {
      return true;
    }
    if (["false", "0", "no", "off"].includes(normalized)) {
      return false;
    }
  }

  throw createApiError("VALIDATION_ERROR", {
    message: "favorite must be a boolean value",
    details: { field: "favorite" }
  });
}

export function normalizeVaultFields(payload = {}) {
  return {
    service: String(payload.service ?? "").trim(),
    category: String(payload.category ?? "").trim(),
    url: String(payload.url ?? "").trim(),
    username: String(payload.username ?? "").trim(),
    encryptedPassword: String(payload.encryptedPassword ?? "").trim(),
    memo: String(payload.memo ?? "").trim()
  };
}

export function serializeVaultEntry(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    _id: String(plain._id),
    service: String(plain.service ?? ""),
    category: String(plain.category ?? ""),
    url: String(plain.url ?? ""),
    username: String(plain.username ?? ""),
    encryptedPassword: String(plain.encryptedPassword ?? ""),
    memo: String(plain.memo ?? ""),
    favorite: Boolean(plain.favorite),
    regdate: toIsoDate(plain.regdate),
    moddate: toIsoDate(plain.moddate)
  };
}
