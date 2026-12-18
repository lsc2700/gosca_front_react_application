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

test("DEVICE(FCM) 토큰은 웹 준비 뒤에만, 앱 실행당 한 번 보낸다", () => {
  const { relay, sent } = make();
  relay.setToken("DEVICE", "fcm-1");
  relay.webLoaded();
  assert.deepEqual(sent, []);
  relay.webReady();
  assert.deepEqual(sent, [{ kind: "DEVICE", token: "fcm-1" }]);
  relay.webReady();
  relay.setToken("DEVICE", "fcm-1");
  // 페이지를 다시 읽어도 같은 토큰은 다시 안 보낸다.
  relay.webUnloaded();
  relay.webLoaded();
  relay.webReady();
  assert.equal(sent.length, 1);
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

test("아이폰 START/ACTIVITY 토큰은 지금처럼 웹 로드 뒤·준비 때 보낸다", () => {
  const { relay, sent } = make();
  relay.setToken("START", "s1");
  assert.equal(sent.length, 0);
  relay.webLoaded();
  assert.deepEqual(sent, [{ kind: "START", token: "s1" }]);
  relay.setToken("ACTIVITY", "a1");
  relay.webReady();
  assert.deepEqual(sent.slice(1), [
    { kind: "START", token: "s1" },
    { kind: "ACTIVITY", token: "a1" },
    { kind: "START", token: "s1" },
    { kind: "ACTIVITY", token: "a1" },
  ]);
});

test("웹 이벤트 이름과 detail 형식", () => {
  const script = buildLiveTokenScript({ kind: "DEVICE", token: "t'\"x" });
  let got: unknown = null;
  new Function("window", "CustomEvent", script)(
    { dispatchEvent: (ev: { type: string; detail: unknown }) => { if (ev.type === "goscaLiveActivityToken") got = ev.detail; } },
    class { type: string; detail: unknown; constructor(t: string, i: { detail: unknown }) { this.type = t; this.detail = i.detail; } },
  );
  assert.deepEqual(got, { kind: "DEVICE", token: "t'\"x" });
});
