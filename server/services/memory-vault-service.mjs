import { createApiError } from "../errors.mjs";
import { parseSearchTokens } from "../utils/note-utils.mjs";
import {
  ensureRequiredService,
  normalizeVaultFavorite,
  normalizeVaultFields,
  serializeVaultEntry
} from "../utils/vault-utils.mjs";

function isValidHexObjectId(value) {
  return typeof value === "string" && /^[0-9a-f]{24}$/i.test(value);
}

function ensureValidEntryId(id) {
  if (!isValidHexObjectId(id)) {
    throw createApiError("INVALID_ID_FORMAT", {
      message: "Invalid vault entry id format",
      details: { field: "id" }
    });
  }
}

function createIdGenerator() {
  let sequence = 1;
  return () => {
    const next = sequence.toString(16).padStart(24, "0");
    sequence += 1;
    return next;
  };
}

function matchesSearch(entry, searchString) {
  const tokens = parseSearchTokens(searchString);
  if (tokens.length === 0) {
    return true;
  }

  const haystack = [entry.service, entry.category, entry.url, entry.username, entry.memo]
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

function sortEntries(items) {
  return [...items].sort((a, b) => {
    if (a.favorite !== b.favorite) {
      return Number(b.favorite) - Number(a.favorite);
    }

    if (a.moddate !== b.moddate) {
      return b.moddate.localeCompare(a.moddate);
    }

    return b._id.localeCompare(a._id);
  });
}

export function createMemoryVaultService() {
  const store = new Map();
  const nextId = createIdGenerator();

  return {
    async listEntries(query = {}) {
      const matched = sortEntries(
        [...store.values()].filter((entry) => matchesSearch(entry, query.searchString))
      );
      return matched.map(serializeVaultEntry);
    },

    async createEntry(payload = {}) {
      ensureRequiredService(payload.service);
      const fields = normalizeVaultFields(payload);
      const favorite = normalizeVaultFavorite(payload.favorite) ?? false;
      const now = new Date().toISOString();

      const entry = {
        _id: nextId(),
        ...fields,
        favorite,
        regdate: now,
        moddate: now
      };

      store.set(entry._id, entry);
      return serializeVaultEntry(entry);
    },

    async bulkCreateEntries(entries) {
      if (!Array.isArray(entries) || entries.length === 0) {
        throw createApiError("VALIDATION_ERROR", {
          message: "entries must be a non-empty array",
          details: { field: "entries" }
        });
      }

      if (entries.length > 500) {
        throw createApiError("VALIDATION_ERROR", {
          message: "Cannot import more than 500 entries at once",
          details: { field: "entries", max: 500 }
        });
      }

      const now = Date.now();
      const created = [];

      for (let index = 0; index < entries.length; index += 1) {
        const item = entries[index];
        ensureRequiredService(item?.service);
        const fields = normalizeVaultFields(item);
        const favorite = normalizeVaultFavorite(item?.favorite) ?? false;
        const timestamp = new Date(now - index).toISOString();

        const entry = {
          _id: nextId(),
          ...fields,
          favorite,
          regdate: timestamp,
          moddate: timestamp
        };

        store.set(entry._id, entry);
        created.push(serializeVaultEntry(entry));
      }

      return created;
    },

    async updateEntry(payload = {}) {
      ensureValidEntryId(payload.id);
      const entry = store.get(payload.id);

      if (!entry) {
        throw createApiError("VAULT_ENTRY_NOT_FOUND", {
          message: "Vault entry not found",
          details: { id: payload.id }
        });
      }

      const favorite = normalizeVaultFavorite(payload.favorite);
      if (favorite !== undefined) {
        entry.favorite = favorite;
      }

      const hasEditableField =
        payload.service !== undefined ||
        payload.category !== undefined ||
        payload.url !== undefined ||
        payload.username !== undefined ||
        payload.encryptedPassword !== undefined ||
        payload.memo !== undefined;

      if (hasEditableField) {
        if (payload.service !== undefined) {
          ensureRequiredService(payload.service);
          entry.service = String(payload.service).trim();
        }
        if (payload.category !== undefined) {
          entry.category = String(payload.category ?? "").trim();
        }
        if (payload.url !== undefined) {
          entry.url = String(payload.url ?? "").trim();
        }
        if (payload.username !== undefined) {
          entry.username = String(payload.username ?? "").trim();
        }
        if (payload.encryptedPassword !== undefined) {
          entry.encryptedPassword = String(payload.encryptedPassword ?? "").trim();
        }
        if (payload.memo !== undefined) {
          entry.memo = String(payload.memo ?? "").trim();
        }

        entry.moddate = new Date().toISOString();
      }

      store.set(entry._id, entry);
      return serializeVaultEntry(entry);
    },

    async deleteEntry(id) {
      ensureValidEntryId(id);
      const entry = store.get(id);

      if (!entry) {
        throw createApiError("VAULT_ENTRY_NOT_FOUND", {
          message: "Vault entry not found",
          details: { id }
        });
      }

      store.delete(id);
      return { result: true };
    }
  };
}
