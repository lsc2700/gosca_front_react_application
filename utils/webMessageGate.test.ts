import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import {
  acceptWebMessage,
  appMsgKeyScript,
  noteKeyedWebMessage,
  firstWebMessage,
  resetWebUsesKeyForTest,
} from "./webMessageGate.ts";

const START = "https://apis.gosca.co.kr/login/gosca";
const OWN = "https://apis.gosca.co.kr/storeMain/G/1";
const KEY = "k1";
const TYPES = [
  "GOSCA_NFC",
  "GOSCA_WEB_READY",
  "GOSCA_SCREEN_STATE",
  "GOSCA_PUSH_OPEN_ACK",
  "GOSCA_LIVE_SYNC",
  "GOSCA_LIVE_CLEAR",
  "GOSCA_LIVE_OWNER",
  "GOSCA_EXIT_REVIEW",
  "GOSCA_HARD_RELOAD",
  "GOSCA_SYNC_URL",
];

test("회원 웹 전용 메시지는 회원 웹이 맞는 열쇠를 실어 보낸 것만 받는다", () => {
  for (const type of TYPES) {
    assert.equal(acceptWebMessage(type, OWN, START, KEY, KEY), true, type);
    // 열쇠 없음(iframe 흉내·옛 웹)·틀린 열쇠
    assert.equal(
      acceptWebMessage(type, OWN, START, undefined, KEY),
      false,
      type,
    );
    assert.equal(acceptWebMessage(type, OWN, START, "guess", KEY), false, type);
    // 바깥 페이지
    assert.equal(
      acceptWebMessage(type, "https://pay.toss.im/x", START, KEY, KEY),
      false,
      type,
    );
  }
  // 보낸 주소를 모르면 주소 검사는 넘어간다
  assert.equal(
    acceptWebMessage("GOSCA_WEB_READY", undefined, START, KEY, KEY),
    true,
  );
  // 앱 기능 메시지는 열쇠 없이 받되 바깥 페이지가 보내면 거절
  const legacy = (type: string, sender: string) =>
    acceptWebMessage(type, sender, START, undefined, KEY);
  assert.equal(legacy("getLocation", OWN), true);
  assert.equal(legacy("getLocation", "https://pay.toss.im/x"), false);
  assert.equal(legacy("GOSCA_OPEN_STORE", "https://ads.example.com/f"), false);
  // 그 밖의 메시지는 예전처럼
  assert.equal(legacy("loaded", "https://pay.toss.im/x"), true);
});

test("열쇠 스크립트는 회원 웹 호스트에만 열쇠를 넣는다", () => {
  const script = appMsgKeyScript(["apis.gosca.co.kr"], 'a"b');
  const run = (hostname: string) => {
    const win: Record<string, unknown> = {};
    new Function("window", "location", script)(win, { hostname });
    return win.__GOSCA_APP_MSG_KEY__;
  };
  assert.equal(run("apis.gosca.co.kr"), 'a"b');
  assert.equal(run("APIS.GOSCA.CO.KR"), 'a"b');
  assert.equal(run("pay.toss.im"), undefined);
});

test("앱 기능 메시지: 새 웹이 열쇠를 쓰기 시작하면 열쇠 없는 것(iframe 흉내)을 거절한다", () => {
  resetWebUsesKeyForTest();
  const legacy = (key?: string) =>
    acceptWebMessage("GOSCA_SHARE_RECEIPT_IMAGE", OWN, START, key, KEY);
  // 옛 웹: 열쇠 없이도 받는다
  assert.equal(legacy(), true);
  // 틀린 열쇠는 거절
  assert.equal(legacy("guess"), false);
  noteKeyedWebMessage("guess", KEY);
  assert.equal(legacy(), true);
  // 새 웹이 맞는 열쇠를 보냄
  noteKeyedWebMessage(KEY, KEY);
  assert.equal(legacy(KEY), true);
  assert.equal(legacy(), false);
  resetWebUsesKeyForTest();
});

test("같은 번호(msgId)의 메시지는 한 번만 실행하고, 번호가 없으면 언제나 실행한다", () => {
  resetWebUsesKeyForTest();
  assert.equal(firstWebMessage("m1"), true);
  assert.equal(firstWebMessage("m1"), false);
  assert.equal(firstWebMessage("m2"), true);
  assert.equal(firstWebMessage(undefined), true);
  assert.equal(firstWebMessage(undefined), true);
  for (let i = 0; i < 250; i += 1) firstWebMessage(`x${i}`);
  // 오래된 번호는 잊는다(메모리 한도)
  assert.equal(firstWebMessage("m1"), true);
  resetWebUsesKeyForTest();
});

test("App 은 받은 메시지를 번호로 한 번만 실행하고, 열쇠 사용 판정은 화면 안 이동에도 지우지 않는다", () => {
  const app = fs.readFileSync("App.tsx", "utf8").replace(/\r\n/g, "\n");
  assert.ok(!app.includes("resetWebUsesKey"));
  const gate = app.indexOf("!acceptWebMessage(");
  const once = app.indexOf(
    "!firstWebMessage((parsed as { msgId?: unknown }).msgId)",
  );
  const note = app.indexOf(
    "noteKeyedWebMessage((parsed as { msgKey?: unknown }).msgKey);",
  );
  assert.ok(gate > 0 && note > gate && once > note);
});

test("옛 jQuery 지점 화면(www.gosca)이 최상위면 결제 완료 광고 배너 메시지(gosca_adsense.js 모양)는 열쇠 없이도 받는다", () => {
  resetWebUsesKeyForTest();
  noteKeyedWebMessage(KEY, KEY); // 회원 웹은 이미 열쇠를 쓴다
  const www = "https://www.gosca.co.kr/main?pstore=1";
  const banner = (visible: boolean) => ({
    type: "GOSCA_ADMOB_BANNER",
    visible,
    slot: "pay-result-bottom",
    height: 100,
  });
  const accept = (url: string, msg: Record<string, unknown>) =>
    acceptWebMessage(msg.type, url, START, undefined, KEY, msg);
  assert.equal(accept(www, banner(true)), true);
  assert.equal(accept("https://www.gosca-1.co.kr/main", banner(false)), true);
  // 모양이 다르면(다른 칸·다른 자리) 막는다
  assert.equal(accept(www, { ...banner(true), slot: "x" }), false);
  assert.equal(accept(www, { ...banner(true), extra: 1 }), false);
  // 다른 기능 메시지·다른 호스트는 그대로 막는다
  assert.equal(accept(www, { type: "GOSCA_OPEN_STORE" }), false);
  assert.equal(accept("https://pay.example.com/x", banner(true)), false);
  resetWebUsesKeyForTest();
});
