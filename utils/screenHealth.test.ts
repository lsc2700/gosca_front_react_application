import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { makeMonitor, memberPage, probe } from "./screenHealth.ts";
import { makeQueue, pattern, report, incident } from "./screenReports.ts";
const url = "https://apis.gosca-1.co.kr/login/gosca";
test("로그인·지점 화면만 감시하고 결제, API, NFC, 외부 페이지에는 관여하지 않는다", () => {
  const base = new URL(url).origin;
  assert.equal(memberPage(url + "?token=private", url), "login");
  assert.equal(memberPage(base + "/storeMain/gosca/test", url), "store");
  for (const path of [
    "/api/test",
    "/nfc/test",
    "/order",
    "/payment",
    "/login/other",
  ])
    assert.equal(memberPage(base + path, url), null);
  assert.equal(memberPage("https://other.test/login/gosca", url), null);
});
test("빈 화면이 두 번이면 한 번만 보고하며 정상 복귀를 확인한다", () => {
  const history: string[] = [];
  const m = makeMonitor(
    (v) => history.push(v),
    () => history.push("restored"),
  );
  for (const state of ["blank", "ok", "blank", "blank", "blank", "ok"])
    m.accept(m.tick(), state);
  assert.deepEqual(history, ["blank", "restored"]);
});
test("웹뷰 무응답, 오래된 응답, 백그라운드 초기화", () => {
  const history: string[] = [];
  const m = makeMonitor(
    (v) => history.push(v),
    () => {},
  );
  const seq = m.tick();
  m.reset();
  m.accept(m.tick(), "ok");
  m.tick();
  m.accept(seq, "ok");
  m.tick();
  assert.equal(history.length, 0);
  m.tick();
  assert.deepEqual(history, ["silent"]);
});
test("화면 검사는 문구·주소를 전송하지 않는다", () => {
  const root = {
    childElementCount: 1,
    innerText: "private",
    querySelector: () => null,
  };
  for (const [online, fallback, text, script, expected] of [
    [true, true, "", true, "script"],
    [false, false, "ok", false, "offline"],
    [true, false, "", false, "blank"],
    [true, false, "private", false, "ok"],
  ] as const) {
    const messages: string[] = [];
    const window: any = {
      ReactNativeWebView: { postMessage: (v: string) => messages.push(v) },
      __gsBundleFailed: script,
    };
    window.top = window;
    root.innerText = text;
    runInNewContext(probe(1), {
      window,
      navigator: { onLine: online },
      document: {
        getElementById: (id: string) => (id === "root" ? root : fallback),
      },
    });
    assert.deepEqual(JSON.parse(messages[0]), {
      type: "GOSCA_SCREEN_STATE",
      seq: 1,
      state: expected,
    });
  }
});
test("오프라인 기록은 다음 실행에 전송하고 성공한 항목만 비운다", async () => {
  let stored = "[]";
  const sent: string[] = [];
  const value = report(
    "ios",
    "18",
    "4.1.16",
    incident("login", "boot"),
    "seen",
  );
  assert.ok(pattern.test(value));
  const offline = makeQueue(
    async () => stored,
    async (v) => {
      stored = v;
    },
    async () => false,
  );
  await offline(value);
  await offline(value + "?token=secret");
  assert.ok(!stored.includes("secret"));
  const next = makeQueue(
    async () => stored,
    async (v) => {
      stored = v;
    },
    async (s) => {
      sent.push(s);
      return true;
    },
  );
  await next(undefined, true);
  assert.deepEqual(sent, [value]);
  assert.equal(stored, "[]");
});
test("연결이 끊긴 동안 최대 12개만 보관한다", async () => {
  let stored = "[]";
  const queue = makeQueue(
    async () => stored,
    async (v) => {
      stored = v;
    },
    async () => false,
  );
  for (let i = 0; i < 30; i++)
    await queue(
      report("android", "35", "4.1.16", incident("store", "silent"), "seen"),
    );
  assert.equal(JSON.parse(stored).length, 12);
});

test("이전 프로세스의 종료 원인은 정해진 분류만 기록한다", () => {
  for (const reason of [
    "crash",
    "native",
    "anr",
    "updated",
    "memory",
  ] as const) {
    const v = report(
      "android",
      "34",
      "4.1.16",
      incident("process", reason),
      "seen",
    );
    assert.ok(pattern.test(v));
    assert.equal(pattern.test(v.replace(reason, "unknown reason")), false);
  }
});
