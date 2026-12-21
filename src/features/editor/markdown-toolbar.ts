export type MarkdownSnippetAction =
  | "heading"
  | "bullet"
  | "checkbox"
  | "inlineCode"
  | "codeBlock"
  | "link";

export type MarkdownSnippetResult = {
  nextValue: string;
  selectionStart: number;
  selectionEnd: number;
};

function prefixLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  prefix: string
): MarkdownSnippetResult {
  const lineStart =
    selectionStart === 0 ? 0 : value.lastIndexOf("\n", selectionStart - 1) + 1;
  const lineEndIndex = value.indexOf("\n", selectionEnd);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;

  const block = value.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const prefixed = lines.map((line) => `${prefix}${line}`).join("\n");

  const nextValue = `${value.slice(0, lineStart)}${prefixed}${value.slice(lineEnd)}`;
  const addedTotal = prefix.length * lines.length;
  const nextCursor = selectionEnd + addedTotal;

  return {
    nextValue,
    selectionStart: nextCursor,
    selectionEnd: nextCursor
  };
}

function wrapSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  before: string,
  after: string,
  placeholder: string
): MarkdownSnippetResult {
  const selected = value.slice(selectionStart, selectionEnd);
  const inner = selected || placeholder;
  const inserted = `${before}${inner}${after}`;
  const nextValue = `${value.slice(0, selectionStart)}${inserted}${value.slice(selectionEnd)}`;

  const innerStart = selectionStart + before.length;
  const innerEnd = innerStart + inner.length;

  return {
    nextValue,
    selectionStart: innerStart,
    selectionEnd: innerEnd
  };
}

export function applyMarkdownSnippet(
  value: string,
  rawStart: number,
  rawEnd: number,
  action: MarkdownSnippetAction
): MarkdownSnippetResult {
  const safeValue = String(value ?? "");
  const start = Math.max(0, Math.min(rawStart, safeValue.length));
  const end = Math.max(start, Math.min(rawEnd, safeValue.length));

  switch (action) {
    case "heading":
      return prefixLines(safeValue, start, end, "## ");
    case "bullet":
      return prefixLines(safeValue, start, end, "- ");
    case "checkbox":
      return prefixLines(safeValue, start, end, "- [ ] ");
    case "inlineCode":
      return wrapSelection(safeValue, start, end, "`", "`", "code");
    case "codeBlock": {
      const needsLeadingNewline = start > 0 && safeValue[start - 1] !== "\n";
      const prefix = needsLeadingNewline ? "\n```\n" : "```\n";
      return wrapSelection(safeValue, start, end, prefix, "\n```", "code");
    }
    case "link": {
      const selected = safeValue.slice(start, end);
      if (selected) {
        const inserted = `[${selected}](https://)`;
        const urlStart = start + selected.length + 3;
        return {
          nextValue: `${safeValue.slice(0, start)}${inserted}${safeValue.slice(end)}`,
          selectionStart: urlStart,
          selectionEnd: urlStart + "https://".length
        };
      }
      return wrapSelection(safeValue, start, end, "[", "](https://)", "text");
    }
  }
}
