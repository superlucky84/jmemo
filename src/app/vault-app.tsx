import { mount, mountCallback } from "lithent";
import { state } from "lithent/helper";
import { NotesApiError } from "../features/notes/api/notes-api";
import { vaultApi, type VaultApi } from "../features/vault/api/vault-api";
import {
  AES_128_KEY_BYTES,
  decryptAes128EcbBase64,
  encryptAes128EcbBase64,
  getUtf8ByteLength,
  isLikelyAesBase64Ciphertext,
  isValidAes128Key,
  tryDecryptAes128EcbBase64
} from "../features/vault/crypto/aes-ecb";
import { parseVaultText } from "../features/vault/parser/parse-vault-text";
import type { VaultEntry, VaultEntryInput } from "../features/vault/types";

type PasswordInputMode = "plaintext" | "ciphertext";
type PanelMode = "none" | "form" | "import" | "tool";

function toDisplayError(error: unknown): string {
  if (error instanceof NotesApiError) {
    return `${error.code}: ${error.message}`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function truncateCiphertext(cipher: string): string {
  if (cipher.length <= 28) {
    return cipher;
  }
  return `${cipher.slice(0, 14)}...${cipher.slice(-8)}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === "undefined") {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }

  return copied;
}

export const VaultApp = mount<{ api?: VaultApi; onNavigate?: (path: string) => void }>(
  (renew, props) => {
    const api = props.api ?? vaultApi;

    // Auth state
    const authLoading = state(true, renew);
    const authEnabled = state(true, renew);
    const authenticated = state(false, renew);
    const authPassword = state("", renew);

    // Data & UI state
    const loading = state(false, renew);
    const saving = state(false, renew);
    const entries = state<VaultEntry[]>([], renew);
    const searchText = state("", renew);
    const selectedCategory = state("ALL", renew);
    const errorMessage = state("", renew);
    const statusMessage = state("", renew);
    const copiedBadgeKey = state("", renew);

    // Client-side AES-128-ECB secret key (in memory only)
    const secretKey = state("", renew);
    const showSecretKey = state(false, renew);
    const revealAll = state(false, renew);
    const revealedIds = state<Record<string, boolean>>({}, renew);

    // Active sub-panel
    const panelMode = state<PanelMode>("none", renew);

    // Create / Edit form state
    const editingId = state<string | null>(null, renew);
    const formService = state("", renew);
    const formCategory = state("", renew);
    const formUrl = state("", renew);
    const formUsername = state("", renew);
    const formMemo = state("", renew);
    const formPasswordMode = state<PasswordInputMode>("plaintext", renew);
    const formPlainPassword = state("", renew);
    const formEncryptedPassword = state("", renew);

    // Bulk import state
    const importText = state("", renew);
    const importPreview = state<VaultEntryInput[]>([], renew);
    const importing = state(false, renew);

    // AES quick tool state
    const toolPlaintext = state("", renew);
    const toolCiphertext = state("", renew);
    const toolError = state("", renew);

    let copiedTimer: number | null = null;

    const showCopiedFeedback = (key: string, label: string) => {
      copiedBadgeKey.v = key;
      statusMessage.v = `${label} 클립보드에 복사되었습니다.`;
      errorMessage.v = "";

      if (copiedTimer !== null && typeof window !== "undefined") {
        window.clearTimeout(copiedTimer);
      }

      if (typeof window !== "undefined") {
        copiedTimer = window.setTimeout(() => {
          copiedBadgeKey.v = "";
          copiedTimer = null;
        }, 1800);
      }
    };

    const handleCopy = async (text: string, key: string, label: string) => {
      const ok = await copyTextToClipboard(text);
      if (ok) {
        showCopiedFeedback(key, label);
      } else {
        errorMessage.v = "클립보드 복사에 실패했습니다.";
      }
    };

    const handleApiFailure = (error: unknown) => {
      if (error instanceof NotesApiError && error.status === 401) {
        authenticated.v = false;
        errorMessage.v = "로그인이 필요합니다.";
        statusMessage.v = "";
        return;
      }

      errorMessage.v = toDisplayError(error);
    };

    const canAccessVault = () => !authEnabled.v || authenticated.v;

    const loadEntries = async () => {
      if (!canAccessVault()) {
        return;
      }

      loading.v = true;
      errorMessage.v = "";

      try {
        entries.v = await api.listEntries();
      } catch (error) {
        handleApiFailure(error);
      } finally {
        loading.v = false;
      }
    };

    const loadAuthStatus = async () => {
      authLoading.v = true;

      try {
        const status = await api.getAuthStatus();
        authEnabled.v = status.enabled;
        authenticated.v = status.authenticated;

        if (!status.enabled || status.authenticated) {
          await loadEntries();
        }
      } catch (error) {
        handleApiFailure(error);
      } finally {
        authLoading.v = false;
      }
    };

    const login = async () => {
      if (!authPassword.v.trim()) {
        errorMessage.v = "비밀번호를 입력하세요.";
        return;
      }

      errorMessage.v = "";
      statusMessage.v = "";

      try {
        const result = await api.login(authPassword.v);
        authEnabled.v = result.enabled;
        authenticated.v = result.authenticated;
        authPassword.v = "";
        statusMessage.v = "로그인되었습니다.";
        await loadEntries();
      } catch (error) {
        errorMessage.v = toDisplayError(error);
      }
    };

    const logout = async () => {
      try {
        const result = await api.logout();
        authEnabled.v = result.enabled;
        authenticated.v = result.authenticated;
        entries.v = [];
        secretKey.v = "";
        revealedIds.v = {};
        revealAll.v = false;
        panelMode.v = "none";
        statusMessage.v = "로그아웃되었습니다.";
      } catch (error) {
        errorMessage.v = toDisplayError(error);
      }
    };

    const resetForm = () => {
      editingId.v = null;
      formService.v = "";
      formCategory.v = "";
      formUrl.v = "";
      formUsername.v = "";
      formMemo.v = "";
      formPlainPassword.v = "";
      formEncryptedPassword.v = "";
      formPasswordMode.v = isValidAes128Key(secretKey.v) ? "plaintext" : "ciphertext";
    };

    const openCreateForm = () => {
      resetForm();
      panelMode.v = "form";
      errorMessage.v = "";
      statusMessage.v = "";
    };

    const openEditForm = (entry: VaultEntry) => {
      editingId.v = entry._id;
      formService.v = entry.service;
      formCategory.v = entry.category;
      formUrl.v = entry.url;
      formUsername.v = entry.username;
      formMemo.v = entry.memo;
      formEncryptedPassword.v = entry.encryptedPassword;

      if (entry.encryptedPassword && isValidAes128Key(secretKey.v)) {
        const decrypted = tryDecryptAes128EcbBase64(entry.encryptedPassword, secretKey.v);
        if (decrypted.ok) {
          formPasswordMode.v = "plaintext";
          formPlainPassword.v = decrypted.value;
        } else {
          formPasswordMode.v = "ciphertext";
          formPlainPassword.v = "";
        }
      } else if (!entry.encryptedPassword && isValidAes128Key(secretKey.v)) {
        formPasswordMode.v = "plaintext";
        formPlainPassword.v = "";
      } else {
        formPasswordMode.v = "ciphertext";
        formPlainPassword.v = "";
      }

      panelMode.v = "form";
      errorMessage.v = "";
      statusMessage.v = "";
    };

    const closePanel = () => {
      panelMode.v = "none";
      editingId.v = null;
    };

    const saveForm = async () => {
      const trimmedService = formService.v.trim();
      if (!trimmedService) {
        errorMessage.v = "서비스 이름을 입력하세요.";
        return;
      }

      let encryptedPasswordToSave = formEncryptedPassword.v.trim();

      if (formPasswordMode.v === "plaintext") {
        const rawPlain = formPlainPassword.v;
        if (rawPlain.length > 0) {
          if (!isValidAes128Key(secretKey.v)) {
            errorMessage.v =
              "평문 비밀번호를 암호화하려면 상단에 16바이트 시크릿키를 먼저 입력하거나, 'Base64 직접 입력' 모드를 사용하세요.";
            return;
          }

          try {
            encryptedPasswordToSave = encryptAes128EcbBase64(rawPlain, secretKey.v);
          } catch (error) {
            errorMessage.v = toDisplayError(error);
            return;
          }
        } else {
          encryptedPasswordToSave = "";
        }
      } else if (encryptedPasswordToSave && !isLikelyAesBase64Ciphertext(encryptedPasswordToSave)) {
        errorMessage.v =
          "유효한 AES-128 Base64 암호문 형식이 아닙니다 (16바이트 배수의 Base64 문자열이어야 합니다).";
        return;
      }

      saving.v = true;
      errorMessage.v = "";
      statusMessage.v = "";

      try {
        if (editingId.v) {
          await api.updateEntry({
            id: editingId.v,
            service: trimmedService,
            category: formCategory.v.trim(),
            url: formUrl.v.trim(),
            username: formUsername.v.trim(),
            encryptedPassword: encryptedPasswordToSave,
            memo: formMemo.v.trim()
          });
          statusMessage.v = `'${trimmedService}' 항목이 수정되었습니다.`;
        } else {
          await api.createEntry({
            service: trimmedService,
            category: formCategory.v.trim(),
            url: formUrl.v.trim(),
            username: formUsername.v.trim(),
            encryptedPassword: encryptedPasswordToSave,
            memo: formMemo.v.trim()
          });
          statusMessage.v = `'${trimmedService}' 항목이 추가되었습니다.`;
        }

        closePanel();
        await loadEntries();
      } catch (error) {
        handleApiFailure(error);
      } finally {
        saving.v = false;
      }
    };

    const toggleFavorite = async (entry: VaultEntry) => {
      errorMessage.v = "";
      try {
        await api.updateEntry({
          id: entry._id,
          favorite: !entry.favorite
        });
        await loadEntries();
      } catch (error) {
        handleApiFailure(error);
      }
    };

    const deleteEntry = async (entry: VaultEntry) => {
      const label = entry.username ? `${entry.service} (${entry.username})` : entry.service;
      if (typeof window !== "undefined" && !window.confirm(`'${label}' 항목을 삭제할까요?`)) {
        return;
      }

      errorMessage.v = "";
      statusMessage.v = "";

      try {
        await api.deleteEntry(entry._id);
        statusMessage.v = `'${label}' 항목이 삭제되었습니다.`;
        await loadEntries();
      } catch (error) {
        handleApiFailure(error);
      }
    };

    const toggleRevealItem = (id: string) => {
      revealedIds.v = {
        ...revealedIds.v,
        [id]: !revealedIds.v[id]
      };
    };

    const updateImportPreview = (raw: string) => {
      importText.v = raw;
      importPreview.v = parseVaultText(raw);
    };

    const removeImportPreviewRow = (index: number) => {
      importPreview.v = importPreview.v.filter((_, idx) => idx !== index);
    };

    const runBulkImport = async () => {
      if (importPreview.v.length === 0) {
        errorMessage.v = "가져올 항목이 없습니다.";
        return;
      }

      importing.v = true;
      errorMessage.v = "";
      statusMessage.v = "";

      try {
        const result = await api.importEntries(importPreview.v);
        statusMessage.v = `${result.importedCount}개 항목을 일괄 저장했습니다.`;
        importText.v = "";
        importPreview.v = [];
        panelMode.v = "none";
        await loadEntries();
      } catch (error) {
        handleApiFailure(error);
      } finally {
        importing.v = false;
      }
    };

    const runToolEncrypt = () => {
      toolError.v = "";
      if (!isValidAes128Key(secretKey.v)) {
        toolError.v = "상단에 16바이트 시크릿키를 먼저 입력하세요.";
        return;
      }
      try {
        toolCiphertext.v = encryptAes128EcbBase64(toolPlaintext.v, secretKey.v);
      } catch (error) {
        toolError.v = toDisplayError(error);
      }
    };

    const runToolDecrypt = () => {
      toolError.v = "";
      if (!isValidAes128Key(secretKey.v)) {
        toolError.v = "상단에 16바이트 시크릿키를 먼저 입력하세요.";
        return;
      }
      try {
        toolPlaintext.v = decryptAes128EcbBase64(toolCiphertext.v, secretKey.v);
      } catch (error) {
        toolError.v = toDisplayError(error);
      }
    };

    const navigateToNotes = () => {
      if (props.onNavigate) {
        props.onNavigate("/");
        return;
      }
      if (typeof window !== "undefined") {
        window.location.href = "/";
      }
    };

    mountCallback(() => {
      void loadAuthStatus();

      return () => {
        if (copiedTimer !== null && typeof window !== "undefined") {
          window.clearTimeout(copiedTimer);
        }
      };
    });

    return () => {
      const inputClass =
        "border border-slate-600 bg-slate-900 text-slate-100 placeholder:text-slate-400 rounded-lg px-3 py-2 text-sm outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30";
      const buttonBaseClass =
        "rounded-lg border px-3 py-2 text-sm transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-60";
      const buttonClass = `${buttonBaseClass} border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700`;
      const buttonSmallClass =
        "rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 transition cursor-pointer hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60";
      const buttonPrimaryClass = `${buttonBaseClass} border-blue-500 bg-blue-500 text-slate-50 hover:bg-blue-400`;
      const buttonDangerSmallClass =
        "rounded-md border border-rose-500/70 bg-transparent px-2.5 py-1 text-xs text-rose-300 transition cursor-pointer hover:bg-rose-500/15";
      const scrollAreaClass =
        "overscroll-contain [-webkit-overflow-scrolling:touch] [scrollbar-width:thin] [scrollbar-color:#4e648f_#1a2538]";

      const keyByteLength = getUtf8ByteLength(secretKey.v);
      const keyUnlocked = keyByteLength === AES_128_KEY_BYTES;

      const categories = [...new Set(entries.v.map((item) => item.category).filter(Boolean))];

      const normalizedQuery = searchText.v.trim().toLowerCase();
      const queryTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

      const filteredEntries = entries.v.filter((item) => {
        if (selectedCategory.v === "FAVORITE" && !item.favorite) {
          return false;
        }
        if (
          selectedCategory.v !== "ALL" &&
          selectedCategory.v !== "FAVORITE" &&
          item.category !== selectedCategory.v
        ) {
          return false;
        }

        if (queryTokens.length === 0) {
          return true;
        }

        const haystack = [item.service, item.category, item.url, item.username, item.memo]
          .join(" ")
          .toLowerCase();
        return queryTokens.every((token) => haystack.includes(token));
      });

      const liveEncryptedPreview =
        formPasswordMode.v === "plaintext" && formPlainPassword.v.length > 0 && keyUnlocked
          ? (() => {
              try {
                return encryptAes128EcbBase64(formPlainPassword.v, secretKey.v);
              } catch {
                return "";
              }
            })()
          : "";

      return (
        <div className="vault-shell flex h-full min-h-[100dvh] flex-col overflow-hidden text-slate-100">
          {/* Top Header */}
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-5 py-3.5 backdrop-blur">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className={buttonSmallClass}
                onClick={navigateToNotes}
                title="메모로 돌아가기"
              >
                ← jmemo
              </button>
              <div>
                <h1 className="text-xl font-semibold tracking-wide text-slate-100">
                  jmemo <span className="text-blue-400">/pw</span>
                </h1>
                <p className="text-xs text-slate-400">
                  AES-128-ECB · PKCS5Padding · Base64 (시크릿키는 브라우저 메모리에서만 사용)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!authLoading.v && authEnabled.v && authenticated.v ? (
                <button type="button" className={buttonSmallClass} onClick={logout}>
                  Logout
                </button>
              ) : null}
              {!authLoading.v && !authEnabled.v ? (
                <span className="rounded-full border border-amber-700/70 bg-amber-950/50 px-2.5 py-1 text-xs text-amber-200">
                  Auth disabled
                </span>
              ) : null}
            </div>
          </header>

          {/* Main scrollable body */}
          <main className={`flex-1 overflow-auto p-4 md:p-6 ${scrollAreaClass}`}>
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
              {errorMessage.v ? (
                <div className="rounded-lg border border-rose-800 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
                  {errorMessage.v}
                </div>
              ) : null}
              {statusMessage.v ? (
                <div className="rounded-lg border border-emerald-800 bg-emerald-950/45 px-3.5 py-2.5 text-sm text-emerald-200">
                  {statusMessage.v}
                </div>
              ) : null}

              {authLoading.v ? (
                <div className="rounded-xl border border-slate-700 bg-slate-900/80 p-6 text-center text-sm text-slate-400">
                  인증 상태 확인 중...
                </div>
              ) : null}

              {!authLoading.v && authEnabled.v && !authenticated.v ? (
                <section className="mx-auto mt-8 w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/90 p-6 shadow-xl">
                  <h2 className="text-lg font-semibold text-slate-100">로그인 필요</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    암호 목록 조회 및 관리를 위해 jmemo 비밀번호로 로그인하세요.
                  </p>
                  <form
                    className="mt-4 flex flex-col gap-3"
                    onSubmit={(event: Event) => {
                      event.preventDefault();
                      void login();
                    }}
                  >
                    <input
                      className={inputClass}
                      type="password"
                      placeholder="AUTH_PASSWORD 입력"
                      value={authPassword.v}
                      onInput={(event: InputEvent) => {
                        authPassword.v = (event.target as HTMLInputElement).value;
                      }}
                    />
                    <button className={buttonPrimaryClass} type="submit">
                      Login
                    </button>
                  </form>
                </section>
              ) : null}

              {!authLoading.v && canAccessVault() ? (
                <>
                  {/* Secret Key Bar */}
                  <section className="rounded-2xl border border-slate-700 bg-slate-900/90 p-4 shadow-lg">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <strong className="text-sm font-semibold text-slate-100">
                          시크릿키 (16 bytes)
                        </strong>
                        {keyUnlocked ? (
                          <span className="rounded-full border border-emerald-600/70 bg-emerald-950/70 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                            Unlocked ({keyByteLength}/16 bytes)
                          </span>
                        ) : (
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                              keyByteLength > 0
                                ? "border-amber-600/70 bg-amber-950/70 text-amber-200"
                                : "border-slate-600 bg-slate-800 text-slate-300"
                            }`}
                          >
                            Locked ({keyByteLength}/16 bytes)
                          </span>
                        )}
                      </div>

                      {keyUnlocked ? (
                        <button
                          type="button"
                          className={buttonSmallClass}
                          onClick={() => {
                            revealAll.v = !revealAll.v;
                          }}
                        >
                          {revealAll.v ? "전체 숨기기" : "전체 평문 보기"}
                        </button>
                      ) : null}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <input
                        className={`min-w-[220px] flex-1 font-mono ${inputClass}`}
                        type={showSecretKey.v ? "text" : "password"}
                        placeholder="16자리 시크릿키 입력 (입력 즉시 아래 목록이 브라우저에서 복호화됩니다)"
                        value={secretKey.v}
                        onInput={(event: InputEvent) => {
                          secretKey.v = (event.target as HTMLInputElement).value;
                        }}
                      />
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() => {
                          showSecretKey.v = !showSecretKey.v;
                        }}
                      >
                        {showSecretKey.v ? "키 숨김" : "키 보기"}
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={!secretKey.v}
                        onClick={() => {
                          secretKey.v = "";
                          revealAll.v = false;
                          revealedIds.v = {};
                        }}
                      >
                        초기화
                      </button>
                    </div>
                  </section>

                  {/* Search & Actions Toolbar */}
                  <section className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-[240px] flex-1 items-center gap-2">
                      <input
                        className={`w-full max-w-md ${inputClass}`}
                        placeholder="서비스, 아이디, 카테고리, URL, 메모 검색..."
                        value={searchText.v}
                        onInput={(event: InputEvent) => {
                          searchText.v = (event.target as HTMLInputElement).value;
                        }}
                      />
                      {searchText.v ? (
                        <button
                          type="button"
                          className={buttonSmallClass}
                          onClick={() => {
                            searchText.v = "";
                          }}
                        >
                          지우기
                        </button>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={panelMode.v === "tool" ? buttonPrimaryClass : buttonClass}
                        onClick={() => {
                          panelMode.v = panelMode.v === "tool" ? "none" : "tool";
                          toolError.v = "";
                        }}
                      >
                        AES 도구
                      </button>
                      <button
                        type="button"
                        className={panelMode.v === "import" ? buttonPrimaryClass : buttonClass}
                        onClick={() => {
                          panelMode.v = panelMode.v === "import" ? "none" : "import";
                        }}
                      >
                        일괄 가져오기
                      </button>
                      <button type="button" className={buttonPrimaryClass} onClick={openCreateForm}>
                        + 항목 추가
                      </button>
                    </div>
                  </section>

                  {/* Category Filter Chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className={`rounded-full border px-3 py-1 text-xs transition cursor-pointer ${
                        selectedCategory.v === "ALL"
                          ? "border-blue-400 bg-blue-500/20 text-blue-200"
                          : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                      onClick={() => {
                        selectedCategory.v = "ALL";
                      }}
                    >
                      전체 ({entries.v.length})
                    </button>
                    <button
                      type="button"
                      className={`rounded-full border px-3 py-1 text-xs transition cursor-pointer ${
                        selectedCategory.v === "FAVORITE"
                          ? "border-amber-400 bg-amber-500/20 text-amber-200"
                          : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                      onClick={() => {
                        selectedCategory.v = "FAVORITE";
                      }}
                    >
                      ★ 즐겨찾기 ({entries.v.filter((item) => item.favorite).length})
                    </button>
                    {categories.map((cat) => (
                      <button
                        type="button"
                        key={cat}
                        className={`rounded-full border px-3 py-1 text-xs transition cursor-pointer ${
                          selectedCategory.v === cat
                            ? "border-blue-400 bg-blue-500/20 text-blue-200"
                            : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                        }`}
                        onClick={() => {
                          selectedCategory.v = cat;
                        }}
                      >
                        {cat} ({entries.v.filter((item) => item.category === cat).length})
                      </button>
                    ))}
                  </div>

                  {/* Quick AES-128-ECB Tool Drawer */}
                  {panelMode.v === "tool" ? (
                    <section className="rounded-2xl border border-blue-800/70 bg-slate-900/95 p-4 shadow-lg">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-semibold text-slate-100">
                            AES-128-ECB 빠른 암호화 / 복호화 도구
                          </h2>
                          <p className="text-xs text-slate-400">
                            devglan과 동일한 방식(AES-128 / ECB / PKCS5Padding / UTF-8 / Base64)으로
                            브라우저에서 즉시 변환합니다.
                          </p>
                        </div>
                        <button type="button" className={buttonSmallClass} onClick={closePanel}>
                          닫기
                        </button>
                      </div>

                      {toolError.v ? (
                        <div className="mt-3 rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                          {toolError.v}
                        </div>
                      ) : null}

                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <label className="text-xs font-medium text-slate-300">평문 (UTF-8)</label>
                          <textarea
                            className={`min-h-24 font-mono ${inputClass}`}
                            placeholder="암호화할 평문 입력..."
                            value={toolPlaintext.v}
                            onInput={(event: InputEvent) => {
                              toolPlaintext.v = (event.target as HTMLTextAreaElement).value;
                            }}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              className={buttonPrimaryClass}
                              onClick={runToolEncrypt}
                            >
                              암호화 →
                            </button>
                            <button
                              type="button"
                              className={buttonSmallClass}
                              disabled={!toolPlaintext.v}
                              onClick={() => {
                                void handleCopy(toolPlaintext.v, "tool-plain", "평문이");
                              }}
                            >
                              평문 복사
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label className="text-xs font-medium text-slate-300">
                            암호문 (Base64)
                          </label>
                          <textarea
                            className={`min-h-24 font-mono ${inputClass}`}
                            placeholder="복호화할 Base64 암호문 입력..."
                            value={toolCiphertext.v}
                            onInput={(event: InputEvent) => {
                              toolCiphertext.v = (event.target as HTMLTextAreaElement).value;
                            }}
                          />
                          <div className="flex gap-2">
                            <button type="button" className={buttonClass} onClick={runToolDecrypt}>
                              ← 복호화
                            </button>
                            <button
                              type="button"
                              className={buttonSmallClass}
                              disabled={!toolCiphertext.v}
                              onClick={() => {
                                void handleCopy(toolCiphertext.v, "tool-cipher", "암호문이");
                              }}
                            >
                              암호문 복사
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>
                  ) : null}

                  {/* Add / Edit Entry Form */}
                  {panelMode.v === "form" ? (
                    <section className="rounded-2xl border border-blue-800/70 bg-slate-900/95 p-4 shadow-lg">
                      <div className="flex items-center justify-between">
                        <h2 className="text-base font-semibold text-slate-100">
                          {editingId.v ? "항목 수정" : "새 암호 항목 추가"}
                        </h2>
                        <button type="button" className={buttonSmallClass} onClick={closePanel}>
                          취소
                        </button>
                      </div>

                      <form
                        className="mt-3 flex flex-col gap-3"
                        onSubmit={(event: Event) => {
                          event.preventDefault();
                          void saveForm();
                        }}
                      >
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          <label className="flex flex-col gap-1 text-xs text-slate-300">
                            서비스 / 사이트 *
                            <input
                              className={inputClass}
                              placeholder="예: gmail, naver, joinsflow"
                              value={formService.v}
                              onInput={(event: InputEvent) => {
                                formService.v = (event.target as HTMLInputElement).value;
                              }}
                            />
                          </label>

                          <label className="flex flex-col gap-1 text-xs text-slate-300">
                            카테고리 (선택)
                            <input
                              className={inputClass}
                              list="vault-category-suggestions"
                              placeholder="예: 회사, 개인, 개발"
                              value={formCategory.v}
                              onInput={(event: InputEvent) => {
                                formCategory.v = (event.target as HTMLInputElement).value;
                              }}
                            />
                            <datalist id="vault-category-suggestions">
                              {categories.map((cat) => (
                                <option key={cat} value={cat} />
                              ))}
                            </datalist>
                          </label>

                          <label className="flex flex-col gap-1 text-xs text-slate-300">
                            아이디 / 이메일 (선택)
                            <input
                              className={inputClass}
                              placeholder="예: user@gmail.com"
                              value={formUsername.v}
                              onInput={(event: InputEvent) => {
                                formUsername.v = (event.target as HTMLInputElement).value;
                              }}
                            />
                          </label>

                          <label className="flex flex-col gap-1 text-xs text-slate-300">
                            URL (선택)
                            <input
                              className={inputClass}
                              placeholder="예: https://..."
                              value={formUrl.v}
                              onInput={(event: InputEvent) => {
                                formUrl.v = (event.target as HTMLInputElement).value;
                              }}
                            />
                          </label>
                        </div>

                        <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-300">비밀번호</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                className={`rounded-md border px-2.5 py-1 text-xs cursor-pointer ${
                                  formPasswordMode.v === "plaintext"
                                    ? "border-blue-500 bg-blue-500/20 text-blue-200"
                                    : "border-slate-700 bg-slate-900 text-slate-400"
                                }`}
                                onClick={() => {
                                  formPasswordMode.v = "plaintext";
                                }}
                              >
                                평문 입력 (자동 암호화)
                              </button>
                              <button
                                type="button"
                                className={`rounded-md border px-2.5 py-1 text-xs cursor-pointer ${
                                  formPasswordMode.v === "ciphertext"
                                    ? "border-blue-500 bg-blue-500/20 text-blue-200"
                                    : "border-slate-700 bg-slate-900 text-slate-400"
                                }`}
                                onClick={() => {
                                  formPasswordMode.v = "ciphertext";
                                }}
                              >
                                Base64 암호문 직접 입력
                              </button>
                            </div>
                          </div>

                          {formPasswordMode.v === "plaintext" ? (
                            <div className="mt-2.5 flex flex-col gap-2">
                              <input
                                className={`font-mono ${inputClass}`}
                                type="text"
                                placeholder="저장할 평문 비밀번호 입력 (저장 시 AES-128-ECB로 암호화됨)"
                                value={formPlainPassword.v}
                                onInput={(event: InputEvent) => {
                                  formPlainPassword.v = (event.target as HTMLInputElement).value;
                                }}
                              />
                              {!keyUnlocked ? (
                                <p className="text-xs text-amber-300">
                                  평문을 자동 암호화하려면 상단에 16바이트 시크릿키를 먼저 입력하세요.
                                </p>
                              ) : liveEncryptedPreview ? (
                                <p className="font-mono text-xs text-emerald-300 break-all">
                                  저장될 암호문: {liveEncryptedPreview}
                                </p>
                              ) : (
                                <p className="text-xs text-slate-400">
                                  비워두면 암호 없이 계정 정보만 저장됩니다.
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="mt-2.5 flex flex-col gap-1.5">
                              <input
                                className={`font-mono ${inputClass}`}
                                type="text"
                                placeholder="이미 암호화된 Base64 문자열 붙여넣기 (예: pqu5Wli6DbxawOiRRp2gfg==)"
                                value={formEncryptedPassword.v}
                                onInput={(event: InputEvent) => {
                                  formEncryptedPassword.v = (event.target as HTMLInputElement).value;
                                }}
                              />
                              <p className="text-xs text-slate-400">
                                시크릿키 없이도 이미 암호화된 Base64 값을 그대로 저장할 수 있습니다.
                              </p>
                            </div>
                          )}
                        </div>

                        <label className="flex flex-col gap-1 text-xs text-slate-300">
                          메모 (선택)
                          <input
                            className={inputClass}
                            placeholder="추가 메모 (평문으로 저장되므로 비밀번호는 적지 마세요)"
                            value={formMemo.v}
                            onInput={(event: InputEvent) => {
                              formMemo.v = (event.target as HTMLInputElement).value;
                            }}
                          />
                        </label>

                        <div className="flex justify-end gap-2">
                          <button type="button" className={buttonClass} onClick={closePanel}>
                            취소
                          </button>
                          <button
                            type="submit"
                            className={buttonPrimaryClass}
                            disabled={saving.v}
                          >
                            {saving.v ? "저장 중..." : editingId.v ? "수정 저장" : "추가 저장"}
                          </button>
                        </div>
                      </form>
                    </section>
                  ) : null}

                  {/* Bulk Import Panel */}
                  {panelMode.v === "import" ? (
                    <section className="rounded-2xl border border-blue-800/70 bg-slate-900/95 p-4 shadow-lg">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-semibold text-slate-100">
                            텍스트 일괄 가져오기
                          </h2>
                          <p className="text-xs text-slate-400">
                            기존 암호 메모 형식(서비스명 + `아이디 / Base64암호문`)이나 `서비스 | 아이디 |
                            암호문` 형식을 붙여넣으면 자동으로 파싱합니다.
                          </p>
                        </div>
                        <button type="button" className={buttonSmallClass} onClick={closePanel}>
                          닫기
                        </button>
                      </div>

                      <textarea
                        className={`mt-3 min-h-36 w-full font-mono text-xs ${inputClass}`}
                        placeholder={`예:\n회사\ngmail\nuser@gmail.com / jYaJjoWi9h+JkGFIf014vg==`}
                        value={importText.v}
                        onInput={(event: InputEvent) => {
                          updateImportPreview((event.target as HTMLTextAreaElement).value);
                        }}
                      />

                      {importPreview.v.length > 0 ? (
                        <div className="mt-3 flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-slate-300">
                              파싱 미리보기 ({importPreview.v.length}건)
                            </span>
                            <button
                              type="button"
                              className={buttonPrimaryClass}
                              disabled={importing.v}
                              onClick={() => {
                                void runBulkImport();
                              }}
                            >
                              {importing.v
                                ? "가져오는 중..."
                                : `${importPreview.v.length}개 항목 일괄 저장`}
                            </button>
                          </div>

                          <div className="max-h-60 overflow-auto rounded-lg border border-slate-700 bg-slate-950/70">
                            <table className="w-full border-collapse text-left text-xs">
                              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                                <tr>
                                  <th className="border-b border-slate-700 px-2.5 py-1.5">서비스</th>
                                  <th className="border-b border-slate-700 px-2.5 py-1.5">카테고리</th>
                                  <th className="border-b border-slate-700 px-2.5 py-1.5">아이디</th>
                                  <th className="border-b border-slate-700 px-2.5 py-1.5">암호문</th>
                                  <th className="border-b border-slate-700 px-2.5 py-1.5 text-right">
                                    제외
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {importPreview.v.map((row, idx) => (
                                  <tr
                                    key={`${row.service}-${row.username}-${idx}`}
                                    className="border-b border-slate-800/80 last:border-b-0"
                                  >
                                    <td className="px-2.5 py-1.5 font-medium text-slate-100">
                                      {row.service}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-slate-400">
                                      {row.category || "-"}
                                    </td>
                                    <td className="px-2.5 py-1.5 font-mono text-slate-200">
                                      {row.username || "-"}
                                    </td>
                                    <td className="px-2.5 py-1.5 font-mono text-slate-400">
                                      {row.encryptedPassword
                                        ? truncateCiphertext(row.encryptedPassword)
                                        : "(없음)"}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-right">
                                      <button
                                        type="button"
                                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                        onClick={() => removeImportPreviewRow(idx)}
                                      >
                                        ✕
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : null}
                    </section>
                  ) : null}

                  {/* Entries List */}
                  <section className="flex flex-col gap-2.5">
                    {loading.v ? (
                      <div className="rounded-xl border border-slate-700 bg-slate-900/80 p-6 text-center text-sm text-slate-400">
                        목록 불러오는 중...
                      </div>
                    ) : null}

                    {!loading.v && filteredEntries.length === 0 ? (
                      <div className="rounded-xl border border-slate-700 bg-slate-900/80 p-6 text-center text-sm text-slate-400">
                        {entries.v.length === 0
                          ? "저장된 암호 항목이 없습니다. '+ 항목 추가' 또는 '일괄 가져오기'로 등록하세요."
                          : "검색 조건에 맞는 항목이 없습니다."}
                      </div>
                    ) : null}

                    {!loading.v &&
                      filteredEntries.map((entry) => {
                        const hasCipher = entry.encryptedPassword.length > 0;
                        const decryption =
                          hasCipher && keyUnlocked
                            ? tryDecryptAes128EcbBase64(entry.encryptedPassword, secretKey.v)
                            : null;
                        const isRevealed = Boolean(revealAll.v || revealedIds.v[entry._id]);

                        return (
                          <article
                            key={entry._id}
                            className="vault-card rounded-xl border border-slate-700/90 bg-slate-900/90 p-3.5 transition hover:border-slate-500"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  className={`cursor-pointer border-0 bg-transparent p-0 text-base transition ${
                                    entry.favorite
                                      ? "text-amber-400"
                                      : "text-slate-500 hover:text-amber-300"
                                  }`}
                                  title={entry.favorite ? "즐겨찾기 해제" : "즐겨찾기"}
                                  aria-label={entry.favorite ? "Unfavorite" : "Favorite"}
                                  onClick={() => {
                                    void toggleFavorite(entry);
                                  }}
                                >
                                  {entry.favorite ? "★" : "☆"}
                                </button>
                                <strong className="text-sm font-semibold text-slate-100">
                                  {entry.service}
                                </strong>
                                {entry.category ? (
                                  <span className="rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                                    {entry.category}
                                  </span>
                                ) : null}
                                {entry.url ? (
                                  <a
                                    href={entry.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="truncate text-xs text-blue-400 hover:text-blue-300 hover:underline"
                                  >
                                    {entry.url}
                                  </a>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  className={buttonSmallClass}
                                  onClick={() => openEditForm(entry)}
                                >
                                  수정
                                </button>
                                <button
                                  type="button"
                                  className={buttonDangerSmallClass}
                                  onClick={() => {
                                    void deleteEntry(entry);
                                  }}
                                >
                                  삭제
                                </button>
                              </div>
                            </div>

                            <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
                              {/* Username */}
                              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] text-slate-400">아이디 / 계정</div>
                                  <div className="truncate font-mono text-sm text-slate-100">
                                    {entry.username || (
                                      <span className="text-slate-500">(없음)</span>
                                    )}
                                  </div>
                                </div>
                                {entry.username ? (
                                  <button
                                    type="button"
                                    className={buttonSmallClass}
                                    onClick={() => {
                                      void handleCopy(
                                        entry.username,
                                        `user-${entry._id}`,
                                        "아이디가"
                                      );
                                    }}
                                  >
                                    {copiedBadgeKey.v === `user-${entry._id}` ? "복사됨" : "복사"}
                                  </button>
                                ) : null}
                              </div>

                              {/* Password */}
                              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] text-slate-400">비밀번호</div>
                                  {!hasCipher ? (
                                    <div className="text-xs text-slate-500">(저장된 암호 없음)</div>
                                  ) : decryption && decryption.ok ? (
                                    <div
                                      className="vault-decrypted-value truncate font-mono text-sm text-emerald-300"
                                      data-entry-id={entry._id}
                                    >
                                      {isRevealed ? decryption.value : "••••••••••••"}
                                    </div>
                                  ) : decryption && !decryption.ok ? (
                                    <div className="text-xs text-amber-300">
                                      복호화 실패 (키 불일치)
                                    </div>
                                  ) : (
                                    <div className="truncate font-mono text-xs text-slate-400">
                                      {truncateCiphertext(entry.encryptedPassword)}
                                    </div>
                                  )}
                                </div>

                                {hasCipher ? (
                                  <div className="flex flex-none items-center gap-1.5">
                                    {decryption && decryption.ok ? (
                                      <>
                                        <button
                                          type="button"
                                          className={buttonSmallClass}
                                          onClick={() => toggleRevealItem(entry._id)}
                                        >
                                          {isRevealed ? "숨김" : "보기"}
                                        </button>
                                        <button
                                          type="button"
                                          className="rounded-md border border-emerald-600/80 bg-emerald-600/20 px-2.5 py-1 text-xs font-medium text-emerald-200 transition cursor-pointer hover:bg-emerald-600/30"
                                          onClick={() => {
                                            void handleCopy(
                                              decryption.value,
                                              `pw-${entry._id}`,
                                              "복호화된 비밀번호가"
                                            );
                                          }}
                                        >
                                          {copiedBadgeKey.v === `pw-${entry._id}` ? "복사됨" : "복사"}
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        className={buttonSmallClass}
                                        onClick={() => {
                                          void handleCopy(
                                            entry.encryptedPassword,
                                            `cipher-${entry._id}`,
                                            "암호문이"
                                          );
                                        }}
                                      >
                                        {copiedBadgeKey.v === `cipher-${entry._id}`
                                          ? "복사됨"
                                          : "암호문 복사"}
                                      </button>
                                    )}
                                  </div>
                                ) : null}
                              </div>
                            </div>

                            {entry.memo ? (
                              <p className="mt-2 text-xs text-slate-400">{entry.memo}</p>
                            ) : null}
                          </article>
                        );
                      })}
                  </section>
                </>
              ) : null}
            </div>
          </main>
        </div>
      );
    };
  }
);
