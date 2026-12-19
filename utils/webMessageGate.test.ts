import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptWebMessage, appMsgKeyScript } from "./webMessageGate.ts";

const START = "https://apis.gosca.co.kr/login/gosca";
const OWN = "https://apis.gosca.co.kr/storeMain/G/1";
const KEY = "k1";

test("회원 웹 전용 메시지는 회원 웹 페이지가 보낸 것만 받는다", () => {
  assert.equal(
    acceptWebMessage("GOSCA_WEB_READY", OWN, START, undefined, KEY),
    true,
  );
  assert.equal(
    acceptWebMessage(
      "GOSCA_NFC",
      "https://ads.example.com/frame",
      START,
      KEY,
      KEY,
    ),
    false,
  );
  assert.equal(
    acceptWebMessage(
      "GOSCA_PUSH_OPEN_ACK",
      "https://pay.toss.im/x",
      START,
      KEY,
      KEY,
    ),
    false,
  );
  // 보낸 주소를 모르면 주소 검사는 넘어간다(예전 동작)
  assert.equal(
    acceptWebMessage("GOSCA_WEB_READY", undefined, START, undefined, KEY),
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

test("카드 동기화·새로고침·주소 동기화는 앱 열쇠가 맞아야 받는다(안드로이드 iframe 막기)", () => {
  for (const type of [
    "GOSCA_LIVE_SYNC",
    "GOSCA_HARD_RELOAD",
    "GOSCA_SYNC_URL",
  ]) {
    assert.equal(acceptWebMessage(type, OWN, START, KEY, KEY), true);
    assert.equal(acceptWebMessage(type, OWN, START, undefined, KEY), false);
    assert.equal(acceptWebMessage(type, OWN, START, "guess", KEY), false);
    assert.equal(
      acceptWebMessage(type, "https://pay.toss.im/x", START, KEY, KEY),
      false,
    );
  }
});

test("열쇠 스크립트는 문자열로 안전하게 넣는다", () => {
  assert.equal(
    appMsgKeyScript('a"b'),
    'try { window.__GOSCA_APP_MSG_KEY__ = "a\\"b"; } catch (e) {}',
  );
});
