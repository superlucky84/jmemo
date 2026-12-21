export function formatShortDate(iso?: string, nowMs = Date.now()): string {
  if (!iso) {
    return "";
  }

  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return "";
  }

  const diffMs = nowMs - parsed;
  if (diffMs >= 0 && diffMs < 60_000) {
    return "방금";
  }
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}분 전`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}시간 전`;
  }
  if (diffMs >= 86_400_000 && diffMs < 7 * 86_400_000) {
    return `${Math.floor(diffMs / 86_400_000)}일 전`;
  }

  const d = new Date(parsed);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
