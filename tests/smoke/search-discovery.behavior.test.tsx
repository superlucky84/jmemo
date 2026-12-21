// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lithent";
import { NotesApp } from "../../src/app/notes-app";
import type { AuthStatus, NoteSummary } from "../../src/features/notes/types";

const activeUnmounts: Array<() => void> = [];

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

const sampleNotes: NoteSummary[] = [
  {
    _id: "000000000000000000000001",
    title: "Docker Guide",
    note: "compose up -d",
    snippet: "...compose up -d...",
    category: ["devops", "docker"],
    favorite: true,
    moddate: "2026-12-20T00:00:00.000Z"
  },
  {
    _id: "000000000000000000000002",
    title: "Grocery List",
    note: "milk and eggs",
    category: ["personal"],
    favorite: false,
    moddate: "2026-12-19T00:00:00.000Z"
  }
];

function createApi(overrides: Record<string, unknown> = {}) {
  const authOk: AuthStatus = { ok: true, enabled: false, authenticated: true };
  return {
    getAuthStatus: vi.fn(async () => authOk),
    login: vi.fn(async () => authOk),
    logout: vi.fn(async () => authOk),
    listNotes: vi.fn(async () => sampleNotes),
    listNotesPaged: vi.fn(async () => ({ items: sampleNotes, page: 1, pageSize: 30, total: 2, hasNext: false })),
    getNote: vi.fn(async (id: string) => {
      const found = sampleNotes.find((n) => n._id === id) ?? sampleNotes[0];
      return {
        _id: found._id,
        title: found.title,
        note: found.note ?? "",
        category: found.category
      };
    }),
    createNote: vi.fn(async () => sampleNotes[0]),
    updateNote: vi.fn(async () => sampleNotes[0]),
    deleteNote: vi.fn(async () => ({ result: true })),
    uploadImage: vi.fn(async () => ({ filepath: "images/20261221/a.png" })),
    ...overrides
  };
}

afterEach(() => {
  while (activeUnmounts.length) {
    activeUnmounts.pop()?.();
  }
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Phase 12 search, filters, snippets, and Quick Switcher", () => {
  it("debounces search input, clears with clear button, and renders highlighted snippet", async () => {
    vi.useFakeTimers();
    const listNotes = vi.fn(async () => sampleNotes);
    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ listNotes })} />, container));
    await flushMicrotasks();

    const searchInput = container.querySelector(".search-input") as HTMLInputElement;
    searchInput.value = "compose";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    // Debounce hasn't fired yet
    expect(listNotes).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(260);
    await flushMicrotasks();

    expect(listNotes).toHaveBeenLastCalledWith({ searchString: "compose" });
    expect(container.querySelector(".list-snippet mark")?.textContent).toBe("compose");

    // Clear button resets search
    const clearBtn = container.querySelector(".search-clear-btn") as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    await flushMicrotasks();
    expect(listNotes).toHaveBeenLastCalledWith({ searchString: "" });
  });

  it("filters by favorite toggle, tag chip, and sort select", async () => {
    const listNotes = vi.fn(async () => sampleNotes);
    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ listNotes })} />, container));
    await flushMicrotasks();

    expect(container.querySelectorAll(".list-item")).toHaveLength(2);

    // Favorite filter
    const favBtn = container.querySelector(".favorite-filter-btn") as HTMLButtonElement;
    favBtn.click();
    await flushMicrotasks();
    expect(container.querySelectorAll(".list-item")).toHaveLength(1);
    expect(container.querySelector(".list-item")?.textContent).toContain("Docker Guide");

    // Turn off favorite filter, click tag chip "personal"
    favBtn.click();
    await flushMicrotasks();
    const personalChip = container.querySelector('[data-tag-chip="personal"]') as HTMLButtonElement;
    personalChip.click();
    await flushMicrotasks();
    expect(container.querySelectorAll(".list-item")).toHaveLength(1);
    expect(container.querySelector(".list-item")?.textContent).toContain("Grocery List");

    // Change sort select
    const sortSelect = container.querySelector(".sort-select") as HTMLSelectElement;
    sortSelect.value = "title";
    sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
    expect(listNotes).toHaveBeenLastCalledWith({ searchString: "", sort: "title" });
  });

  it("opens Cmd/Ctrl+K Quick Switcher and navigates to selected note via keyboard", async () => {
    const getNote = vi.fn(async (id: string) => ({
      _id: id,
      title: "Grocery List",
      note: "milk and eggs",
      category: ["personal"]
    }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp api={createApi({ getNote })} />, container));
    await flushMicrotasks();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    await flushMicrotasks();

    expect(container.querySelector("[data-quick-switcher]")).toBeTruthy();

    const quickInput = container.querySelector(".quick-switcher-input") as HTMLInputElement;
    quickInput.value = "grocery";
    quickInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    quickInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flushMicrotasks();

    expect(container.querySelector("[data-quick-switcher]")).toBeNull();
    expect(getNote).toHaveBeenCalledWith("000000000000000000000002");
  });
});
