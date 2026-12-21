// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lithent";
import { NotesApp } from "../../src/app/notes-app";
import type { AuthStatus } from "../../src/features/notes/types";

const activeUnmounts: Array<() => void> = [];

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mockViewport({ width, coarse = false }: { width: number; coarse?: boolean }) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width
  });

  window.matchMedia = vi.fn((query: string) => {
    const matches =
      query.includes("max-width")
        ? width < 980
        : query.includes("pointer: coarse")
          ? coarse
          : false;

    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    } as unknown as MediaQueryList;
  });
}

function createApi(overrides: Record<string, unknown> = {}) {
  const authOk: AuthStatus = { ok: true, enabled: false, authenticated: true };
  return {
    getAuthStatus: vi.fn(async () => authOk),
    login: vi.fn(async () => authOk),
    logout: vi.fn(async () => authOk),
    listNotes: vi.fn(async () => [
      {
        _id: "000000000000000000000001",
        title: "Mobile Note",
        note: "# Hello Mobile",
        category: ["mobile"],
        favorite: false
      }
    ]),
    listNotesPaged: vi.fn(async () => ({
      items: [],
      page: 1,
      pageSize: 30,
      total: 0,
      hasNext: false
    })),
    getNote: vi.fn(async () => ({
      _id: "000000000000000000000001",
      title: "Mobile Note",
      note: "# Hello Mobile",
      category: ["mobile"]
    })),
    createNote: vi.fn(async () => ({
      _id: "000000000000000000000002",
      title: "Created",
      note: "Body",
      category: [],
      favorite: false
    })),
    updateNote: vi.fn(async () => ({
      _id: "000000000000000000000001",
      title: "Mobile Note",
      note: "# Hello Mobile",
      category: ["mobile"],
      favorite: false
    })),
    deleteNote: vi.fn(async () => ({ result: true })),
    uploadImage: vi.fn(async () => ({ filepath: "images/20261221/photo.png" })),
    ...overrides
  };
}

afterEach(() => {
  while (activeUnmounts.length) {
    activeUnmounts.pop()?.();
  }
  document.body.innerHTML = "";
  mockViewport({ width: 1280, coarse: false });
  vi.restoreAllMocks();
});

