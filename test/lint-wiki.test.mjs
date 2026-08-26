import { test } from "node:test";
import assert from "node:assert/strict";
import { lintWiki } from "../scripts/lint-wiki.mjs";
import { makeWiki, page } from "./helpers.mjs";

const review = (rule, evidence) => ({ rule, evidence });

const SOURCES = [
  {
    id: "a-src",
    tier: "A",
    type: "원저서",
    tier_review: review("1-original-work", "type-default: 원저서"),
    authors: "저자 A",
    title: "제목 A",
    url: "https://example.org/a",
  },
  {
    id: "c-src",
    tier: "C",
    type: "백과사전·탐색용",
    tier_review: review("4-general-reference", "publisher: Wikipedia"),
    authors: "저자 C",
    title: "제목 C",
    url: "https://example.org/c",
  },
];

const INDEX = page({
  type: "meta",
  title: "색인",
  body: "## 위인\n- [[pioneers/p1]]\n",
});

const GOOD_PIONEER = page({
  type: "pioneer",
  title: "위인 1",
  extra:
    "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [a-src]\nconfidence: high",
  body: "## 핵심 주장\n주장이다[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
});

const SOURCE_PAGE = page({
  type: "source",
  title: "제목 A",
  extra: "sources: [a-src]",
  body: [
    "## 요약",
    "요약이다[^a-src].",
    "",
    "## 티어",
    "",
    "**A** — 위인 본인의 원저작[^a-src]",
    "",
    "[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]",
    "",
  ].join("\n"),
});

function run(overrides, { strict = true, sources = SOURCES } = {}) {
  const { wikiDir, sourcesPath } = makeWiki(
    {
      "index.md": INDEX,
      "pioneers/p1.md": GOOD_PIONEER,
      "sources/a-src.md": SOURCE_PAGE,
      ...overrides,
    },
    sources,
  );
  return lintWiki({ wikiDir, sourcesPath, strict });
}

const rules = (findings) => [...new Set(findings.map((f) => f.rule))].sort((x, y) => x - y);

test("정상 위키는 위반이 없다", () => {
  assert.deepEqual(run({}), []);
});

test("규칙 1 — 프론트매터 필수 필드 누락", () => {
  const bad =
    "---\ntitle: 위인 1\ntype: pioneer\n---\n\n## 절\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n";
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(1));
});

test("규칙 2 — 정의 없는 각주 참조", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src]\nconfidence: high",
    body: "## 절\n주장[^a-src] 그리고 또[^missing].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(2));
});

test("규칙 3 — sources.json에 없는 출처 인용", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [ghost]\nconfidence: high",
    body: "## 절\n주장[^ghost].\n\n[^ghost]: 유령. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(3));
});

test("규칙 4 — 프론트매터 sources와 본문 각주 불일치", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src, c-src]\nconfidence: high",
    body: "## 절\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(4));
});

test("규칙 5 — 깨진 wikilink", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src]\nconfidence: high",
    body: "## 절\n주장[^a-src]. [[concepts/nonexistent]]\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(5));
});

test("규칙 6 — 각주 없는 ## 섹션", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src]\nconfidence: high",
    body: "## 근거 있는 절\n주장[^a-src].\n\n## 근거 없는 절\n그냥 서술이다.\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(6));
});

test("규칙 6 — meta 타입은 각주 없어도 통과", () => {
  const metaPage = page({ type: "meta", title: "기록", body: "## 아무 절\n각주 없는 서술.\n" });
  const findings = run({
    "index.md": page({
      type: "meta",
      title: "색인",
      body: "## 위인\n- [[pioneers/p1]]\n- [[log]]\n",
    }),
    "log.md": metaPage,
  });
  assert.deepEqual(findings, []);
});

