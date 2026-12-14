export const SECURITY_LIMITS = {
  MAX_FILE_BYTES: 2 * 1024 * 1024, // 2 MB hard cap to prevent buffer/memory exhaustion
  MAX_NESTING_DEPTH: 64, // Hard cap to prevent stack overflow in parser & tree rendering
  MAX_NODE_COUNT: 50_000, // Hard cap to prevent DOM/memory exhaustion
  MAX_STRING_LENGTH: 500_000, // Hard cap per single string token
  MAX_FILENAME_LENGTH: 120,
  MAX_LOCAL_STORAGE_BYTES: 1024 * 1024, // 1 MB local draft persistence cap
} as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const ALLOWED_MIME_TYPES = new Set([
  '',
  'application/json',
  'text/json',
  'text/plain',
  'application/x-json',
]);

export interface ScriptFinding {
  path: string;
  reason: string;
  preview: string;
}

export interface SecurityScanReport {
  bytes: number;
  maxDepth: number;
  nodeCount: number;
  removedPrototypeKeys: string[];
  scriptFindings: ScriptFinding[];
}

export function isForbiddenObjectKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

/**
 * Safely set a property on a plain object while blocking prototype-pollution keys.
 */
export function safeAssignProp(
  target: Record<string, unknown>,
  key: string,
  value: unknown
): void {
  if (isForbiddenObjectKey(key)) return;
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Sanitize uploaded or user-entered filename to prevent path traversal,
 * control characters, and unsafe extensions.
 */
export function sanitizeFilename(rawName: string): string {
  // Strip any directory paths and control characters / null bytes
  const base = rawName.split(/[/\\]/).pop() ?? 'data.json';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'data.json';
  }

  const truncated =
    cleaned.length > SECURITY_LIMITS.MAX_FILENAME_LENGTH
      ? cleaned.slice(0, SECURITY_LIMITS.MAX_FILENAME_LENGTH)
      : cleaned;

  return truncated.toLowerCase().endsWith('.json')
    ? truncated
    : `${truncated.replace(/\.[^.]+$/, '') || 'data'}.json`;
}

/**
 * Iterative O(n) pre-flight scanner executed BEFORE JSON.parse() to stop
 * stack overflow (excessive nesting), memory/DOM exhaustion (too many nodes),
 * and oversized strings or buffers.
 */
export function inspectJsonSafety(
  text: string
):
  | { ok: true; maxDepth: number; nodeCount: number; bytes: number }
  | { ok: false; reason: string; line: number; column: number } {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > SECURITY_LIMITS.MAX_FILE_BYTES) {
    return {
      ok: false,
      reason: `資料大小超過安全上限（上限 ${Math.round(SECURITY_LIMITS.MAX_FILE_BYTES / (1024 * 1024))} MB），已攔截以防止緩衝區溢位。`,
      line: 1,
      column: 1,
    };
  }

  let depth = 0;
  let maxDepth = 0;
  let nodeCount = 0;
  let line = 1;
  let column = 1;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];

    if (ch === '\n') {
      line++;
      column = 1;
      continue;
    }

    if (ch === '\x00') {
      return {
        ok: false,
        reason: '偵測到非法的空字元（Null Byte），已阻擋載入。',
        line,
        column,
      };
    }

    if (ch === '"') {
      const startLine = line;
      const startCol = column;
      let strLen = 0;
      i++;
      column++;
      while (i < len) {
        const c = text[i];
        if (c === '\\') {
          i++;
          column++;
          strLen++;
          if (i < len && text[i] === '\n') {
            line++;
            column = 1;
          } else {
            column++;
          }
          i++;
          continue;
        }
        if (c === '"') {
          break;
        }
        if (c === '\n') {
          line++;
          column = 1;
        } else {
          column++;
        }
        strLen++;
        if (strLen > SECURITY_LIMITS.MAX_STRING_LENGTH) {
          return {
            ok: false,
            reason: `單一字串長度超過安全上限（${SECURITY_LIMITS.MAX_STRING_LENGTH.toLocaleString()} 字元），已攔截以防止記憶體溢位。`,
            line: startLine,
            column: startCol,
          };
        }
        i++;
      }
      nodeCount++;
      if (nodeCount > SECURITY_LIMITS.MAX_NODE_COUNT) {
        return {
          ok: false,
          reason: `JSON 節點數量超過上限（${SECURITY_LIMITS.MAX_NODE_COUNT.toLocaleString()} 個），已攔截以防止瀏覽器資源耗盡。`,
          line,
          column,
        };
      }
      column++;
      continue;
    }

    if (ch === '{' || ch === '[') {
      depth++;
      nodeCount++;
      if (depth > maxDepth) maxDepth = depth;
      if (depth > SECURITY_LIMITS.MAX_NESTING_DEPTH) {
        return {
          ok: false,
          reason: `巢狀結構深度超過安全上限（最大 ${SECURITY_LIMITS.MAX_NESTING_DEPTH} 層），已攔截以防止堆疊溢位。`,
          line,
          column,
        };
      }
      if (nodeCount > SECURITY_LIMITS.MAX_NODE_COUNT) {
        return {
          ok: false,
          reason: `JSON 節點數量超過上限（${SECURITY_LIMITS.MAX_NODE_COUNT.toLocaleString()} 個），已攔截以防止瀏覽器資源耗盡。`,
          line,
          column,
        };
      }
    } else if (ch === '}' || ch === ']') {
      if (depth > 0) depth--;
    } else if (ch === ',') {
      nodeCount++;
      if (nodeCount > SECURITY_LIMITS.MAX_NODE_COUNT) {
        return {
          ok: false,
          reason: `JSON 節點數量超過上限（${SECURITY_LIMITS.MAX_NODE_COUNT.toLocaleString()} 個），已攔截以防止瀏覽器資源耗盡。`,
          line,
          column,
        };
      }
    }

    column++;
  }

  return { ok: true, maxDepth, nodeCount, bytes };
}

