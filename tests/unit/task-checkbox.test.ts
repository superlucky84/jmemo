import { describe, expect, it } from "vitest";
import { renderMarkdownToHtml } from "../../src/features/preview/markdown-render";
import { toggleMarkdownTaskLine } from "../../src/features/preview/task-checkbox";

describe("task checkbox rendering & toggle (IC-16)", () => {
  it("toggles markdown task list lines accurately across list styles and indentation", () => {
    const md = [
      "# Todo",
      "- [ ] First item",
      "  - [x] Nested done",
      "1. [ ] Ordered task",
      "- Regular bullet"
    ].join("\n");

    const r1 = toggleMarkdownTaskLine(md, 2);
    expect(r1.changed).toBe(true);
    expect(r1.checked).toBe(true);
    expect(r1.nextMarkdown.split("\n")[1]).toBe("- [x] First item");

    const r2 = toggleMarkdownTaskLine(md, 3);
    expect(r2.changed).toBe(true);
    expect(r2.checked).toBe(false);
    expect(r2.nextMarkdown.split("\n")[2]).toBe("  - [ ] Nested done");

    const r3 = toggleMarkdownTaskLine(md, 4);
    expect(r3.changed).toBe(true);
    expect(r3.checked).toBe(true);
    expect(r3.nextMarkdown.split("\n")[3]).toBe("1. [x] Ordered task");

    // Non-task line and out-of-range line remain unchanged
    expect(toggleMarkdownTaskLine(md, 5).changed).toBe(false);
    expect(toggleMarkdownTaskLine(md, 99).changed).toBe(false);
  });

  it("renders task checkboxes with data-task-line, code copy button, and table scroll wrapper", () => {
    const html = renderMarkdownToHtml(
      [
        "- [ ] Alpha",
        "- [x] Beta",
        "",
        "```ts",
        "const a = 1;",
        "```",
        "",
        "| col1 | col2 |",
        "| --- | --- |",
        "| v1 | v2 |"
      ].join("\n")
    );

    expect(html).toContain('class="task-checkbox" data-task-line="1"');
    expect(html).toContain('class="task-checkbox" data-task-line="2" checked');
    expect(html).toContain('class="code-copy-btn" data-code-copy');
    expect(html).toContain('<div class="table-scroll">');
  });
});
