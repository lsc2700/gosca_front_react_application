import { test } from "node:test";
import assert from "node:assert/strict";
import { isOwnWebUrl, pickReloadBase } from "./reloadBase.ts";

const START = "https://apis.gosca.co.kr/login/gosca";

test("우리 웹 주소는 그대로 다시 연다", () => {
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/storeMain/gosca/x", START), "https://apis.gosca.co.kr/storeMain/gosca/x");
  assert.equal(pickReloadBase("https://apis.gosca-1.co.kr/a", START), "https://apis.gosca-1.co.kr/a");
  assert.equal(pickReloadBase("http://localhost:3000/a", "http://localhost:3000/login"), "http://localhost:3000/a");
});

test("결제·바깥 주소나 빈 값은 시작 주소로", () => {
  assert.equal(pickReloadBase("https://pay.toss.im/checkout?x=1", START), START);
  assert.equal(pickReloadBase("https://evilgosca.co.kr/a", START), START);
  assert.equal(pickReloadBase("", START), START);
  assert.equal(pickReloadBase(null, START), START);
  assert.equal(isOwnWebUrl("not a url", START), false);
});
