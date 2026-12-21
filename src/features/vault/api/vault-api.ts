import { NotesApiError } from "../../notes/api/notes-api";
import type { AuthStatus, NotesApiErrorPayload } from "../../notes/types";
import type { VaultEntry, VaultEntryId, VaultEntryInput, VaultEntryUpdateInput } from "../types";

type JsonMethod = "GET" | "POST";

type ApiErrorResponse = {
  ok: false;
  error?: NotesApiErrorPayload;
};

type RequestOptions = {
  method?: JsonMethod;
  body?: unknown;
};

function buildQueryString(query: Record<string, unknown>) {
  const params = new URLSearchParams();

  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") {
      return;
    }

    params.set(key, String(value));
  });

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const response = await fetch(path, {
    method,
    credentials: "include",
    headers: {
      "content-type": "application/json"
    },
    body: method === "POST" ? JSON.stringify(options.body ?? {}) : undefined
  });

  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const errorResponse = body as ApiErrorResponse;
    throw new NotesApiError(response.status, {
      code: errorResponse?.error?.code ?? "INTERNAL_ERROR",
      message: errorResponse?.error?.message ?? response.statusText,
      details: errorResponse?.error?.details,
      retryable: errorResponse?.error?.retryable,
      requestId: errorResponse?.error?.requestId
    });
  }

  return body as T;
}

function normalizeEntry(entry: VaultEntry): VaultEntry {
  return {
    ...entry,
    _id: String(entry._id),
    service: String(entry.service ?? ""),
    category: String(entry.category ?? ""),
    url: String(entry.url ?? ""),
    username: String(entry.username ?? ""),
    encryptedPassword: String(entry.encryptedPassword ?? ""),
    memo: String(entry.memo ?? ""),
    favorite: Boolean(entry.favorite)
  };
}

export type VaultApi = {
  getAuthStatus(): Promise<AuthStatus>;
  login(password: string): Promise<AuthStatus>;
  logout(): Promise<AuthStatus>;
  listEntries(query?: { searchString?: string }): Promise<VaultEntry[]>;
  createEntry(payload: VaultEntryInput): Promise<VaultEntry>;
  importEntries(entries: VaultEntryInput[]): Promise<{ importedCount: number; items: VaultEntry[] }>;
  updateEntry(payload: VaultEntryUpdateInput): Promise<VaultEntry>;
  deleteEntry(id: VaultEntryId): Promise<{ result: boolean }>;
};

export const vaultApi: VaultApi = {
  async getAuthStatus() {
    return requestJson<AuthStatus>("/auth/me");
  },

  async login(password) {
    return requestJson<AuthStatus>("/auth/login", {
      method: "POST",
      body: { password }
    });
  },

  async logout() {
    return requestJson<AuthStatus>("/auth/logout", {
      method: "POST",
      body: {}
    });
  },

  async listEntries(query = {}) {
    const path = `/jpw/read${buildQueryString({
      searchString: query.searchString
    })}`;
    const result = await requestJson<VaultEntry[]>(path);
    return result.map(normalizeEntry);
  },

  async createEntry(payload) {
    const created = await requestJson<VaultEntry>("/jpw/create", {
      method: "POST",
      body: payload
    });
    return normalizeEntry(created);
  },

  async importEntries(entries) {
    const result = await requestJson<{ importedCount: number; items: VaultEntry[] }>("/jpw/import", {
      method: "POST",
      body: { entries }
    });
    return {
      importedCount: result.importedCount,
      items: result.items.map(normalizeEntry)
    };
  },

  async updateEntry(payload) {
    const updated = await requestJson<VaultEntry>("/jpw/update", {
      method: "POST",
      body: payload
    });
    return normalizeEntry(updated);
  },

  async deleteEntry(id) {
    return requestJson<{ result: boolean }>("/jpw/delete", {
      method: "POST",
      body: { id }
    });
  }
};
