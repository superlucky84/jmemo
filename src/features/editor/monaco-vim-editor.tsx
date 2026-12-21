import { mount, mountCallback, ref } from "lithent";
import { state } from "lithent/helper";
import { bindVimWriteCommands } from "./vim-commands";
import {
  applyMarkdownSnippet,
  type MarkdownSnippetAction
} from "./markdown-toolbar";
import { detectPreferredEditorMode, type EditorMode } from "../../shared/viewport";

type MonacoEditorModule = typeof import("monaco-editor/esm/vs/editor/editor.api");
type MonacoVimModule = typeof import("monaco-vim");
type MonacoEditorInstance = import("monaco-editor/esm/vs/editor/editor.api").editor.IStandaloneCodeEditor;

type EditorDisposable = {
  dispose: () => void;
};

type VimAdapterLike = {
  dispose?: () => void;
  state?: {
    vim?: {
      insertMode?: boolean;
    };
  };
};

export type MonacoVimEditorProps = {
  value: string;
  onChange: (value: string) => void;
  editorMode?: EditorMode;
  onEditorModeChange?: (mode: EditorMode) => void;
  focusSignal?: number;
  onSave?: () => void;
  onSaveAndClose?: () => void | Promise<void>;
  onQuit?: () => void;
  onCursorLineChange?: (lineNumber: number) => void;
  onImageUpload?: (file: File) => Promise<string>;
  onUploadError?: (error: unknown) => void;
};

function isMonacoRuntimeAvailable() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const userAgent = window.navigator?.userAgent?.toLowerCase() ?? "";
  if (userAgent.includes("jsdom")) {
    return false;
  }

  if ((import.meta as ImportMeta & { vitest?: boolean }).vitest) {
    return false;
  }

  return true;
}

function escapeMarkdownAltText(name: string) {
  return name.replace(/\.[^.]+$/, "").replace(/[\[\]\(\)]/g, " ").trim() || "image";
}

function buildImageMarkdown(filepath: string, fileName: string) {
  return `![${escapeMarkdownAltText(fileName)}](${filepath})`;
}

function lineNumberFromOffset(value: string, offset: number) {
  const slice = value.slice(0, Math.max(0, offset));
  return slice.split("\n").length;
}

function insertAtSelection(value: string, start: number, end: number, insertedText: string) {
  return `${value.slice(0, start)}${insertedText}${value.slice(end)}`;
}

function toVimApi(module: MonacoVimModule | null) {
  return (module as {
    VimMode?: {
      Vim?: {
        handleKey?: (cm: unknown, key: string, origin?: string) => void;
        exitInsertMode?: (cm: unknown) => void;
      };
    };
  } | null)?.VimMode?.Vim;
}

const TOOLBAR_ACTIONS: Array<{ action: MarkdownSnippetAction; label: string; title: string }> = [
  { action: "heading", label: "H", title: "제목 (##)" },
  { action: "bullet", label: "•", title: "목록 (-)" },
  { action: "checkbox", label: "☐", title: "체크박스 (- [ ])" },
  { action: "inlineCode", label: "<>", title: "인라인 코드 (`)" },
  { action: "codeBlock", label: "{ }", title: "코드 블록 (```)" },
  { action: "link", label: "🔗", title: "링크 ([text](url))" }
];

