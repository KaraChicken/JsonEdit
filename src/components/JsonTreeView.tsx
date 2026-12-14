import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  detectScriptStringReason,
  isForbiddenObjectKey,
} from '../utils/jsonSecurity';
import {
  addChildAtPath,
  deleteAtPath,
  formatJsonPath,
  JsonPath,
  parseRawInputValue,
  renameKeyAtPath,
  updateValueAtPath,
} from '../utils/jsonUtils';

interface JsonTreeViewProps {
  data: unknown;
  isValid: boolean;
  searchQuery: string;
  expandSignal: { mode: 'expand' | 'collapse'; tick: number } | null;
  selectedPath: JsonPath;
  onSelectPath: (path: JsonPath) => void;
  onUpdateData: (nextData: unknown) => void;
  onSecurityNotice?: (message: string) => void;
}

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return text;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let match = idx;
  let keyIdx = 0;

  while (match !== -1) {
    if (match > cursor) {
      nodes.push(text.slice(cursor, match));
    }
    nodes.push(
      <mark
        key={keyIdx++}
        className="bg-amber-200/80 dark:bg-amber-500/35 text-slate-950 dark:text-amber-100 rounded-[2px] px-0.5"
      >
        {text.slice(match, match + query.length)}
      </mark>
    );
    cursor = match + query.length;
    match = lower.indexOf(q, cursor);
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return <>{nodes}</>;
}

function subtreeHasMatch(value: unknown, keyLabel: string | null, query: string): boolean {
  if (!query) return false;
  const q = query.toLowerCase();
  if (keyLabel !== null && keyLabel.toLowerCase().includes(q)) return true;
  if (value === null) return 'null'.includes(q);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).toLowerCase().includes(q);
  }
  if (Array.isArray(value)) {
    return value.some((item, idx) => subtreeHasMatch(item, String(idx), query));
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
      subtreeHasMatch(v, k, query)
    );
  }
  return false;
}

function formatEditableValue(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === null) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  return JSON.stringify(val);
}

interface TreeNodeProps {
  nodeKey: string | number | null;
  value: unknown;
  path: JsonPath;
  depth: number;
  isLast: boolean;
  isArrayItem: boolean;
  searchQuery: string;
  expandSignal: { mode: 'expand' | 'collapse'; tick: number } | null;
  selectedPathStr: string;
  onSelectPath: (path: JsonPath) => void;
  onUpdateValue: (path: JsonPath, val: unknown) => void;
  onRenameKey: (path: JsonPath, nextKey: string) => void;
  onDelete: (path: JsonPath) => void;
  onAddChild: (path: JsonPath, key: string | null, val: unknown) => void;
  onSecurityNotice?: (message: string) => void;
}

