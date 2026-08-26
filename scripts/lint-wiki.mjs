import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  loadPages,
  footnoteDefs,
  footnoteBlocks,
  footnoteRefs,
  wikilinks,
  sections,
  asDateString,
  stripCodeFences,
  PAGE_TYPES,
  EVIDENCE_TYPES,
} from "./wiki-parse.mjs";
import { computeConfidence, findCSoloSections } from "./confidence.mjs";

const REQUIRED_BASE = ["title", "type", "updated"];
const REQUIRED_EVIDENCE = ["sources", "confidence"];
/** CLAUDE.md가 pioneer에만 추가로 요구하는 필드. slug는 파생 산출물의 파일명이 된다. */
const REQUIRED_PIONEER = ["slug", "role", "life", "concepts"];
const CONFIDENCE = new Set(["high", "medium", "low"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * 디렉터리가 곧 타입이다. 이 대응이 없으면 `pioneers/x.md`에 `type: meta`를 적어
 * 규칙 6·8을 통째로 끌 수 있다 — `meta`는 인용 규칙에서 면제되기 때문이다.
 */
const DIR_TYPE = new Map([
  ["pioneers", "pioneer"],
  ["concepts", "concept"],
  ["debates", "debate"],
  ["sources", "source"],
]);
/** 정본이 인정하는 meta 페이지. 전부 위키 루트에 있다. */
const META_IDS = new Set(["index", "log", "router-map", "KNOWN-ISSUES"]);
/** 파일명으로 쓸 수 있는 slug. 경로 구분자와 상위 참조를 배제한다. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** 기본 모드에서 경고로 낮추는 규칙. 작성 중 상태를 허용한다. */
const SOFT_RULES = new Set([6, 7]);

const ORIGINAL_SOURCE_TYPES = new Set([
  "원저서",
  "원논문",
  "논쟁 원논문",
  "원논문·서지",
  "원 장",
]);
const REVIEW_TIERS = new Map([
  ["1-original-work", new Set(["A"])],
  ["2-book-or-chapter-role", new Set(["A", "B"])],
  ["3-other-scholar-or-institution", new Set(["B"])],
  ["4-general-reference", new Set(["C"])],
]);
const sourceFinding = (message) => ({
  rule: 10,
  severity: "error",
  file: "sources.json",
  message,
});

const find = (rule, p, message) => ({ rule, severity: "error", file: p.id, message });
const asSet = (v) => new Set(Array.isArray(v) ? v : []);

export function validateSourceTiers(sources) {
  const out = [];
  for (const source of sources) {
    const label = source.id ?? "(id 없음)";
    if (ORIGINAL_SOURCE_TYPES.has(source.type) && source.tier !== "A") {
      out.push(sourceFinding(`${label}: ${source.type}은 tier A여야 한다`));
    }
    if (source.type === "연구서" && source.tier !== "B") {
      out.push(sourceFinding(`${label}: 연구서는 tier B여야 한다`));
    }

    /**
     * title이 없으면 규칙 9가 `if (title && ...)`에서 통째로 생략된다. 그 출처를 인용한
     * 각주는 저자·제목을 무엇으로 적든 통과하므로, 레지스트리의 빈 칸 하나가
     * **날조된 서지를 정본처럼 보이게 하는 통로**가 된다.
     */
    if (typeof source.title !== "string" || source.title.trim() === "") {
      out.push(sourceFinding(`${label}: title이 비어 있다 (규칙 9의 서지 대조가 꺼진다)`));
    }

    const audit = source.tier_review;
    if (!audit || typeof audit !== "object" || Array.isArray(audit)) {
      out.push(sourceFinding(`${label}: tier_review 누락`));
      continue;
    }
    const allowedTiers = REVIEW_TIERS.get(audit.rule);
    if (!allowedTiers) {
      out.push(sourceFinding(`${label}: 알 수 없는 tier_review.rule: ${audit.rule}`));
    } else if (!allowedTiers.has(source.tier)) {
      out.push(sourceFinding(`${label}: ${audit.rule} 경로와 tier ${source.tier}가 모순된다`));
    }
    if (typeof audit.evidence !== "string" || audit.evidence.trim() === "") {
      out.push(sourceFinding(`${label}: tier_review.evidence 누락`));
    }
    if (ORIGINAL_SOURCE_TYPES.has(source.type) && audit.rule !== "1-original-work") {
      out.push(sourceFinding(`${label}: ${source.type}의 판정 경로는 1-original-work여야 한다`));
    }
    if (source.type === "연구서" && audit.rule !== "2-book-or-chapter-role") {
      out.push(sourceFinding(`${label}: 연구서의 판정 경로는 2-book-or-chapter-role이어야 한다`));
    }
  }
  return out;
}

function rule1(pages) {
  const out = [];
  for (const p of pages) {
    for (const k of REQUIRED_BASE) {
      if (p.fm[k] === undefined) out.push(find(1, p, `프론트매터 '${k}' 누락`));
    }
    if (p.fm.type !== undefined && !PAGE_TYPES.includes(p.fm.type)) {
      out.push(find(1, p, `알 수 없는 type: ${p.fm.type}`));
    }
    if (p.fm.updated !== undefined && !DATE_RE.test(asDateString(p.fm.updated))) {
      out.push(find(1, p, `updated는 YYYY-MM-DD여야 함: ${p.fm.updated}`));
    }
    // 디렉터리와 타입을 양방향으로 묶는다. 한쪽만 보면 위치나 선언 중 하나로 검사를 피한다.
    const dir = p.id.includes("/") ? p.id.split("/")[0] : null;
    const expectedType = dir ? DIR_TYPE.get(dir) : null;
    if (expectedType && p.fm.type !== expectedType) {
      out.push(find(1, p, `${dir}/ 아래는 type: ${expectedType}여야 한다 (선언: ${p.fm.type})`));
    }
    if (p.fm.type === "meta" && !META_IDS.has(p.id)) {
      out.push(find(1, p, `meta는 정본 4개(${[...META_IDS].join(" · ")})만 허용한다`));
    }
    if (EVIDENCE_TYPES.has(p.fm.type)) {
      for (const k of REQUIRED_EVIDENCE) {
        if (p.fm[k] === undefined) out.push(find(1, p, `프론트매터 '${k}' 누락`));
      }
      if (p.fm.confidence !== undefined && !CONFIDENCE.has(p.fm.confidence)) {
        out.push(find(1, p, `알 수 없는 confidence: ${p.fm.confidence}`));
      }
    }
    // sources가 배열이 아니면 asSet()이 조용히 빈 집합으로 바꿔 규칙 4가 통째로 비켜간다.
    if (p.fm.sources !== undefined && !Array.isArray(p.fm.sources)) {
      out.push(find(1, p, "sources는 배열이어야 한다"));
    }
    if (p.fm.type === "source") {
      if (p.fm.sources === undefined) out.push(find(1, p, "프론트매터 'sources' 누락"));
      // 출처 페이지는 자기 자신만 인용하므로 confidence가 그 출처 tier의 재진술이 된다.
      if (p.fm.confidence !== undefined) {
        out.push(find(1, p, "source 페이지에는 confidence를 두지 않는다 (tier가 이미 강도다)"));
      }
    }
    if (p.fm.type === "pioneer") {
      for (const k of REQUIRED_PIONEER) {
        if (p.fm[k] === undefined) out.push(find(1, p, `pioneer는 '${k}' 필수`));
      }
      if (p.fm.concepts !== undefined && !Array.isArray(p.fm.concepts)) {
        out.push(find(1, p, "concepts는 배열이어야 한다"));
      }
      // slug는 `.claude/agents/<slug>.md`가 된다. 검증하지 않으면 쓰기가 디렉터리를 벗어난다.
      if (p.fm.slug !== undefined && !SLUG_RE.test(String(p.fm.slug))) {
        out.push(find(1, p, `slug는 소문자·숫자·하이픈만 쓴다: ${p.fm.slug}`));
      }
    }
  }
  return out;
}

function rule2(pages) {
  const out = [];
  for (const p of pages) {
    const defs = new Set(footnoteDefs(p.body));
    for (const ref of new Set(footnoteRefs(p.body))) {
      if (!defs.has(ref)) out.push(find(2, p, `정의되지 않은 각주 참조: [^${ref}]`));
    }
  }
  return out;
}

function rule3(pages, sourceById) {
  const out = [];
  for (const p of pages) {
    for (const id of new Set(footnoteDefs(p.body))) {
      if (!sourceById.has(id)) out.push(find(3, p, `sources.json에 없는 출처: ${id}`));
    }
  }
  return out;
}

function rule4(pages) {
  const out = [];
  for (const p of pages) {
    if (p.fm.sources === undefined) continue;
    const declared = asSet(p.fm.sources);
    const used = new Set(footnoteDefs(p.body));
    for (const id of declared) {
      if (!used.has(id)) {
        out.push(find(4, p, `sources에 선언됐으나 본문에서 인용되지 않음: ${id}`));
      }
    }
    for (const id of used) {
      if (!declared.has(id)) {
        out.push(find(4, p, `본문에서 인용됐으나 sources에 선언되지 않음: ${id}`));
      }
    }
    /**
     * 출처 페이지는 자기 자신만 인용한다. 선언과 정의끼리만 맞춰보면 `sources/a.md`가
     * 통째로 `b`를 인용해도 통과하고, 그 페이지는 `## 티어`에 a의 티어를 적은 채
     * b의 서지를 보여준다 — 독자가 보는 근거와 페이지가 주장하는 근거가 갈린다.
     */
    if (p.fm.type === "source") {
      const self = p.id.slice("sources/".length);
      if (declared.size !== 1 || !declared.has(self)) {
        out.push(find(4, p, `출처 페이지의 sources는 자기 자신(${self})만 담는다`));
      }
      if (used.size !== 1 || !used.has(self)) {
        out.push(find(4, p, `출처 페이지는 자기 자신(${self})만 인용한다`));
      }
    }
  }
  return out;
}

function rule5(pages) {
  const ids = new Set(pages.map((p) => p.id));
  const out = [];
  for (const p of pages) {
    for (const link of new Set(wikilinks(p.body))) {
      if (!ids.has(link)) out.push(find(5, p, `깨진 링크: [[${link}]]`));
    }
  }
  return out;
}

/**
 * 인용 규칙에서 면제되는 것은 `meta`뿐이다. source를 함께 면제하면 출처 페이지의
 * `## 요약`·`## 티어`가 근거 없이 서술돼도 통과한다.
 *
 * H2가 하나도 없는 페이지는 이 검사가 빈 배열을 통과시키고 confidence도 `null`이 되어
 * 규칙 8까지 조용히 빠져나간다. **"검사해서 0건"과 "검사하지 못했다"는 다르다.**
 */
function rule6(pages) {
  const out = [];
  for (const p of pages) {
    if (p.fm.type === "meta" || !PAGE_TYPES.includes(p.fm.type)) continue;
    const secs = sections(p.body);
    if (secs.length === 0) {
      out.push(find(6, p, "## 섹션이 하나도 없다 (근거 검사가 성립하지 않는다)"));
      continue;
    }
    for (const s of secs) {
      if (s.text.trim() === "") continue;
      if (footnoteRefs(s.text).length === 0) {
        out.push(find(6, p, `각주 없는 섹션: '${s.title}'`));
      }
    }
  }
  return out;
}

function rule7(pages) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const seen = new Set();
  const queue = ["index"];
  while (queue.length > 0) {
    const id = queue.shift();
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    queue.push(...wikilinks(byId.get(id).body));
  }
  return pages
    .filter((p) => !seen.has(p.id))
    .map((p) => find(7, p, "index.md에서 도달 불가 (고아 페이지)"));
}

/**
 * 선언된 confidence가 섹션 최약 근거로 계산한 값과 같아야 한다.
 * 이전 규칙은 import가 만든 값을 같은 술어로 확인하는 순환이라 실패할 수 없었다.
 */
function rule8(pages, sourceById) {
  const out = [];
  for (const p of pages) {
    if (!EVIDENCE_TYPES.has(p.fm.type)) continue;
    const computed = computeConfidence(p, sourceById);
    // 계산할 근거가 없는 상태를 조용히 넘기면 선언값이 무엇이든 통과한다.
    // 규칙 6도 잡지만, 여기서 침묵하면 "검사했고 맞았다"로 보고되는 것이 문제다.
    if (computed === null) {
      out.push(find(8, p, `confidence를 계산할 근거가 없다 (선언: ${p.fm.confidence})`));
      continue;
    }
    if (p.fm.confidence !== computed) {
      out.push(find(8, p, `confidence는 ${computed}여야 한다 (선언: ${p.fm.confidence})`));
    }
  }
  return out;
}

/**
 * 각주 정의의 서지가 sources.json의 제목을 담아야 한다.
 * id만 대조하면 유효한 id를 유지한 채 저자·제목을 통째로 바꿔 써도 통과하고,
 * 렌더된 각주에는 그 서지가 근거인 것처럼 표시된다. URL은 축약되는 경우가 있어 보지 않는다.
 */
function rule9(pages, sourceById) {
  const out = [];
  for (const p of pages) {
    for (const b of footnoteBlocks(p.body)) {
      const title = sourceById.get(b.id)?.title;
      if (title && !b.text.includes(title)) {
        out.push(find(9, p, `서지가 sources.json과 다르다: [^${b.id}]의 제목은 "${title}"이다`));
      }
    }
  }
  return out;
}

const DEF_TAIL_RE = /—\s*tier\s+([ABC])\s*·\s*\[\[sources\/([^\]|]+?)\s*\]\]$/;

