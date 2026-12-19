import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_OWNER,
  ownerAcceptLive,
  ownerOnLogin,
  ownerOnLogout,
  parseLiveOwner,
} from "./liveOwner.ts";

test("로그아웃 뒤에는 푸시로 온 카드 값을 버리고, 로그인한 웹 값이 오면 다시 받는다", () => {
  const out = ownerOnLogout();
  assert.equal(ownerAcceptLive(out, "push").accept, false);
  const web = ownerAcceptLive(out, "web");
  assert.equal(web.accept, true);
  assert.equal(ownerAcceptLive(web.next, "push").accept, true);
});

test("로그인: 다른 사람이면 카드를 닫고, 같은 사람이 다시 로그인하면 그대로 둔다", () => {
  const a = ownerOnLogin(EMPTY_OWNER, 1);
  assert.equal(a.clear, false);
  assert.equal(ownerOnLogin(a.next, 1).clear, false);
  assert.equal(ownerOnLogin(a.next, 2).clear, true);
  // 로그아웃으로 이미 닫았으면 다시 닫지 않고 막힘을 푼다
  const b = ownerOnLogin(ownerOnLogout(), 2);
  assert.equal(b.clear, false);
  assert.equal(ownerAcceptLive(b.next, "push").accept, true);
});

test("저장값을 읽는다", () => {
  assert.deepEqual(parseLiveOwner(null), EMPTY_OWNER);
  assert.deepEqual(parseLiveOwner("x"), EMPTY_OWNER);
  assert.deepEqual(parseLiveOwner('{"uid":"3","blocked":true}'), {
    uid: "3",
    blocked: true,
  });
});
