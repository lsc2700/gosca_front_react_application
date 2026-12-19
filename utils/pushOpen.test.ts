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
  WAITING_MAX_AGE_MS,
  type PushData,
} from "./pushOpen.ts";

function makeQueue() {
  let now = 1_000_000;
  const sent: PushData[] = [];
  const queue = new PushOpenQueue(
    (d) => sent.push(d),
    () => now,
  );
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

/** 보낸 것에서 ackKey 를 뺀 원래 data */
function plain(d: PushData): PushData {
  const { ackKey: _ackKey, ...rest } = d;
  return rest;
}

test("웹이 뜨기 전 누름은 들고 있다가 onLoadEnd 뒤에 보내고, 누름마다 받음 확인용 ackKey 를 붙인다", () => {
  const { queue, sent } = makeQueue();
  assert.equal(queue.push({ type: "STORE_REVIEW", messageId: "a" }), true);
  assert.equal(sent.length, 0);
  assert.equal(queue.waitingCount, 1);
  queue.webLoaded();
  assert.deepEqual(plain(sent[0]), { type: "STORE_REVIEW", messageId: "a" });
  assert.ok(sent[0].ackKey);
  assert.equal(queue.waitingCount, 0);
});

test("같은 누름이 여러 입구로 와도 한 번만 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), true);
  queue.webAck(sent[0].ackKey);
  assert.equal(
    queue.push({ type: "SEAT_EXIT", messageId: "m1", title: "다른 입구" }),
    false,
  );
  tick(9 * 60_000);
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), false);
  tick(2 * 60_000);
  assert.equal(queue.push({ type: "SEAT_EXIT", messageId: "m1" }), true);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].ackKey, sent[1].ackKey);
});

test("messageId 없는 누름(라이브 카드)은 잠깐 겹친 것만 거르고 다시 누르면 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  const live = { type: "LIVE_CARD", pstore: "개발공간" };
  assert.equal(queue.push(live), true);
  assert.equal(queue.push({ ...live }), false);
  tick(CONTENT_DEDUPE_MS + 1);
  assert.equal(queue.push({ ...live }), true);
  assert.equal(sent.length, 2);
});

test("웹이 받았다고 알릴 때까지 로드 끝·준비 신호마다 다시 보내고, 알리면 멈춘다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 1);
  queue.webReady(true);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].ackKey, sent[0].ackKey); // 같은 누름은 같은 ackKey(웹이 거름)
  queue.webAck(sent[0].ackKey);
  assert.equal(queue.unackedCount, 0);
  queue.webReady(true);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 2); // 받은 누름은 다음 페이지로 되풀이하지 않는다
});

test("받았다는 알림이 없으면 처음 보낸 지 60초까지만 다시 보낸다(옛 웹·키오스크 화면)", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  for (let i = 0; i < 2; i += 1) {
    tick(25_000);
    queue.webUnloaded();
    queue.webLoaded();
  }
  assert.equal(sent.length, 3); // 0초, 25초, 50초
  tick(25_000);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 3);
  assert.equal(queue.unackedCount, 0);
});

test("새 페이지를 읽는 중 앞 페이지가 늦게 보낸 READY 로 넘어가 사라진 누름도 새 페이지가 받을 때까지 다시 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webUnloaded(); // B 읽기 시작
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 0);
  queue.webReady(true); // 앞 페이지의 늦은 READY → B 에 들어가 사라짐
  assert.equal(sent.length, 1);
  queue.webLoaded(); // B 로드 끝(아직 리스너 없음)
  assert.equal(sent.length, 2);
  queue.webReady(true); // B 의 READY
  assert.equal(sent.length, 3);
  queue.webAck(sent[2].ackKey);
  queue.webUnloaded();
  queue.webLoaded();
  assert.equal(sent.length, 3);
});

test("onLoadEnd 가 안 오는 화면 안 이동(안드로이드)에서도 READY 로 대기열이 풀린다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webUnloaded(); // pushState → onLoadStart 만
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 0);
  queue.webReady(true);
  assert.equal(sent.length, 1);
});

test("받음 확인은 ackKey 가 같은 누름만 지운다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.push({ type: "A", messageId: "1" });
  queue.push({ type: "B", messageId: "2" });
  queue.webAck(sent[0].ackKey);
  queue.webAck(undefined);
  queue.webAck("");
  assert.equal(queue.unackedCount, 1);
  queue.webReady(true);
  assert.deepEqual(plain(sent[2]), { type: "B", messageId: "2" });
});

