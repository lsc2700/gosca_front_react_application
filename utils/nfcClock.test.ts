import { test } from "node:test";
import assert from "node:assert/strict";
import { makeAppNfcClock, makeNfcClock } from "./nfcClock.ts";

function fakeSources() {
  const t = { mono: 1_000, wall: 1_700_000_000_000 };
  return { t, clock: makeNfcClock({ mono: () => t.mono, wall: () => t.wall }) };
}

test("깨어 있는 동안은 단조 시계대로 흐른다", () => {
  const { t, clock } = fakeSources();
  const a = clock();
  t.mono += 500;
  t.wall += 500;
  assert.equal(clock() - a, 500);
});

test("기기가 잠든 시간(벽시계만 흐름)도 센다", () => {
  const { t, clock } = fakeSources();
  const a = clock();
  t.mono += 2_000; // 깨어 있던 2초
  t.wall += 3_600_000; // 실제로는 1시간
  assert.equal(clock() - a, 3_600_000);
});

test("기기 시계를 뒤로 돌려도 줄거나 멈추지 않는다", () => {
  const { t, clock } = fakeSources();
  const a = clock();
  t.mono += 3_000;
  t.wall -= 3_600_000;
  assert.equal(clock() - a, 3_000);
  t.mono += 1_000;
  t.wall += 1_000;
  assert.equal(clock() - a, 4_000);
});

test("1초 안의 어긋남은 잠든 것으로 보지 않는다", () => {
  const { t, clock } = fakeSources();
  const a = clock();
  t.mono += 1_000;
  t.wall += 1_900;
  assert.equal(clock() - a, 1_000);
});

test("부팅 시계가 있으면 그것을 쓴다(벽시계가 앞으로 건너뛰어도 그대로)", () => {
  let boot = 5_000;
  let fallbackCalls = 0;
  const clock = makeAppNfcClock(
    () => () => boot,
    () => {
      fallbackCalls += 1;
      return 0;
    },
  );
  const a = clock();
  boot += 700;
  assert.equal(clock() - a, 700);
  assert.equal(fallbackCalls, 0);
});

test("부팅 시계가 없거나 숫자를 못 주면 짐작 시계를 쓰고, 한 번 고른 뒤 바꾸지 않는다", () => {
  let getBootCalls = 0;
  const noBoot = makeAppNfcClock(
    () => {
      getBootCalls += 1;
      return null;
    },
    () => 42,
  );
  assert.equal(noBoot(), 42);
  assert.equal(noBoot(), 42);
  assert.equal(getBootCalls, 1);
  const badBoot = makeAppNfcClock(
    () => () => Number.NaN,
    () => 7,
  );
  assert.equal(badBoot(), 7);
  const throwingBoot = makeAppNfcClock(
    () => () => {
      throw new Error("no native");
    },
    () => 9,
  );
  assert.equal(throwingBoot(), 9);
});
