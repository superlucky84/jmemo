import { mount, mountCallback, ref } from "lithent";
import { state } from "lithent/helper";
import { NotesApiError, notesApi, type NotesApi } from "../features/notes/api/notes-api";
import { formatShortDate } from "../features/notes/date-format";
import {
  clearNoteDraft,
  isDraftDifferent,
  loadNoteDraft,
  saveNoteDraft,
  type NoteDraft
} from "../features/notes/draft-storage";
import {
  extractTagCounts,
  filterNotesForQuickSwitcher,
  highlightMatchesHtml
} from "../features/notes/search-utils";
import type { NoteDetail, NoteSortKey, NoteSummary } from "../features/notes/types";
import { MonacoVimEditor } from "../features/editor/monaco-vim-editor";
import { resolveExCommand } from "../features/editor/ex-command-dispatcher";
import { findPreviewBlock } from "../features/preview/line-map";
import { renderMarkdownToHtml } from "../features/preview/markdown-render";
import { toggleMarkdownTaskLine } from "../features/preview/task-checkbox";
import {
  detectMobileViewport,
  detectPreferredEditorMode,
  subscribeMobileViewport,
  type EditorMode
} from "../shared/viewport";

type ViewMode = "list" | "view" | "write";
type MobileWriteTab = "edit" | "preview";

function toTagString(tags: string[]) {
  return tags.join(", ");
}

function parseTagString(input: string) {
  return [...new Set(input.split(/[\s,;:]+/).map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
}

function toDisplayError(error: unknown) {
  if (error instanceof NotesApiError) {
    return `${error.code}: ${error.message}`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function readNoteIdFromUrl(): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id")?.trim();
    return id || null;
  } catch {
    return null;
  }
}

function syncNoteIdToUrl(id: string | null, options: { push?: boolean } = {}) {
  if (typeof window === "undefined") {
    return;
  }

  const historyMethod = options.push ? "pushState" : "replaceState";
  if (typeof window.history?.[historyMethod] !== "function") {
    return;
  }

  try {
    const url = new URL(window.location.href);
    if (url.pathname.startsWith("/pw")) {
      return;
    }

    if (id) {
      url.searchParams.set("id", id);
    } else {
      url.searchParams.delete("id");
    }

    const nextRelative = `${url.pathname}${url.search}${url.hash}`;
    const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextRelative !== currentRelative) {
      window.history[historyMethod]({ noteId: id }, "", nextRelative);
    }
  } catch {
    // ignore URL sync errors in restricted environments
  }
}

async function copyCodeText(text: string): Promise<boolean> {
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

function isTextInputTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) {
    return false;
  }

  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea") {
    return true;
  }

  if (target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }

  return Boolean(target.closest(".monaco-editor"));
}

