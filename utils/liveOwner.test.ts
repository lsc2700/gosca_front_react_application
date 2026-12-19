import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_OWNER,
  ownerAcceptLive,
  ownerOnLogin,
  ownerOnLogout,
  parseLiveOwner,
} from "./liveOwner.ts";

test("로그아웃 뒤에는 로그인 신호 전까지 푸시·웹 카드 값을 모두 버린다(늦게 끝난 웹 조회 포함)", () => {
  const out = ownerOnLogout();
  assert.equal(ownerAcceptLive(out, "push").accept, false);
  assert.equal(ownerAcceptLive(out, "web").accept, false);
  const back = ownerOnLogin(out, 1).next;
  assert.equal(ownerAcceptLive(back, "push").accept, true);
  assert.equal(ownerAcceptLive(back, "web").accept, true);
});

test("로그인: 다른 사람이면 카드를 닫고, 같은 사람이 다시 로그인하면 그대로 둔다", () => {
  const a = ownerOnLogin(EMPTY_OWNER, 1);
  assert.equal(a.clear, false);
  assert.equal(ownerOnLogin(a.next, 1).clear, false);
  assert.equal(ownerOnLogin(a.next, 2).clear, true);
  // 로그아웃 상태에서 로그인하면 그 사이 뜬 앞 사용자 카드를 닫고 막힘을 푼다
  const b = ownerOnLogin(ownerOnLogout(), 2);
  assert.equal(b.clear, true);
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

test("지점 옮기기(keepCard) 뒤 다른 계정 로그인은 카드를 닫지 않고 토큰만 버린다. 로그아웃 상태면 그래도 닫는다", () => {
  const a = ownerOnLogin(EMPTY_OWNER, "G:7").next;
  const moved = ownerOnLogin(a, "S:12", true);
  assert.equal(moved.clear, false);
  assert.equal(moved.changed, true);
  assert.equal(moved.next.uid, "S:12");
  const same = ownerOnLogin(a, "G:7", true);
  assert.equal(same.clear, false);
  assert.equal(same.changed, false);
  const afterLogout = ownerOnLogin(ownerOnLogout(), "S:12", true);
  assert.equal(afterLogout.clear, true);
  assert.equal(afterLogout.changed, true);
  // 표시가 없으면 예전처럼 닫는다
  assert.equal(ownerOnLogin(a, "S:12").clear, true);
});