describe("Phase 11 mobile UX and adaptive editor", () => {
  it("switches List <-> View as single pane and hides command footer on mobile", async () => {
    mockViewport({ width: 390, coarse: true });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi()} />, container));
    await flushMicrotasks();

    // Initial list mode on mobile: sidebar visible, main hidden, command footer hidden
    expect(container.querySelector(".sidebar")).toBeTruthy();
    expect(container.querySelector("main.content")).toBeNull();
    expect(container.querySelector(".command-footer")).toBeNull();

    // Tap a note -> view mode: sidebar hidden, main visible with back button
    const noteButton = container.querySelector(".list-main") as HTMLButtonElement;
    noteButton.click();
    await flushMicrotasks();

    expect(container.querySelector(".sidebar")).toBeNull();
    expect(container.querySelector("main.content")).toBeTruthy();
    const backButton = container.querySelector(".mobile-back-btn") as HTMLButtonElement;
    expect(backButton).toBeTruthy();
    expect(container.textContent).toContain("Hello Mobile");

    // Tap back -> returns to list mode
    backButton.click();
    await flushMicrotasks();

    expect(container.querySelector(".sidebar")).toBeTruthy();
    expect(container.querySelector("main.content")).toBeNull();
  });

  it("toggles Edit/Preview tabs, defaults to plain mode, inserts toolbar snippets, and uploads image via file input on mobile", async () => {
    mockViewport({ width: 390, coarse: true });
    const uploadImage = vi.fn(async () => ({ filepath: "images/20261221/shot.png" }));

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ uploadImage })} />, container));
    await flushMicrotasks();

    // Click New to enter write mode
    const newButton = [...container.querySelectorAll(".button")].find(
      (btn) => btn.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newButton.click();
    await flushMicrotasks();

    // Mobile write tabs present; Edit tab active, Preview panel hidden
    expect(container.querySelector("[data-mobile-write-tabs]")).toBeTruthy();
    expect(container.querySelector(".editor-panel")?.classList.contains("hidden")).toBe(false);
    expect(container.querySelector(".preview-panel")?.classList.contains("hidden")).toBe(true);

    // Plain mode is active by default on mobile
    const plainBtn = container.querySelector('[data-editor-mode="plain"]') as HTMLButtonElement;
    const vimBtn = container.querySelector('[data-editor-mode="vim"]') as HTMLButtonElement;
    expect(plainBtn.getAttribute("aria-pressed")).toBe("true");
    expect(vimBtn.getAttribute("aria-pressed")).toBe("false");

    // Type text and apply markdown checkbox toolbar action
    const textarea = container.querySelector(".note-input") as HTMLTextAreaElement;
    textarea.value = "Buy milk";
    textarea.selectionStart = 0;
    textarea.selectionEnd = 8;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    const checkboxBtn = container.querySelector('[data-md-action="checkbox"]') as HTMLButtonElement;
    checkboxBtn.click();
    await flushMicrotasks();

    expect((container.querySelector(".note-input") as HTMLTextAreaElement).value).toBe("- [ ] Buy milk");

    // Toggle Vim -> Plain preserves content
    vimBtn.click();
    await flushMicrotasks();
    expect(vimBtn.getAttribute("aria-pressed")).toBe("true");
    plainBtn.click();
    await flushMicrotasks();
    expect((container.querySelector(".note-input") as HTMLTextAreaElement).value).toBe("- [ ] Buy milk");

    // File input image upload inserts markdown
    const fileInput = container.querySelector(".editor-image-file-input") as HTMLInputElement;
    const fakeFile = new File(["png"], "shot.png", { type: "image/png" });
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [fakeFile]
    });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();

    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect((container.querySelector(".note-input") as HTMLTextAreaElement).value).toContain(
      "![shot](images/20261221/shot.png)"
    );

    // Switch to Preview tab -> preview shown with rendered content, editor hidden
    const previewTab = container.querySelector('[data-mobile-tab="preview"]') as HTMLButtonElement;
    previewTab.click();
    await flushMicrotasks();

    expect(container.querySelector(".editor-panel")?.classList.contains("hidden")).toBe(true);
    expect(container.querySelector(".preview-panel")?.classList.contains("hidden")).toBe(false);
    expect(container.querySelector(".preview-panel")?.textContent).toContain("Buy milk");

    // Switch back to Edit tab -> content still intact
    const editTab = container.querySelector('[data-mobile-tab="edit"]') as HTMLButtonElement;
    editTab.click();
    await flushMicrotasks();

    expect(container.querySelector(".editor-panel")?.classList.contains("hidden")).toBe(false);
    expect((container.querySelector(".note-input") as HTMLTextAreaElement).value).toContain("- [ ] Buy milk");
  });

  it("preserves desktop 2-column write layout, command footer, and vim default mode", async () => {
    mockViewport({ width: 1280, coarse: false });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi()} />, container));
    await flushMicrotasks();

    expect(container.querySelector(".sidebar")).toBeTruthy();
    expect(container.querySelector("main.content")).toBeTruthy();
    expect(container.querySelector(".command-footer")).toBeTruthy();

    const newButton = [...container.querySelectorAll(".button")].find(
      (btn) => btn.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newButton.click();
    await flushMicrotasks();

    expect(container.querySelector("[data-mobile-write-tabs]")).toBeNull();
    expect(container.querySelector(".editor-panel")).toBeTruthy();
    expect(container.querySelector(".preview-panel")).toBeTruthy();
    expect(
      container.querySelector('[data-editor-mode="vim"]')?.getAttribute("aria-pressed")
    ).toBe("true");
  });
});
