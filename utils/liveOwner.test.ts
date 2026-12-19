import assert from "node:assert/strict";
import fs from "node:fs";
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

test("다른 계정이면(분리 회원 지점 계정 포함) 앞 계정 카드를 닫고, 같은 계정이면 두고, 로그아웃 상태면 닫는다", () => {
  const a = ownerOnLogin(EMPTY_OWNER, "G:7").next;
  assert.equal(ownerOnLogin(a, "S:12").clear, true);
  assert.equal(ownerOnLogin(a, "G:7").clear, false);
  assert.equal(ownerOnLogin(ownerOnLogout(), "G:7").clear, true);
});

test("주인 판정 중 카드 닫기가 실패해도 주인이 바뀌었으면 토큰을 버리라고 돌려준다(setLiveOwner)", () => {
  const src = fs
    .readFileSync("utils/liveSync.ts", "utf8")
    .replace(/\r\n/g, "\n");
  const body = src.slice(src.indexOf("export async function setLiveOwner"));
  const decided = body.indexOf("drop = clear;");
  assert.ok(decided > 0 && decided < body.indexOf("await saveOwner(next);"));
  assert.ok(body.indexOf("return drop;") > body.indexOf("} catch (e) {"));
});
