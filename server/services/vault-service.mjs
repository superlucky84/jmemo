import { isValidObjectId } from "mongoose";
import { createApiError } from "../errors.mjs";
import { escapeRegExp, parseSearchTokens } from "../utils/note-utils.mjs";
import {
  ensureRequiredService,
  normalizeVaultFavorite,
  normalizeVaultFields,
  serializeVaultEntry
} from "../utils/vault-utils.mjs";

function ensureValidEntryId(id) {
  if (!isValidObjectId(id)) {
    throw createApiError("INVALID_ID_FORMAT", {
      message: "Invalid vault entry id format",
      details: { field: "id" }
    });
  }
}

function buildSearchFilter(searchString) {
  const tokens = parseSearchTokens(searchString);
  if (tokens.length === 0) {
    return {};
  }

  return {
    $and: tokens.map((token) => {
      const pattern = new RegExp(escapeRegExp(token), "i");
      return {
        $or: [
          { service: pattern },
          { category: pattern },
          { url: pattern },
          { username: pattern },
          { memo: pattern }
        ]
      };
    })
  };
}

export function createVaultService(options = {}) {
  const { VaultEntryModel } = options;

  if (!VaultEntryModel) {
    throw new Error("VaultEntryModel is required for createVaultService");
  }

  return {
    async listEntries(query = {}) {
      const filter = buildSearchFilter(query.searchString);
      const sort = { favorite: -1, moddate: -1, _id: -1 };
      const items = await VaultEntryModel.find(filter).sort(sort).lean();
      return items.map(serializeVaultEntry);
    },

    async createEntry(payload = {}) {
      ensureRequiredService(payload.service);
      const fields = normalizeVaultFields(payload);
      const favorite = normalizeVaultFavorite(payload.favorite) ?? false;

      const entry = new VaultEntryModel({
        ...fields,
        favorite
      });

      await entry.save();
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
      const docs = entries.map((item, index) => {
        ensureRequiredService(item?.service);
        const fields = normalizeVaultFields(item);
        const favorite = normalizeVaultFavorite(item?.favorite) ?? false;
        const timestamp = new Date(now - index);

        return {
          ...fields,
          favorite,
          regdate: timestamp,
          moddate: timestamp
        };
      });

      const inserted = await VaultEntryModel.insertMany(docs);
      return inserted.map(serializeVaultEntry);
    },

    async updateEntry(payload = {}) {
      ensureValidEntryId(payload.id);

      const entry = await VaultEntryModel.findById(payload.id);
      if (!entry) {
        throw createApiError("VAULT_ENTRY_NOT_FOUND", {
          message: "Vault entry not found",
          details: { id: payload.id }
        });
      }

      const nextFavorite = normalizeVaultFavorite(payload.favorite);
      if (nextFavorite !== undefined) {
        entry.favorite = nextFavorite;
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

        entry.moddate = new Date();
      }

      await entry.save();
      return serializeVaultEntry(entry);
    },

    async deleteEntry(id) {
      ensureValidEntryId(id);

      const entry = await VaultEntryModel.findById(id);
      if (!entry) {
        throw createApiError("VAULT_ENTRY_NOT_FOUND", {
          message: "Vault entry not found",
          details: { id }
        });
      }

      await VaultEntryModel.deleteOne({ _id: id });
      return { result: true };
    }
  };
}
