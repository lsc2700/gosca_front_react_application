import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptNfcLink, NFC_LINK_DEDUPE_MS, nfcLinkToken } from "./nfcLink.ts";

test("스티커 링크에서 토큰을 꺼낸다", () => {
  assert.equal(nfcLinkToken("gosca://nfc/AB%20C"), "AB C");
  assert.equal(nfcLinkToken("https://apis.gosca.co.kr/nfc/T1?x=1"), "T1");
  assert.equal(nfcLinkToken("https://apis.gosca.co.kr/nfc/register/G"), null);
  assert.equal(nfcLinkToken("gosca://live?pstore=G"), null);
  assert.equal(nfcLinkToken(null), null);
});

test("같은 스티커 링크는 10초 안에 한 번만 연다", () => {
  const first = acceptNfcLink(null, "T", 1000);
  assert.deepEqual(first, { token: "T", at: 1000 });
  assert.equal(acceptNfcLink(first, "T", 1000 + NFC_LINK_DEDUPE_MS - 1), null);
  assert.deepEqual(acceptNfcLink(first, "T", 1000 + NFC_LINK_DEDUPE_MS), { token: "T", at: 1000 + NFC_LINK_DEDUPE_MS });
  assert.deepEqual(acceptNfcLink(first, "U", 1001), { token: "U", at: 1001 });
});
