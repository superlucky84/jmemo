// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render } from "lithent";
import { VaultApp } from "../../src/app/vault-app";
import { encryptAes128EcbBase64 } from "../../src/features/vault/crypto/aes-ecb";
import type { VaultApi } from "../../src/features/vault/api/vault-api";
import type { VaultEntry, VaultEntryInput } from "../../src/features/vault/types";

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createMockVaultApi(initialEntries: VaultEntry[] = [], options = { authenticated: true }): VaultApi {
  let authenticated = options.authenticated;
  let store = [...initialEntries];
  let seq = 100;

  return {
    getAuthStatus: vi.fn(async () => ({
      ok: true as const,
      enabled: true,
      authenticated
    })),
    login: vi.fn(async () => {
      authenticated = true;
      return { ok: true as const, enabled: true, authenticated: true };
    }),
    logout: vi.fn(async () => {
      authenticated = false;
      return { ok: true as const, enabled: true, authenticated: false };
    }),
    listEntries: vi.fn(async () => [...store]),
    createEntry: vi.fn(async (payload) => {
      seq += 1;
      const entry: VaultEntry = {
        _id: String(seq).padStart(24, "0"),
        service: payload.service,
        category: payload.category ?? "",
        url: payload.url ?? "",
        username: payload.username ?? "",
        encryptedPassword: payload.encryptedPassword ?? "",
        memo: payload.memo ?? "",
        favorite: Boolean(payload.favorite),
        regdate: new Date().toISOString(),
        moddate: new Date().toISOString()
      };
      store = [entry, ...store];
      return entry;
    }),
    importEntries: vi.fn(async (items: VaultEntryInput[]) => {
      const created = items.map((payload: VaultEntryInput) => {
        seq += 1;
        return {
          _id: String(seq).padStart(24, "0"),
          service: payload.service,
          category: payload.category ?? "",
          url: payload.url ?? "",
          username: payload.username ?? "",
          encryptedPassword: payload.encryptedPassword ?? "",
          memo: payload.memo ?? "",
          favorite: Boolean(payload.favorite),
          regdate: new Date().toISOString(),
          moddate: new Date().toISOString()
        };
      });
      store = [...created, ...store];
      return { importedCount: created.length, items: created };
    }),
    updateEntry: vi.fn(async (payload) => {
      const index = store.findIndex((item) => item._id === payload.id);
      const updated = {
        ...store[index],
        ...payload
      };
      store[index] = updated;
      return updated;
    }),
    deleteEntry: vi.fn(async (id) => {
      store = store.filter((item) => item._id !== id);
      return { result: true };
    })
  };
}

describe("VaultApp behavior", () => {
  const secretKey = "mysecretkey12345";
  const encryptedPass = encryptAes128EcbBase64("OpenSesame!2026", secretKey);

  it("decrypts entries client-side when the 16-byte secret key is entered and encrypts new entries before saving", async () => {
    const api = createMockVaultApi([
      {
        _id: "000000000000000000000001",
        service: "gmail",
        category: "회사",
        url: "https://mail.google.com",
        username: "tester@example.com",
        encryptedPassword: encryptedPass,
        memo: "",
        favorite: false,
        regdate: new Date().toISOString(),
        moddate: new Date().toISOString()
      }
    ]);

    const root = document.createElement("div");
    render(<VaultApp api={api} />, root);
    await flushMicrotasks();

    expect(root.textContent).toContain("gmail");
    expect(root.textContent).not.toContain("OpenSesame!2026");

    // Enter 16-byte secret key
    const keyInput = root.querySelector(
      'input[placeholder*="16자리 시크릿키"]'
    ) as HTMLInputElement;
    expect(keyInput).toBeTruthy();
    keyInput.value = secretKey;
    keyInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(root.textContent).toContain("Unlocked (16/16 bytes)");

    // Click "보기" to reveal decrypted password
    const revealButton = [...root.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "보기"
    );
    expect(revealButton).toBeTruthy();
    revealButton?.click();
    await flushMicrotasks();

    expect(root.textContent).toContain("OpenSesame!2026");

    // Open Add form and create a new entry using plaintext mode
    const addButton = [...root.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("+ 항목 추가")
    );
    addButton?.click();
    await flushMicrotasks();

    const serviceInput = root.querySelector(
      'input[placeholder*="gmail, naver"]'
    ) as HTMLInputElement;
    serviceInput.value = "naver";
    serviceInput.dispatchEvent(new Event("input", { bubbles: true }));

    const plainPwInput = root.querySelector(
      'input[placeholder*="저장할 평문 비밀번호"]'
    ) as HTMLInputElement;
    plainPwInput.value = "NewPass#99";
    plainPwInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    const form = root.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushMicrotasks();

    const expectedEncrypted = encryptAes128EcbBase64("NewPass#99", secretKey);
    expect(api.createEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        service: "naver",
        encryptedPassword: expectedEncrypted
      })
    );
  });

  it("shows login gate when unauthenticated", async () => {
    const api = createMockVaultApi([], { authenticated: false });
    const root = document.createElement("div");
    render(<VaultApp api={api} />, root);
    await flushMicrotasks();

    expect(root.textContent).toContain("로그인 필요");
    expect(api.listEntries).not.toHaveBeenCalled();
  });
});
