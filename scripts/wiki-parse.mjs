import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import matter from "gray-matter";

export const PAGE_TYPES = ["pioneer", "concept", "debate", "source", "meta"];
/** 근거를 서술하는 타입. 인용 밀도(규칙 6)와 티어(규칙 8)의 적용 대상. */
export const EVIDENCE_TYPES = new Set(["pioneer", "concept", "debate"]);

/**
 * CommonMark는 들여쓰기 3칸까지 블록으로 인정하고 4칸부터 코드블록으로 본다.
 * 줄 시작만 보면 렌더러는 각주·헤딩으로 그리는데 파서는 산문으로 읽어 검사가 통째로 비켜간다.
 */
const INDENT = " {0,3}";
/**
 * 줄 분리에 `\r`을 포함한다. JS 정규식에서 `\r`은 줄 종결자라 `.`가 매치하지 않고 `$`도
 * 걸리지 않는다. `"\n"`으로만 자르면 CRLF 파일의 `## 제목\r`이 헤딩으로 인식되지 않아
 * 섹션이 통째로 사라지고, 규칙 6과 confidence 계산이 함께 비켜간다.
 */
const EOL_RE = /\r?\n/;
const DEF_LINE_RE = new RegExp(`^${INDENT}\\[\\^([^\\]\\s]+)\\]:`);
const DEF_RE = new RegExp(`^${INDENT}\\[\\^([^\\]\\s]+)\\]:`, "gm");
const REF_RE = /\[\^([^\]\s]+)\](?!:)/g;
const LINK_RE = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;

/** 펜스 여닫이. CommonMark는 3칸까지 들여쓴 ``` 과 ~~~ 를 펜스로 인정한다. */
const FENCE_RE = new RegExp(`^${INDENT}(\`{3,}|~{3,})`);
/** 각주 정의의 연속 줄을 끊는 블록 시작. 들여쓰여 있어도 렌더러는 새 블록으로 읽는다. */
const BLOCK_START_RE = new RegExp(`^${INDENT}(#{1,6}\\s|\`{3,}|~{3,})`);

/**
 * 펜스 코드블록 안의 줄을 빈 줄로 바꾼다. 줄 수를 보존해 뒤따르는 파서가 그대로 쓴다.
 *
 * 렌더러는 펜스 안의 `[^id]:`를 각주로 만들지 않는다. 검사기가 그것을 근거로 세면
 * **렌더된 페이지에 없는 각주가 confidence를 올린다** — 근거가 없는데 있다고 표시하는,
 * 이 스키마가 가장 경계하는 실패다. 규칙 2·3·4·6·8·9·11이 전부 이 결과를 공유한다.
 */
/**
 * 인라인 코드(`` `...` ``) 안을 공백으로 덮는다. 길이를 보존해 열 위치가 흔들리지 않는다.
 *
 * 렌더러는 `` `[^gagne-1965]` ``를 각주 링크가 아니라 코드 문자열로 그린다. 검사기가
 * 그것을 인용으로 세면 렌더된 각주가 없는 `[근거]` 문장이 통과한다.
 */
const maskInlineCode = (line) =>
  line.replace(/(`+)(?:[^`]|(?!\1)`)*\1/g, (m) => " ".repeat(m.length));

export function stripCodeFences(body) {
  const out = [];
  let fence = null;
  for (const line of normalizeEol(body).split(EOL_RE)) {
    const m = FENCE_RE.exec(line);
    if (fence) {
      out.push("");
      // 닫는 펜스는 같은 문자이고 열 때보다 짧지 않아야 한다 (CommonMark)
      if (m && m[1][0] === fence.char && m[1].length >= fence.len) fence = null;
      continue;
    }
    if (m) {
      fence = { char: m[1][0], len: m[1].length };
      out.push("");
      continue;
    }
    out.push(maskInlineCode(line));
  }
  return out.join("\n");
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

/**
 * 줄바꿈을 LF로 통일한다. 검사기는 `\r?\n`으로 줄을 자르지만 markdown-it과
 * CommonMark는 단독 `\r`도 줄 경계로 읽는다. 그 차이 때문에 lone CR 본문은
 * 섹션·각주 블록이 **전부 빈 결과**가 되고, 렌더된 페이지에는 헤딩과 각주가 나온다.
 * 검사가 0건인 것과 검사할 것이 없는 것이 구분되지 않는 상태였다.
 */
export const normalizeEol = (s) => String(s).replace(/\r\n?/g, "\n");

export function loadPages(wikiDir) {
  return walk(wikiDir).map((file) => {
    const { data, content } = matter(normalizeEol(readFileSync(file, "utf8")));
    return {
      id: relative(wikiDir, file).replace(/\.md$/, "").split("\\").join("/"),
      file,
      fm: data,
      body: content,
    };
  });
}

export const footnoteDefs = (body) => [...stripCodeFences(body).matchAll(DEF_RE)].map((m) => m[1]);
export const footnoteRefs = (body) => [...stripCodeFences(body).matchAll(REF_RE)].map((m) => m[1]);
export const wikilinks = (body) =>
  [...stripCodeFences(body).matchAll(LINK_RE)].map((m) => m[1].trim());

/** 각주 정의 블록(정의 줄 + 들여쓴 연속 줄)을 제거한다. 인용 밀도 계산 전처리. */
export function stripFootnoteDefs(body) {
  const out = [];
  let inDef = false;
  for (const line of stripCodeFences(body).split(EOL_RE)) {
    if (DEF_LINE_RE.test(line)) {
      inDef = true;
      continue;
    }
    // 들여쓴 헤딩·펜스는 렌더러가 새 블록으로 읽는다. 정의의 연속 줄로 삼키면
    // 그 뒤의 섹션이 검사에서 통째로 사라져 무인용 섹션이 앞 섹션에 합쳐진다.
    if (inDef && !BLOCK_START_RE.test(line) && (/^\s+\S/.test(line) || line.trim() === "")) continue;
    inDef = false;
    out.push(line);
  }
  return out.join("\n");
}

/** 각주 정의 블록(정의 줄 + 들여쓴 연속 줄)을 id와 함께 통째로 꺼낸다. */
export function footnoteBlocks(text) {
  const out = [];
  let cur = null;
  for (const line of stripCodeFences(text).split(EOL_RE)) {
    const m = DEF_LINE_RE.exec(line);
    if (m) {
      cur = { id: m[1], lines: [line] };
      out.push(cur);
      continue;
    }
    if (cur && !BLOCK_START_RE.test(line) && (/^\s+\S/.test(line) || line.trim() === "")) {
      cur.lines.push(line);
      continue;
    }
    cur = null;
  }
  return out.map((b) => ({ id: b.id, text: b.lines.join(" ").replace(/\s+/g, " ").trim() }));
}

/** 레벨 2(`## `) 섹션만 자른다. 각주 정의는 미리 제거한다. */
export function sections(body) {
  const parts = [];
  let cur = null;
  for (const line of stripFootnoteDefs(body).split(EOL_RE)) {
    const m = new RegExp(`^${INDENT}##\\s+(.+)$`).exec(line);
    if (m) {
      cur = { title: m[1].trim(), lines: [] };
      parts.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  return parts.map((p) => ({ title: p.title, text: p.lines.join("\n") }));
}

/** YAML은 따옴표 없는 날짜를 Date로 파싱한다. 두 경우를 모두 받는다. */
export function asDateString(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return typeof v === "string" ? v : "";
}
