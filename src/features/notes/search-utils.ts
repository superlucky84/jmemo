import type { NoteSummary } from "./types";

export function parseQueryTokens(query: string): string[] {
  const raw = String(query ?? "").trim();
  if (!raw) {
    return [];
  }

  return [...new Set(raw.split(/[\s,;:]+/).map((token) => token.trim().toLowerCase()).filter(Boolean))];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function highlightMatchesHtml(text: string, query: string): string {
  const rawText = String(text ?? "");
  const tokens = parseQueryTokens(query).sort((a, b) => b.length - a.length);
  if (tokens.length === 0 || !rawText) {
    return escapeHtml(rawText);
  }

  const pattern = new RegExp(`(${tokens.map((t) => escapeRegExp(t)).join("|")})`, "gi");
  let output = "";
  let lastIndex = 0;

  for (const match of rawText.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    const matchText = match[0];
    if (!matchText) {
      continue;
    }

    if (matchIndex > lastIndex) {
      output += escapeHtml(rawText.slice(lastIndex, matchIndex));
    }
    output += `<mark class="rounded bg-amber-400/25 px-0.5 text-amber-100">${escapeHtml(matchText)}</mark>`;
    lastIndex = matchIndex + matchText.length;
  }

  if (lastIndex < rawText.length) {
    output += escapeHtml(rawText.slice(lastIndex));
  }

  return output;
}

export function extractTagCounts(notes: NoteSummary[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();

  for (const note of notes) {
    for (const tag of note.category) {
      const normalized = tag.trim().toLowerCase();
      if (!normalized) {
        continue;
      }
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function filterNotesForQuickSwitcher(notes: NoteSummary[], query: string): NoteSummary[] {
  const tokens = parseQueryTokens(query);
  if (tokens.length === 0) {
    return notes.slice(0, 12);
  }

  return notes
    .filter((note) => {
      const titleLower = (note.title ?? "").toLowerCase();
      const bodyLower = (note.note ?? "").toLowerCase();
      const tags = note.category.map((tag) => tag.toLowerCase());
      return tokens.every(
        (token) =>
          titleLower.includes(token) ||
          bodyLower.includes(token) ||
          tags.some((tag) => tag.includes(token))
      );
    })
    .slice(0, 12);
}
