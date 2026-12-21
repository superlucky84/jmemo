// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lithent";
import { NotesApp } from "../../src/app/notes-app";
import { saveNoteDraft } from "../../src/features/notes/draft-storage";
import type { AuthStatus } from "../../src/features/notes/types";

const activeUnmounts: Array<() => void> = [];

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createApi(overrides: Record<string, unknown> = {}) {
  const authOk: AuthStatus = { ok: true, enabled: true, authenticated: true };
  return {
    getAuthStatus: vi.fn(async () => authOk),
    login: vi.fn(async () => authOk),
    logout: vi.fn(async () => ({ ok: true as const, enabled: true, authenticated: false })),
    listNotes: vi.fn(async () => [
      {
        _id: "000000000000000000000010",
        title: "Release Checklist",
        note: "- [ ] Deploy\n\n```bash\necho hi\n```",
        category: ["ops", "release"],
        favorite: false,
        moddate: "2026-12-21T00:00:00.000Z"
      }
    ]),
    listNotesPaged: vi.fn(async () => ({ items: [], page: 1, pageSize: 30, total: 0, hasNext: false })),
    getNote: vi.fn(async () => ({
      _id: "000000000000000000000010",
      title: "Release Checklist",
      note: "- [ ] Deploy\n\n```bash\necho hi\n```",
      category: ["ops", "release"],
      moddate: "2026-12-21T00:00:00.000Z"
    })),
    createNote: vi.fn(async () => ({
      _id: "000000000000000000000099",
      title: "Drafted",
      note: "Restored body",
      category: [],
      favorite: false
    })),
    updateNote: vi.fn(async (payload: { note?: string }) => ({
      _id: "000000000000000000000010",
      title: "Release Checklist",
      note: payload.note ?? "",
      category: ["ops", "release"],
      favorite: false,
      moddate: "2026-12-21T01:00:00.000Z"
    })),
    deleteNote: vi.fn(async () => ({ result: true })),
    uploadImage: vi.fn(async () => ({ filepath: "images/20261221/x.png" })),
    ...overrides
  };
}

