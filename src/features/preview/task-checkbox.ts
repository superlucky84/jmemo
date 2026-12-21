const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])(.*)$/;

export type TaskToggleResult = {
  nextMarkdown: string;
  changed: boolean;
  checked: boolean;
};

/**
 * Toggles a markdown task list checkbox (`- [ ]` <-> `- [x]`) on a 1-based line number.
 */
export function toggleMarkdownTaskLine(
  markdown: string,
  lineNumber1Based: number
): TaskToggleResult {
  const normalized = String(markdown ?? "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const index = lineNumber1Based - 1;

  if (!Number.isInteger(lineNumber1Based) || index < 0 || index >= lines.length) {
    return { nextMarkdown: normalized, changed: false, checked: false };
  }

  const line = lines[index];
  const match = line.match(TASK_LINE_PATTERN);
  if (!match) {
    return { nextMarkdown: normalized, changed: false, checked: false };
  }

  const wasChecked = match[2].toLowerCase() === "x";
  const nextChecked = !wasChecked;
  lines[index] = `${match[1]}${nextChecked ? "x" : " "}${match[3]}${match[4]}`;

  return {
    nextMarkdown: lines.join("\n"),
    changed: true,
    checked: nextChecked
  };
}