export const NotesApp = mount<{ api?: NotesApi; onNavigate?: (path: string) => void }>(
  (renew, props) => {
  const api = props.api ?? notesApi;

  const mode = state<ViewMode>("list", renew);
  const isMobile = state(detectMobileViewport(), renew);
  const mobileWriteTab = state<MobileWriteTab>("edit", renew);
  const editorMode = state<EditorMode>(detectPreferredEditorMode(), renew);
  const listLoading = state(false, renew);
  const detailLoading = state(false, renew);
  const saving = state(false, renew);
  const deleting = state(false, renew);
  const errorMessage = state("", renew);
  const statusMessage = state("", renew);
  const searchText = state("", renew);
  const sortKey = state<NoteSortKey>("moddate", renew);
  const favoriteOnly = state(false, renew);
  const selectedTag = state("", renew);
  const quickOpen = state(false, renew);
  const quickQuery = state("", renew);
  const quickIndex = state(0, renew);
  const authLoading = state(true, renew);
  const authEnabled = state(true, renew);
  const authenticated = state(false, renew);
  const authExpired = state(false, renew);
  const authPassword = state("", renew);

  const notes = state<NoteSummary[]>([], renew);
  const allNotesCatalog = state<NoteSummary[]>([], renew);
  const selected = state<NoteDetail | null>(null, renew);
  const editingId = state<string | null>(null, renew);

  const formTitle = state("", renew);
  const formTags = state("", renew);
  const formNote = state("", renew);
  const pendingDraft = state<NoteDraft | null>(null, renew);
  const dirty = state(false, renew);
  const editorCursorLine = state(1, renew);
  const editorFocusSignal = state(0, renew);

  const previewContainerRef = ref<HTMLElement | null>(null);
  const commandInputRef = ref<HTMLInputElement | null>(null);
  const quickInputRef = ref<HTMLInputElement | null>(null);
  const previewCooldownUntil = state(0, renew);
  const previewFollowBottom = state(false, renew);
  const commandInput = state("", renew);
  const commandFeedback = state("Ready.", renew);
  const commandFeedbackError = state(false, renew);

  let lastSyncedLine = 0;
  let lastSyncedBlockStart = -1;
  let syncFrameId = 0;
  let searchDebounceTimer: number | null = null;
  let draftSaveTimer: number | null = null;
  let listRequestSeq = 0;
  let checkboxSaving = false;
  let programmaticScrollLock = false;
  const PREVIEW_BOTTOM_THRESHOLD = 3;
  const SEARCH_DEBOUNCE_MS = 250;
  const DRAFT_SAVE_DEBOUNCE_MS = 500;

  const clearStatus = () => {
    errorMessage.v = "";
    statusMessage.v = "";
    authExpired.v = false;
  };

  const setFailure = (error: unknown) => {
    errorMessage.v = toDisplayError(error);
  };

  const setAuthExpired = (message = "Session expired. Please login again.") => {
    authenticated.v = false;
    authExpired.v = true;
    errorMessage.v = message;
    statusMessage.v = "";
  };

  const handleApiFailure = (
    error: unknown,
    options: { authMessage?: string; commandMessage?: string } = {}
  ) => {
    if (error instanceof NotesApiError && error.status === 401) {
      setAuthExpired(options.authMessage);
      if (options.commandMessage) {
        setCommandStatus(options.commandMessage, true);
      }
      return;
    }

    setFailure(error);
  };

  const setCommandStatus = (message: string, isError = false) => {
    commandFeedback.v = message;
    commandFeedbackError.v = isError;
  };

  const canWrite = () => !authEnabled.v || authenticated.v;

  const requireWriteAccess = (message = "Login is required for write operations.") => {
    if (canWrite()) {
      return true;
    }

    errorMessage.v = message;
    setCommandStatus(message, true);
    return false;
  };

  const focusCommandInput = (prefill = "") => {
    commandInput.v = prefill;
    requestAnimationFrame(() => {
      const input = commandInputRef.value;
      if (!input) {
        return;
      }

      input.focus();
      const cursor = input.value.length;
      input.setSelectionRange(cursor, cursor);
    });
  };

  const focusEditorElement = () => {
    if (typeof document === "undefined") {
      return false;
    }

    const monacoInput =
      (document.querySelector(".monaco-editor textarea.inputarea") as HTMLTextAreaElement | null) ??
      (document.querySelector(".monaco-editor textarea") as HTMLTextAreaElement | null);
    if (monacoInput) {
      monacoInput.focus();
      return true;
    }

    const fallbackInput = document.querySelector(".note-input:not(.hidden)") as HTMLTextAreaElement | null;
    if (fallbackInput) {
      fallbackInput.focus();
      return true;
    }

    return false;
  };

  const focusEditorWithRetry = (attempts = 6) => {
    if (focusEditorElement() || attempts <= 0) {
      return;
    }

    requestAnimationFrame(() => {
      focusEditorWithRetry(attempts - 1);
    });
  };

  const requestEditorFocus = () => {
    editorFocusSignal.v += 1;
    focusEditorWithRetry();
  };

  const clearDraftSaveTimer = () => {
    if (draftSaveTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
  };

  const scheduleDraftSave = () => {
    clearDraftSaveTimer();
    const targetId = editingId.v;
    const snapshot = {
      title: formTitle.v,
      tags: formTags.v,
      note: formNote.v
    };

    if (typeof window === "undefined") {
      saveNoteDraft(targetId, snapshot);
      return;
    }

    draftSaveTimer = window.setTimeout(() => {
      draftSaveTimer = null;
      saveNoteDraft(targetId, snapshot);
    }, DRAFT_SAVE_DEBOUNCE_MS);
  };

  const checkPendingDraft = (
    targetId: string | null,
    baseline: { title: string; tags: string; note: string }
  ) => {
    const existing = loadNoteDraft(targetId);
    if (existing && isDraftDifferent(existing, baseline)) {
      pendingDraft.v = existing;
    } else {
      pendingDraft.v = null;
    }
  };

  const restorePendingDraft = () => {
    const draft = pendingDraft.v;
    if (!draft) {
      return;
    }

    formTitle.v = draft.title;
    formTags.v = draft.tags;
    formNote.v = draft.note;
    pendingDraft.v = null;
    dirty.v = true;
    statusMessage.v = "임시저장된 초안을 복구했습니다.";
  };

  const discardPendingDraft = () => {
    clearDraftSaveTimer();
    clearNoteDraft(editingId.v);
    pendingDraft.v = null;
  };

  const markDirty = () => {
    if (!dirty.v) {
      dirty.v = true;
    }
    if (pendingDraft.v) {
      pendingDraft.v = null;
    }
    scheduleDraftSave();
  };

  const pauseAutoSyncTemporarily = (milliseconds = 300) => {
    previewCooldownUntil.v = Date.now() + milliseconds;
  };

  const handlePreviewUserScroll = () => {
    if (programmaticScrollLock) {
      return;
    }
    previewFollowBottom.v = false;
    pauseAutoSyncTemporarily();
  };

  const schedulePreviewSync = (runner: () => void) => {
    if (syncFrameId) {
      cancelAnimationFrame(syncFrameId);
    }

    syncFrameId = requestAnimationFrame(() => {
      runner();
      syncFrameId = 0;
    });
  };

  const syncPreviewToBottom = () => {
    const container = previewContainerRef.value;
    if (!container) {
      return;
    }

    const blockNodes = [...container.querySelectorAll<HTMLElement>("[data-line-start]")];
    const lastNode = blockNodes[blockNodes.length - 1] ?? null;
    if (!lastNode) {
      return;
    }

    programmaticScrollLock = true;
    lastSyncedBlockStart = Number(lastNode.dataset.lineStart ?? "-1");
    lastNode.scrollIntoView?.({
      block: "end",
      behavior: "auto"
    });

    window.setTimeout(() => {
      programmaticScrollLock = false;
    }, 80);
  };

  const syncPreviewToLine = (lineNumber: number) => {
    const container = previewContainerRef.value;
    if (!container) {
      return;
    }

    const blockNodes = [...container.querySelectorAll<HTMLElement>("[data-line-start]")];
    if (blockNodes.length === 0) {
      return;
    }

    const blockMeta = blockNodes.map((node) => ({
      node,
      start: Number(node.dataset.lineStart ?? "0"),
      end: Number(node.dataset.lineEnd ?? "0"),
      text: ""
    }));
    const targetBlock = findPreviewBlock(blockMeta, lineNumber);
    const finalTarget =
      blockMeta.find((item) => item.start === targetBlock?.start && item.end === targetBlock?.end)?.node ??
      blockNodes[0] ??
      null;

    if (!finalTarget) {
      return;
    }

    const finalTargetStart = Number(finalTarget.dataset.lineStart ?? "-1");
    if (finalTargetStart === lastSyncedBlockStart) {
      return;
    }

    lastSyncedBlockStart = finalTargetStart;
    programmaticScrollLock = true;
    finalTarget.scrollIntoView?.({
      block: "center",
      behavior: "auto"
    });

    window.setTimeout(() => {
      programmaticScrollLock = false;
    }, 80);
  };

  const handleEditorCursorLineChange = (lineNumber: number) => {
    editorCursorLine.v = lineNumber;

    const totalLines = Math.max(1, String(formNote.v ?? "").split("\n").length);
    const nearBottom = totalLines - lineNumber <= PREVIEW_BOTTOM_THRESHOLD;
    const cooldownActive = Date.now() < previewCooldownUntil.v;

    if (!cooldownActive && nearBottom) {
      previewFollowBottom.v = true;
    }

    if (!nearBottom) {
      previewFollowBottom.v = false;
    }

    if (previewFollowBottom.v && !cooldownActive) {
      lastSyncedLine = lineNumber;
      schedulePreviewSync(syncPreviewToBottom);
      return;
    }

    if (lineNumber === lastSyncedLine || cooldownActive) {
      return;
    }

    lastSyncedLine = lineNumber;
    schedulePreviewSync(() => {
      syncPreviewToLine(lineNumber);
    });
  };

  const setFormFromDetail = (detail: NoteDetail | null) => {
    if (!detail) {
      formTitle.v = "";
      formTags.v = "";
      formNote.v = "";
      return;
    }

    formTitle.v = detail.title;
    formTags.v = toTagString(detail.category);
    formNote.v = detail.note;
  };

  const loadList = async () => {
    const requestSeq = ++listRequestSeq;
    const isUnfiltered = searchText.v.trim() === "";
    listLoading.v = true;
    clearStatus();

    try {
      const query =
        sortKey.v === "moddate"
          ? { searchString: searchText.v }
          : { searchString: searchText.v, sort: sortKey.v };
      const items = await api.listNotes(query);
      if (requestSeq !== listRequestSeq) {
        return;
      }
      notes.v = items;
      if (isUnfiltered) {
        allNotesCatalog.v = items;
      }
    } catch (error) {
      if (requestSeq !== listRequestSeq) {
        return;
      }
      setFailure(error);
    } finally {
      if (requestSeq === listRequestSeq) {
        listLoading.v = false;
      }
    }
  };

  const clearSearchDebounce = () => {
    if (searchDebounceTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  };

  const scheduleDebouncedSearch = () => {
    clearSearchDebounce();
    if (typeof window === "undefined") {
      void loadList();
      return;
    }

    searchDebounceTimer = window.setTimeout(() => {
      searchDebounceTimer = null;
      void loadList();
    }, SEARCH_DEBOUNCE_MS);
  };

  const openQuickSwitcher = () => {
    quickOpen.v = true;
    quickQuery.v = "";
    quickIndex.v = 0;
    if (searchText.v.trim() !== "" && allNotesCatalog.v.length === 0) {
      void api.listNotes({ searchString: "" }).then((items) => {
        allNotesCatalog.v = items;
      }).catch(() => {
        // fallback to current notes list
      });
    }
    requestAnimationFrame(() => {
      quickInputRef.value?.focus();
    });
  };

  const closeQuickSwitcher = () => {
    quickOpen.v = false;
    quickQuery.v = "";
    quickIndex.v = 0;
  };

  const selectQuickSwitcherNote = (noteId: string) => {
    if (mode.v === "write" && dirty.v) {
      if (!window.confirm("Unsaved changes will be lost. Continue?")) {
        return;
      }
      clearDraftSaveTimer();
      clearNoteDraft(editingId.v);
      pendingDraft.v = null;
      dirty.v = false;
    }

    closeQuickSwitcher();
    void openNote(noteId);
  };

  const loadAuthStatus = async () => {
    authLoading.v = true;

    try {
      const status = await api.getAuthStatus();
      authEnabled.v = Boolean(status.enabled);
      authenticated.v = Boolean(status.authenticated);
      if (authenticated.v) {
        authExpired.v = false;
      }
    } catch (error) {
      authEnabled.v = true;
      authenticated.v = false;
      setFailure(error);
      setCommandStatus("Auth check failed. Login is required for write operations.", true);
    } finally {
      authLoading.v = false;
    }
  };

  const login = async () => {
    const password = authPassword.v.trim();
    if (!password) {
      errorMessage.v = "password is required";
      return;
    }

    clearStatus();
    authLoading.v = true;

    try {
      const status = await api.login(password);
      authEnabled.v = Boolean(status.enabled);
      authenticated.v = Boolean(status.authenticated);
      authExpired.v = false;
      authPassword.v = "";
      statusMessage.v = "Authenticated.";
      setCommandStatus("Authentication complete.");
    } catch (error) {
      setFailure(error);
    } finally {
      authLoading.v = false;
    }
  };

  const logout = async () => {
    clearStatus();
    authLoading.v = true;

    try {
      const status = await api.logout();
      authEnabled.v = Boolean(status.enabled);
      authenticated.v = Boolean(status.authenticated);
      authExpired.v = false;
      statusMessage.v = "Signed out.";
      setCommandStatus("Signed out.");
    } catch (error) {
      setFailure(error);
    } finally {
      authLoading.v = false;
    }
  };

  const openNote = async (id: string, options: { pushHistory?: boolean } = {}) => {
    const pushHistory = options.pushHistory ?? true;
    mode.v = "view";
    previewFollowBottom.v = false;
    detailLoading.v = true;
    clearStatus();

    try {
      const detail = await api.getNote(id);
      selected.v = detail;
      syncNoteIdToUrl(detail._id, { push: pushHistory });
    } catch (error) {
      selected.v = null;
      mode.v = "list";
      syncNoteIdToUrl(null);
      setFailure(error);
    } finally {
      detailLoading.v = false;
    }
  };

  const startCreate = ({ focusEditor = true }: { focusEditor?: boolean } = {}) => {
    mode.v = "write";
    mobileWriteTab.v = "edit";
    previewFollowBottom.v = false;
    editingId.v = null;
    selected.v = null;
    setFormFromDetail(null);
    dirty.v = false;
    clearStatus();
    syncNoteIdToUrl(null);
    checkPendingDraft(null, { title: "", tags: "", note: "" });

    if (focusEditor) {
      requestEditorFocus();
    }
  };

  const startEdit = ({ focusEditor = true }: { focusEditor?: boolean } = {}) => {
    if (!selected.v) {
      return;
    }

    mode.v = "write";
    mobileWriteTab.v = "edit";
    previewFollowBottom.v = false;
    editingId.v = selected.v._id;
    setFormFromDetail(selected.v);
    dirty.v = false;
    clearStatus();
    checkPendingDraft(selected.v._id, {
      title: selected.v.title,
      tags: toTagString(selected.v.category),
      note: selected.v.note
    });

    if (focusEditor) {
      requestEditorFocus();
    }
  };

  const cancelEdit = () => {
    if (dirty.v && !window.confirm("Unsaved changes will be lost. Continue?")) {
      return;
    }

    clearDraftSaveTimer();
    clearNoteDraft(editingId.v);
    pendingDraft.v = null;
    dirty.v = false;
    previewFollowBottom.v = false;
    clearStatus();

    if (selected.v) {
      mode.v = "view";
      setFormFromDetail(selected.v);
      syncNoteIdToUrl(selected.v._id);
      return;
    }

    mode.v = "list";
    setFormFromDetail(null);
    syncNoteIdToUrl(null);
  };

  const saveNote = async ({ closeAfterSave = false }: { closeAfterSave?: boolean } = {}): Promise<boolean> => {
    if (!requireWriteAccess()) {
      return false;
    }

    const title = formTitle.v.trim();

    if (!title) {
      errorMessage.v = "title is required";
      return false;
    }

    saving.v = true;
    clearStatus();

    try {
      const payload = {
        title,
        note: formNote.v,
        category: parseTagString(formTags.v)
      };

      const previousDraftId = editingId.v;
      let saved: NoteSummary;

      if (editingId.v) {
        saved = await api.updateNote({
          id: editingId.v,
          ...payload
        });
      } else {
        saved = await api.createNote(payload);
      }

      clearDraftSaveTimer();
      clearNoteDraft(previousDraftId);
      clearNoteDraft(saved._id);
      pendingDraft.v = null;
      dirty.v = false;
      editingId.v = saved._id;
      selected.v = {
        _id: saved._id,
        title,
        note: formNote.v,
        category: parseTagString(formTags.v),
        favorite: saved.favorite,
        regdate: saved.regdate,
        moddate: saved.moddate ?? new Date().toISOString()
      };
      syncNoteIdToUrl(saved._id);
      await loadList();

      if (closeAfterSave) {
        await openNote(saved._id);
      }

      statusMessage.v = "Saved.";
      return true;
    } catch (error) {
      handleApiFailure(error, {
        commandMessage: "Session expired. Login again."
      });
      return false;
    } finally {
      saving.v = false;
    }
  };

  const handleViewerClick = async (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const copyButton = target.closest("[data-code-copy]") as HTMLButtonElement | null;
    if (copyButton) {
      const wrap = copyButton.closest(".code-block-wrap");
      const rawCodeText = wrap?.querySelector("pre code")?.textContent ?? "";
      const codeText = rawCodeText.replace(/\n$/, "");
      const copied = await copyCodeText(codeText);
      if (copied) {
        copyButton.textContent = "Copied";
        statusMessage.v = "코드가 클립보드에 복사되었습니다.";
        window.setTimeout(() => {
          copyButton.textContent = "Copy";
        }, 1500);
      } else {
        errorMessage.v = "코드 복사에 실패했습니다.";
      }
      return;
    }

    if (target instanceof HTMLInputElement && target.matches("input.task-checkbox[data-task-line]")) {
      const current = selected.v;
      if (!current) {
        return;
      }

      if (checkboxSaving) {
        target.checked = !target.checked;
        return;
      }

      if (!requireWriteAccess("체크박스를 변경하려면 먼저 로그인하세요.")) {
        target.checked = !target.checked;
        return;
      }

      const lineNumber = Number(target.dataset.taskLine ?? "0");
      const toggled = toggleMarkdownTaskLine(current.note, lineNumber);
      if (!toggled.changed) {
        target.checked = !target.checked;
        return;
      }

      const noteId = current._id;
      const previousNote = current.note;
      checkboxSaving = true;
      selected.v = {
        ...current,
        note: toggled.nextMarkdown
      };
      clearStatus();

      try {
        const updated = await api.updateNote({
          id: noteId,
          title: current.title,
          note: toggled.nextMarkdown,
          category: current.category
        });
        if (selected.v?._id === noteId) {
          selected.v = {
            ...selected.v,
            note: toggled.nextMarkdown,
            moddate: updated.moddate ?? new Date().toISOString()
          };
        }
        await loadList();
        statusMessage.v = "체크리스트가 저장되었습니다.";
      } catch (error) {
        if (selected.v?._id === noteId) {
          selected.v = {
            ...selected.v,
            note: previousNote
          };
          target.checked = !toggled.checked;
        }
        handleApiFailure(error, {
          authMessage: "Session expired. Please login again."
        });
      } finally {
        checkboxSaving = false;
      }
    }
  };

  const deleteSelected = async () => {
    if (!selected.v) {
      return;
    }

    if (!requireWriteAccess()) {
      return;
    }

    if (!window.confirm("Delete this note?")) {
      return;
    }

    deleting.v = true;
    clearStatus();

    try {
      const deletedId = selected.v._id;
      await api.deleteNote(deletedId);
      clearNoteDraft(deletedId);
      selected.v = null;
      editingId.v = null;
      mode.v = "list";
      setFormFromDetail(null);
      syncNoteIdToUrl(null);
      await loadList();
      statusMessage.v = "Deleted.";
    } catch (error) {
      handleApiFailure(error);
    } finally {
      deleting.v = false;
    }
  };

  const toggleFavorite = async (note: NoteSummary) => {
    if (!requireWriteAccess()) {
      return;
    }

    clearStatus();

    try {
      await api.updateNote({
        id: note._id,
        favorite: !note.favorite
      });

      await loadList();

      if (selected.v?._id === note._id) {
        selected.v = await api.getNote(note._id);
      }
    } catch (error) {
      handleApiFailure(error);
    }
  };

  const runSearch = async () => {
    clearSearchDebounce();
    await loadList();
  };

  const clearSearchInput = async () => {
    clearSearchDebounce();
    searchText.v = "";
    await loadList();
  };

  const handleSearchKey = async (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      await runSearch();
    } else if (event.key === "Escape" && searchText.v) {
      await clearSearchInput();
    }
  };

  const quitCurrentPane = () => {
    if (mode.v === "write") {
      const previousMode = mode.v;
      cancelEdit();
      return previousMode !== mode.v;
    }

    if (mode.v === "view") {
      mode.v = "list";
      syncNoteIdToUrl(null);
      return true;
    }

    return false;
  };

  const runFooterCommand = async () => {
    const rawCommand = commandInput.v;
    const resolved = resolveExCommand(rawCommand, {
      mode: mode.v,
      hasSelection: Boolean(selected.v)
    });

    if (!resolved.ok) {
      setCommandStatus(resolved.message, true);
      return;
    }

    const route = resolved.route;
    commandInput.v = "";

    if (
      (route.kind === "save" || route.kind === "save-and-close") &&
      !requireWriteAccess("Login first to run write commands.")
    ) {
      return;
    }

    if (route.kind === "enter-write") {
      commandInputRef.value?.blur();
      if (route.source === "selected") {
        startEdit();
      } else {
        startCreate();
      }

      setCommandStatus(route.message);
      return;
    }

    if (route.kind === "quit") {
      const closed = quitCurrentPane();
      setCommandStatus(closed ? route.message : "Quit cancelled.", !closed);
      return;
    }

    if (route.kind === "save") {
      const saved = await saveNote({
        closeAfterSave: false
      });
      if (saved) {
        setCommandStatus(route.message);
        requestEditorFocus();
      } else if (!authExpired.v) {
        setCommandStatus("Save failed.", true);
      }
      return;
    }

    const savedAndClosed = await saveNote({
      closeAfterSave: true
    });
    if (savedAndClosed) {
      setCommandStatus(route.message);
    } else if (!authExpired.v) {
      setCommandStatus("Save failed.", true);
    }
  };

  mountCallback(() => {
    void loadList();
    void loadAuthStatus();

    const initialNoteId = readNoteIdFromUrl();
    if (initialNoteId) {
      void openNote(initialNoteId, { pushHistory: false });
    }

    const beforeUnloadHandler = (event: BeforeUnloadEvent) => {
      if (draftSaveTimer !== null) {
        clearDraftSaveTimer();
        saveNoteDraft(editingId.v, {
          title: formTitle.v,
          tags: formTags.v,
          note: formNote.v
        });
      }

      if (!dirty.v) {
        return;
      }

      event.preventDefault();
      event.returnValue = "";
    };

    const popStateHandler = () => {
      if (mode.v === "write" && dirty.v) {
        if (!window.confirm("Unsaved changes will be lost. Continue?")) {
          syncNoteIdToUrl(editingId.v, { push: true });
          return;
        }
        clearDraftSaveTimer();
        clearNoteDraft(editingId.v);
        pendingDraft.v = null;
        dirty.v = false;
      }

      const nextNoteId = readNoteIdFromUrl();
      if (nextNoteId) {
        void openNote(nextNoteId, { pushHistory: false });
      } else {
        mode.v = "list";
      }
    };

    const commandShortcutHandler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (quickOpen.v) {
          closeQuickSwitcher();
        } else {
          openQuickSwitcher();
        }
        return;
      }

      if (event.key === "Escape" && quickOpen.v) {
        event.preventDefault();
        closeQuickSwitcher();
        return;
      }

      if (event.key !== ":" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (quickOpen.v || isTextInputTarget(event.target)) {
        return;
      }

      event.preventDefault();
      focusCommandInput(":");
    };

    window.addEventListener("beforeunload", beforeUnloadHandler);
    window.addEventListener("popstate", popStateHandler);
    window.addEventListener("keydown", commandShortcutHandler);
    const unsubscribeViewport = subscribeMobileViewport((nextIsMobile) => {
      isMobile.v = nextIsMobile;
    });

    return () => {
      clearSearchDebounce();
      clearDraftSaveTimer();
      if (syncFrameId) {
        cancelAnimationFrame(syncFrameId);
        syncFrameId = 0;
      }
      unsubscribeViewport();
      window.removeEventListener("beforeunload", beforeUnloadHandler);
      window.removeEventListener("popstate", popStateHandler);
      window.removeEventListener("keydown", commandShortcutHandler);
    };
  });

  return () => {
    const inputClass =
      "border border-slate-600 bg-slate-900 text-slate-100 placeholder:text-slate-400 rounded-lg px-3 py-2 text-sm outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30";
    const buttonBaseClass =
      "button rounded-lg border px-3 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-60";
    const buttonClass =
      `${buttonBaseClass} border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700`;
    const buttonPrimaryClass =
      `${buttonBaseClass} primary border-blue-500 bg-blue-500 text-slate-50 hover:bg-blue-400`;
    const buttonDangerClass =
      `${buttonBaseClass} danger border-rose-500 bg-transparent text-rose-300 hover:bg-rose-500/15`;
    const hintClass = "hint text-sm text-slate-400";
    const bannerBase = "banner rounded-lg border px-3 py-2 text-sm";
    const scrollAreaClass =
      "overscroll-contain [-webkit-overflow-scrolling:touch] [scrollbar-width:thin] [scrollbar-color:#4e648f_#1a2538] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-slate-800 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-500";
    const notePreviewClass =
      "note-preview mt-3 rounded-xl border border-slate-700 bg-slate-900/90 p-3.5";
    const previewNoteClass =
      "note-preview mt-0 border-0 bg-transparent p-1";
    const commandModeClass =
      mode.v === "write"
        ? "command-mode mode-write min-w-14 rounded-full bg-blue-950 text-blue-200 px-3 py-1 text-xs font-semibold tracking-wider text-center"
        : mode.v === "view"
          ? "command-mode mode-view min-w-14 rounded-full bg-emerald-950 text-emerald-200 px-3 py-1 text-xs font-semibold tracking-wider text-center"
          : "command-mode mode-list min-w-14 rounded-full bg-slate-800 text-slate-200 px-3 py-1 text-xs font-semibold tracking-wider text-center";

    const showSidebar = isMobile.v ? mode.v === "list" : mode.v !== "write";
    const showMain = !isMobile.v || mode.v !== "list";
    const showEditorPanel = !isMobile.v || mobileWriteTab.v === "edit";
    const showPreviewPanel = !isMobile.v || mobileWriteTab.v === "preview";
    const tagCounts = extractTagCounts(notes.v);
    const visibleNotes = notes.v.filter((item) => {
      if (favoriteOnly.v && !item.favorite) {
        return false;
      }
      if (selectedTag.v && !item.category.includes(selectedTag.v)) {
        return false;
      }
      return true;
    });
    const quickSource = allNotesCatalog.v.length > 0 ? allNotesCatalog.v : notes.v;
    const quickMatches = quickOpen.v ? filterNotesForQuickSwitcher(quickSource, quickQuery.v) : [];
    const safeQuickIndex =
      quickMatches.length > 0 ? Math.min(quickIndex.v, quickMatches.length - 1) : 0;
    const visibleTagChips = tagCounts.slice(0, 12);
    const selectedTagMissingFromChips =
      Boolean(selectedTag.v) && !visibleTagChips.some((item) => item.tag === selectedTag.v);

    return (
      <div className="app-shell theme-dark flex h-full min-h-[100dvh] flex-col overflow-hidden">
        <div
          className={`layout grid h-full flex-1 min-h-0 overflow-hidden ${mode.v === "write" || isMobile.v ? "layout-write grid-cols-1" : "grid-cols-[20rem_1fr]"} max-[980px]:grid-cols-1`}
        >
          {showSidebar ? (
            <aside className="sidebar flex min-h-0 flex-col gap-3 overflow-hidden border-r border-slate-800 bg-slate-950/90 p-4 backdrop-blur max-[980px]:border-r-0 max-[980px]:border-b">
              <div className="panel-title flex items-center justify-between gap-2">
                <h1 className="text-2xl font-semibold tracking-wide text-slate-100">jmemo</h1>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="quick-switcher-trigger rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-300 transition cursor-pointer hover:border-blue-500/70 hover:text-blue-200"
                    title="빠른 검색 (Cmd/Ctrl+K)"
                    onClick={openQuickSwitcher}
                  >
                    ⌘K
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition cursor-pointer hover:border-blue-500/70 hover:text-blue-200"
                    title="암호 금고 (/pw)"
                    onClick={() => {
                      if (props.onNavigate) {
                        props.onNavigate("/pw");
                      } else if (typeof window !== "undefined") {
                        window.location.href = "/pw";
                      }
                    }}
                  >
                    /pw
                  </button>
                  {!authLoading.v && authEnabled.v && authenticated.v ? (
                    <button
                      type="button"
                      className="header-logout-btn rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 transition cursor-pointer hover:border-rose-500/60 hover:text-rose-200"
                      onClick={logout}
                      title="로그아웃"
                    >
                      Logout
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="toolbar grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
                <div className="relative min-w-0">
                  <input
                    className={`search-input w-full ${searchText.v ? "pr-7" : ""} ${inputClass}`}
                    placeholder="제목·태그·본문 검색 (AND)"
                    value={searchText.v}
                    onInput={(event: InputEvent) => {
                      searchText.v = (event.target as HTMLInputElement).value;
                      scheduleDebouncedSearch();
                    }}
                    onKeyDown={handleSearchKey}
                  />
                  {searchText.v ? (
                    <button
                      type="button"
                      className="search-clear-btn absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer border-0 bg-transparent px-1 text-xs text-slate-400 hover:text-slate-100"
                      aria-label="Clear search"
                      onClick={() => {
                        void clearSearchInput();
                      }}
                    >
                      ✕
                    </button>
                  ) : null}
                </div>
                <button className={buttonClass} onClick={runSearch} disabled={listLoading.v}>
                  Search
                </button>
                <button className={buttonPrimaryClass} onClick={startCreate}>
                  New
                </button>
              </div>

              <div className="filter-bar flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    className={`favorite-filter-btn rounded-full border px-2.5 py-1 text-xs transition cursor-pointer ${
                      favoriteOnly.v
                        ? "border-amber-400 bg-amber-500/20 text-amber-200"
                        : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                    }`}
                    aria-pressed={favoriteOnly.v}
                    onClick={() => {
                      favoriteOnly.v = !favoriteOnly.v;
                    }}
                  >
                    ★ 즐겨찾기
                  </button>
                  <select
                    className="sort-select rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 outline-none focus:border-blue-400"
                    aria-label="Sort notes"
                    value={sortKey.v}
                    onChange={(event: Event) => {
                      sortKey.v = (event.target as HTMLSelectElement).value as NoteSortKey;
                      void loadList();
                    }}
                  >
                    <option value="moddate">최근 수정순</option>
                    <option value="regdate">최근 생성순</option>
                    <option value="title">제목순</option>
                  </select>
                </div>

                {visibleTagChips.length > 0 || selectedTagMissingFromChips ? (
                  <div className="tag-chips flex flex-wrap gap-1">
                    {selectedTagMissingFromChips ? (
                      <button
                        type="button"
                        className="tag-chip rounded-full border border-blue-400 bg-blue-500/20 px-2 py-0.5 text-[11px] text-blue-200 transition cursor-pointer"
                        data-tag-chip={selectedTag.v}
                        aria-pressed={true}
                        onClick={() => {
                          selectedTag.v = "";
                        }}
                      >
                        #{selectedTag.v} ✕
                      </button>
                    ) : null}
                    {visibleTagChips.map(({ tag, count }) => (
                      <button
                        key={tag}
                        type="button"
                        className={`tag-chip rounded-full border px-2 py-0.5 text-[11px] transition cursor-pointer ${
                          selectedTag.v === tag
                            ? "border-blue-400 bg-blue-500/20 text-blue-200"
                            : "border-slate-700 bg-slate-900/90 text-slate-300 hover:bg-slate-800"
                        }`}
                        data-tag-chip={tag}
                        aria-pressed={selectedTag.v === tag}
                        onClick={() => {
                          selectedTag.v = selectedTag.v === tag ? "" : tag;
                        }}
                      >
                        #{tag} ({count})
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {authLoading.v || (authEnabled.v && !authenticated.v) ? (
                <div className="auth-box rounded-xl border border-slate-700 bg-slate-900/70 p-2.5">
                  {authLoading.v ? <div className={hintClass}>Checking auth...</div> : null}
                  {!authLoading.v && authEnabled.v && !authenticated.v ? (
                    <form
                      className="auth-form grid grid-cols-[minmax(0,1fr)_auto] gap-2"
                      onSubmit={(event: Event) => {
                        event.preventDefault();
                        void login();
                      }}
                    >
                      <input
                        className={`text-input ${inputClass}`}
                        type="password"
                        placeholder="Password"
                        value={authPassword.v}
                        onInput={(event: InputEvent) => {
                          authPassword.v = (event.target as HTMLInputElement).value;
                        }}
                      />
                      <button className={buttonClass} type="submit">
                        Login
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}

              <div className={`list-area flex min-h-0 flex-1 flex-col gap-2 overflow-auto pr-1 ${scrollAreaClass}`}>
                {listLoading.v ? <div className={hintClass}>Loading...</div> : null}
                {!listLoading.v && visibleNotes.length === 0 ? (
                  <div className={hintClass}>No notes found.</div>
                ) : null}
                {!listLoading.v &&
                  visibleNotes.map((item) => (
                    <div
                      className={`list-item !flex !flex-row min-h-16 items-stretch rounded-xl border bg-slate-900 ${
                        selected.v?._id === item._id
                          ? "active border-blue-400 ring-2 ring-blue-500/30"
                          : "border-slate-700"
                      }`}
                      key={item._id}
                    >
                      <button
                        className="list-main inline-flex flex-1 min-w-0 appearance-none border-0 bg-transparent cursor-pointer flex-col justify-center gap-1 rounded-l-xl px-3 py-2.5 text-left text-slate-100"
                        onClick={() => openNote(item._id)}
                      >
                        <strong className="truncate">{item.title || "(untitled)"}</strong>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                          <span className="tags truncate">{item.category.join(", ") || "-"}</span>
                          {item.moddate ? (
                            <span className="list-date flex-none text-[11px] text-slate-500">
                              {formatShortDate(item.moddate)}
                            </span>
                          ) : null}
                        </div>
                        {item.snippet ? (
                          <span
                            className="list-snippet line-clamp-2 text-xs text-slate-300/90"
                            innerHTML={highlightMatchesHtml(item.snippet, searchText.v)}
                          />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        className={`favorite inline-flex h-full w-12 flex-none appearance-none border-0 border-l border-slate-700 bg-transparent p-0 items-center justify-center transition ${
                          item.favorite
                            ? "on text-amber-400 bg-slate-800/60"
                            : "text-slate-300 hover:bg-slate-800 hover:text-amber-300"
                        }`}
                        onClick={() => toggleFavorite(item)}
                        title="Toggle favorite"
                        aria-label={item.favorite ? "Unfavorite" : "Favorite"}
                      >
                        <svg
                          className={`h-5 w-5 ${item.favorite ? "fill-current" : "fill-transparent"}`}
                          viewBox="0 0 24 24"
                          xmlns="http://www.w3.org/2000/svg"
                          aria-hidden="true"
                        >
                          <path
                            d="M12 2.5l2.95 5.98 6.6.96-4.77 4.65 1.13 6.57L12 17.56 6.09 20.66l1.13-6.57L2.45 9.44l6.6-.96L12 2.5z"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    </div>
                  ))}
              </div>
            </aside>
          ) : null}

          {showMain ? (
            <main className={`content flex h-full min-h-0 flex-col gap-3 overflow-hidden p-4 ${mode.v === "write" ? "content-write px-[18px]" : ""}`}>
              <header className="content-header flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {isMobile.v && mode.v === "view" ? (
                    <button
                      type="button"
                      className={`mobile-back-btn ${buttonClass} flex-none px-2.5 py-1.5 text-xs`}
                      onClick={() => {
                        mode.v = "list";
                        syncNoteIdToUrl(null, { push: true });
                      }}
                    >
                      ← 목록
                    </button>
                  ) : null}
                  {mode.v === "view" && selected.v ? (
                    <div className="viewer-meta flex min-w-0 flex-col gap-1">
                      <strong className="viewer-title truncate text-base font-semibold text-slate-100">
                        {selected.v.title || "(untitled)"}
                      </strong>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                        {selected.v.category.map((tag) => (
                          <span
                            key={tag}
                            className="viewer-tag rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300"
                          >
                            #{tag}
                          </span>
                        ))}
                        {selected.v.moddate ? (
                          <span className="viewer-date text-[11px] text-slate-500">
                            수정 {formatShortDate(selected.v.moddate)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <strong className="truncate text-slate-100">{mode.v === "write" ? "Write" : "View"}</strong>
                  )}
                </div>
              <div className="header-actions flex gap-2">
                {mode.v === "view" ? (
                  <button className={buttonClass} onClick={startEdit} disabled={!selected.v}>
                    Edit
                  </button>
                ) : null}
                {mode.v === "view" ? (
                  <button className={buttonDangerClass} onClick={deleteSelected} disabled={deleting.v}>
                    Delete
                  </button>
                ) : null}
                {mode.v === "write" ? (
                  <button
                    className={buttonPrimaryClass}
                    onClick={() => {
                      void saveNote({
                        closeAfterSave: false
                      });
                    }}
                    disabled={saving.v}
                  >
                    {saving.v ? "Saving..." : "Save"}
                  </button>
                ) : null}
                {mode.v === "write" ? (
                  <button className={buttonClass} onClick={cancelEdit}>
                    Cancel
                  </button>
                ) : null}
              </div>
            </header>

            {errorMessage.v ? (
              <div className={`${bannerBase} error border-rose-800 bg-rose-950/50 text-rose-200`}>{errorMessage.v}</div>
            ) : null}
            {statusMessage.v ? (
              <div className={`${bannerBase} ok border-emerald-800 bg-emerald-950/45 text-emerald-200`}>
                {statusMessage.v}
              </div>
            ) : null}
            {!authLoading.v && !authEnabled.v ? (
              <div className={`${bannerBase} warn border-amber-700 bg-amber-950/45 text-amber-200`}>
                Auth disabled. Set AUTH_PASSWORD to protect write operations.
              </div>
            ) : null}
            {mode.v === "write" && pendingDraft.v ? (
              <div
                className={`${bannerBase} draft-banner flex flex-wrap items-center justify-between gap-2 border-blue-700/80 bg-blue-950/50 text-blue-100`}
                data-draft-banner
              >
                <span>
                  임시저장된 초안이 있습니다
                  {pendingDraft.v.updatedAt ? ` (${formatShortDate(pendingDraft.v.updatedAt)})` : ""}.
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="draft-restore-btn rounded-md border border-blue-400 bg-blue-500 px-2.5 py-1 text-xs font-medium text-slate-50 cursor-pointer hover:bg-blue-400"
                    onClick={restorePendingDraft}
                  >
                    복구
                  </button>
                  <button
                    type="button"
                    className="draft-discard-btn rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 cursor-pointer hover:bg-slate-700"
                    onClick={discardPendingDraft}
                  >
                    폐기
                  </button>
                </div>
              </div>
            ) : null}
            {mode.v === "write" && !authLoading.v && authEnabled.v && !authenticated.v ? (
              <div className="auth-inline rounded-xl border border-slate-700 bg-slate-900/70 p-3">
                <form
                  className="auth-form grid grid-cols-[minmax(0,1fr)_auto] gap-2"
                  onSubmit={(event: Event) => {
                    event.preventDefault();
                    void login();
                  }}
                >
                  <input
                    className={`text-input ${inputClass}`}
                    type="password"
                    placeholder="Password"
                    value={authPassword.v}
                    onInput={(event: InputEvent) => {
                      authPassword.v = (event.target as HTMLInputElement).value;
                    }}
                  />
                  <button className={buttonClass} type="submit">
                    Login
                  </button>
                </form>
              </div>
            ) : null}

            <div className={`content-body flex min-h-0 flex-1 flex-col gap-3 overflow-auto pr-1 ${scrollAreaClass}`}>
              {mode.v === "list" ? (
                <section className="empty rounded-xl border border-slate-700 bg-slate-900/90 p-4 text-slate-300">
                  <p>Select a note from the left list or create a new note.</p>
                </section>
              ) : null}

              {mode.v === "view" ? (
                <section
                  className="viewer"
                  onClick={(event: MouseEvent) => {
                    void handleViewerClick(event);
                  }}
                >
                  {detailLoading.v ? <div className={hintClass}>Loading note...</div> : null}
                  {!detailLoading.v && selected.v ? (
                    <div className="note-preview" innerHTML={renderMarkdownToHtml(selected.v.note)} />
                  ) : null}
                </section>
              ) : null}

              {mode.v === "write" ? (
                <section className="editor-workspace flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
                  {isMobile.v ? (
                    <div
                      className="mobile-write-tabs grid grid-cols-2 gap-1 rounded-xl border border-slate-700 bg-slate-900/90 p-1"
                      data-mobile-write-tabs
                    >
                      <button
                        type="button"
                        className={`rounded-lg py-1.5 text-sm font-medium transition cursor-pointer ${
                          mobileWriteTab.v === "edit"
                            ? "bg-blue-500 text-slate-50"
                            : "text-slate-300 hover:bg-slate-800"
                        }`}
                        data-mobile-tab="edit"
                        aria-pressed={mobileWriteTab.v === "edit"}
                        onClick={() => {
                          mobileWriteTab.v = "edit";
                        }}
                      >
                        편집
                      </button>
                      <button
                        type="button"
                        className={`rounded-lg py-1.5 text-sm font-medium transition cursor-pointer ${
                          mobileWriteTab.v === "preview"
                            ? "bg-blue-500 text-slate-50"
                            : "text-slate-300 hover:bg-slate-800"
                        }`}
                        data-mobile-tab="preview"
                        aria-pressed={mobileWriteTab.v === "preview"}
                        onClick={() => {
                          mobileWriteTab.v = "preview";
                        }}
                      >
                        미리보기
                      </button>
                    </div>
                  ) : null}

                  <div className="editor-grid grid min-h-0 flex-1 overflow-hidden grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-3 max-[980px]:grid-cols-1">
                    <div
                      className={`editor-panel flex min-h-0 overflow-hidden flex-col rounded-xl border border-slate-700 bg-slate-900/90 p-3.5 ${
                        showEditorPanel ? "" : "hidden"
                      }`}
                    >
                      <label className="mb-2.5 flex flex-col gap-1.5 text-sm text-slate-300">
                        Title
                        <input
                          className={`text-input ${inputClass}`}
                          value={formTitle.v}
                          onInput={(event: InputEvent) => {
                            formTitle.v = (event.target as HTMLInputElement).value;
                            markDirty();
                          }}
                        />
                      </label>
                      <label className="mb-2.5 flex flex-col gap-1.5 text-sm text-slate-300">
                        Tags (comma separated)
                        <input
                          className={`text-input ${inputClass}`}
                          value={formTags.v}
                          onInput={(event: InputEvent) => {
                            formTags.v = (event.target as HTMLInputElement).value;
                            markDirty();
                          }}
                        />
                      </label>
                      <div className="mb-1 flex min-h-0 flex-1 flex-col gap-1.5 text-sm text-slate-300">
                        <span>Note ({editorMode.v === "vim" ? "Monaco + Vim" : "일반 편집"})</span>
                        <MonacoVimEditor
                          value={formNote.v}
                          editorMode={editorMode.v}
                          onEditorModeChange={(nextMode) => {
                            editorMode.v = nextMode;
                          }}
                          focusSignal={editorFocusSignal.v}
                          onChange={(value) => {
                            formNote.v = value;
                            markDirty();

                            if (previewFollowBottom.v && Date.now() >= previewCooldownUntil.v) {
                              schedulePreviewSync(syncPreviewToBottom);
                            }
                          }}
                          onSave={() => {
                            void saveNote({
                              closeAfterSave: false
                            });
                          }}
                          onSaveAndClose={async () => {
                            await saveNote({
                              closeAfterSave: true
                            });
                          }}
                          onQuit={() => {
                            const closed = quitCurrentPane();
                            setCommandStatus(closed ? "Quit pane." : "Quit cancelled.", !closed);
                          }}
                          onCursorLineChange={handleEditorCursorLineChange}
                          onImageUpload={async (file) => {
                            if (!requireWriteAccess("Login required before uploading images.")) {
                              throw new Error("Authentication required");
                            }

                            const result = await api.uploadImage(file);
                            return result.filepath;
                          }}
                          onUploadError={(error) => {
                            handleApiFailure(error, {
                              authMessage: "Session expired. Please login and retry image upload."
                            });
                          }}
                        />
                      </div>
                    </div>

                    <div
                      className={`preview-panel flex min-h-[280px] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/90 p-3.5 ${
                        showPreviewPanel ? "" : "hidden"
                      }`}
                    >
                      <h3 className="mb-2.5 text-base font-semibold text-slate-200">Preview (line {editorCursorLine.v})</h3>
                      <div
                        className={`preview-scroll flex min-h-[180px] flex-1 flex-col gap-1 overflow-auto ${scrollAreaClass}`}
                        ref={previewContainerRef}
                        onWheel={handlePreviewUserScroll}
                        onScroll={handlePreviewUserScroll}
                      >
                        <div className="preview-block">
                          <div
                            className={previewNoteClass}
                            innerHTML={renderMarkdownToHtml(formNote.v || " ", {
                              interactiveTasks: false
                            })}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          </main>
          ) : null}
        </div>

        {!isMobile.v ? (
          <footer className="command-footer sticky bottom-0 z-20 grid grid-cols-[auto_1fr_auto] items-center gap-2.5 border-t border-slate-800 bg-slate-950/95 px-3 py-2 pb-[calc(8px+env(safe-area-inset-bottom))] backdrop-blur max-[980px]:grid-cols-1 max-[980px]:gap-2 max-[980px]:pb-[calc(10px+env(safe-area-inset-bottom))]">
            <div className={commandModeClass}>{mode.v.toUpperCase()}</div>
            <form
              className="command-form flex items-center gap-2"
              onSubmit={(event: Event) => {
                event.preventDefault();
                void runFooterCommand();
              }}
            >
              <input
                ref={commandInputRef}
                className="command-input w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30"
                value={commandInput.v}
                placeholder=":e  :q  :w  :wq"
                onInput={(event: InputEvent) => {
                  commandInput.v = (event.target as HTMLInputElement).value;
                }}
                onKeyDown={(event: KeyboardEvent) => {
                  if (event.key === "Escape") {
                    commandInput.v = "";
                    (event.target as HTMLInputElement).blur();
                  }
                }}
              />
              <button className={buttonClass} type="submit">
                Run
              </button>
            </form>
            <div
              className={`command-feedback text-xs whitespace-nowrap max-[980px]:whitespace-normal ${
                commandFeedbackError.v ? "error text-rose-300" : "text-slate-400"
              }`}
            >
              {commandFeedback.v}
            </div>
          </footer>
        ) : null}

        {quickOpen.v ? (
          <div
            className="quick-switcher-backdrop fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 p-4 pt-20 backdrop-blur-sm"
            data-quick-switcher
            onClick={(event: MouseEvent) => {
              if (event.target === event.currentTarget) {
                closeQuickSwitcher();
              }
            }}
          >
            <div className="quick-switcher-dialog w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
              <div className="border-b border-slate-800 p-3">
                <input
                  ref={quickInputRef}
                  className={`quick-switcher-input w-full ${inputClass}`}
                  placeholder="빠른 노트 검색 (↑/↓ 이동, Enter 열기, Esc 닫기)"
                  value={quickQuery.v}
                  onInput={(event: InputEvent) => {
                    quickQuery.v = (event.target as HTMLInputElement).value;
                    quickIndex.v = 0;
                  }}
                  onKeyDown={(event: KeyboardEvent) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      if (quickMatches.length > 0) {
                        quickIndex.v = (safeQuickIndex + 1) % quickMatches.length;
                      }
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      if (quickMatches.length > 0) {
                        quickIndex.v = (safeQuickIndex - 1 + quickMatches.length) % quickMatches.length;
                      }
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      const chosen = quickMatches[safeQuickIndex];
                      if (chosen) {
                        selectQuickSwitcherNote(chosen._id);
                      }
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      closeQuickSwitcher();
                    }
                  }}
                />
              </div>
              <div className="max-h-72 overflow-auto p-2">
                {quickMatches.length === 0 ? (
                  <div className="p-4 text-center text-sm text-slate-400">일치하는 노트가 없습니다.</div>
                ) : (
                  quickMatches.map((item, idx) => (
                    <button
                      key={item._id}
                      type="button"
                      className={`quick-switcher-item flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-3 py-2 text-left text-sm transition ${
                        idx === safeQuickIndex
                          ? "bg-blue-500/25 text-blue-100"
                          : "bg-transparent text-slate-200 hover:bg-slate-800"
                      }`}
                      onClick={() => {
                        selectQuickSwitcherNote(item._id);
                      }}
                    >
                      <span className="truncate font-medium">{item.title || "(untitled)"}</span>
                      <span className="truncate text-xs text-slate-400">
                        {item.category.join(", ") || ""}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  };
});
