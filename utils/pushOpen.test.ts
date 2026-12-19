import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPushOpenScript,
  CONTENT_DEDUPE_MS,
  freshPendingPushOpens,
  isRemotePushTrigger,
  PENDING_MAX_AGE_MS,
  isSilentPush,
  normalizePushData,
  PushOpenQueue,
  RESEND_WINDOW_MS,
  type PushData,
} from "./pushOpen.ts";

function makeQueue() {
  let now = 1_000_000;
  const sent: PushData[] = [];
  const queue = new PushOpenQueue((d) => sent.push(d), () => now);
  return {
    queue,
    sent,
    tick(ms: number) {
      now += ms;
    },
  };
}

test("누른 푸시 data 를 문자열 맵으로 고르고 messageId 를 넣는다", () => {
  const data = normalizePushData(
    {
      type: "SEAT_EXIT",
      sumpayid: 123,
      aps: { alert: "x" },
      "gcm.message_id": "m-1",
      "google.c.a.e": "1",
      live: { state: "END" },
    },
    null,
  );
  assert.deepEqual(data, {
    type: "SEAT_EXIT",
    sumpayid: "123",
    live: '{"state":"END"}',
    messageId: "m-1",
  });
  assert.equal(normalizePushData({ type: "A" }, "rnfb-1")?.messageId, "rnfb-1");
  assert.equal(normalizePushData(null), null);
  assert.equal(normalizePushData({ aps: {} }), null);
});

test("웹이 뜨기 전 누름은 들고 있다가 onLoadEnd 뒤에 보낸다", () => {
  const { queue, sent } = makeQueue();
  assert.equal(queue.push({ type: "STORE_REVIEW", messageId: "a" }), true);
  assert.equal(sent.length, 0);
  assert.equal(queue.waitingCount, 1);
  queue.webLoaded();
  assert.deepEqual(sent, [{ type: "STORE_REVIEW", messageId: "a" }]);
  assert.equal(queue.waitingCount, 0);
});

test("같은 누름이 여러 입구로 와도 한 번만 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), true);
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1", title: "다른 입구" }), false);
  tick(9 * 60_000);
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), false);
  tick(2 * 60_000);
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), true);
  assert.equal(sent.length, 2);
});

test("messageId 없는 누름(라이브 카드)은 잠깐 겹친 것만 거르고 다시 누르면 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  const live = { type: "LIVE_CARD", pstore: "개발공간" };
  assert.equal(queue.push(live), true);
  assert.equal(queue.push({ ...live }), false);
  tick(CONTENT_DEDUPE_MS + 1);
  assert.equal(queue.push({ ...live }), true);
  assert.equal(sent.length, 2);
});

test("웹 준비 신호(GOSCA_WEB_READY) 전에 보낸 것은 한 번 더 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.push({ type: "A", messageId: "1" });
  queue.webLoaded();
  assert.equal(sent.length, 1);
  queue.webReady();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { type: "A", messageId: "1" });
  // 준비 뒤의 누름은 바로 한 번만
  queue.push({ type: "B", messageId: "2" });
  queue.webReady();
  assert.equal(sent.length, 3);
});

test("오래전에 보낸 것은 준비 신호가 늦게 와도 다시 안 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  tick(RESEND_WINDOW_MS + 1);
  queue.webReady();
  assert.equal(sent.length, 1);
});

test("준비 신호 없이 페이지가 바뀌면 보낸 것을 새 페이지에 다시 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 1);
  queue.webUnloaded();
  assert.equal(queue.waitingCount, 1);
  queue.webLoaded();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { type: "A", messageId: "1" });
  // 준비 신호를 받은 페이지에서 보낸 것은 되돌리지 않는다.
  queue.webReady();
  queue.push({ type: "B", messageId: "2" });
  queue.webUnloaded();
  assert.equal(queue.waitingCount, 0);
  // 60초 지난 것은 되돌리지 않는다.
  queue.webLoaded();
  queue.push({ type: "C", messageId: "3" });
  tick(RESEND_WINDOW_MS + 1);
  queue.webUnloaded();
  assert.equal(queue.waitingCount, 0);
});

test("준비 신호를 안 보내는 화면에서 이동을 거듭해도 처음 보낸 지 60초 뒤에는 더 보내지 않는다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  for (let i = 0; i < 3; i += 1) {
    tick(25_000);
    queue.webUnloaded();
    queue.webLoaded();
  }
  // 0초 처음, 25초·50초 다시 보냄. 75초에는 처음 보낸 지 60초가 지나 그만 보낸다.
  assert.equal(sent.length, 3);
  tick(25_000);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 3);
});