test("웹 스크립트는 GOSCA_PUSH_OPEN 에 data 전체를 싣고, 쪽지면 옛 이벤트도 붙인다", () => {
  const data = {
    type: "USER_INBOX",
    body: "따옴표 ' \" </script>\n줄",
    messageId: "x",
  };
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

test("받음 확인을 안 보내는 옛 웹은 준비 신호를 받음으로 보고 다음 페이지로 되풀이하지 않는다", () => {
  const { queue, sent } = makeQueue();
  queue.push({ type: "A", messageId: "1" });
  queue.webLoaded();
  assert.equal(sent.length, 1);
  queue.webReady(); // ack 없는 준비 신호: 한 번 더 보내고 끝
  assert.equal(sent.length, 2);
  assert.equal(queue.unackedCount, 0);
  queue.push({ type: "B", messageId: "2" }); // 준비된 옛 웹 페이지에 보낸 것도 받은 것으로 봄
  assert.equal(sent.length, 3);
  queue.webUnloaded();
  queue.webLoaded();
  queue.webReady();
  assert.equal(sent.length, 3);
});

test("옛 웹의 준비 신호가 다음 페이지를 읽는 중에 늦게 와도 그때 보낸 누름은 로드가 끝나면 다시 보낸다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded();
  queue.webReady();
  queue.webUnloaded(); // 다음 페이지 읽기 시작
  queue.webReady(); // 앞 페이지의 늦은 준비 신호(ack 없음)
  queue.push({ type: "A", messageId: "1" }); // 읽는 중인 페이지에 들어가 사라질 수 있음
  assert.equal(sent.length, 1);
  assert.equal(queue.unackedCount, 1);
  queue.webLoaded();
  assert.equal(sent.length, 2);
  queue.webReady(); // 로드 뒤 준비 신호 → 받음으로 봄
  assert.equal(queue.unackedCount, 0);
});

const PAGE_A = "https://apis.gosca.co.kr/storeMain/gosca/x";
const PAGE_B = "https://apis.gosca.co.kr/storeMain/gosca/x/inbox";

test("옛 웹이 로드가 끝나기 전에 준비 신호를 보내도 로드가 끝나면 옛 웹으로 보고 새로고침 때 다시 열지 않는다", () => {
  const { queue, sent } = makeQueue();
  queue.webUnloaded(PAGE_A);
  queue.webReady(false, PAGE_A); // 지금 읽는 페이지가 보낸 준비 신호
  queue.webLoaded(true, PAGE_A);
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 1);
  assert.equal(queue.unackedCount, 0);
  queue.webUnloaded(PAGE_A); // 새로고침
  queue.webLoaded(true, PAGE_A);
  assert.equal(sent.length, 1);
});

test("주소가 바뀐(넘겨진) 옛 웹 페이지는 로드가 끝난 주소와 준비 신호 주소가 같으면 옛 웹으로 본다", () => {
  const { queue, sent } = makeQueue();
  queue.webUnloaded("https://apis.gosca.co.kr/login/gosca");
  queue.webReady(false, PAGE_A);
  queue.push({ type: "A", messageId: "1" });
  assert.equal(queue.unackedCount, 1);
  queue.webLoaded(true, PAGE_A);
  assert.equal(queue.unackedCount, 0);
  assert.equal(sent.length, 2);
});

test("안드로이드 화면 안 이동(onLoadStart 만 옴) 뒤 옛 웹 준비 신호도 받음으로 본다", () => {
  const { queue, sent } = makeQueue();
  queue.webUnloaded(PAGE_A);
  queue.webLoaded(true, PAGE_A);
  queue.webReady(false, PAGE_A);
  queue.webUnloaded(PAGE_B); // pushState
  queue.webReady(false, PAGE_B);
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 1);
  assert.equal(queue.unackedCount, 0);
});

test("결제 PG 같은 바깥 페이지가 떠 있으면 누름을 보내지 않고 회원 웹이 다시 뜨면 보낸다", () => {
  const { queue, sent, tick } = makeQueue();
  queue.webLoaded(true, PAGE_A);
  queue.webReady(true, PAGE_A);
  queue.webUnloaded("https://pay.example.com/auth");
  queue.webLoaded(false, "https://pay.example.com/auth");
  queue.push({ type: "A", messageId: "1" });
  assert.equal(sent.length, 0);
  tick(RESEND_WINDOW_MS * 3); // 카드 인증이 오래 걸려도 버리지 않는다
  queue.webUnloaded(PAGE_A);
  queue.webLoaded(true, PAGE_A);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].messageId, "1");
});

test("결제 PG 를 읽는 중에 앞 회원 웹 페이지의 준비 신호가 늦게 와도 PG 에 누름을 넣지 않는다", () => {
  const { queue, sent } = makeQueue();
  queue.webLoaded(true, PAGE_A);
  queue.webReady(true, PAGE_A);
  queue.webUnloaded("https://pay.example.com/auth", false);
  queue.push({ type: "A", messageId: "1" });
  queue.webReady(true, PAGE_A); // 늦은 준비 신호
  assert.equal(sent.length, 0);
  queue.webLoaded(false, "https://pay.example.com/auth");
  assert.equal(sent.length, 0);
  queue.webUnloaded(PAGE_A, true);
  queue.webLoaded(true, PAGE_A);
  assert.equal(sent.length, 1);
});

test("회원 웹이 아닌 화면에 오래 머문 동안 들고 있던 누름은 5분이 지나면 버린다(화면이 갑자기 옮겨지지 않게)", () => {
  const { queue, sent, tick } = makeQueue();
  queue.push({ type: "A", messageId: "old" });
  tick(WAITING_MAX_AGE_MS + 1000);
  queue.push({ type: "B", messageId: "new" });
  tick(1000);
  queue.webLoaded();
  assert.deepEqual(
    sent.map((d) => d.messageId),
    ["new"],
  );
  assert.equal(queue.waitingCount, 0);
});