const TreeNode: React.FC<TreeNodeProps> = ({
  nodeKey,
  value,
  path,
  depth,
  isLast,
  isArrayItem,
  searchQuery,
  expandSignal,
  selectedPathStr,
  onSelectPath,
  onUpdateValue,
  onRenameKey,
  onDelete,
  onAddChild,
  onSecurityNotice,
}) => {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  const isArray = Array.isArray(value);
  const isContainer = isObject || isArray;

  const [expanded, setExpanded] = useState<boolean>(depth < 2);
  const [editingValue, setEditingValue] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [draftKey, setDraftKey] = useState('');
  const [addingChild, setAddingChild] = useState(false);
  const [newChildKey, setNewChildKey] = useState('');
  const [newChildVal, setNewChildVal] = useState('""');
  const [copiedRow, setCopiedRow] = useState(false);

  const pathStr = useMemo(() => formatJsonPath(path), [path]);
  const isSelected = selectedPathStr === pathStr;

  useEffect(() => {
    if (!expandSignal) return;
    if (expandSignal.mode === 'expand') {
      setExpanded(true);
    } else {
      setExpanded(depth === 0);
    }
  }, [expandSignal, depth]);

  useEffect(() => {
    if (searchQuery && isContainer) {
      const keyStr = nodeKey !== null ? String(nodeKey) : null;
      if (subtreeHasMatch(value, keyStr, searchQuery)) {
        setExpanded(true);
      }
    }
  }, [searchQuery, isContainer, value, nodeKey]);

  const entries = useMemo(() => {
    if (isArray) {
      return (value as unknown[]).map((v, i) => [i, v] as const);
    }
    if (isObject) {
      return Object.entries(value as Record<string, unknown>);
    }
    return [];
  }, [isArray, isObject, value]);

  const startValueEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isContainer) return;
    setDraftValue(formatEditableValue(value));
    setEditingValue(true);
  };

  const commitValueEdit = () => {
    setEditingValue(false);
    const parsed = parseRawInputValue(draftValue);
    onUpdateValue(path, parsed);
  };

  const startKeyEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isArrayItem || nodeKey === null) return;
    setDraftKey(String(nodeKey));
    setEditingKey(true);
  };

  const commitKeyEdit = () => {
    setEditingKey(false);
    const trimmed = draftKey.trim();
    if (isForbiddenObjectKey(trimmed)) {
      onSecurityNotice?.(`基於安全防護，禁止使用保留字鍵名「${trimmed}」。`);
      return;
    }
    if (trimmed && trimmed !== String(nodeKey)) {
      onRenameKey(path, trimmed);
    }
  };

  const handleCopyNode = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(JSON.stringify(value, null, 2));
    setCopiedRow(true);
    setTimeout(() => setCopiedRow(false), 1200);
  };

  const handleCommitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = newChildKey.trim();
    if (isObject && !trimmedKey) return;
    if (isObject && isForbiddenObjectKey(trimmedKey)) {
      onSecurityNotice?.(`基於安全防護，禁止新增保留字鍵名「${trimmedKey}」。`);
      return;
    }
    const parsedVal = parseRawInputValue(newChildVal);
    onAddChild(path, isObject ? trimmedKey : null, parsedVal);
    setNewChildKey('');
    setNewChildVal('""');
    setAddingChild(false);
    setExpanded(true);
  };

  const renderPrimitiveValue = () => {
    if (editingValue) {
      return (
        <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="text"
            autoFocus
            value={draftValue}
            onChange={(e) => setDraftValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitValueEdit();
              if (e.key === 'Escape') setEditingValue(false);
            }}
            onBlur={commitValueEdit}
            className="font-mono text-[13px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-sky-500 text-slate-900 dark:text-slate-100 focus:outline-none min-w-[140px]"
          />
        </span>
      );
    }

    if (typeof value === 'string') {
      const scriptRisk = detectScriptStringReason(value);
      return (
        <span className="inline-flex items-baseline gap-1.5">
          <span
            onDoubleClick={startValueEdit}
            title="雙擊編輯值"
            className="text-emerald-700 dark:text-emerald-400 break-all cursor-text"
          >
            "{highlightMatch(value, searchQuery)}"
          </span>
          {scriptRisk && (
            <span
              title={`安全提醒：${scriptRisk}（已純文字隔離顯示，不會執行）`}
              className="inline-flex items-center text-amber-600 dark:text-amber-400 shrink-0"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
            </span>
          )}
        </span>
      );
    }
    if (typeof value === 'number') {
      return (
        <span
          onDoubleClick={startValueEdit}
          title="雙擊編輯數值"
          className="text-amber-700 dark:text-amber-300 tabular-nums cursor-text"
        >
          {highlightMatch(String(value), searchQuery)}
        </span>
      );
    }
    if (typeof value === 'boolean') {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUpdateValue(path, !value);
          }}
          title="點擊切換布林值"
          className="text-violet-700 dark:text-violet-400 font-medium hover:underline cursor-pointer"
        >
          {highlightMatch(String(value), searchQuery)}
        </button>
      );
    }
    if (value === null) {
      return (
        <span
          onDoubleClick={startValueEdit}
          title="雙擊編輯值"
          className="text-rose-600 dark:text-rose-400 italic cursor-text"
        >
          {highlightMatch('null', searchQuery)}
        </span>
      );
    }
    return null;
  };

  const comma = !isLast && depth > 0 ? <span className="text-slate-400 dark:text-slate-600">,</span> : null;

  return (
    <div className="font-mono text-[13px] leading-[24px]">
      {/* Current Node Row */}
      <div
        onClick={() => onSelectPath(path)}
        className={`group flex items-start gap-1.5 rounded-md px-1.5 py-0.5 transition-colors cursor-pointer ${
          isSelected
            ? 'bg-sky-50/90 dark:bg-sky-950/40'
            : 'hover:bg-slate-100/80 dark:hover:bg-slate-900/60'
        }`}
      >
        {/* Expand/Collapse Toggle */}
        <span className="w-4 h-6 flex items-center justify-center shrink-0">
          {isContainer && entries.length > 0 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((prev) => !prev);
              }}
              aria-label={expanded ? '收合節點' : '展開節點'}
              className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          ) : null}
        </span>

        {/* Key + Colon + Value / Container Header */}
        <div className="flex-1 min-w-0 flex flex-wrap items-baseline gap-x-1">
          {nodeKey !== null && (
            <>
              {editingKey ? (
                <input
                  type="text"
                  autoFocus
                  value={draftKey}
                  onChange={(e) => setDraftKey(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitKeyEdit();
                    if (e.key === 'Escape') setEditingKey(false);
                  }}
                  onBlur={commitKeyEdit}
                  className="font-mono text-[13px] px-1.5 py-0 rounded bg-white dark:bg-slate-900 border border-sky-500 text-sky-700 dark:text-sky-300 focus:outline-none"
                />
              ) : isArrayItem ? (
                <span className="text-slate-400 dark:text-slate-500 tabular-nums select-none">
                  [{nodeKey}]
                </span>
              ) : (
                <span
                  onDoubleClick={startKeyEdit}
                  title="雙擊重新命名 Key"
                  className="text-sky-700 dark:text-sky-400 font-medium cursor-text"
                >
                  "{highlightMatch(String(nodeKey), searchQuery)}"
                </span>
              )}
              <span className="text-slate-400 dark:text-slate-500 mr-1">:</span>
            </>
          )}

          {isContainer ? (
            <span className="inline-flex items-baseline gap-1.5">
              <span className="text-slate-600 dark:text-slate-400 font-medium">
                {isArray ? '[' : '{'}
              </span>
              {(!expanded || entries.length === 0) && (
                <>
                  <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums font-sans">
                    {entries.length === 0
                      ? isArray
                        ? '空陣列'
                        : '空物件'
                      : isArray
                        ? `${entries.length} 項目`
                        : `${entries.length} 屬性`}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400 font-medium">
                    {isArray ? ']' : '}'}
                  </span>
                  {comma}
                </>
              )}
            </span>
          ) : (
            <span className="inline-flex items-baseline flex-wrap">
              {renderPrimitiveValue()}
              {comma}
            </span>
          )}
        </div>

        {/* Row Hover Action Controls */}
        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 shrink-0 transition-opacity">
          {!isContainer && !editingValue && (
            <button
              type="button"
              onClick={startValueEdit}
              title="編輯值"
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
            >
              <Pencil className="w-3 h-3" />
            </button>
          )}
          {isContainer && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(true);
                setAddingChild(true);
              }}
              title={isArray ? '新增項目' : '新增屬性'}
              className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyNode}
            title="複製此節點 JSON"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            {copiedRow ? <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
          </button>
          {depth > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(path);
              }}
              title="刪除此節點"
              className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Children */}
      {isContainer && expanded && (entries.length > 0 || addingChild) && (
        <div className="relative pl-5 ml-2">
          <div
            aria-hidden="true"
            className="absolute left-1.5 top-0 bottom-2 w-px bg-slate-200 dark:bg-slate-800"
          />
          {entries.map(([childKey, childVal], idx) => (
            <TreeNode
              key={`${String(childKey)}-${idx}`}
              nodeKey={childKey}
              value={childVal}
              path={[...path, childKey]}
              depth={depth + 1}
              isLast={idx === entries.length - 1 && !addingChild}
              isArrayItem={isArray}
              searchQuery={searchQuery}
              expandSignal={expandSignal}
              selectedPathStr={selectedPathStr}
              onSelectPath={onSelectPath}
              onUpdateValue={onUpdateValue}
              onRenameKey={onRenameKey}
              onDelete={onDelete}
              onAddChild={onAddChild}
              onSecurityNotice={onSecurityNotice}
            />
          ))}

          {/* Inline Add Child Row */}
          {addingChild && (
            <form
              onSubmit={handleCommitAdd}
              className="flex flex-wrap items-center gap-1.5 py-1 pl-5 pr-2 my-0.5 rounded-md bg-slate-100/90 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800"
            >
              {isObject && (
                <>
                  <input
                    type="text"
                    autoFocus
                    placeholder="Key 名稱"
                    value={newChildKey}
                    onChange={(e) => setNewChildKey(e.target.value)}
                    className="font-mono text-xs px-2 py-1 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sky-700 dark:text-sky-400 focus:outline-none focus:border-sky-500 w-32"
                  />
                  <span className="text-slate-400">:</span>
                </>
              )}
              <input
                type="text"
                autoFocus={isArray}
                placeholder='值 (例如 "文字", 123, true, {})'
                value={newChildVal}
                onChange={(e) => setNewChildVal(e.target.value)}
                className="font-mono text-xs px-2 py-1 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 flex-1 min-w-[140px]"
              />
              <button
                type="submit"
                className="px-2 py-1 text-xs font-sans font-medium rounded bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                新增
              </button>
              <button
                type="button"
                onClick={() => setAddingChild(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="取消新增"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {/* Closing Brace */}
          <div className="pl-1 text-slate-600 dark:text-slate-400 font-medium">
            {isArray ? ']' : '}'}
            {comma}
          </div>
        </div>
      )}
    </div>
  );
};

export const JsonTreeView: React.FC<JsonTreeViewProps> = ({
  data,
  isValid,
  searchQuery,
  expandSignal,
  selectedPath,
  onSelectPath,
  onUpdateData,
  onSecurityNotice,
}) => {
  const selectedPathStr = useMemo(() => formatJsonPath(selectedPath), [selectedPath]);

  if (!isValid) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
          目前 JSON 語法尚未完整，無法產生樹狀結構
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
          修正左側編輯器中的語法錯誤後，樹狀檢視會自動同步更新。您也可以點擊上方的錯誤提示快速跳至對應行數。
        </p>
      </div>
    );
  }

  return (
    <div className="studio-scroll h-full overflow-auto p-4">
      <TreeNode
        nodeKey={null}
        value={data}
        path={[]}
        depth={0}
        isLast={true}
        isArrayItem={false}
        searchQuery={searchQuery}
        expandSignal={expandSignal}
        selectedPathStr={selectedPathStr}
        onSelectPath={onSelectPath}
        onUpdateValue={(path, nextVal) => onUpdateData(updateValueAtPath(data, path, nextVal))}
        onRenameKey={(path, nextKey) => onUpdateData(renameKeyAtPath(data, path, nextKey))}
        onDelete={(path) => onUpdateData(deleteAtPath(data, path))}
        onAddChild={(path, key, val) => onUpdateData(addChildAtPath(data, path, key, val))}
        onSecurityNotice={onSecurityNotice}
      />
    </div>
  );
};
