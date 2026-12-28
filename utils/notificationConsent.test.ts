import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotificationConsent, explainOnce, notificationMessage } from "./notificationConsent.ts";
function fixture(state: "granted" | "denied" | "blocked" | "new", accept = true, system = true) {
  let later = false;
  const calls: string[] = [];
  const ask = createNotificationConsent({
    status: async () => state,
    postponed: async () => later,
    postpone: async () => { later = true; },
    explain: async () => { calls.push("explain"); return accept; },
    request: async () => { calls.push("system"); return system; },
  });
  return { ask, calls };
}
test("첫 안내 후 동시 요청에도 시스템 창은 한 번만 연다", async () => {
  const { ask, calls } = fixture("new");
  assert.deepEqual(await Promise.all([ask(false), ask(true)]), ["granted","granted"]);
  assert.deepEqual(calls, ["explain", "system"]);
  assert.match(notificationMessage, /이용권.*시작.*종료.*쪽지/);
});
test("나중에 선택 시 다음 실행에서 묻지 않고 직접 설정할 때만 다시 안내", async () => {
  const { ask, calls } = fixture("new", false);
  await ask(false); await ask(false);
  assert.deepEqual(calls, ["explain"]);
  assert.equal(await ask(true), "deferred");
  assert.deepEqual(calls, ["explain", "explain"]);
});
test("시스템 거절 후 자동 재요청 금지", async () => {
  const { ask, calls } = fixture("new", true, false);
  await ask(false); await ask(false);
  assert.deepEqual(calls, ["explain","system"]);
});
for (const status of ["granted", "denied", "blocked"] as const) {
  test(status + "는 시작할 때 다시 묻지 않는다", async () => {
    const { ask, calls } = fixture(status);
    await ask(false);
    assert.deepEqual(calls, []);
  });
}

test("앱 비활성으로 안내하지 못했을 때는 나중에 선택으로 기록하지 않는다", async () => {
  let persisted = false;
  const ask = createNotificationConsent({
    status: async () => "new", postponed: async () => false,
    postpone: async () => { persisted = true; },
    explain: async () => null,
    request: async () => { throw new Error("unexpected permission"); },
  });
  assert.equal(await ask(false), "deferred");
  assert.equal(persisted, false);
});

test("응답 없이 사라진 창의 잠금을 해제한다", async () => {
  let cleaned = 0;
  assert.equal(await explainOnce(() => {}, () => () => { cleaned++; }, 5), null);
  assert.equal(cleaned, 1);
});
test("백그라운드 전환 후 늦은 승인 콜백은 무시한다", async () => {
  let cancel = () => {};
  const result = explainOnce((finish) => { cancel(); finish(true); }, (stop) => {
    cancel = stop; return () => {};
  });
  assert.equal(await result, null);
});
test("직접 설정에서 재시도 가능 여부를 구분한다", async () => {
  assert.equal(await fixture("blocked").ask(true), "blocked");
  assert.equal(await fixture("denied").ask(true), "granted");
});
