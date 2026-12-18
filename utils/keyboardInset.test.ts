import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardBottomPadding } from "./keyboardInset";

test("받은 키보드 높이(내비게이션 바 제외)를 그대로 쓴다", () => {
  assert.equal(keyboardBottomPadding(288), 288);
  assert.equal(keyboardBottomPadding(287.6), 288);
});

test("키보드가 없거나 값이 이상하면 0", () => {
  assert.equal(keyboardBottomPadding(0), 0);
  assert.equal(keyboardBottomPadding(-10), 0);
  assert.equal(keyboardBottomPadding(Number.NaN), 0);
});