test("규칙 7 — index에서 도달 불가한 고아 페이지", () => {
  const orphan = page({
    type: "concept",
    title: "고아",
    extra: "sources: [a-src]\nconfidence: high",
    body: "## 정의\n정의다[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "concepts/orphan.md": orphan })).includes(7));
});

test("규칙 8 — 선언한 confidence가 계산값과 다르다", () => {
  // C 티어만 있는 섹션이 하나라도 있으면 low여야 한다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [c-src]\nconfidence: high",
    body: "## 절\n주장[^c-src].\n\n[^c-src]: C. — tier C · [[sources/c-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(8));
});

test("규칙 8 — 계산값과 같으면 통과한다", () => {
  const ok = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [c-src]\nconfidence: low",
    body: "## 절\n주장[^c-src].\n\n[^c-src]: C. — tier C · [[sources/c-src]]\n",
  });
  assert.ok(!rules(run({ "pioneers/p1.md": ok })).includes(8));
});

test("규칙 9 — 각주 서지가 sources.json과 다르다", () => {
  // id만 대조하면 유효한 id를 유지한 채 저자·제목을 통째로 바꿔 써도 통과한다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src]\nconfidence: high",
    body: "## 절\n주장[^a-src].\n\n[^a-src]: 존재하지 않는 저자. 존재하지 않는 책. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "pioneers/p1.md": bad })).includes(9));
});

test("규칙 9 — sources.json에 없는 id는 서지를 검증하지 않는다", () => {
  // 규칙 3이 이미 잡는다. 여기서 제목을 추측하지 않는다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [ghost]\nconfidence: high",
    body: "## 절\n주장[^ghost].\n\n[^ghost]: 아무 서지. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(!rules(run({ "pioneers/p1.md": bad })).includes(9));
});

test("규칙 11 — 위키 각주 꼬리 tier가 sources.json과 다르면 실패한다", () => {
  const bad = GOOD_PIONEER.replace("— tier A ·", "— tier B ·");
  const findings = run({ "pioneers/p1.md": bad });
  assert.ok(findings.some((f) => f.rule === 11 && f.message.includes("a-src")));
});

test("규칙 12 — source 페이지의 ## 티어 문자만 오래돼도 실패한다", () => {
  const bad = SOURCE_PAGE.replace("**A** — 위인 본인의 원저작", "**B** — 후대 종합서");
  const findings = run({ "sources/a-src.md": bad });
  assert.ok(findings.some((f) => f.rule === 12 && f.message.includes("A인데 B")));
});