/**
 * Validate uploaded File object (extension, MIME, size, binary/null-byte guard, strict UTF-8).
 */
export async function validateUploadedJsonFile(
  file: File
): Promise<
  | { ok: true; text: string; filename: string }
  | { ok: false; reason: string }
> {
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.json')) {
    return {
      ok: false,
      reason: `不支援的檔案格式「${file.name}」，僅允許上傳 .json 副檔名文件。`,
    };
  }

  if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return {
      ok: false,
      reason: `不支援的檔案類型（${file.type}），請確認檔案為純文字 JSON 文件。`,
    };
  }

  if (file.size === 0) {
    return {
      ok: false,
      reason: '上傳的 JSON 檔案為空檔案（0 Bytes）。',
    };
  }

  if (file.size > SECURITY_LIMITS.MAX_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      reason: `檔案大小為 ${sizeMb} MB，超過安全限制上限（2 MB），已拒絕讀取以防緩衝溢位。`,
    };
  }

  try {
    // Slice strictly to MAX_FILE_BYTES + 1 as an extra defensive guard
    const buffer = await file.slice(0, SECURITY_LIMITS.MAX_FILE_BYTES + 1).arrayBuffer();
    if (buffer.byteLength > SECURITY_LIMITS.MAX_FILE_BYTES) {
      return {
        ok: false,
        reason: '檔案位元組長度超過 2 MB 上限，已拒絕讀取。',
      };
    }

    const bytes = new Uint8Array(buffer);

    // Reject binary magic headers (ZIP/PK, PNG, PDF, ELF, PE/MZ, GZIP) or null bytes
    if (
      (bytes[0] === 0x50 && bytes[1] === 0x4b) || // PK (zip/docx/xlsx)
      (bytes[0] === 0x89 && bytes[1] === 0x50) || // PNG
      (bytes[0] === 0x25 && bytes[1] === 0x50) || // %PDF
      (bytes[0] === 0x7f && bytes[1] === 0x45) || // ELF
      (bytes[0] === 0x4d && bytes[1] === 0x5a) || // MZ (exe/dll)
      (bytes[0] === 0x1f && bytes[1] === 0x8b) // GZIP
    ) {
      return {
        ok: false,
        reason: '檔案內容偵測為二進位格式而非純文字 JSON，已拒絕載入。',
      };
    }

    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0x00) {
        return {
          ok: false,
          reason: '檔案包含二進位空字元（Null Byte），已拒絕載入。',
        };
      }
    }

    // Strict UTF-8 decoding (throws on malformed byte sequences)
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = decoder.decode(bytes);

    // Strip optional UTF-8 BOM
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    // Run structural safety check before accepting
    const safety = inspectJsonSafety(text);
    if (!safety.ok) {
      return { ok: false, reason: safety.reason };
    }

    return {
      ok: true,
      text,
      filename: sanitizeFilename(file.name),
    };
  } catch {
    return {
      ok: false,
      reason: '無法以有效的 UTF-8 純文字編碼讀取此檔案，請確認檔案未損毀。',
    };
  }
}

/**
 * Iteratively remove prototype-pollution keys (__proto__, constructor, prototype)
 * without recursion overflow.
 */
export function stripDangerousKeys(root: unknown): {
  cleaned: unknown;
  removedKeys: string[];
} {
  const removedKeys: string[] = [];

  if (root === null || typeof root !== 'object') {
    return { cleaned: root, removedKeys };
  }

  const cloneTop = (val: unknown): unknown => {
    if (Array.isArray(val)) return [...val];
    if (val !== null && typeof val === 'object') {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (isForbiddenObjectKey(k)) {
          removedKeys.push(k);
        } else {
          safeAssignProp(obj, k, v);
        }
      }
      return obj;
    }
    return val;
  };

  const result = cloneTop(root);
  const stack: unknown[] = [result];

  while (stack.length > 0) {
    const curr = stack.pop();
    if (Array.isArray(curr)) {
      for (let i = 0; i < curr.length; i++) {
        const item = curr[i];
        if (item !== null && typeof item === 'object') {
          const cloned = cloneTop(item);
          curr[i] = cloned;
          stack.push(cloned);
        }
      }
    } else if (curr !== null && typeof curr === 'object') {
      const record = curr as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const val = record[key];
        if (val !== null && typeof val === 'object') {
          const cloned = cloneTop(val);
          safeAssignProp(record, key, cloned);
          stack.push(cloned);
        }
      }
    }
  }

  return { cleaned: result, removedKeys };
}

