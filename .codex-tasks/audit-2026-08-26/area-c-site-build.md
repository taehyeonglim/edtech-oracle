# 영역 C — 정적 사이트 빌더와 배포

이 영역의 산출물이 공개된다. 여기서 깨진 링크나 잘못된 렌더는 사용자가 본다.

## 담당 파일

- `scripts/build-site.mjs` (195줄) — 진입점. 게이트 4(lint 재실행 + 내부 링크 전수 검사)를 품는다
- `scripts/site/collect.mjs` (274줄) — 페이지 수집
- `scripts/site/pages.mjs` (182줄) — 페이지 렌더
- `scripts/site/markdown.mjs` (155줄) — markdown-it 설정, 각주 플러그인
- `scripts/site/wikilink-plugin.mjs` (66줄) — `[[...]]` 링크 변환
- `scripts/site/browse.mjs` (269줄) — 탐색 UI
- `scripts/site/graph.mjs` (298줄) — 관계 그래프
- `scripts/site/search.mjs` (80줄) — 검색 색인
- `scripts/site/urls.mjs` (66줄) — URL 생성. **파일명→URL 규칙이 여기 있다**
- `scripts/site/layout.mjs` (84줄)
- `scripts/serve.mjs` (63줄) — 로컬 미리보기 서버
- `.github/workflows/pages.yml` — 배포 파이프라인
- `web/` — 손으로 쓴 정적 자산

## 반드시 확인할 것

1. **빌드가 지금 내는 경고 2건.**
   `sources.json에 있으나 위키 페이지 없음: apa-ethics` / `bio-vygotsky-msu`.
   이게 경고인 것이 옳은가, 오류여야 하는가? 반대 방향(위키 페이지가 있는데
   sources.json에 없는 id)은 검사되는가? 각주가 참조하는 id가 sources.json에도 없고
   위키에도 없으면 렌더된 페이지에 무엇이 나오는가 — **없는 근거가 링크처럼 보이는가?**
   실제로 `dist/`를 열어 확인하라. 이 프로젝트에서 가장 나쁜 실패 모드다.

2. **내부 링크 전수 검사가 정말 전수인가.**
   `build-site.mjs`가 링크를 검사한다고 하는데, 어떤 링크를 대상으로 하는가?
   각주 안의 링크, 그래프/검색 색인이 만든 링크, 리다이렉트, 앵커(`#`)가 포함된 링크,
   대소문자만 다른 경로(macOS는 대소문자 무시, Linux CI는 구분 — **이게 CI에서만 터진다**),
   한글 슬러그의 퍼센트 인코딩. `urls.mjs`의 슬러그 생성과 `collect.mjs`의 id 생성이
   같은 규칙을 쓰는가?

3. **유니코드 정규화.** macOS는 파일명을 NFD로 저장하고 git/Linux는 NFC를 기대한다.
   `CLAUDE.md`가 이 문제를 이미 언급한다. `collect.mjs`가 파일명에서 id를 만들 때
   정규화하는가? 위키 본문의 `[[한글 링크]]`가 파일명과 정규화 형태가 다르면 CI에서만 깨진다.
   **`wiki/`에 한글 파일명이 남아 있는지 확인하고, 있으면 그 경로를 전부 추적하라.**

4. **XSS와 이스케이프.** 위키 본문은 신뢰할 수 있다 치더라도,
   markdown-it 설정에서 `html: true`인가? 그렇다면 어디에서 오는 문자열이 그대로
   HTML로 나가는가? 검색 색인(JSON)에 들어가는 문자열이 스크립트 태그로 탈출할 수 있는가?
   프론트매터 `title`이 속성값에 들어갈 때 따옴표 이스케이프는?

5. **`serve.mjs`** — 경로 순회(`../`)로 `dist/` 밖 파일을 읽을 수 있는가?
   로컬 도구지만 확인하라. 바인딩 주소가 외부에 열려 있는가?

6. **`pages.yml`** — 게이트 순서와 실패 처리. `npm ci`가 `bot/`을 설치하지 않는데
   봇 테스트는 CI에서 안 돌린다 — 의도인가 누락인가?
   `dist/`가 gitignore인데 upload-pages-artifact가 올바른 경로를 받는가?
   `raw/`가 없는 CI 환경에서 빌드가 무엇을 참조하는가?

7. **결정성.** 같은 입력으로 두 번 빌드하면 같은 산출물이 나오는가?
   객체 키 순회 순서, `Date.now()`, 파일 읽기 순서(`readdir`은 정렬 보장 없음)에
   의존하는 곳이 있으면 보고하라.

## 실측을 권한다

`npm run build`는 읽기 전용 감사에서도 돌려도 좋다(`dist/`는 gitignore이고 이미 존재한다).
산출된 HTML을 grep해서 깨진 링크·빈 각주·이스케이프 누락을 직접 찾아라.
**`scripts/`나 `wiki/`나 `sources.json`은 절대 수정하지 마라.**