test("규칙 1 — source 페이지에 confidence가 있으면 잡는다", () => {
  const bad = page({
    type: "source",
    title: "제목 A",
    extra: "sources: [a-src]\nconfidence: high",
    body: "## 요약\n요약이다[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(rules(run({ "sources/a-src.md": bad })).includes(1));
});

test("기본 모드는 규칙 6·7을 경고로 낮춘다", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [a-src]\nconfidence: high",
    body: "## 근거 없는 절\n서술.\n\n## 근거 있는 절\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  const findings = run({ "pioneers/p1.md": bad }, { strict: false });
  assert.ok(findings.some((f) => f.rule === 6 && f.severity === "warn"));
  assert.equal(findings.filter((f) => f.severity === "error").length, 0);
});

for (const type of ["원저서", "원논문", "논쟁 원논문", "원논문·서지", "원 장"]) {
  test(`규칙 10 — ${type}은 A가 아니면 실패한다`, () => {
    const bad = [{
      ...SOURCES[0],
      tier: "B",
      type,
      tier_review: review("1-original-work", `type-default: ${type}`),
    }];
    assert.ok(run({}, { sources: bad }).some((f) => f.rule === 10 && f.message.includes(type)));
  });
}

test("규칙 10 — 연구서는 B가 아니면 실패한다", () => {
  const bad = [{
    ...SOURCES[0],
    tier: "A",
    type: "연구서",
    tier_review: review("2-book-or-chapter-role", "bibliography: 누적 연구 종합서"),
  }];
  assert.ok(run({}, { sources: bad }).some((f) => f.rule === 10 && f.message.includes("연구서")));
});

test("규칙 10 — 모든 출처에는 판정 경로와 근거가 있어야 한다", () => {
  const { tier_review, ...withoutReview } = SOURCES[0];
  assert.ok(
    run({}, { sources: [withoutReview] }).some(
      (f) => f.rule === 10 && f.message.includes("tier_review 누락"),
    ),
  );
});

test("규칙 1 — pioneers/ 아래에 type: meta를 써서 근거 검사를 끌 수 없다", () => {
  // meta는 인용 규칙에서 면제된다. 디렉터리와 타입을 묶지 않으면 그 면제가
  // 아무 페이지나 끌어 쓸 수 있는 스위치가 된다.
  const bad = page({
    type: "meta",
    title: "위인 1",
    extra: "slug: p1",
    body: "## 핵심 주장\n각주 없는 주장이다.\n",
  });
  const findings = run({ "pioneers/p1.md": bad });
  assert.ok(findings.some((f) => f.rule === 1 && f.message.includes("type: pioneer")));
});

test("규칙 1 — meta는 정본 4개 id만 허용한다", () => {
  const findings = run({
    "index.md": page({
      type: "meta",
      title: "색인",
      body: "## 위인\n- [[pioneers/p1]]\n- [[아무거나]]\n",
    }),
    "아무거나.md": page({ type: "meta", title: "아무거나", body: "## 절\n서술.\n" }),
  });
  assert.ok(findings.some((f) => f.rule === 1 && f.message.includes("정본 4개")));
});

test("규칙 1 — pioneer의 role·life·concepts 누락을 잡는다", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra: "slug: p1\nsources: [a-src]\nconfidence: high",
    body: "## 핵심 주장\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  const msgs = run({ "pioneers/p1.md": bad })
    .filter((f) => f.rule === 1)
    .map((f) => f.message);
  for (const k of ["role", "life", "concepts"]) {
    assert.ok(msgs.some((m) => m.includes(k)), `${k} 누락을 잡아야 한다`);
  }
});

test("규칙 1 — slug가 경로를 벗어나면 잡는다", () => {
  // slug는 `.claude/agents/<slug>.md`가 된다. 검증하지 않으면 쓰기가 디렉터리 밖으로 나간다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: ../../CLAUDE\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [a-src]\nconfidence: high",
    body: "## 핵심 주장\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(run({ "pioneers/p1.md": bad }).some((f) => f.rule === 1 && f.message.includes("slug")));
});

test("규칙 1 — sources가 배열이 아니면 잡는다", () => {
  // 배열이 아니면 asSet()이 조용히 빈 집합으로 바꿔 규칙 4가 통째로 비켜간다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: a-src\nconfidence: high",
    body: "## 핵심 주장\n주장[^a-src].\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(run({ "pioneers/p1.md": bad }).some((f) => f.rule === 1 && f.message.includes("배열")));
});

test("규칙 4 — 출처 페이지는 자기 자신만 인용한다", () => {
  const b = {
    ...SOURCES[0],
    id: "b-src",
    title: "제목 B",
  };
  const findings = run(
    {
      "index.md": page({
        type: "meta",
        title: "색인",
        body: "## 목록\n- [[pioneers/p1]]\n- [[sources/a-src]]\n- [[sources/b-src]]\n",
      }),
      // a-src 페이지가 b-src를 인용한다. 독자는 b의 서지를 보는데 페이지는 a라고 주장한다.
      "sources/a-src.md": page({
        type: "source",
        title: "제목 A",
        extra: "sources: [b-src]",
        body: "## 요약\n요약[^b-src].\n\n## 티어\n\n**A** — 판정[^b-src]\n\n[^b-src]: 저자 A. 제목 B. — tier A · [[sources/b-src]]\n",
      }),
      "sources/b-src.md": page({
        type: "source",
        title: "제목 B",
        extra: "sources: [b-src]",
        body: "## 요약\n요약[^b-src].\n\n## 티어\n\n**A** — 판정[^b-src]\n\n[^b-src]: 저자 A. 제목 B. — tier A · [[sources/b-src]]\n",
      }),
    },
    { sources: [...SOURCES, b] },
  );
  assert.ok(findings.some((f) => f.rule === 4 && f.message.includes("자기 자신")));
});

