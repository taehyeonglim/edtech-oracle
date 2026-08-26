import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRedactor, makeErrorLine } from "./redact.mjs";

const WEBHOOK = "https://discord.com/api/webhooks/123456789/AbC-dEf_123.xyz";
const TOKEN = "MTIzNDU2Nzg5.GaBcDe.f4k3-t0k3n-v4lu3";

test("웹훅 URL의 토큰 조각을 지운다 — 설정을 몰라도 형태로 잡는다", () => {
  const redact = makeRedactor([]);
  const out = redact(`요청 실패: ${WEBHOOK}?wait=true`);
  assert.ok(!out.includes("AbC-dEf_123.xyz"), "토큰이 남으면 안 된다");
  assert.ok(out.includes("webhooks/123456789/<redacted>"));
});

test("설정에 있는 봇 토큰도 지운다", () => {
  const redact = makeRedactor([TOKEN, WEBHOOK]);
  assert.ok(!redact(`login failed with ${TOKEN}`).includes(TOKEN));
});

test("짧은 값은 비밀로 보지 않는다 — 흔한 문자열을 지우면 로그를 못 읽는다", () => {
  const redact = makeRedactor(["ok", ""]);
  assert.equal(redact("ok 상태다"), "ok 상태다");
});

test("오류를 통째로 찍지 않고 한 줄로 정제한다", () => {
  const errorLine = makeErrorLine(makeRedactor([]));
  // discord.js의 오류는 url을 열거 가능한 필드로 들고 있다. stack만 남기면 따라 나가지 않는다.
  const e = Object.assign(new Error("Unknown Webhook"), {
    name: "DiscordAPIError",
    code: 10015,
    status: 404,
    url: `${WEBHOOK}?wait=true`,
  });
  const line = errorLine(e);
  assert.ok(line.includes("Unknown Webhook"), "진단에 필요한 메시지는 남아야 한다");
  assert.ok(!line.includes("AbC-dEf_123.xyz"), "토큰이 로그에 남으면 안 된다");
});

test("메시지에 토큰이 섞여 들어와도 지운다", () => {
  const errorLine = makeErrorLine(makeRedactor([]));
  const line = errorLine(new Error(`POST ${WEBHOOK} returned 401`));
  assert.ok(!line.includes("AbC-dEf_123.xyz"));
});
