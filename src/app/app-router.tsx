import { mount, mountCallback } from "lithent";
import { state } from "lithent/helper";
import { NotesApp } from "./notes-app";
import { VaultApp } from "./vault-app";

function getCurrentPathname(): string {
  if (typeof window === "undefined") {
    return "/";
  }
  return window.location.pathname || "/";
}

function isVaultPath(pathname: string): boolean {
  return pathname === "/pw" || pathname.startsWith("/pw/");
}

export const AppRouter = mount((renew) => {
  const pathname = state(getCurrentPathname(), renew);

  const navigate = (nextPath: string) => {
    if (typeof window === "undefined") {
      pathname.v = nextPath;
      return;
    }

    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    pathname.v = nextPath;
  };

  mountCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handlePopState = () => {
      pathname.v = getCurrentPathname();
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  });

  return () => {
    if (isVaultPath(pathname.v)) {
      return <VaultApp onNavigate={navigate} />;
    }

    return <NotesApp onNavigate={navigate} />;
  };
});
