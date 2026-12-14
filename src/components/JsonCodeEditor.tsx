import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  IndentOption,
  JsonErrorInfo,
  JsonToken,
  JsonTokenType,
  tokenizeJsonLines,
} from '../utils/jsonUtils';

export interface JsonCodeEditorHandle {
  jumpToLine: (line: number, column?: number) => void;
  focus: () => void;
}

interface JsonCodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  indent: IndentOption;
  error?: JsonErrorInfo;
  searchQuery: string;
  onCursorChange?: (line: number, column: number) => void;
}

const TOKEN_CLASS_MAP: Record<JsonTokenType, string> = {
  key: 'text-sky-700 dark:text-sky-400 font-medium',
  string: 'text-emerald-700 dark:text-emerald-400',
  number: 'text-amber-700 dark:text-amber-300',
  boolean: 'text-violet-700 dark:text-violet-400 font-medium',
  null: 'text-rose-600 dark:text-rose-400 italic',
  brace: 'text-slate-600 dark:text-slate-400 font-medium',
  punctuation: 'text-slate-400 dark:text-slate-500',
  whitespace: '',
  invalid: 'text-rose-600 dark:text-rose-400 underline decoration-wavy decoration-rose-500',
};

const LINE_HEIGHT_PX = 22;
const PADDING_TOP_PX = 16;

function renderHighlightedSegment(
  text: string,
  baseClass: string,
  searchQuery: string,
  keyPrefix: string
): React.ReactNode {
  if (!searchQuery || !text) {
    return (
      <span key={keyPrefix} className={baseClass}>
        {text}
      </span>
    );
  }

  const lowerText = text.toLowerCase();
  const lowerQuery = searchQuery.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx === -1) {
    return (
      <span key={keyPrefix} className={baseClass}>
        {text}
      </span>
    );
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = idx;
  let partNum = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(
        <span key={`${keyPrefix}-t-${partNum++}`} className={baseClass}>
          {text.slice(cursor, matchIdx)}
        </span>
      );
    }
    const matchedText = text.slice(matchIdx, matchIdx + searchQuery.length);
    parts.push(
      <mark
        key={`${keyPrefix}-m-${partNum++}`}
        className={`${baseClass} bg-amber-200/80 dark:bg-amber-500/30 text-slate-950 dark:text-amber-100 rounded-[2px]`}
      >
        {matchedText}
      </mark>
    );
    cursor = matchIdx + searchQuery.length;
    matchIdx = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    parts.push(
      <span key={`${keyPrefix}-t-${partNum++}`} className={baseClass}>
        {text.slice(cursor)}
      </span>
    );
  }

  return <React.Fragment key={keyPrefix}>{parts}</React.Fragment>;
}

