import { describe, expect, it } from "vitest";
import { applyMarkdownSnippet } from "../../src/features/editor/markdown-toolbar";

describe("applyMarkdownSnippet", () => {
  it("prefixes current line for heading, bullet, and checkbox actions", () => {
    const h = applyMarkdownSnippet("hello", 0, 0, "heading");
    expect(h.nextValue).toBe("## hello");

    const b = applyMarkdownSnippet("line1\nline2", 6, 11, "bullet");
    expect(b.nextValue).toBe("line1\n- line2");

    const c = applyMarkdownSnippet("a\nb", 0, 3, "checkbox");
    expect(c.nextValue).toBe("- [ ] a\n- [ ] b");

    // Empty first line with cursor at 0 must not duplicate newline
    const emptyFirst = applyMarkdownSnippet("\nsecond", 0, 0, "heading");
    expect(emptyFirst.nextValue).toBe("## \nsecond");
    expect(emptyFirst.selectionStart).toBe(3);
  });

  it("wraps selection or inserts placeholder for inline code, code block, and link", () => {
    const inlineEmpty = applyMarkdownSnippet("", 0, 0, "inlineCode");
    expect(inlineEmpty.nextValue).toBe("`code`");
    expect(inlineEmpty.nextValue.slice(inlineEmpty.selectionStart, inlineEmpty.selectionEnd)).toBe("code");

    const inlineSelected = applyMarkdownSnippet("run pnpm test", 4, 13, "inlineCode");
    expect(inlineSelected.nextValue).toBe("run `pnpm test`");

    const block = applyMarkdownSnippet("intro", 5, 5, "codeBlock");
    expect(block.nextValue).toBe("intro\n```\ncode\n```");

    const linkSelected = applyMarkdownSnippet("docs", 0, 4, "link");
    expect(linkSelected.nextValue).toBe("[docs](https://)");
    expect(linkSelected.nextValue.slice(linkSelected.selectionStart, linkSelected.selectionEnd)).toBe("https://");
  });
});