test("규칙 6 — 출처 페이지의 무각주 섹션도 잡는다", () => {
  const bad = page({
    type: "source",
    title: "제목 A",
    extra: "sources: [a-src]",
    body: "## 요약\n각주 없는 요약이다.\n\n## 티어\n\n**A** — 판정[^a-src]\n\n[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(
    run({ "sources/a-src.md": bad }).some((f) => f.rule === 6 && f.message.includes("요약")),
  );
});

test("규칙 6 — ## 섹션이 하나도 없으면 검사가 성립하지 않는다고 말한다", () => {
  // 침묵하면 confidence까지 null이 되어 선언값이 무엇이든 통과한다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: []\nconfidence: high",
    body: "어떤 섹션에도 속하지 않은 무근거 주장이다.\n",
  });
  const findings = run({ "pioneers/p1.md": bad });
  assert.ok(findings.some((f) => f.rule === 6 && f.message.includes("섹션이 하나도 없다")));
  assert.ok(findings.some((f) => f.rule === 8 && f.message.includes("계산할 근거가 없다")));
});

test("규칙 10 — 레지스트리 title이 비면 서지 대조가 꺼지므로 잡는다", () => {
  const noTitle = { ...SOURCES[0] };
  delete noTitle.title;
  assert.ok(
    run({}, { sources: [noTitle, SOURCES[1]] }).some(
      (f) => f.rule === 10 && f.message.includes("title"),
    ),
  );
});

test("규칙 13 — tier C 단독 근거 섹션은 confidence low여도 위반이다", () => {
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [c-src]\nconfidence: low",
    body: "## 생애\n주장[^c-src].\n\n[^c-src]: 저자 C. 제목 C. — tier C · [[sources/c-src]]\n",
  });
  const findings = run({
    "index.md": page({
      type: "meta",
      title: "색인",
      body: "## 목록\n- [[pioneers/p1]]\n- [[sources/a-src]]\n- [[sources/c-src]]\n",
    }),
    "pioneers/p1.md": bad,
    "sources/c-src.md": page({
      type: "source",
      title: "제목 C",
      extra: "sources: [c-src]",
      body: "## 요약\n요약[^c-src].\n\n## 티어\n\n**C** — 판정[^c-src]\n\n[^c-src]: 저자 C. 제목 C. — tier C · [[sources/c-src]]\n",
    }),
  });
  assert.ok(findings.some((f) => f.rule === 13 && f.message.includes("생애")));
});

test("규칙 14 — NBSP가 든 각주 라벨은 파서만 무시하고 렌더러는 그린다", () => {
  // markdown-it-footnote는 ASCII 공백만 거부한다. 파서의 [^\]\s]+ 는 JS \s가 NBSP를
  // 포함해 그 각주를 통째로 무시하므로, 규칙 3·4가 보지 못한 인용이 공개된다.
  const bad = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [a-src]\nconfidence: high",
    body:
      "## 핵심 주장\n주장[^a-src]. 그리고 숨은 인용[^x y].\n\n" +
      "[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n" +
      "[^x y]: 조작 서지 — tier A · [[sources/a-src]]\n",
  });
  assert.ok(run({ "pioneers/p1.md": bad }).some((f) => f.rule === 14));
});

test("규칙 14 — 코드블록 안의 각주 예시는 라벨 검사 대상이 아니다", () => {
  const ok = page({
    type: "pioneer",
    title: "위인 1",
    extra:
      "slug: p1\nrole: 역할\nlife: 1900—1980\nconcepts: [개념]\nsources: [a-src]\nconfidence: high",
    body:
      "## 핵심 주장\n주장[^a-src].\n\n```\n[^쓸 수 없는 라벨]: 예시일 뿐이다\n```\n\n" +
      "[^a-src]: 저자 A. 제목 A. — tier A · [[sources/a-src]]\n",
  });
  assert.ok(!run({ "pioneers/p1.md": ok }).some((f) => f.rule === 14));
});
