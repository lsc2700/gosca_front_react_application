import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptWebMessage } from "./webMessageGate.ts";

const START = "https://apis.gosca.co.kr/login/gosca";

test("회원 웹 전용 메시지는 회원 웹 페이지가 보낸 것만 받는다", () => {
  assert.equal(
    acceptWebMessage(
      "GOSCA_LIVE_SYNC",
      "https://apis.gosca.co.kr/storeMain/G/1",
      START,
    ),
    true,
  );
  assert.equal(
    acceptWebMessage("GOSCA_LIVE_SYNC", "https://pay.toss.im/x", START),
    false,
  );
  assert.equal(
    acceptWebMessage(
      "GOSCA_HARD_RELOAD",
      "https://acapay.gosca.co.kr/pay",
      START,
    ),
    false,
  );
  assert.equal(
    acceptWebMessage("GOSCA_NFC", "https://ads.example.com/frame", START),
    false,
  );
  // 보낸 주소를 모르면 받는다(예전 동작)
  assert.equal(acceptWebMessage("GOSCA_WEB_READY", undefined, START), true);
  // 그 밖의 메시지는 예전처럼
  assert.equal(
    acceptWebMessage("getLocation", "https://pay.toss.im/x", START),
    true,
  );
});