export const JsonCodeEditor = React.forwardRef<JsonCodeEditorHandle, JsonCodeEditorProps>(
  ({ value, onChange, indent, error, searchQuery, onCursorChange }, ref) => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const preRef = useRef<HTMLPreElement>(null);
    const gutterRef = useRef<HTMLDivElement>(null);
    const [activeLine, setActiveLine] = useState<number>(1);

    const tokenLines = useMemo(() => tokenizeJsonLines(value), [value]);
    const lineCount = tokenLines.length;

    const indentUnit = indent === 'tab' ? '\t' : indent === '4' ? '    ' : '  ';

    const syncScroll = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      if (preRef.current) {
        preRef.current.scrollTop = ta.scrollTop;
        preRef.current.scrollLeft = ta.scrollLeft;
      }
      if (gutterRef.current) {
        gutterRef.current.scrollTop = ta.scrollTop;
      }
    };

    const updateCursorPosition = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      const pos = ta.selectionStart ?? 0;
      const before = ta.value.slice(0, pos);
      const lines = before.split('\n');
      const ln = lines.length;
      const col = lines[lines.length - 1].length + 1;
      setActiveLine(ln);
      onCursorChange?.(ln, col);
    };

    useImperativeHandle(ref, () => ({
      jumpToLine: (targetLine: number, targetCol = 1) => {
        const ta = textareaRef.current;
        if (!ta) return;
        const lines = ta.value.split('\n');
        const clampedLine = Math.max(1, Math.min(targetLine, lines.length));
        let offset = 0;
        for (let i = 0; i < clampedLine - 1; i++) {
          offset += lines[i].length + 1;
        }
        const lineLen = lines[clampedLine - 1]?.length ?? 0;
        offset += Math.min(Math.max(0, targetCol - 1), lineLen);

        ta.focus();
        ta.setSelectionRange(offset, offset);

        const targetScrollTop = Math.max(
          0,
          (clampedLine - 4) * LINE_HEIGHT_PX
        );
        ta.scrollTop = targetScrollTop;
        syncScroll();
        updateCursorPosition();
      },
      focus: () => {
        textareaRef.current?.focus();
      },
    }));

    useEffect(() => {
      syncScroll();
    }, [value]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;

      // Tab / Shift+Tab indentation
      if (e.key === 'Tab') {
        e.preventDefault();
        const val = ta.value;

        if (start === end && !e.shiftKey) {
          const next = val.slice(0, start) + indentUnit + val.slice(end);
          onChange(next);
          requestAnimationFrame(() => {
            ta.selectionStart = ta.selectionEnd = start + indentUnit.length;
            updateCursorPosition();
          });
          return;
        }

        // Multi-line or Shift+Tab indent/unindent
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const lineEndIndex = val.indexOf('\n', end);
        const blockEnd = lineEndIndex === -1 ? val.length : lineEndIndex;
        const block = val.slice(lineStart, blockEnd);
        const blockLines = block.split('\n');

        let deltaStart = 0;
        let deltaTotal = 0;

        const updatedLines = blockLines.map((ln, idx) => {
          if (e.shiftKey) {
            if (ln.startsWith(indentUnit)) {
              if (idx === 0) deltaStart -= indentUnit.length;
              deltaTotal -= indentUnit.length;
              return ln.slice(indentUnit.length);
            }
            const spacesMatch = ln.match(/^( +|\t)/);
            if (spacesMatch) {
              const removeLen = Math.min(spacesMatch[0].length, indentUnit.length);
              if (idx === 0) deltaStart -= removeLen;
              deltaTotal -= removeLen;
              return ln.slice(removeLen);
            }
            return ln;
          } else {
            if (idx === 0) deltaStart += indentUnit.length;
            deltaTotal += indentUnit.length;
            return indentUnit + ln;
          }
        });

        const next = val.slice(0, lineStart) + updatedLines.join('\n') + val.slice(blockEnd);
        onChange(next);
        requestAnimationFrame(() => {
          ta.selectionStart = Math.max(lineStart, start + deltaStart);
          ta.selectionEnd = Math.max(lineStart, end + deltaTotal);
          updateCursorPosition();
        });
        return;
      }

      // Smart Enter auto-indent & brace expansion
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = ta.value;
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const currentLineBefore = val.slice(lineStart, start);
        const baseIndent = currentLineBefore.match(/^[ \t]*/)?.[0] ?? '';
        const prevChar = val[start - 1];
        const nextChar = val[end];

        if ((prevChar === '{' && nextChar === '}') || (prevChar === '[' && nextChar === ']')) {
          const insertion = `\n${baseIndent}${indentUnit}\n${baseIndent}`;
          const next = val.slice(0, start) + insertion + val.slice(end);
          onChange(next);
          const cursorOffset = start + 1 + baseIndent.length + indentUnit.length;
          requestAnimationFrame(() => {
            ta.selectionStart = ta.selectionEnd = cursorOffset;
            updateCursorPosition();
          });
          return;
        }

        const extraIndent = prevChar === '{' || prevChar === '[' ? indentUnit : '';
        const insertion = `\n${baseIndent}${extraIndent}`;
        const next = val.slice(0, start) + insertion + val.slice(end);
        onChange(next);
        const cursorOffset = start + insertion.length;
        requestAnimationFrame(() => {
          ta.selectionStart = ta.selectionEnd = cursorOffset;
          updateCursorPosition();
        });
        return;
      }

      // Auto-close pairs when no selection
      if (start === end && (e.key === '{' || e.key === '[' || e.key === '"')) {
        const closeMap: Record<string, string> = {
          '{': '}',
          '[': ']',
          '"': '"',
        };
        const nextChar = ta.value[end];
        if (e.key === '"' && nextChar === '"') {
          e.preventDefault();
          requestAnimationFrame(() => {
            ta.selectionStart = ta.selectionEnd = start + 1;
            updateCursorPosition();
          });
          return;
        }
        if (!nextChar || ' \t\r\n,}]'.includes(nextChar)) {
          e.preventDefault();
          const closeChar = closeMap[e.key];
          const next = ta.value.slice(0, start) + e.key + closeChar + ta.value.slice(end);
          onChange(next);
          requestAnimationFrame(() => {
            ta.selectionStart = ta.selectionEnd = start + 1;
            updateCursorPosition();
          });
        }
      }
    };

    const gutterWidthCh = Math.max(3, String(lineCount).length + 1);

    return (
      <div className="relative flex h-full w-full overflow-hidden bg-white dark:bg-slate-950">
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="select-none overflow-hidden border-r border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-900/50 text-right shrink-0"
          style={{
            width: `${gutterWidthCh + 1.5}ch`,
            paddingTop: `${PADDING_TOP_PX}px`,
            paddingBottom: '48px',
          }}
        >
          {tokenLines.map((_, index) => {
            const lineNum = index + 1;
            const isError = error?.line === lineNum;
            const isActive = activeLine === lineNum;
            return (
              <div
                key={lineNum}
                className={`json-code-metrics tabular-nums pr-3 pl-2 ${
                  isError
                    ? 'bg-rose-100/80 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 font-semibold'
                    : isActive
                      ? 'text-slate-900 dark:text-slate-200 font-medium bg-slate-100/70 dark:bg-slate-800/40'
                      : 'text-slate-400 dark:text-slate-600'
                }`}
              >
                {lineNum}
              </div>
            );
          })}
        </div>

        {/* Overlaid Highlighted Pre + Transparent Textarea */}
        <div className="relative flex-1 h-full overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            className="json-code-metrics pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre px-4"
            style={{
              paddingTop: `${PADDING_TOP_PX}px`,
              paddingBottom: '48px',
            }}
          >
            {tokenLines.map((lineTokens: JsonToken[], lineIdx: number) => {
              const lineNum = lineIdx + 1;
              const isError = error?.line === lineNum;
              const isActive = activeLine === lineNum;
              return (
                <div
                  key={lineNum}
                  className={`min-h-[22px] ${
                    isError
                      ? 'bg-rose-50/90 dark:bg-rose-950/35 -mx-4 px-4'
                      : isActive
                        ? 'bg-slate-50/90 dark:bg-slate-900/40 -mx-4 px-4'
                        : ''
                  }`}
                >
                  {lineTokens.length === 0 ? (
                    <span>{' '}</span>
                  ) : (
                    lineTokens.map((tok, tokIdx) =>
                      renderHighlightedSegment(
                        tok.value,
                        TOKEN_CLASS_MAP[tok.type],
                        tok.type !== 'whitespace' ? searchQuery : '',
                        `${lineNum}-${tokIdx}`
                      )
                    )
                  )}
                </div>
              );
            })}
            {/* Trailing space ensures matching scrollHeight when text ends with newline */}
            {'\n'}
          </pre>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
            onClick={updateCursorPosition}
            onKeyUp={updateCursorPosition}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            aria-label="JSON 程式碼編輯區"
            placeholder="在此輸入、貼上或拖曳 .json 檔案..."
            className="json-editor-input json-code-metrics studio-scroll relative z-10 h-full w-full resize-none overflow-auto bg-transparent px-4 text-transparent caret-slate-900 dark:caret-sky-400 focus:outline-none placeholder:text-slate-400 dark:placeholder:text-slate-600"
            style={{
              paddingTop: `${PADDING_TOP_PX}px`,
              paddingBottom: '48px',
            }}
          />
        </div>
      </div>
    );
  }
);

JsonCodeEditor.displayName = 'JsonCodeEditor';
