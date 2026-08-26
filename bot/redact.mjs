/**
 * 로그와 채널로 나가는 문자열에서 비밀을 지운다.
 *
 * 정상 경로는 토큰을 다루지 않는데 **오류 경로만 열려 있었다.** `DiscordAPIError`는
 * 요청 URL을 열거 가능한 필드로 들고 있고 웹훅 URL의 마지막 조각이 곧 토큰이라,
 * `console.error(e)` 한 줄이 웹훅을 통째로 넘겨준다.
 *
 * 설정값 대조만으로는 부족하다. 웹훅을 여러 개 쓰거나 라이브러리가 URL을 재구성하면
 * 문자열이 달라지므로, 형태로도 한 번 지운다.
 */
export function makeRedactor(secrets = []) {
  const known = secrets.filter((v) => typeof v === "string" && v.length >= 8);
  return function redact(text) {
    let s = String(text);
    s = s.replace(/(webhooks\/\d+\/)[\w.-]+/gi, "$1<redacted>");
    for (const secret of known) s = s.split(secret).join("<redacted>");
    return s;
  };
}

/** 오류를 한 줄로 남긴다. 객체를 통째로 찍으면 url과 요청 본문이 함께 나간다. */
export const makeErrorLine = (redact) => (e) =>
  redact(e?.stack ?? `${e?.name ?? "Error"}: ${e?.message ?? e}`);
