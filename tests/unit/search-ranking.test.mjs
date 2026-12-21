import { describe, expect, it } from "vitest";
import {
  buildNoteSnippet,
  compareNotesWithOptions,
  matchesAllSearchTokens,
  normalizeSortKey,
  parseSearchTokens,
  scoreSearchMatch
} from "../../server/utils/note-utils.mjs";
import { createNoteService } from "../../server/services/note-service.mjs";
import { highlightMatchesHtml } from "../../src/features/notes/search-utils";

describe("full-text AND search utilities (IC-15)", () => {
  it("handles array searchString query params without throwing", () => {
    expect(parseSearchTokens(["Alpha", "Beta"])).toEqual(["alpha", "beta"]);
  });

  it("highlights snippet tokens without corrupting HTML entities", () => {
    const html = highlightMatchesHtml('const a = "amp & quot <tag>"', "quot a");
    expect(html).not.toContain("&qu<mark");
    expect(html).not.toContain("&<mark");
    expect(html).toContain("&quot;");
    expect(html).toContain("&amp;");
    expect(html).toContain("&lt;t<mark");
    expect(html).toContain("<mark class=\"rounded bg-amber-400/25 px-0.5 text-amber-100\">quot</mark>");
  });

  it("applies MongoDB $and/$or full-text filter and case-insensitive title collation in createNoteService", async () => {
    const calls = [];
    const docs = [
      { _id: "1", title: "zebra", note: "docker deploy body", category: ["ops"], favorite: false, moddate: new Date("2026-01-01") },
      { _id: "2", title: "Docker Guide", note: "deploy steps", category: ["infra"], favorite: false, moddate: new Date("2026-01-02") }
    ];

    const MockModel = {
      find(filter) {
        calls.push({ method: "find", filter });
        const chain = {
          sort(sortSpec) {
            calls.push({ method: "sort", sortSpec });
            return chain;
          },
          collation(colSpec) {
            calls.push({ method: "collation", colSpec });
            return chain;
          },
          skip() {
            return chain;
          },
          limit() {
            return chain;
          },
          async lean() {
            return docs;
          }
        };
        return chain;
      },
      async countDocuments() {
        return docs.length;
      }
    };

    const service = createNoteService({ JmemoModel: MockModel });

    // Search builds $and across title/category/note and returns weighted order + snippet
    const searched = await service.listNotes({ searchString: "docker deploy" });
    expect(calls[0].filter.$and).toHaveLength(2);
    expect(searched[0].title).toBe("Docker Guide");
    expect(searched[0].snippet).toContain("deploy");

    // sort=title without search applies case-insensitive collation
    calls.length = 0;
    await service.listNotes({ sort: "title" });
    expect(calls.some((c) => c.method === "collation" && c.colSpec.strength === 2)).toBe(true);
  });
  it("matches all tokens across title, category, and body case-insensitively", () => {
    const note = {
      title: "Redis Caching",
      category: ["backend", "perf"],
      note: "Use TTL eviction with sentinel failover."
    };

    expect(matchesAllSearchTokens(note, ["redis", "sentinel"])).toBe(true);
    expect(matchesAllSearchTokens(note, ["back", "ttl"])).toBe(true);
    expect(matchesAllSearchTokens(note, ["redis", "postgres"])).toBe(false);
  });

  it("ranks title match > tag match > body-only match", () => {
    const tokens = ["nginx"];
    const titleHit = { _id: "1", title: "Nginx Setup", category: [], note: "guide", favorite: false, moddate: "2026-01-01T00:00:00.000Z" };
    const tagHit = { _id: "2", title: "Web Server", category: ["nginx"], note: "guide", favorite: false, moddate: "2026-01-02T00:00:00.000Z" };
    const bodyHit = { _id: "3", title: "Random Memo", category: [], note: "configure nginx proxy", favorite: false, moddate: "2026-01-03T00:00:00.000Z" };

    expect(scoreSearchMatch(titleHit, tokens)).toBeGreaterThan(scoreSearchMatch(tagHit, tokens));
    expect(scoreSearchMatch(tagHit, tokens)).toBeGreaterThan(scoreSearchMatch(bodyHit, tokens));

    const sorted = [bodyHit, tagHit, titleHit].sort((a, b) =>
      compareNotesWithOptions(a, b, { tokens, sortKey: "moddate" })
    );
    expect(sorted.map((n) => n._id)).toEqual(["1", "2", "3"]);
  });

  it("extracts contextual snippet around matched body token", () => {
    const longBody = `${"a".repeat(60)} deploying kubernetes cluster safely ${"b".repeat(80)}`;
    const snippet = buildNoteSnippet(longBody, ["kubernetes"], 80);

    expect(snippet).toBeTruthy();
    expect(snippet).toContain("kubernetes");
    expect(snippet?.startsWith("...")).toBe(true);
    expect(snippet?.endsWith("...")).toBe(true);

    expect(buildNoteSnippet("hello world", ["missing"])).toBeUndefined();
  });

  it("validates allowed sort keys", () => {
    expect(normalizeSortKey(undefined)).toBe("moddate");
    expect(normalizeSortKey("regdate")).toBe("regdate");
    expect(normalizeSortKey("TITLE")).toBe("title");
    expect(normalizeSortKey("invalid")).toBeNull();
  });
});
