import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  FileCode2,
  FolderTree,
  Minimize2,
  Moon,
  Redo2,
  Search,
  ShieldCheck,
  Sparkles,
  ArrowDownAZ,
  Columns2,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { JsonCodeEditor, JsonCodeEditorHandle } from './components/JsonCodeEditor';
import { JsonTreeView } from './components/JsonTreeView';
import {
  sanitizeFilename,
  sanitizeScriptPayloads,
  SECURITY_LIMITS,
  validateUploadedJsonFile,
} from './utils/jsonSecurity';
import {
  formatBytes,
  formatJsonPath,
  formatJsonText,
  getIndentString,
  IndentOption,
  JSON_PRESETS,
  JsonPath,
  minifyJsonText,
  parseJsonWithLocation,
  sortJsonValue,
} from './utils/jsonUtils';

type ViewMode = 'split' | 'code' | 'tree';

const STORAGE_KEYS = {
  TEXT: 'json_studio_text_v1',
  FILENAME: 'json_studio_filename_v1',
  INDENT: 'json_studio_indent_v1',
  THEME: 'json_studio_theme_v1',
};

const DEFAULT_JSON = JSON.stringify(JSON_PRESETS[0].data, null, 2);

export default function App() {
  // Theme state synced to <html> .dark class
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const [jsonText, setJsonText] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.TEXT) ?? DEFAULT_JSON;
  });
  const [filename, setFilename] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.FILENAME) ?? JSON_PRESETS[0].filename;
  });
  const [indent, setIndent] = useState<IndentOption>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.INDENT);
    return saved === '2' || saved === '4' || saved === 'tab' ? saved : '2';
  });

  // Undo / Redo history stacks
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [cursorPos, setCursorPos] = useState<{ line: number; column: number }>({ line: 1, column: 1 });
  const [selectedPath, setSelectedPath] = useState<JsonPath>([]);
  const [expandSignal, setExpandSignal] = useState<{ mode: 'expand' | 'collapse'; tick: number } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dismissedSecurityNotice, setDismissedSecurityNotice] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const editorRef = useRef<JsonCodeEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const presetDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (jsonText.length <= SECURITY_LIMITS.MAX_LOCAL_STORAGE_BYTES) {
        localStorage.setItem(STORAGE_KEYS.TEXT, jsonText);
      }
    } catch {
      // Ignore storage quota errors safely
    }
  }, [jsonText]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.FILENAME, sanitizeFilename(filename));
    } catch {
      // Ignore storage errors
    }
  }, [filename]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.INDENT, indent);
    } catch {
      // Ignore storage errors
    }
  }, [indent]);

  // Close preset menu on outside click
  useEffect(() => {
    if (!presetMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (presetDropdownRef.current && !presetDropdownRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [presetMenuOpen]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const commitTextChange = useCallback(
    (nextText: string) => {
      setJsonText((prev) => {
        if (prev === nextText) return prev;
        setUndoStack((stack) => [...stack.slice(-49), prev]);
        setRedoStack([]);
        return nextText;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setRedoStack((r) => [...r, jsonText]);
      setJsonText(previous);
      return stack.slice(0, -1);
    });
  }, [jsonText]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      setUndoStack((u) => [...u, jsonText]);
      setJsonText(next);
      return stack.slice(0, -1);
    });
  }, [jsonText]);

  const parseResult = useMemo(() => parseJsonWithLocation(jsonText), [jsonText]);
  const selectedPathStr = useMemo(() => formatJsonPath(selectedPath), [selectedPath]);

  const handleFormat = () => {
    if (!parseResult.valid) {
      if (parseResult.error) {
        editorRef.current?.jumpToLine(parseResult.error.line, parseResult.error.column);
      }
      showToast('請先修正語法錯誤再進行格式化');
      return;
    }
    try {
      const formatted = formatJsonText(jsonText, indent);
      commitTextChange(formatted);
      showToast('已完成 JSON 格式化');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '格式化失敗');
    }
  };

  const handleMinify = () => {
    if (!parseResult.valid) {
      showToast('請先修正語法錯誤再進行壓縮');
      return;
    }
    try {
      const minified = minifyJsonText(jsonText);
      commitTextChange(minified);
      showToast('已壓縮為單行 JSON');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '壓縮失敗');
    }
  };

  const handleSortKeys = () => {
    if (!parseResult.valid) {
      showToast('請先修正語法錯誤再排序鍵名');
      return;
    }
    const sorted = sortJsonValue(parseResult.value);
    commitTextChange(JSON.stringify(sorted, null, getIndentString(indent)));
    showToast('已依字母順序排序所有鍵名');
  };

  const handleIndentChange = (nextIndent: IndentOption) => {
    setIndent(nextIndent);
    if (parseResult.valid) {
      try {
        commitTextChange(formatJsonText(jsonText, nextIndent));
      } catch {
        // Keep current text if format guard rejects
      }
    }
  };

  const handleTreeUpdate = (nextData: unknown) => {
    const formatted = JSON.stringify(nextData, null, getIndentString(indent));
    commitTextChange(formatted);
  };

  const handleSanitizeScripts = () => {
    if (!parseResult.valid) return;
    const sanitized = sanitizeScriptPayloads(parseResult.value);
    const formatted = JSON.stringify(sanitized, null, getIndentString(indent));
    commitTextChange(formatted);
    setDismissedSecurityNotice(false);
    showToast('已安全淨化所有可疑腳本與標籤字串');
  };

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(jsonText);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1600);
  };

  const handleCopyPath = async () => {
    await navigator.clipboard.writeText(selectedPathStr);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1400);
  };

  const handleDownload = () => {
    const finalName = sanitizeFilename(filename);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = finalName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`已下載 ${finalName}`);
  };

  const loadFile = async (file: File) => {
    setUploadError(null);
    setDismissedSecurityNotice(false);
    const res = await validateUploadedJsonFile(file);
    if (!res.ok) {
      setUploadError(res.reason);
      showToast('檔案未通過安全檢查，已拒絕載入');
      return;
    }
    commitTextChange(res.text);
    setFilename(res.filename);
    setSelectedPath([]);
    showToast(`已安全載入 ${res.filename}`);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadFile(file);
    }
    e.target.value = '';
  };

  const handleClear = () => {
    commitTextChange('{\n  \n}');
    setSelectedPath([]);
    editorRef.current?.focus();
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = JSON_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    commitTextChange(JSON.stringify(preset.data, null, getIndentString(indent)));
    setFilename(preset.filename);
    setSelectedPath([]);
    setPresetMenuOpen(false);
    showToast(`已載入「${preset.label}」`);
  };

  // Drag & drop .json file anywhere in window
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      loadFile(file);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors"
    >
      {/* Hidden File Input (strict .json filter) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Top Bar Contract: Zone 1 (Wordmark) — Zone 2 (Clean Utility Nav) — Zone 3 (1 Primary CTA) */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-8 px-6 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
        {/* Zone 1: Single-line Brand Title */}
        <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          JSON 檢視與編輯器
        </div>

        {/* Zone 2: Clean Single-Line Nav Actions */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <div ref={presetDropdownRef} className="relative">
            <button
              type="button"
              onClick={() => setPresetMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>載入範例</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {presetMenuOpen && (
              <div className="absolute left-0 top-full mt-2 w-48 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg z-40">
                {JSON_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center justify-between"
                  >
                    <span className="font-medium">{preset.label}</span>
                    <span className="text-[11px] font-mono text-slate-400">{preset.filename}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-slate-400" />
            <span>上傳 JSON</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 hover:text-rose-600 dark:hover:text-rose-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-400" />
            <span>清空內容</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label={theme === 'light' ? '切換至深色模式' : '切換至淺色模式'}
            className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'light' ? (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-400" />
                <span>深色模式</span>
              </>
            ) : (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span>淺色模式</span>
              </>
            )}
          </button>
        </nav>

        {/* Zone 3: 1 Primary CTA */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>下載 JSON</span>
          </button>
        </div>
      </header>

      {/* Workspace Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
        {/* Left: View Mode Switcher + Formatting Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Segmented View Switcher */}
          <div
            role="tablist"
            aria-label="檢視模式"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'split'}
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'split'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分割檢視</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'code'}
              onClick={() => setViewMode('code')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'code'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>程式碼</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'tree'}
              onClick={() => setViewMode('tree')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'tree'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              <span>樹狀結構</span>
            </button>
          </div>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

          {/* Format / Minify / Sort / Undo / Redo */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleFormat}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>格式化</span>
            </button>

            <button
              type="button"
              onClick={handleMinify}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5 text-slate-500" />
              <span>壓縮</span>
            </button>

            <button
              type="button"
              onClick={handleSortKeys}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowDownAZ className="w-3.5 h-3.5 text-slate-500" />
              <span>鍵名排序</span>
            </button>

            <select
              aria-label="縮排設定"
              value={indent}
              onChange={(e) => handleIndentChange(e.target.value as IndentOption)}
              className="px-2 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              <option value="2">2 空格</option>
              <option value="4">4 空格</option>
              <option value="tab">Tab 縮排</option>
            </select>

            <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 overflow-hidden">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title="復原上一步"
                aria-label="復原上一步"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700" />
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="重做下一步"
                aria-label="重做下一步"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Right: Search + Filename + Copy */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search Input */}
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜尋 Key 或 Value..."
              aria-label="搜尋 Key 或 Value"
              className="pl-8 pr-7 py-1.5 text-xs rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 w-44 sm:w-52"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清除搜尋"
                className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filename Input for Download */}
          <div className="hidden lg:flex items-center gap-1.5">
            <label htmlFor="json-filename" className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
              檔名
            </label>
            <input
              id="json-filename"
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              className="font-mono text-xs px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-sky-500 w-36"
            />
          </div>

          {/* Copy Button */}
          <button
            type="button"
            onClick={handleCopyJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedCode ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="text-emerald-700 dark:text-emerald-400">已複製</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                <span>複製全部</span>
              </>
            )}
          </button>

          {/* Mobile Quick File Upload / Theme */}
          <div className="flex md:hidden items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="匯入 JSON 檔案"
              className="p-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label="切換深淺主題"
              className="p-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
            </button>
          </div>
        </div>
      </div>

      {/* Upload Rejection Alert Banner */}
      {uploadError && (
        <div
          role="alert"
          className="shrink-0 px-6 py-2.5 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900/80 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2 min-w-0 text-xs text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="font-medium shrink-0">上傳攔截：</span>
            <span className="truncate">{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="關閉上傳錯誤通知"
            className="text-rose-600 dark:text-rose-300 hover:text-rose-900 dark:hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Script Injection / Prototype Pollution Security Notice Banner */}
      {parseResult.valid &&
        !dismissedSecurityNotice &&
        (parseResult.scriptFindings.length > 0 || parseResult.removedPrototypeKeys.length > 0) && (
          <div
            role="status"
            className="shrink-0 px-6 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/70 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                {parseResult.scriptFindings.length > 0 && (
                  <>
                    偵測到{' '}
                    <strong className="font-mono tabular-nums">
                      {parseResult.scriptFindings.length}
                    </strong>{' '}
                    處潛在腳本字串（如 {parseResult.scriptFindings[0].path}：
                    {parseResult.scriptFindings[0].reason}），目前僅以純文字隔離顯示。
                  </>
                )}
                {parseResult.removedPrototypeKeys.length > 0 && (
                  <>
                    {' '}
                    已自動過濾{' '}
                    <strong className="font-mono tabular-nums">
                      {parseResult.removedPrototypeKeys.length}
                    </strong>{' '}
                    個危險原型鍵名。
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {parseResult.scriptFindings.length > 0 && (
                <button
                  type="button"
                  onClick={handleSanitizeScripts}
                  className="px-2.5 py-1 text-xs font-medium rounded bg-amber-600 hover:bg-amber-700 text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  一鍵淨化可疑腳本
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedSecurityNotice(true)}
                aria-label="忽略安全提醒"
                className="text-amber-700 dark:text-amber-300 hover:text-amber-950 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

      {/* Main Split / Single Editor + Tree Workspace */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Left Pane: Syntax-Highlighted Code Editor */}
        {(viewMode === 'split' || viewMode === 'code') && (
          <section
            aria-label="程式碼編輯面板"
            className={`flex flex-col min-h-0 bg-white dark:bg-slate-950 ${
              viewMode === 'split' ? 'flex-1 lg:w-1/2' : 'flex-1 w-full'
            }`}
          >
            {/* Pane Sub-Header */}
            <div className="h-10 shrink-0 px-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
              <div className="flex items-center gap-3 min-w-0">
                <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  程式碼編輯
                </h2>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                {parseResult.valid ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>語法正確</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      parseResult.error &&
                      editorRef.current?.jumpToLine(parseResult.error.line, parseResult.error.column)
                    }
                    className="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="tabular-nums">
                      第 {parseResult.error?.line} 行語法錯誤
                    </span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0">
                <span>
                  第 {cursorPos.line} 行, 第 {cursorPos.column} 欄
                </span>
              </div>
            </div>

            {/* Inline Error Banner when invalid */}
            {!parseResult.valid && parseResult.error && (
              <div className="shrink-0 px-4 py-2 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900/70 flex items-center justify-between gap-3">
                <p className="text-xs text-rose-800 dark:text-rose-200 truncate">
                  <span className="font-mono font-semibold mr-2 tabular-nums">
                    L{parseResult.error.line}:C{parseResult.error.column}
                  </span>
                  {parseResult.error.message}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    editorRef.current?.jumpToLine(parseResult.error!.line, parseResult.error!.column)
                  }
                  className="text-xs font-medium text-rose-700 dark:text-rose-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  跳至錯誤行
                </button>
              </div>
            )}

            {/* Code Editor Surface */}
            <div className="flex-1 min-h-0">
              <JsonCodeEditor
                ref={editorRef}
                value={jsonText}
                onChange={commitTextChange}
                indent={indent}
                error={parseResult.error}
                searchQuery={searchQuery}
                onCursorChange={(line, column) => setCursorPos({ line, column })}
              />
            </div>
          </section>
        )}

        {/* Right Pane: Interactive Tree Viewer */}
        {(viewMode === 'split' || viewMode === 'tree') && (
          <section
            aria-label="樹狀結構檢視面板"
            className={`flex flex-col min-h-0 bg-white dark:bg-slate-950 ${
              viewMode === 'split' ? 'flex-1 lg:w-1/2' : 'flex-1 w-full'
            }`}
          >
            {/* Pane Sub-Header */}
            <div className="h-10 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
                  樹狀檢視
                </h2>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <button
                  type="button"
                  onClick={handleCopyPath}
                  title="點擊複製目前節點路徑"
                  className="inline-flex items-center gap-1.5 min-w-0 font-mono text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 truncate cursor-pointer"
                >
                  <span className="truncate">{selectedPathStr}</span>
                  {copiedPath ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-3 h-3 opacity-60 shrink-0" />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setExpandSignal((s) => ({ mode: 'expand', tick: (s?.tick ?? 0) + 1 }))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                  <span>全部展開</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExpandSignal((s) => ({ mode: 'collapse', tick: (s?.tick ?? 0) + 1 }))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                  <span>全部收合</span>
                </button>
              </div>
            </div>

            {/* Tree Viewer Surface */}
            <div className="flex-1 min-h-0">
              <JsonTreeView
                data={parseResult.value}
                isValid={parseResult.valid}
                searchQuery={searchQuery}
                expandSignal={expandSignal}
                selectedPath={selectedPath}
                onSelectPath={setSelectedPath}
                onUpdateData={handleTreeUpdate}
                onSecurityNotice={showToast}
              />
            </div>
          </section>
        )}
      </main>

      {/* Clean Footer: Syntax Color Legend & Real Document Stats */}
      <footer className="h-9 shrink-0 px-6 flex items-center justify-between gap-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400">
        {/* Syntax Legend */}
        <div className="flex items-center gap-4 overflow-x-auto whitespace-nowrap">
          <span className="hidden sm:inline text-slate-400 dark:text-slate-500">語法配色</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-sky-700 dark:bg-sky-400" />
            <span>Key 鍵名</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-700 dark:bg-emerald-400" />
            <span>String 字串</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-700 dark:bg-amber-300" />
            <span>Number 數值</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-violet-700 dark:bg-violet-400" />
            <span>Boolean 布林</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-rose-600 dark:bg-rose-400" />
            <span>Null 空值</span>
          </span>
        </div>

        {/* Real Document Stats + Safety Guard Info */}
        <div className="flex items-center gap-2 font-mono tabular-nums whitespace-nowrap shrink-0">
          <span
            title="已啟用安全防護：嚴格驗證 .json 檔案、單檔上限 2 MB、最大巢狀深度 64 層、阻擋原型污染與純文字腳本隔離"
            className="hidden md:inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-sans"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>安全防護啟用</span>
          </span>
          <span aria-hidden="true" className="hidden md:inline">·</span>
          <span>{parseResult.stats.lines} 行</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(parseResult.stats.bytes)}</span>
          {parseResult.valid && (
            <>
              <span aria-hidden="true">·</span>
              <span className="hidden sm:inline">{parseResult.stats.keys} 鍵</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">深度 {parseResult.stats.maxDepth}</span>
            </>
          )}
        </div>
      </footer>

      {/* Drag & Drop File Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
          <div className="px-8 py-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-center">
            <Upload className="w-8 h-8 mx-auto mb-2 text-sky-600 dark:text-sky-400" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              放開滑鼠以上傳並驗證 JSON 文件
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              僅限 .json 純文字檔 · 單檔上限 2 MB · 最大巢狀深度 64 層 · 本機安全解析
            </p>
          </div>
        </div>
      )}

      {/* Action Confirmation Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 right-6 z-40 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium shadow-lg border border-slate-700/60"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
