export type NoteDraft = {
  title: string;
  tags: string;
  note: string;
  updatedAt: string;
};

const DRAFT_KEY_PREFIX = "jmemo:draft:";

export function getDraftStorageKey(noteId: string | null): string {
  return `${DRAFT_KEY_PREFIX}${noteId ? noteId : "new"}`;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveNoteDraft(
  noteId: string | null,
  draft: { title: string; tags: string; note: string }
): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }

  const payload: NoteDraft = {
    title: String(draft.title ?? ""),
    tags: String(draft.tags ?? ""),
    note: String(draft.note ?? ""),
    updatedAt: new Date().toISOString()
  };

  try {
    storage.setItem(getDraftStorageKey(noteId), JSON.stringify(payload));
  } catch {
    // Best-effort local backup; ignore quota/security errors.
  }
}

export function loadNoteDraft(noteId: string | null): NoteDraft | null {
  const storage = getStorage();
  if (!storage) {
    return null;
  }

  try {
    const raw = storage.getItem(getDraftStorageKey(noteId));
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<NoteDraft>;
    if (
      typeof parsed?.title !== "string" ||
      typeof parsed?.tags !== "string" ||
      typeof parsed?.note !== "string"
    ) {
      return null;
    }

    return {
      title: parsed.title,
      tags: parsed.tags,
      note: parsed.note,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    return null;
  }
}

export function clearNoteDraft(noteId: string | null): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }

  try {
    storage.removeItem(getDraftStorageKey(noteId));
  } catch {
    // ignore
  }
}

export function isDraftDifferent(
  draft: NoteDraft,
  baseline: { title: string; tags: string; note: string }
): boolean {
  const hasContent =
    draft.title.trim().length > 0 || draft.tags.trim().length > 0 || draft.note.trim().length > 0;
  if (!hasContent) {
    return false;
  }

  return (
    draft.title !== baseline.title ||
    draft.tags !== baseline.tags ||
    draft.note !== baseline.note
  );
}
