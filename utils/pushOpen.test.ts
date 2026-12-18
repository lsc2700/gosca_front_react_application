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
  isSameWebOrigin,
  PushOpenQueue,
  pushOpenKey,
  STALE_MS,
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
  queue.webReady(true);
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
  queue.webReady(true);
  const live = { type: "LIVE_CARD", pstore: "개발공간" };
  assert.equal(queue.push(live), true);
  assert.equal(queue.push({ ...live }), false);
  tick(CONTENT_DEDUPE_MS + 1);
  assert.equal(queue.push({ ...live }), true);
  assert.equal(sent.length, 2);
});

test("웹이 받았다고 답하지 않은 누름은 새 페이지 준비 때 다시 보내고, 답한 것은 안 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.push({ type: "A", messageId: "1" });
  queue.webLoaded();
  assert.equal(sent.length, 1);
  // 리스너를 붙이기 전 페이지라 답이 없었다 → 준비 신호에 다시
  queue.webReady(true);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { type: "A", messageId: "1" });
  queue.ack(pushOpenKey({ type: "A", messageId: "1" }));
  queue.push({ type: "B", messageId: "2" });
  queue.ack(pushOpenKey({ type: "B", messageId: "2" }));
  assert.equal(queue.unackedCount, 0);
  queue.webReady(true);
  assert.equal(sent.length, 3);
});

test("첫 로드 뒤에는 화면 안 이동(onLoadStart)과 상관없이 바로 보낸다 — 안드로이드 SPA 이동에 멈추지 않게", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "ADMIN_INBOX", pstore: "개발공간", noteId: "1", messageId: "m-spa" });
  assert.equal(sent.length, 1);
});

test("사라지는 페이지에 보낸 누름(답 없음)은 새 페이지에 다시 간다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  tick(5_000);
  queue.webReady(true); // 새로고침된 새 페이지
  assert.equal(sent.length, 2);
});

test("5분 넘게 지난 것은 준비 신호가 늦게 와도 다시 안 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  tick(STALE_MS + 1);
  queue.webReady(true);
  assert.equal(sent.length, 1);
  assert.equal(queue.unackedCount, 0);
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
  // 웹이 받았다고 답할 열쇠(pushOpenKey)를 같이 싣는다
  assert.deepEqual(got, { ...data, pushOpenKey: pushOpenKey(data) });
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

test("준비 신호를 아직 거치지 않은 누름은 늦은 준비 신호(60초 넘음)에도 한 번 더, 5분 넘으면 버린다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  tick(RESEND_WINDOW_MS + 10_000); // 약한 망: 새 페이지 준비가 70초 걸림
  queue.webReady(true);
  assert.equal(sent.length, 2);
  // 이미 준비 신호를 거친 것은 60초 안만
  queue.webReady(true);
  assert.equal(sent.length, 2);
  queue.push({ type: "B", messageId: "2" });
  tick(STALE_MS + 1);
  queue.webReady(true);
  assert.equal(sent.length, 3);
});

test("받음 확인을 모르는 옛 웹은 준비 신호 = 그 전 것은 받음 → 다시 보내지 않는다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  queue.webReady(false);
  assert.equal(sent.length, 2); // 준비 전에 보낸 것은 한 번 더(예전과 같음)
  queue.push({ type: "B", messageId: "2" });
  tick(5_000);
  queue.webReady(false); // 새로고침된 옛 웹
  assert.equal(sent.length, 3);
  assert.equal(queue.unackedCount, 0);
});

test("아이폰 실제 이동 중에 온 받음 확인은 믿지 않고 새 페이지에 다시 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webReady(true);
  queue.pageLoadStarted();
  queue.push({ type: "CHAT_MESSAGE", messageId: "c1" });
  queue.ack(pushOpenKey({ type: "CHAT_MESSAGE", messageId: "c1" })); // 사라질 옛 페이지
  queue.webReady(true);
  assert.equal(sent.length, 2);
  queue.ack(pushOpenKey({ type: "CHAT_MESSAGE", messageId: "c1" }));
  assert.equal(queue.unackedCount, 0);
});

test("내용 열쇠는 본문이 길어도 짧다(웹 512자 제한 안)", () => {
  const key = pushOpenKey({ type: "LIVE_CARD", title: "가".repeat(400), body: "나".repeat(2000) });
  assert.ok(key.startsWith("c:"));
  assert.ok(key.length <= 20);
  assert.notEqual(key, pushOpenKey({ type: "LIVE_CARD", title: "가".repeat(400), body: "다".repeat(2000) }));
  assert.ok(pushOpenKey({ messageId: "m".repeat(900) }).length <= 203);
});

test("받음 확인·준비 신호는 우리 웹 주소에서 온 것만 받는다", () => {
  const web = "https://apis.gosca-1.co.kr/login/gosca";
  assert.equal(isSameWebOrigin("https://apis.gosca-1.co.kr/storeMain/gosca/x?openInbox=1", web), true);
  assert.equal(isSameWebOrigin("https://APIS.gosca-1.co.kr/", web), true);
  assert.equal(isSameWebOrigin("https://evil.example.com/", web), false);
  assert.equal(isSameWebOrigin("https://apis.gosca-1.co.kr.evil.com/", web), false);
  assert.equal(isSameWebOrigin(undefined, web), false);
});