afterEach(() => {
  while (activeUnmounts.length) {
    activeUnmounts.pop()?.();
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.restoreAllMocks();
});

describe("Phase 13 viewer ergonomics, URL sync, and draft recovery", () => {
  it("opens note from URL ?id=..., shows viewer header metadata, copies code, and toggles checklist", async () => {
    window.history.replaceState({}, "", "/?id=000000000000000000000010");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText }
    });

    const updateNote = vi.fn(async (payload: { note?: string }) => ({
      _id: "000000000000000000000010",
      title: "Release Checklist",
      note: payload.note ?? "",
      category: ["ops", "release"],
      favorite: false,
      moddate: "2026-12-21T01:00:00.000Z"
    }));

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ updateNote })} />, container));
    await flushMicrotasks();

    // Compact header logout (auth-box hidden once authenticated)
    expect(container.querySelector(".header-logout-btn")).toBeTruthy();
    expect(container.querySelector(".auth-box")).toBeNull();

    // Viewer header shows real title & tag pills
    expect(container.querySelector(".viewer-title")?.textContent).toBe("Release Checklist");
    expect(container.textContent).toContain("#ops");

    // Copy code block button (strips trailing newline for safe terminal paste)
    const copyBtn = container.querySelector("[data-code-copy]") as HTMLButtonElement;
    expect(copyBtn).toBeTruthy();
    copyBtn.click();
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith("echo hi");

    // Toggle task checkbox -> calls updateNote with checked markdown
    const checkbox = container.querySelector('input.task-checkbox[data-task-line="1"]') as HTMLInputElement;
    expect(checkbox).toBeTruthy();
    checkbox.click();
    await flushMicrotasks();

    expect(updateNote).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "000000000000000000000010",
        note: "- [x] Deploy\n\n```bash\necho hi\n```"
      })
    );
  });

  it("blocks checklist toggle when unauthenticated", async () => {
    window.history.replaceState({}, "", "/?id=000000000000000000000010");
    const updateNote = vi.fn();
    const api = createApi({
      getAuthStatus: vi.fn(async () => ({ ok: true as const, enabled: true, authenticated: false })),
      updateNote
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={api} />, container));
    await flushMicrotasks();

    const checkbox = container.querySelector('input.task-checkbox[data-task-line="1"]') as HTMLInputElement;
    checkbox.click();
    await flushMicrotasks();

    expect(updateNote).not.toHaveBeenCalled();
    expect(checkbox.checked).toBe(false);
    expect(container.textContent).toContain("로그인");
  });

  it("offers localStorage draft recovery banner in write mode and restores unsaved content", async () => {
    saveNoteDraft(null, {
      title: "Recovered Draft",
      tags: "idea",
      note: "Recovered body content"
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi()} />, container));
    await flushMicrotasks();

    const newBtn = [...container.querySelectorAll(".button")].find(
      (btn) => btn.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newBtn.click();
    await flushMicrotasks();

    expect(container.querySelector("[data-draft-banner]")).toBeTruthy();

    const restoreBtn = container.querySelector(".draft-restore-btn") as HTMLButtonElement;
    restoreBtn.click();
    await flushMicrotasks();

    const titleInput = container.querySelector(".editor-panel .text-input") as HTMLInputElement;
    const noteInput = container.querySelector(".note-input") as HTMLTextAreaElement;
    expect(titleInput.value).toBe("Recovered Draft");
    expect(noteInput.value).toBe("Recovered body content");
    expect(container.querySelector("[data-draft-banner]")).toBeNull();
  });

  it("reverts checklist toggle when update API fails, handles popstate back, and discards draft", async () => {
    window.history.replaceState({}, "", "/?id=000000000000000000000010");
    const updateNote = vi.fn(async () => {
      throw new Error("save error");
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ updateNote })} />, container));
    await flushMicrotasks();

    const checkbox = container.querySelector('input.task-checkbox[data-task-line="1"]') as HTMLInputElement;
    checkbox.click();
    await flushMicrotasks();

    expect(updateNote).toHaveBeenCalledTimes(1);
    expect(checkbox.checked).toBe(false);
    expect(container.textContent).toContain("save error");

    // Browser popstate back to `/` returns to list mode
    window.history.replaceState({}, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await flushMicrotasks();
    expect(container.querySelector(".viewer-title")).toBeNull();

    // Discard draft banner clears localStorage and hides banner
    saveNoteDraft(null, {
      title: "Disposable",
      tags: "",
      note: "temp"
    });
    const newBtn = [...container.querySelectorAll(".button")].find(
      (btn) => btn.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newBtn.click();
    await flushMicrotasks();

    expect(container.querySelector("[data-draft-banner]")).toBeTruthy();
    (container.querySelector(".draft-discard-btn") as HTMLButtonElement).click();
    await flushMicrotasks();
    expect(container.querySelector("[data-draft-banner]")).toBeNull();
    expect(window.localStorage.getItem("jmemo:draft:new")).toBeNull();
  });

  it("blocks Quick Switcher navigation when dirty in write mode and confirm is cancelled (IC-06)", async () => {
    const getNote = vi.fn(async () => ({
      _id: "000000000000000000000010",
      title: "Release Checklist",
      note: "body",
      category: []
    }));
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ getNote })} />, container));
    await flushMicrotasks();

    const newBtn = [...container.querySelectorAll(".button")].find(
      (btn) => btn.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newBtn.click();
    await flushMicrotasks();

    const noteInput = container.querySelector(".note-input") as HTMLTextAreaElement;
    noteInput.value = "unsaved content";
    noteInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    await flushMicrotasks();

    const firstItem = container.querySelector(".quick-switcher-item") as HTMLButtonElement;
    firstItem.click();
    await flushMicrotasks();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(getNote).not.toHaveBeenCalled();
    expect(container.querySelector(".editor-panel")).toBeTruthy();
  });
});