export const MonacoVimEditor = mount<MonacoVimEditorProps>((renew, props) => {
  const hostRef = ref<HTMLDivElement | null>(null);
  const statusRef = ref<HTMLDivElement | null>(null);
  const fallbackInputRef = ref<HTMLTextAreaElement | null>(null);
  const fileInputRef = ref<HTMLInputElement | null>(null);

  const internalMode = state<EditorMode>(props.editorMode ?? detectPreferredEditorMode(), renew);
  const monacoReady = state(false, renew);
  const monacoLoading = state(false, renew);
  const monacoLoadFailed = state(false, renew);
  const uploading = state(false, renew);
  const localMessage = state("", renew);

  let monacoEditorModule: MonacoEditorModule | null = null;
  let monacoVimModule: MonacoVimModule | null = null;
  let editor: MonacoEditorInstance | null = null;
  let vimAdapter: VimAdapterLike | null = null;
  const disposables: EditorDisposable[] = [];
  let syncingFromProps = false;
  let unmounted = false;
  let focusFrameId = 0;
  let pendingFocus = false;
  let pendingForceNormalMode = false;
  let lastFocusSignal = Number(props.focusSignal ?? 0) - 1;

  const getActiveMode = (): EditorMode => props.editorMode ?? internalMode.v;

  const isPlainActive = () => getActiveMode() === "plain" || !monacoReady.v;

  const updateCursorFromFallback = () => {
    const element = fallbackInputRef.value;
    if (!element) {
      props.onCursorLineChange?.(1);
      return;
    }

    props.onCursorLineChange?.(lineNumberFromOffset(element.value, element.selectionStart ?? 0));
  };

  const insertIntoFallback = (markdownText: string) => {
    const textarea = fallbackInputRef.value;

    if (!textarea) {
      props.onChange(`${props.value}${markdownText}`);
      return;
    }

    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const updatedText = insertAtSelection(textarea.value, end, end, markdownText);
    props.onChange(updatedText);

    const cursor = end + markdownText.length;
    requestAnimationFrame(() => {
      const input = fallbackInputRef.value;
      if (!input) {
        return;
      }

      input.focus();
      input.selectionStart = cursor;
      input.selectionEnd = cursor;
      props.onCursorLineChange?.(lineNumberFromOffset(input.value, cursor));
    });
  };

  const insertIntoMonaco = (markdownText: string) => {
    if (!editor || !monacoEditorModule) {
      return;
    }

    const position = editor.getPosition();
    if (!position) {
      return;
    }

    const range = new monacoEditorModule.Range(
      position.lineNumber,
      position.column,
      position.lineNumber,
      position.column
    );

    editor.executeEdits("drop-image", [{ range, text: markdownText }]);
    editor.focus();
  };

  const handleToolbarSnippet = (action: MarkdownSnippetAction) => {
    if (isPlainActive()) {
      const textarea = fallbackInputRef.value;
      const currentValue = textarea ? textarea.value : String(props.value ?? "");
      const start = textarea?.selectionStart ?? currentValue.length;
      const end = textarea?.selectionEnd ?? start;
      const result = applyMarkdownSnippet(currentValue, start, end, action);

      props.onChange(result.nextValue);
      requestAnimationFrame(() => {
        const input = fallbackInputRef.value;
        if (!input) {
          return;
        }
        input.focus();
        input.selectionStart = result.selectionStart;
        input.selectionEnd = result.selectionEnd;
        props.onCursorLineChange?.(lineNumberFromOffset(input.value, result.selectionStart));
      });
      return;
    }

    if (!editor || !monacoEditorModule) {
      return;
    }

    const model = editor.getModel();
    const selection = editor.getSelection();
    if (!model || !selection) {
      return;
    }

    const currentValue = model.getValue();
    const startOffset = model.getOffsetAt({
      lineNumber: selection.startLineNumber,
      column: selection.startColumn
    });
    const endOffset = model.getOffsetAt({
      lineNumber: selection.endLineNumber,
      column: selection.endColumn
    });

    const result = applyMarkdownSnippet(currentValue, startOffset, endOffset, action);
    const fullRange = model.getFullModelRange();
    editor.executeEdits("markdown-toolbar", [{ range: fullRange, text: result.nextValue }]);

    const nextStartPos = model.getPositionAt(result.selectionStart);
    const nextEndPos = model.getPositionAt(result.selectionEnd);
    editor.setSelection(
      new monacoEditorModule.Selection(
        nextStartPos.lineNumber,
        nextStartPos.column,
        nextEndPos.lineNumber,
        nextEndPos.column
      )
    );
    editor.focus();
  };

  const handleImageFile = async (file: File) => {
    if (!props.onImageUpload) {
      return;
    }

    uploading.v = true;
    localMessage.v = "";

    try {
      const filepath = await props.onImageUpload(file);
      if (unmounted) {
        return;
      }

      const markdownText = buildImageMarkdown(filepath, file.name);

      if (isPlainActive()) {
        insertIntoFallback(markdownText);
      } else {
        insertIntoMonaco(markdownText);
      }
    } catch (error) {
      if (unmounted) {
        return;
      }
      localMessage.v = error instanceof Error ? error.message : String(error);
      props.onUploadError?.(error);
    } finally {
      if (!unmounted) {
        uploading.v = false;
      }
    }
  };

  const ensureVimNormalMode = () => {
    const vimApi = toVimApi(monacoVimModule);
    if (!vimApi?.handleKey || !vimAdapter) {
      return;
    }

    try {
      if (vimAdapter.state?.vim?.insertMode && vimApi.exitInsertMode) {
        vimApi.exitInsertMode(vimAdapter);
      }
      vimApi.handleKey(vimAdapter, "<Esc>", "api");
    } catch {
      // no-op: keep editor usable even if vim API internals change
    }
  };

  const focusEditorSurface = (forceNormalMode = false) => {
    if (isPlainActive()) {
      const textarea = fallbackInputRef.value;
      if (!textarea) {
        return false;
      }

      textarea.focus();
      props.onCursorLineChange?.(lineNumberFromOffset(textarea.value, textarea.selectionStart ?? 0));
      return true;
    }

    if (!editor) {
      return false;
    }

    editor.focus();
    if (forceNormalMode) {
      ensureVimNormalMode();
    }
    return true;
  };

  const flushFocusRequest = () => {
    if (focusFrameId || unmounted) {
      return;
    }

    focusFrameId = requestAnimationFrame(() => {
      focusFrameId = 0;
      if (!pendingFocus) {
        return;
      }

      if (focusEditorSurface(pendingForceNormalMode)) {
        pendingFocus = false;
        pendingForceNormalMode = false;
        return;
      }

      flushFocusRequest();
    });
  };

  const requestEditorFocus = (forceNormalMode = false) => {
    pendingFocus = true;
    pendingForceNormalMode = pendingForceNormalMode || forceNormalMode;

    if (focusEditorSurface(pendingForceNormalMode)) {
      pendingFocus = false;
      pendingForceNormalMode = false;
      return;
    }

    flushFocusRequest();
  };

  const requestEditorFocusAfterWriteEnter = () => {
    requestAnimationFrame(() => {
      requestEditorFocus(true);
    });
  };

  const syncEditorFromProp = () => {
    if (!editor || isPlainActive()) {
      return;
    }

    bindVimWriteCommands(
      {
        Vim: (monacoVimModule as { VimMode?: { Vim?: unknown } } | null)?.VimMode?.Vim as {
          defineEx?: (name: string, shortName: string, callback: () => void) => void;
        }
      },
      {
        onSave: props.onSave,
        onSaveAndClose: props.onSaveAndClose,
        onQuit: props.onQuit
      }
    );

    const incoming = String(props.value ?? "");
    if (incoming === editor.getValue()) {
      return;
    }

    syncingFromProps = true;
    editor.setValue(incoming);
    syncingFromProps = false;
  };

  const ensureMonacoInitialized = async () => {
    if (editor || monacoLoading.v || monacoLoadFailed.v || unmounted) {
      return;
    }

    if (!isMonacoRuntimeAvailable()) {
      return;
    }

    const hostElement = hostRef.value;
    if (!hostElement) {
      return;
    }

    monacoLoading.v = true;
    try {
      const [monacoLoaded, monacoVimLoaded] = await Promise.all([
        import("monaco-editor/esm/vs/editor/editor.api"),
        import("monaco-vim"),
        import("monaco-editor/min/vs/editor/editor.main.css"),
        import("monaco-editor/esm/vs/editor/contrib/linesOperations/browser/linesOperations.js")
      ]);

      if (unmounted) {
        return;
      }

      monacoEditorModule = monacoLoaded;
      monacoVimModule = monacoVimLoaded;

      bindVimWriteCommands(
        {
          Vim: (monacoVimModule as { VimMode?: { Vim?: unknown } }).VimMode?.Vim as {
            defineEx?: (name: string, shortName: string, callback: () => void) => void;
          }
        },
        {
          onSave: props.onSave,
          onSaveAndClose: props.onSaveAndClose,
          onQuit: props.onQuit
        }
      );

      editor = monacoLoaded.editor.create(hostElement, {
        value: String(props.value ?? ""),
        language: "markdown",
        theme: "vs-dark",
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 14,
        lineNumbersMinChars: 4,
        lineHeight: 22,
        scrollBeyondLastLine: false,
        wordWrap: "on"
      });

      disposables.push(
        editor.onDidChangeModelContent(() => {
          if (syncingFromProps || !editor) {
            return;
          }

          props.onChange(editor.getValue());
        }),
        editor.onDidChangeCursorPosition((event: { position: { lineNumber: number } }) => {
          props.onCursorLineChange?.(event.position.lineNumber);
        })
      );

      editor.addCommand(monacoLoaded.KeyMod.CtrlCmd | monacoLoaded.KeyCode.KeyS, () => {
        props.onSave?.();
      });

      const statusNode = statusRef.value;
      vimAdapter = monacoVimLoaded.initVimMode(editor, statusNode ?? null);
      monacoReady.v = true;

      if (getActiveMode() === "vim") {
        ensureVimNormalMode();
        requestAnimationFrame(() => {
          editor?.layout();
        });
        requestEditorFocusAfterWriteEnter();
        props.onCursorLineChange?.(editor.getPosition()?.lineNumber ?? 1);
      }
    } catch {
      if (unmounted) {
        return;
      }
      monacoLoadFailed.v = true;
      internalMode.v = "plain";
      props.onEditorModeChange?.("plain");
      localMessage.v = "Monaco를 불러오지 못해 일반 입력 모드로 전환되었습니다.";
    } finally {
      if (!unmounted) {
        monacoLoading.v = false;
      }
    }
  };

  const setEditorMode = (nextMode: EditorMode) => {
    internalMode.v = nextMode;
    props.onEditorModeChange?.(nextMode);

    if (nextMode === "vim") {
      monacoLoadFailed.v = false;
      localMessage.v = "";
      if (editor) {
        syncingFromProps = true;
        editor.setValue(String(props.value ?? ""));
        syncingFromProps = false;
        requestAnimationFrame(() => {
          editor?.layout();
          requestEditorFocus(true);
        });
      } else {
        void ensureMonacoInitialized();
      }
      return;
    }

    requestAnimationFrame(() => {
      requestEditorFocus(false);
    });
  };

  mountCallback(() => {
    props.onCursorLineChange?.(1);
    const initialMode = getActiveMode();
    if (initialMode === "vim") {
      requestEditorFocus(true);
      void ensureMonacoInitialized();
    } else {
      requestEditorFocus(false);
    }

    return () => {
      unmounted = true;
      if (focusFrameId) {
        cancelAnimationFrame(focusFrameId);
        focusFrameId = 0;
      }
      vimAdapter?.dispose?.();
      disposables.splice(0).forEach((disposable) => {
        disposable.dispose();
      });
      editor?.dispose();
    };
  });

  return () => {
    const activeMode = getActiveMode();
    const showPlain = activeMode === "plain" || !monacoReady.v;

    if (activeMode === "vim" && !monacoReady.v && !monacoLoading.v && !monacoLoadFailed.v) {
      void ensureMonacoInitialized();
    }

    syncEditorFromProp();
    const focusSignal = Number(props.focusSignal ?? 0);
    if (focusSignal !== lastFocusSignal) {
      lastFocusSignal = focusSignal;
      requestEditorFocus(activeMode === "vim");
    }

    const toolbarButtonClass =
      "editor-toolbar-btn rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 font-mono text-xs text-slate-200 transition cursor-pointer hover:border-slate-500 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50";

    return (
      <div
        className="monaco-vim-wrapper flex min-h-0 flex-1 flex-col gap-1.5"
        onDragOver={(event: DragEvent) => {
          event.preventDefault();
        }}
        onDrop={(event: DragEvent) => {
          event.preventDefault();
          const file = event.dataTransfer?.files?.[0];
          if (!file) {
            return;
          }

          void handleImageFile(file);
        }}
      >
        <div className="editor-toolbar flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {TOOLBAR_ACTIONS.map((item) => (
              <button
                key={item.action}
                type="button"
                className={toolbarButtonClass}
                data-md-action={item.action}
                title={item.title}
                onClick={() => handleToolbarSnippet(item.action)}
              >
                {item.label}
              </button>
            ))}
            {props.onImageUpload ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  className="editor-image-file-input hidden"
                  onChange={(event: Event) => {
                    const input = event.target as HTMLInputElement;
                    const file = input.files?.[0];
                    input.value = "";
                    if (!file) {
                      return;
                    }
                    void handleImageFile(file);
                  }}
                />
                <button
                  type="button"
                  className={toolbarButtonClass}
                  data-md-action="image"
                  title="이미지 첨부"
                  disabled={uploading.v}
                  onClick={() => {
                    fileInputRef.value?.click();
                  }}
                >
                  {uploading.v ? "업로드..." : "📷 이미지"}
                </button>
              </>
            ) : null}
          </div>

          <div
            className="editor-mode-toggle inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5 text-xs"
            data-editor-mode-toggle
          >
            <button
              type="button"
              className={`rounded px-2 py-0.5 transition cursor-pointer ${
                activeMode === "plain"
                  ? "bg-blue-500 text-slate-50 font-medium"
                  : "text-slate-300 hover:text-slate-100"
              }`}
              data-editor-mode="plain"
              aria-pressed={activeMode === "plain"}
              onClick={() => setEditorMode("plain")}
            >
              일반
            </button>
            <button
              type="button"
              className={`rounded px-2 py-0.5 transition cursor-pointer ${
                activeMode === "vim"
                  ? "bg-blue-500 text-slate-50 font-medium"
                  : "text-slate-300 hover:text-slate-100"
              }`}
              data-editor-mode="vim"
              aria-pressed={activeMode === "vim"}
              onClick={() => setEditorMode("vim")}
            >
              Vim
            </button>
          </div>
        </div>

        <div
          className={`monaco-editor-host min-h-[200px] flex-1 w-full overflow-hidden rounded-lg border border-slate-600 ${showPlain ? "hidden" : ""}`}
          ref={hostRef}
        />
        <textarea
          ref={fallbackInputRef}
          className={`note-input min-h-[200px] flex-1 w-full resize-none rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 font-mono text-sm leading-6 text-slate-100 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30 ${showPlain ? "" : "hidden"}`}
          value={props.value}
          onInput={(event: InputEvent) => {
            props.onChange((event.target as HTMLTextAreaElement).value);
            updateCursorFromFallback();
          }}
          onClick={updateCursorFromFallback}
          onKeyUp={updateCursorFromFallback}
          onKeyDown={(event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              props.onSave?.();
            }
          }}
        />
        <div
          className="monaco-vim-status min-h-[22px] font-mono text-xs text-slate-400"
          ref={statusRef}
        >
          {activeMode === "plain"
            ? "일반 편집 모드 (Vim OFF)"
            : monacoReady.v
              ? "Vim mode ready"
              : "Fallback editor mode (Vim disabled)"}
        </div>
        {uploading.v ? <div className="hint text-sm text-slate-400">Uploading image...</div> : null}
        {localMessage.v ? <div className="hint text-sm text-slate-400">{localMessage.v}</div> : null}
      </div>
    );
  };
});
