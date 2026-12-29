import fs from "node:fs";
import { memberWebHosts } from "./reloadBase.ts";
import { appMsgKeyScript, acceptWebMessage } from "./webMessageGate.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import {
  makeMonitor,
  memberPage,
  probe,
  recoveryConfig,
} from "./screenHealth.ts";
import { makeQueue, pattern, report, incident } from "./screenReports.ts";
const url = "https://apis.gosca-1.co.kr/login/gosca";
test("로그인·지점 화면만 감시하고 결제, API, NFC, 외부 페이지에는 관여하지 않는다", () => {
  const base = new URL(url).origin;
  assert.equal(memberPage(url + "?token=private", url), "login");
  assert.equal(memberPage(base + "/storeMain/gosca/test", url), "store");
  assert.equal(memberPage(base + "/storeLists/gosca", url), "stores");
  assert.equal(memberPage(base + "/storeMain/gosca/test/gauth", url), "store");
  for (const path of [
    "/storeMain/gosca/test/payment",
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

import { accepted, iosReason } from "./screenReports.ts";
test("iOS 진단값은 허용한 분류만 남기고 서버 사건번호가 정확히 일치해야 접수된다", () => {
  for (const name of [
    "crash",
    "hang",
    "watchdog",
    "badaccess",
    "abort",
    "trap",
  ]) {
    const cause = iosReason(name);
    assert.ok(cause);
    const data = incident("process", cause);
    const wire = report("ios", "18", "4.1.16", data, "seen");
    assert.ok(accepted(wire, 204, data.id));
    assert.ok(!accepted(wire, 204, "wrong"));
    assert.ok(!accepted(wire, 200, data.id));
    assert.ok(!accepted(wire, 204, null));
  }
  assert.equal(iosReason("private trace"), null);
});

test("잘못된 한 건은 버리고 뒤의 앱 진단을 계속 전송한다", async () => {
  let stored = "[]";
  const captured: string[] = [];
  const push = makeQueue(
    async () => stored,
    async (raw) => {
      stored = raw;
    },
    async (wire) => {
      captured.push(wire);
      return captured.length === 1 ? "discard" : true;
    },
  );
  const first = report(
    "ios",
    "18",
    "4.1.16",
    incident("process", "hang"),
    "seen",
  );
  const next = report(
    "android",
    "34",
    "4.1.16",
    incident("login", "blank"),
    "seen",
  );
  await push(first);
  await push(next);
  assert.deepEqual(captured, [first, next]);
  assert.equal(stored, "[]");
});

test("운영 복구는 전송 설정과 독립적이며 시험 로그와 교차하지 않는다", () => {
  const live = "https://apis.gosca.co.kr/login/gosca";
  assert.deepEqual(recoveryConfig(live, false), {
    enabled: true,
    origin: null,
    test: false,
  });
  assert.equal(recoveryConfig(live, true).origin, "https://apis.gosca.co.kr");
  assert.equal(recoveryConfig(url, true).origin, "https://apis.gosca-1.co.kr");
  for (const other of [
    "https://apis.gosca.co.kr.invalid/login/gosca",
    live + "?test",
    live + "/kiosk",
    "http://localhost:3000/login/gosca",
    "https://apis.gosca.co.kr/payment/return",
  ]) {
    assert.deepEqual(recoveryConfig(other, true), {
      enabled: false,
      origin: null,
      test: false,
    });
  }
});

test("실제 운영 설정과 시험 주소에서 화면 응답 키가 브리지 검사를 통과한다", () => {
  const app = JSON.parse(fs.readFileSync("app.json", "utf8"));
  const live = app.expo.extra.webUrl;
  assert.equal(live, "https://apis.gosca.co.kr/login/gosca");
  for (const start of [live, url]) {
    assert.equal(recoveryConfig(start, false).enabled, true);
    const list: string[] = [];
    const window: any = {
      ReactNativeWebView: { postMessage: (v: string) => list.push(v) },
    };
    window.top = window;
    const key = "qa-msg";
    runInNewContext(appMsgKeyScript(memberWebHosts(start), key), {
      window,
      location: new URL(start),
    });
    runInNewContext(probe(7), {
      window,
      navigator: { onLine: true },
      document: {
        getElementById: (id: string) =>
          id === "root"
            ? {
                childElementCount: 1,
                querySelector: () => null,
                textContent: "로그인",
                innerText: "로그인",
              }
            : null,
      },
    });
    const r = JSON.parse(list[0]);
    assert.equal(r.state, "ok");
    assert.equal(r.seq, 7);
    assert.equal(r.msgKey, key);
    assert.equal(acceptWebMessage(r.type, start, start, r.msgKey, key), true);
  }
});