function rule11(pages, sourceById) {
  const out = [];
  for (const p of pages) {
    for (const block of footnoteBlocks(p.body)) {
      const match = DEF_TAIL_RE.exec(block.text);
      if (!match) {
        out.push(find(11, p, `각주 정의가 tier·출처 링크로 끝나지 않는다: [^${block.id}]`));
        continue;
      }
      const [, shownTier, linkedId] = match;
      if (linkedId !== block.id) {
        out.push(find(11, p, `각주 id와 출처 링크가 다르다: [^${block.id}] → ${linkedId}`));
      }
      const expectedTier = sourceById.get(block.id)?.tier;
      if (expectedTier && shownTier !== expectedTier) {
        out.push(
          find(11, p, `티어 표기 불일치: [^${block.id}]는 ${expectedTier}인데 ${shownTier}로 적혔다`),
        );
      }
    }
  }
  return out;
}

function rule12(pages, sourceById) {
  const out = [];
  for (const p of pages) {
    if (p.fm.type !== "source") continue;
    const id = p.id.slice("sources/".length);
    const expectedTier = sourceById.get(id)?.tier;
    if (!expectedTier) continue;
    const tierSection = sections(p.body).find((section) => section.title === "티어");
    const shownTier = /^\*\*([ABC])\*\*/m.exec(tierSection?.text ?? "")?.[1];
    if (!shownTier) {
      out.push(find(12, p, "## 티어에 **A**, **B**, **C** 중 하나가 없다"));
    } else if (shownTier !== expectedTier) {
      out.push(find(12, p, `출처 페이지 tier는 ${expectedTier}인데 ${shownTier}로 적혔다`));
    }
  }
  return out;
}

