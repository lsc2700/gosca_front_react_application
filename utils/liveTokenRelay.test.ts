import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLiveTokenScript,
  LiveTokenRelay,
  type LiveTokenDetail,
} from "./liveTokenRelay.ts";

function make() {
  const sent: LiveTokenDetail[] = [];
  return { relay: new LiveTokenRelay((d) => sent.push(d)), sent };
}

test("DEVICE(FCM) 토큰은 웹 준비 뒤에만, 페이지 로드마다 한 번 보낸다", () => {
  const { relay, sent } = make();
  relay.setToken("DEVICE", "fcm-1");
  relay.webLoaded();
  assert.deepEqual(sent, []);
  relay.webReady();
  assert.deepEqual(sent, [{ kind: "DEVICE", token: "fcm-1" }]);
  // 같은 페이지에서는 READY 가 또 와도·같은 토큰을 또 받아도 다시 안 보낸다.
  relay.webReady();
  relay.setToken("DEVICE", "fcm-1");
  assert.equal(sent.length, 1);
  // 새 페이지를 읽으면 그 페이지가 준비될 때 한 번 더 보낸다.
  relay.webUnloaded();
  relay.webLoaded();
  assert.equal(sent.length, 1);
  relay.webReady();
  assert.deepEqual(sent, [
    { kind: "DEVICE", token: "fcm-1" },
    { kind: "DEVICE", token: "fcm-1" },
  ]);
});

test("FCM 토큰이 바뀌면 새 토큰을 한 번 보낸다", () => {
  const { relay, sent } = make();
  relay.webReady();
  relay.setToken("DEVICE", "fcm-1");
  relay.setToken("DEVICE", "fcm-2");
  relay.setToken("DEVICE", "fcm-2");
  assert.deepEqual(sent, [
    { kind: "DEVICE", token: "fcm-1" },
    { kind: "DEVICE", token: "fcm-2" },
  ]);
});

test("웹 준비 전 토큰 갱신은 들고 있다가 준비되면 보낸다", () => {
  const { relay, sent } = make();
  relay.webLoaded();
  relay.setToken("DEVICE", "fcm-1");
  assert.equal(sent.length, 0);
  relay.webReady();
  assert.deepEqual(sent, [{ kind: "DEVICE", token: "fcm-1" }]);
});

test("아이폰 START 는 웹 로드 뒤·준비 때 보내고, ACTIVITY 는 주인을 판정한 뒤 그 주인과 함께 보낸다", () => {
  const { relay, sent } = make();
  relay.setToken("START", "s1");
  assert.equal(sent.length, 0);
  relay.webLoaded();
  assert.deepEqual(sent, [{ kind: "START", token: "s1" }]);
  relay.setToken("ACTIVITY", "a1");
  relay.webReady();
  // 주인 판정 전에는 ACTIVITY 를 넣지 않는다
  assert.deepEqual(sent.slice(1), [
    { kind: "START", token: "s1" },
    { kind: "START", token: "s1" },
  ]);
  sent.length = 0;
  relay.holdActivity();
  relay.releaseActivity(false, "G:7");
  relay.webReady();
  assert.deepEqual(sent, [
    { kind: "START", token: "s1" },
    { kind: "ACTIVITY", token: "a1", owner: "G:7" },
    { kind: "START", token: "s1" },
    { kind: "ACTIVITY", token: "a1", owner: "G:7" },
  ]);
});

test("웹 이벤트 이름과 detail 형식", () => {
  const script = buildLiveTokenScript({ kind: "DEVICE", token: "t'\"x" });
  let got: unknown = null;
  new Function("window", "CustomEvent", script)(
    {
      dispatchEvent: (ev: { type: string; detail: unknown }) => {
        if (ev.type === "goscaLiveActivityToken") got = ev.detail;
      },
    },
    class {
      type: string;
      detail: unknown;
      constructor(t: string, i: { detail: unknown }) {
        this.type = t;
        this.detail = i.detail;
      }
    },
  );
  assert.deepEqual(got, { kind: "DEVICE", token: "t'\"x" });
});

test("결제 PG 같은 바깥 페이지에는 라이브 토큰을 넣지 않는다", () => {
  const { relay, sent } = make();
  relay.setToken("START", "start-1");
  relay.webLoaded(false);
  assert.deepEqual(sent, []);
  relay.webUnloaded();
  relay.webLoaded(true);
  assert.deepEqual(sent, [{ kind: "START", token: "start-1" }]);
});

test("결제 PG 를 읽는 중 늦게 온 준비 신호로 토큰을 넣지 않는다", () => {
  const { relay, sent } = make();
  relay.setToken("DEVICE", "fcm-1");
  relay.setToken("START", "start-1");
  relay.webUnloaded(false);
  relay.webReady();
  assert.deepEqual(sent, []);
});

test("로그아웃 뒤에는 앞 사용자의 ACTIVITY 토큰을 다시 보내지 않는다", () => {
  const { relay, sent } = make();
  relay.releaseActivity(false, "G:1");
  relay.setToken("ACTIVITY", "act-a");
  relay.setToken("START", "start-1");
  relay.webLoaded();
  sent.length = 0;
  relay.dropActivityToken();
  relay.webUnloaded();
  relay.webLoaded();
  assert.deepEqual(sent, [{ kind: "START", token: "start-1" }]);
});

test("주인 판정 중에는 ACTIVITY 를 보내지 않고, 주인이 바뀌면 버리고 같으면 보낸다", () => {
  const { relay, sent } = make();
  relay.webLoaded();
  relay.setToken("ACTIVITY", "act-A");
  sent.length = 0;
  relay.holdActivity();
  relay.webReady();
  relay.setToken("START", "start-1");
  assert.deepEqual(
    sent.filter((d) => d.kind === "ACTIVITY"),
    [],
  );
  relay.releaseActivity(true, "G:2"); // 다른 사람
  relay.webReady();
  assert.deepEqual(
    sent.filter((d) => d.kind === "ACTIVITY"),
    [],
  );

  relay.setToken("ACTIVITY", "act-B");
  sent.length = 0;
  relay.holdActivity();
  relay.webReady();
  assert.deepEqual(
    sent.filter((d) => d.kind === "ACTIVITY"),
    [],
  );
  relay.releaseActivity(false, "G:2"); // 같은 사람
  assert.deepEqual(
    sent.filter((d) => d.kind === "ACTIVITY"),
    [{ kind: "ACTIVITY", token: "act-B", owner: "G:2" }],
  );
});

test("로그아웃(dropActivityToken) 뒤 새 ACTIVITY 가 와도 다시 주인을 판정할 때까지 보내지 않는다", () => {
  const { relay, sent } = make();
  relay.webLoaded();
  relay.releaseActivity(false, "G:1");
  relay.dropActivityToken();
  relay.setToken("ACTIVITY", "push-to-start-A");
  assert.deepEqual(
    sent.filter((d) => d.kind === "ACTIVITY"),
    [],
  );
});
