import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptNfcLink,
  NFC_LINK_DEDUPE_MS,
  NFC_TAG_REPEAT_MS,
  nfcLinkToken,
  nfcTagTaken,
  planNfcTag,
} from "./nfcLink.ts";

test("스티커 링크에서 토큰을 꺼낸다", () => {
  assert.equal(nfcLinkToken("gosca://nfc/AB%20C"), "AB C");
  assert.equal(nfcLinkToken("https://apis.gosca.co.kr/nfc/T1?x=1"), "T1");
  assert.equal(nfcLinkToken("https://apis.gosca.co.kr/nfc/register/G"), null);
  assert.equal(nfcLinkToken("gosca://live?pstore=G"), null);
  assert.equal(nfcLinkToken(null), null);
});

test("같은 스티커 링크는 10초 안에 한 번만 연다", () => {
  const first = acceptNfcLink(null, "T", 1000);
  assert.deepEqual(first, { token: "T", at: 1000, source: "link" });
  assert.equal(acceptNfcLink(first, "T", 1000 + NFC_LINK_DEDUPE_MS - 1), null);
  assert.deepEqual(acceptNfcLink(first, "T", 1000 + NFC_LINK_DEDUPE_MS), { token: "T", at: 1000 + NFC_LINK_DEDUPE_MS, source: "link" });
  assert.deepEqual(acceptNfcLink(first, "U", 1001), { token: "U", at: 1001, source: "link" });
});

test("링크와 읽기 모드가 섞인 같은 스티커는 10초 안에 한 번만", () => {
  const link = acceptNfcLink(null, "T", 0);
  assert.deepEqual(planNfcTag(link, "T", NFC_LINK_DEDUPE_MS - 1), { send: false });
  assert.deepEqual(planNfcTag(link, "T", NFC_LINK_DEDUPE_MS), { send: true });
  const tag = nfcTagTaken("T", 0, "D1");
  assert.equal(acceptNfcLink(tag, "T", NFC_LINK_DEDUPE_MS - 1), null);
  assert.notEqual(acceptNfcLink(tag, "T", NFC_LINK_DEDUPE_MS), null);
});

test("읽기 모드끼리 8초 안 반복은 넘긴 그 문서에만 넘긴다", () => {
  const tag = nfcTagTaken("T", 0, "D1");
  assert.deepEqual(tag, { token: "T", at: 0, source: "tag", doc: "D1" });
  assert.deepEqual(planNfcTag(tag, "T", 3000), { send: true, onlyDoc: "D1" });
  assert.deepEqual(planNfcTag(tag, "T", NFC_TAG_REPEAT_MS), { send: true });
  assert.deepEqual(planNfcTag(tag, "U", 1), { send: true });
  // 받은 문서를 모르면 8초 안은 버린다
  assert.deepEqual(planNfcTag(nfcTagTaken("T", 0, ""), "T", 3000), { send: false });
});

test("늦게 넘기는 스티커는 읽은 시각으로 판정한다(읽은 시각이 기록보다 앞서도 거름)", () => {
  const link = acceptNfcLink(null, "T", 10_000);
  assert.deepEqual(planNfcTag(link, "T", 13_000), { send: false });
  assert.deepEqual(planNfcTag(link, "T", 9_000), { send: false });
});