/**
 * tier C는 단독 근거로 쓸 수 없다 — `CLAUDE.md`의 출처 티어 표에 명시된 제약이다.
 *
 * 같은 검사가 `verify-source-expansion.mjs`에 있었지만 완료 감사 경로에만 걸려 있어,
 * 일반 lint와 배포 게이트는 C 단독 섹션을 `confidence: low`로 정상 통과시켰다.
 * 정본이 금지한 것을 게이트가 허용하면 그 금지는 문서에만 있는 규칙이 된다.
 */
function rule13(pages, sourceById) {
  return findCSoloSections(pages, sourceById).map((c) =>
    find(13, { id: c.page }, `tier C 단독 근거 섹션: '${c.section}' (${c.source_ids.join(" · ")})`),
  );
}

/** 각주 라벨로 허용하는 문자. sources.json의 id와 같은 집합이다. */
const LABEL_RE = /^[A-Za-z0-9._-]+$/;
/** 라벨 안에 무엇이 들었든 일단 잡는다. 엄격한 파서가 놓치는 것을 찾는 것이 목적이다. */
const LOOSE_FOOTNOTE_RE = /\[\^([^\]\n]+)\]/g;

/**
 * 각주 라벨은 정해진 문자만 쓴다.
 *
 * markdown-it-footnote는 ASCII 공백만 거부하므로 NBSP(U+00A0)가 든 라벨도 각주로
 * **렌더한다.** 반면 파서의 `[^\]\s]+`는 JS `\s`가 NBSP를 포함해 그 각주를 통째로
 * 무시한다. 그 틈으로 프론트매터에 없는 출처를 인용한 각주가 공개된다 —
 * 규칙 3·4가 그 각주를 보지 못한 채로.
 */
