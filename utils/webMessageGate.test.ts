import assert from "node:assert/strict";
import { test } from "node:test";
import { appMsgKeyScript, WebMessageGate } from "./webMessageGate.ts";

const START = "https://apis.gosca.co.kr/login/gosca";
const OWN = "https://apis.gosca.co.kr/storeMain/G/1";
const KEY = "k1";

test("회원 웹 전용 메시지는 회원 웹 페이지가 보낸 것만 받는다", () => {
  const gate = new WebMessageGate(START, KEY);
  assert.equal(
    gate.accept("GOSCA_NFC", "https://ads.example.com/frame", KEY),
    false,
  );
  assert.equal(
    gate.accept("GOSCA_PUSH_OPEN_ACK", "https://pay.toss.im/x", KEY),
    false,
  );
  // 보낸 주소를 모르면 주소 검사는 넘어간다
  assert.equal(gate.accept("GOSCA_WEB_READY", undefined), true);
  // 그 밖의 메시지는 예전처럼
  assert.equal(gate.accept("getLocation", "https://pay.toss.im/x"), true);
});

test("페이지가 맞는 열쇠를 보낸 뒤로는 열쇠 없는 메시지(iframe 흉내)를 거절한다", () => {
  const gate = new WebMessageGate(START, KEY);
  // 열쇠가 늦게 들어간 경우·옛 웹: 받는다
  assert.equal(gate.accept("GOSCA_NFC", OWN), true);
  assert.equal(gate.accept("GOSCA_LIVE_SYNC", OWN), true);
  // 틀린 열쇠는 언제나 거절
  assert.equal(gate.accept("GOSCA_HARD_RELOAD", OWN, "guess"), false);
  // 회원 웹이 열쇠를 실은 준비 신호를 보냄
  assert.equal(gate.accept("GOSCA_WEB_READY", OWN, KEY), true);
  for (const type of [
    "GOSCA_NFC",
    "GOSCA_WEB_READY",
    "GOSCA_PUSH_OPEN_ACK",
    "GOSCA_LIVE_SYNC",
    "GOSCA_HARD_RELOAD",
    "GOSCA_SYNC_URL",
  ]) {
    assert.equal(gate.accept(type, OWN), false, type);
    assert.equal(gate.accept(type, OWN, KEY), true, type);
  }
  // 새 페이지를 읽기 시작하면 다시 처음부터
  gate.reset();
  assert.equal(gate.accept("GOSCA_NFC", OWN), true);
});

test("열쇠 스크립트는 문자열로 안전하게 넣는다", () => {
  assert.equal(
    appMsgKeyScript('a"b'),
    'try { window.__GOSCA_APP_MSG_KEY__ = "a\\"b"; } catch (e) {}',
  );
});
