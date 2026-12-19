import { test } from "node:test";
import assert from "node:assert/strict";
import { isMemberWebPage, isOwnWebUrl, ownWebOrigin, pickReloadBase, withReloadToken } from "./reloadBase.ts";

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
  // 결제 결과 POST 같은 서버 API 주소는 다시 열지 않는다
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/api/kis/result", START), START);
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/api", START), START);
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/apiary", START), "https://apis.gosca.co.kr/apiary");
  // 회원 웹이 아닌 고스카 서브도메인(결제·홈페이지)은 바깥 화면
  assert.equal(pickReloadBase("https://acapay.gosca.co.kr/pay/1", START), START);
  assert.equal(pickReloadBase("https://www.gosca.co.kr/login", START), START);
  assert.equal(isOwnWebUrl("https://acapay.gosca.co.kr/pay/1", START), false);
  // 스티커 입실 화면은 다시 열지 않는다(입실 요청이 또 나감). 등록 화면은 그대로
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/nfc/T1", START), START);
  assert.equal(pickReloadBase("https://apis.gosca.co.kr/nfc/register/G", START), "https://apis.gosca.co.kr/nfc/register/G");
});

test("새로고침 표시는 하나만 붙고 쿼리·해시·경로를 그대로 둔다", () => {
  assert.equal(withReloadToken("https://apis.gosca.co.kr/login/gosca", 1), "https://apis.gosca.co.kr/login/gosca?_gosca_reload=1");
  const once = withReloadToken("https://apis.gosca.co.kr/storeMain/G/1?tab=my#top", 1);
  assert.equal(once, "https://apis.gosca.co.kr/storeMain/G/1?tab=my&_gosca_reload=1#top");
  // 여러 번 눌러도 길이가 늘지 않는다
  assert.equal(withReloadToken(once, 2), "https://apis.gosca.co.kr/storeMain/G/1?tab=my&_gosca_reload=2#top");
  assert.equal(withReloadToken("https://a.gosca.co.kr/x?_gosca_reload=5&a=1&_gosca_reload", 3), "https://a.gosca.co.kr/x?a=1&_gosca_reload=3");
});

test("앱이 여는 우리 웹 출처는 지금 우리 화면, 아니면 시작 주소를 따른다", () => {
  const g1 = "https://apis.gosca-1.co.kr/login/gosca";
  assert.equal(ownWebOrigin("https://apis.gosca-1.co.kr/storeMain/G/1", g1), "https://apis.gosca-1.co.kr");
  // 결제 PG 화면이면 시작 주소(그 빌드의 웹) 출처
  assert.equal(ownWebOrigin("https://pay.toss.im/checkout", g1), "https://apis.gosca-1.co.kr");
  assert.equal(ownWebOrigin("", g1), "https://apis.gosca-1.co.kr");
  assert.equal(ownWebOrigin(null, "http://localhost:3000/login/gosca"), "http://localhost:3000");
});

test("화면 안에서 옮겨도 되는 회원 웹 화면만 고른다", () => {
  assert.equal(isMemberWebPage("https://apis.gosca.co.kr/storeMain/G/1", START), true);
  assert.equal(isMemberWebPage("https://apis.gosca.co.kr/api/kis/result", START), false);
  assert.equal(isMemberWebPage("https://apis.gosca.co.kr/nfc/T", START), false);
  assert.equal(isMemberWebPage("https://pay.toss.im/x", START), false);
  assert.equal(isMemberWebPage("", START), false);
});
