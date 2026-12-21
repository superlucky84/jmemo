export const MOBILE_BREAKPOINT_PX = 980;
export const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`;
export const COARSE_POINTER_MEDIA_QUERY = "(pointer: coarse)";

export type EditorMode = "plain" | "vim";

function safeMatchMedia(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }

  try {
    return window.matchMedia(query);
  } catch {
    return null;
  }
}

export function detectMobileViewport(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  const mql = safeMatchMedia(MOBILE_MEDIA_QUERY);
  if (mql) {
    return mql.matches;
  }

  return window.innerWidth > 0 && window.innerWidth < MOBILE_BREAKPOINT_PX;
}

export function detectCoarsePointer(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  const mql = safeMatchMedia(COARSE_POINTER_MEDIA_QUERY);
  if (mql) {
    return mql.matches;
  }

  return false;
}

export function detectPreferredEditorMode(): EditorMode {
  return detectMobileViewport() || detectCoarsePointer() ? "plain" : "vim";
}

export function subscribeMobileViewport(onChange: (isMobile: boolean) => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let lastValue = detectMobileViewport();
  const notifyIfChanged = () => {
    const nextValue = detectMobileViewport();
    if (nextValue !== lastValue) {
      lastValue = nextValue;
      onChange(nextValue);
    }
  };

  const mql = safeMatchMedia(MOBILE_MEDIA_QUERY);
  if (mql && typeof mql.addEventListener === "function") {
    mql.addEventListener("change", notifyIfChanged);
  }
  window.addEventListener("resize", notifyIfChanged);

  return () => {
    if (mql && typeof mql.removeEventListener === "function") {
      mql.removeEventListener("change", notifyIfChanged);
    }
    window.removeEventListener("resize", notifyIfChanged);
  };
}
