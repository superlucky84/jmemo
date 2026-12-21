// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error untyped supertest package in test suite
import request from "supertest";
import { render } from "lithent";
// @ts-expect-error ESM server module without declaration file
import { createApp } from "../../server/app.mjs";
// @ts-expect-error ESM server module without declaration file
import { createMemoryNoteService } from "../../server/services/memory-note-service.mjs";
import { NotesApp } from "../../src/app/notes-app";
import { loadNoteDraft, saveNoteDraft } from "../../src/features/notes/draft-storage";

const activeUnmounts: Array<() => void> = [];

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for condition");
}

function mockViewport(width: number, coarse = false) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width
  });

  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes("max-width")
      ? width < 980
      : query.includes("pointer: coarse")
        ? coarse
        : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
}

function createExpressFetchAdapter(app: ReturnType<typeof createApp>) {
  return async function appFetch(input: RequestInfo | URL, init: RequestInit = {}) {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const path =
      raw.startsWith("http://") || raw.startsWith("https://")
        ? `${new URL(raw).pathname}${new URL(raw).search}`
        : raw;

    const method = (init.method ?? "GET").toLowerCase() as "get" | "post";
    let req = request(app)[method](path);

    if (init.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
      Object.entries(init.headers).forEach(([k, v]) => {
        req = req.set(k, String(v));
      });
    }

    if (typeof init.body === "string") {
      req = req.send(init.body);
    }

    const res = await req;
    const headers = new Headers();
    Object.entries(res.headers).forEach(([k, v]) => {
      if (v !== undefined) {
        headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
      }
    });

    const bodyText =
      res.body && typeof res.body === "object" && Object.keys(res.body).length > 0
        ? JSON.stringify(res.body)
        : String(res.text ?? "");

    return new Response(bodyText, { status: res.status, headers });
  };
}

afterEach(() => {
  while (activeUnmounts.length) {
    activeUnmounts.pop()?.();
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
  mockViewport(1280, false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 14 cross-phase integration (Mobile + Search + Viewer + Draft + Express)", () => {
  it("runs mobile create -> preview tab -> save -> URL reload -> checkbox toggle -> back -> body AND search end-to-end", async () => {
    mockViewport(390, true);
    const app = createApp({
      noteService: createMemoryNoteService(),
      readinessCheck: async () => ({ ok: true })
    });
    vi.stubGlobal("fetch", createExpressFetchAdapter(app));

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp />, container));
    await flush();

    // Start creating on mobile
    const newBtn = [...container.querySelectorAll(".button")].find(
      (b) => b.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newBtn.click();
    await flush();

    const inputs = container.querySelectorAll(".editor-panel .text-input");
    const titleInput = inputs[0] as HTMLInputElement;
    const tagsInput = inputs[1] as HTMLInputElement;
    const noteInput = container.querySelector(".note-input") as HTMLTextAreaElement;

    titleInput.value = "Launch Plan";
    titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    tagsInput.value = "release, mobile";
    tagsInput.dispatchEvent(new Event("input", { bubbles: true }));
    noteInput.value = "- [ ] Ship mobile UX\n- [ ] Verify search";
    noteInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    // Preview tab renders checklist
    const previewTab = container.querySelector('[data-mobile-tab="preview"]') as HTMLButtonElement;
    previewTab.click();
    await flush();
    expect(container.querySelector(".preview-panel")?.textContent).toContain("Ship mobile UX");

    // Save note
    const saveBtn = [...container.querySelectorAll(".button")].find(
      (b) => b.textContent?.trim() === "Save"
    ) as HTMLButtonElement;
    saveBtn.click();
    await waitFor(() => Boolean(new URLSearchParams(window.location.search).get("id")));

    // URL now carries ?id=<createdId>
    const createdId = new URLSearchParams(window.location.search).get("id");
    expect(createdId).toMatch(/^[0-9a-f]{24}$/);

    // Simulate reload at /?id=<createdId>
    activeUnmounts.pop()?.();
    container.innerHTML = "";
    activeUnmounts.push(render(<NotesApp />, container));
    await waitFor(() => container.querySelector(".viewer-title")?.textContent === "Launch Plan");

    expect(container.querySelector(".viewer-title")?.textContent).toBe("Launch Plan");

    // Toggle first checkbox in viewer -> persists to Express backend
    const checkbox = container.querySelector('input.task-checkbox[data-task-line="1"]') as HTMLInputElement;
    expect(checkbox).toBeTruthy();
    checkbox.click();
    await waitFor(() => container.textContent?.includes("체크리스트가 저장되었습니다.") ?? false);

    const verifyRes = await request(app).get(`/jnote/read/${createdId}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.note).toContain("- [x] Ship mobile UX");

    // Navigate back to list on mobile -> URL ?id cleared
    const backBtn = container.querySelector(".mobile-back-btn") as HTMLButtonElement;
    backBtn.click();
    await waitFor(() => new URLSearchParams(window.location.search).get("id") === null);

    // Search using body + tag AND query
    const searchInput = container.querySelector(".search-input") as HTMLInputElement;
    searchInput.value = "release Verify";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    const searchBtn = [...container.querySelectorAll(".button")].find(
      (b) => b.textContent?.trim() === "Search"
    ) as HTMLButtonElement;
    searchBtn.click();
    await waitFor(() => Boolean(container.querySelector(".list-snippet")?.textContent?.includes("Verify search")));

    expect(container.querySelectorAll(".list-item")).toHaveLength(1);
    expect(container.querySelector(".list-snippet")?.textContent).toContain("Verify search");
  });

  it("recovers local draft, saves to backend, clears localStorage draft, and rejects invalid sort key", async () => {
    const app = createApp({
      noteService: createMemoryNoteService(),
      readinessCheck: async () => ({ ok: true })
    });
    vi.stubGlobal("fetch", createExpressFetchAdapter(app));

    // Invalid sort parameter validation
    const invalidSortRes = await request(app).get("/jnote/read").query({ sort: "unknown" });
    expect(invalidSortRes.status).toBe(400);
    expect(invalidSortRes.body.error.code).toBe("VALIDATION_ERROR");

    // Draft recovery -> save -> cleared
    saveNoteDraft(null, {
      title: "Offline Draft",
      tags: "draft",
      note: "Saved after recovery"
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    activeUnmounts.push(render(<NotesApp />, container));
    await flush();

    const newBtn = [...container.querySelectorAll(".button")].find(
      (b) => b.textContent?.trim() === "New"
    ) as HTMLButtonElement;
    newBtn.click();
    await flush();

    (container.querySelector(".draft-restore-btn") as HTMLButtonElement).click();
    await flush();

    const saveBtn = [...container.querySelectorAll(".button")].find(
      (b) => b.textContent?.trim() === "Save"
    ) as HTMLButtonElement;
    saveBtn.click();
    await waitFor(() => loadNoteDraft(null) === null);

    expect(loadNoteDraft(null)).toBeNull();
    const listRes = await request(app).get("/jnote/read").query({ searchString: "recovery" });
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].title).toBe("Offline Draft");
  });
});