test("새 페이지를 읽는 중 앞 페이지가 늦게 보낸 READY 에 넘긴 누름은 로드가 끝나면 한 번 더 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  queue.webUnloaded(); // B 페이지 읽기 시작
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 0);
  queue.webReady(); // 앞 페이지(A)의 늦은 READY
  assert.equal(sent.length, 1); // 읽는 중인 B 에 들어가 사라질 수 있음
  queue.webLoaded(); // B 로드 끝
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { type: "A", messageId: "1" });
  // 로드 끝만으로는 받음 확정을 하지 않는다 → 로드 뒤 B 의 READY 에 한 번 더 보내고 확정
  queue.webReady();
  assert.equal(sent.length, 3);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 3);
});

test("읽는 중 READY 뒤 로드 전에 바로 보낸 누름도 로드가 끝나면 한 번 더 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  queue.webUnloaded();
  queue.webReady(); // 늦은 READY
  queue.push({ type: "A", messageId: "1" }); // loaded 상태라 바로 보냄
  assert.equal(sent.length, 1);
  queue.webLoaded();
  assert.equal(sent.length, 2);
});

test("onLoadEnd 가 안 오는 화면 안 이동에서도 READY 로 대기열이 풀린다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webUnloaded(); // 안드로이드 화면 안 이동(onLoadStart 만)
  queue.push({ type: "A", messageId: "1" });
  queue.webReady();
  assert.equal(sent.length, 1);
  queue.push({ type: "B", messageId: "2" });
  assert.equal(sent.length, 2);
});

test("로드 끝 전에 READY 를 보낸 페이지에서 연 누름은 다음 페이지로 되풀이하지 않는다", () => {
  const { queue, sent } = makeQueue();
  queue.webUnloaded(); // 앱 처음 실행: 페이지 읽기 시작
  queue.push({ type: "A", messageId: "1" });
  queue.webReady(); // 웹이 load 전에 READY
  queue.webLoaded();
  assert.equal(sent.length, 2); // READY 때 1번, 로드 끝에 1번(웹이 messageId 로 거름)
  queue.webUnloaded(); // 60초 안에 다른 페이지로 이동
  queue.webLoaded();
  queue.webReady();
  assert.equal(sent.length, 2);
});

test("안드로이드 화면 안 이동(onLoadEnd 없음) 뒤 READY 로 연 누름은 다음 이동 때 되풀이하지 않는다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  queue.webUnloaded(); // pushState
  queue.webReady();
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 1);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 1);
});

test("새 페이지를 읽기 시작하면 다시 들고 있는다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webUnloaded();
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 0);
  queue.webLoaded();
  assert.equal(sent.length, 1);
});

test("웹 스크립트는 GOSCA_PUSH_OPEN 에 data 전체를 싣고, 쪽지면 옛 이벤트도 붙인다", () => {
  const data = { type: "USER_INBOX", body: "따옴표 ' \" </script>\n줄", messageId: "x" };
  const legacy = "(function(){window.__legacy=1;})();true;";
  const script = buildPushOpenScript(data, legacy);
  assert.ok(script.includes("GOSCA_PUSH_OPEN"));
  assert.ok(script.endsWith("true;"));
  assert.ok(script.includes("window.__legacy=1"));
  let got: unknown = null;
  const fakeWindow = {
    dispatchEvent: (ev: { type: string; detail: unknown }) => {
      if (ev.type === "GOSCA_PUSH_OPEN") got = ev.detail;
    },
  };
  class FakeCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init: { detail: unknown }) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  new Function("window", "CustomEvent", script)(fakeWindow, FakeCustomEvent);
  assert.deepEqual(got, data);
});

test("silent=1 은 보이는 알림을 만들지 않는 갱신이다", () => {
  assert.equal(isSilentPush({ silent: "1" }), true);
  assert.equal(isSilentPush({ silent: "0" }), false);
  assert.equal(isSilentPush(undefined), false);
});

test("백그라운드에서 저장한 누름은 2분 안의 것만 꺼낸다", () => {
  const now = 10_000_000;
  const raw = JSON.stringify([
    { data: { type: "A" }, at: now - PENDING_MAX_AGE_MS - 1 },
    { data: { type: "B" }, at: now - 1000 },
    { type: "옛 형식" },
    { data: { type: "C" }, at: now + 5000 },
  ]);
  assert.deepEqual(
    freshPendingPushOpens(raw, now).map((x) => x.data.type),
    ["B"],
  );
  assert.deepEqual(freshPendingPushOpens("깨진 값", now), []);
  assert.deepEqual(freshPendingPushOpens(null, now), []);
});

test("아이폰 expo-notifications 누름은 원격 푸시 trigger 만 받는다", () => {
  assert.equal(isRemotePushTrigger({ type: "push" }), true);
  assert.equal(isRemotePushTrigger(null), false);
  assert.equal(isRemotePushTrigger({ type: "timeInterval" }), false);
  assert.equal(isRemotePushTrigger({}), false);
});
