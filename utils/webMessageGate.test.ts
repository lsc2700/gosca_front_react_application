import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptWebMessage, appMsgKeyScript } from "./webMessageGate.ts";

const START = "https://apis.gosca.co.kr/login/gosca";
const OWN = "https://apis.gosca.co.kr/storeMain/G/1";
const KEY = "k1";
const TYPES = [
  "GOSCA_NFC",
  "GOSCA_WEB_READY",
  "GOSCA_PUSH_OPEN_ACK",
  "GOSCA_LIVE_SYNC",
  "GOSCA_LIVE_CLEAR",
  "GOSCA_LIVE_OWNER",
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
  // 그 밖의 메시지는 예전처럼
  assert.equal(
    acceptWebMessage(
      "getLocation",
      "https://pay.toss.im/x",
      START,
      undefined,
      KEY,
    ),
    true,
  );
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