function rule14(pages) {
  const out = [];
  for (const p of pages) {
    for (const m of stripCodeFences(p.body).matchAll(LOOSE_FOOTNOTE_RE)) {
      if (!LABEL_RE.test(m[1])) {
        out.push(find(14, p, `각주 라벨에 쓸 수 없는 문자가 있다: [^${m[1]}]`));
      }
    }
  }
  return out;
}

export function lintWiki({ wikiDir, sourcesPath, strict = false }) {
  const pages = loadPages(wikiDir);
  const sources = JSON.parse(readFileSync(sourcesPath, "utf8"));
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const findings = [
    ...validateSourceTiers(sources),
    ...rule1(pages),
    ...rule2(pages),
    ...rule3(pages, sourceById),
    ...rule4(pages),
    ...rule5(pages),
    ...rule6(pages),
    ...rule7(pages),
    ...rule8(pages, sourceById),
    ...rule9(pages, sourceById),
    ...rule11(pages, sourceById),
    ...rule12(pages, sourceById),
    ...rule13(pages, sourceById),
    ...rule14(pages),
  ];
  if (strict) return findings;
  return findings.map((f) => (SOFT_RULES.has(f.rule) ? { ...f, severity: "warn" } : f));
}

function cli(argv) {
  const arg = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const findings = lintWiki({
    wikiDir: arg("--wiki", "wiki"),
    sourcesPath: arg("--sources", "sources.json"),
    strict: argv.includes("--strict"),
  });
  for (const f of findings.sort((a, b) => a.rule - b.rule || a.file.localeCompare(b.file))) {
    const tag = f.severity === "error" ? "ERROR" : "WARN ";
    console.log(`${tag} [규칙 ${f.rule}] ${f.file}: ${f.message}`);
  }
  const errors = findings.filter((f) => f.severity === "error").length;
  const warns = findings.length - errors;
  console.log(`\n오류 ${errors}건, 경고 ${warns}건`);
  process.exit(errors > 0 ? 1 : 0);
}

// argv[1]은 `node -e`나 워커에서 없다. 가드가 없으면 모듈을 import만 해도 터진다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli(process.argv.slice(2));
