import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardBottomPadding } from "./keyboardInset";

test("키보드 높이에서 아래 안전 여백을 뺀 만큼 줄인다", () => {
  assert.equal(keyboardBottomPadding(900, 48), 852);
});

test("키보드가 없거나 값이 이상하면 0", () => {
  assert.equal(keyboardBottomPadding(0, 48), 0);
  assert.equal(keyboardBottomPadding(-10, 0), 0);
  assert.equal(keyboardBottomPadding(Number.NaN, 0), 0);
});

test("안전 여백이 키보드보다 크거나 이상하면 음수가 되지 않는다", () => {
  assert.equal(keyboardBottomPadding(30, 48), 0);
  assert.equal(keyboardBottomPadding(300, Number.NaN), 300);
});
