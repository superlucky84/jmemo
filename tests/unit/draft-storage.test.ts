// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  clearNoteDraft,
  getDraftStorageKey,
  isDraftDifferent,
  loadNoteDraft,
  saveNoteDraft
} from "../../src/features/notes/draft-storage";

afterEach(() => {
  window.localStorage.clear();
});

describe("draft-storage (IC-17)", () => {
  it("saves, loads, compares, and clears drafts for new and existing notes", () => {
    expect(getDraftStorageKey(null)).toBe("jmemo:draft:new");
    expect(getDraftStorageKey("abc123")).toBe("jmemo:draft:abc123");

    saveNoteDraft("abc123", {
      title: "Draft Title",
      tags: "work, urgent",
      note: "unfinished text"
    });

    const loaded = loadNoteDraft("abc123");
    expect(loaded).not.toBeNull();
    expect(loaded?.title).toBe("Draft Title");
    expect(loaded?.note).toBe("unfinished text");

    expect(
      isDraftDifferent(loaded!, {
        title: "Draft Title",
        tags: "work, urgent",
        note: "unfinished text"
      })
    ).toBe(false);

    expect(
      isDraftDifferent(loaded!, {
        title: "Original Title",
        tags: "work",
        note: "original"
      })
    ).toBe(true);

    clearNoteDraft("abc123");
    expect(loadNoteDraft("abc123")).toBeNull();
  });
});