const SCRIPT_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /<\s*script\b/i, label: '包含 <script> 腳本標籤' },
  { regex: /<\s*\/\s*script\s*>/i, label: '包含 </script> 結束標籤' },
  { regex: /\b(?:javascript|vbscript)\s*:/i, label: '包含可執行腳本協定 (javascript:/vbscript:)' },
  { regex: /\bdata\s*:\s*text\/html/i, label: '包含內嵌 HTML 資料協定 (data:text/html)' },
  { regex: /<\s*(?:iframe|object|embed)\b/i, label: '包含外部嵌入標籤 (<iframe>/<object>/<embed>)' },
  { regex: /<\s*svg\b[^>]*\bon[a-z]+\s*=/i, label: '包含帶事件處理器的 SVG 標籤' },
  { regex: /\bon(?:load|error|click|mouseover|focus|mouseenter|submit)\s*=\s*['"`]?[^\s>]+/i, label: '包含行內事件腳本屬性 (on*=)' },
];

export function detectScriptStringReason(text: string): string | null {
  for (const pat of SCRIPT_PATTERNS) {
    if (pat.regex.test(text)) {
      return pat.label;
    }
  }
  return null;
}

/**
 * Iterative scanner for suspicious script/HTML injection strings inside parsed JSON.
 */
export function scanJsonForScriptPayloads(root: unknown): ScriptFinding[] {
  const findings: ScriptFinding[] = [];
  const stack: Array<{ val: unknown; path: string }> = [{ val: root, path: '$' }];

  while (stack.length > 0 && findings.length < 100) {
    const current = stack.pop()!;
    const { val, path } = current;

    if (typeof val === 'string') {
      const reason = detectScriptStringReason(val);
      if (reason) {
        findings.push({
          path,
          reason,
          preview: val.length > 80 ? `${val.slice(0, 80)}…` : val,
        });
      }
      continue;
    }

    if (Array.isArray(val)) {
      for (let i = val.length - 1; i >= 0; i--) {
        stack.push({ val: val[i], path: `${path}[${i}]` });
      }
    } else if (val !== null && typeof val === 'object') {
      const entries = Object.entries(val as Record<string, unknown>);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, v] = entries[i];
        const keyReason = detectScriptStringReason(k);
        const childPath = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)
          ? `${path}.${k}`
          : `${path}["${k.replace(/"/g, '\\"')}"]`;

        if (keyReason) {
          findings.push({
            path: `${childPath} (Key)`,
            reason: keyReason,
            preview: k.length > 80 ? `${k.slice(0, 80)}…` : k,
          });
        }
        stack.push({ val: v, path: childPath });
      }
    }
  }

  return findings;
}

function neutralizeScriptString(input: string): string {
  return input
    .replace(/<\s*(\/?\s*(?:script|iframe|object|embed|svg)\b)/gi, '&lt;$1')
    .replace(/\b(javascript|vbscript)\s*:/gi, '$1_blocked:')
    .replace(/\b(data\s*:\s*text\/html)/gi, 'data_blocked:text/plain')
    .replace(/\b(on(?:load|error|click|mouseover|focus|mouseenter|submit))\s*=/gi, '$1_blocked=');
}

/**
 * Iteratively neutralize suspicious script strings inside JSON values & keys.
 */
export function sanitizeScriptPayloads(root: unknown): unknown {
  const sanitizeKey = (k: string) =>
    detectScriptStringReason(k) ? neutralizeScriptString(k) : k;

  const transformNode = (val: unknown): unknown => {
    if (typeof val === 'string') {
      return detectScriptStringReason(val) ? neutralizeScriptString(val) : val;
    }
    if (Array.isArray(val)) {
      return [...val];
    }
    if (val !== null && typeof val === 'object') {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (!isForbiddenObjectKey(k)) {
          safeAssignProp(obj, sanitizeKey(k), v);
        }
      }
      return obj;
    }
    return val;
  };

  const result = transformNode(root);
  if (result === null || typeof result !== 'object') {
    return result;
  }

  const stack: unknown[] = [result];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (Array.isArray(curr)) {
      for (let i = 0; i < curr.length; i++) {
        const nextVal = transformNode(curr[i]);
        curr[i] = nextVal;
        if (nextVal !== null && typeof nextVal === 'object') {
          stack.push(nextVal);
        }
      }
    } else if (curr !== null && typeof curr === 'object') {
      const record = curr as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const nextVal = transformNode(record[key]);
        safeAssignProp(record, key, nextVal);
        if (nextVal !== null && typeof nextVal === 'object') {
          stack.push(nextVal);
        }
      }
    }
  }

  return result;
}
