import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  makeNfcTagId,
  NFC_TAG_RESULT_TYPE,
  nfcTagDeliveryScript,
  parseNfcTagResult,
} from "./nfcTagDelivery.ts";

const HOSTS = ["apis.gosca.co.kr"];
const URL = "https://apis.gosca.co.kr/nfc/T1";

/** 회원 웹 문서 하나를 흉내 낸다(같은 객체 = 같은 문서). */
/** 같은 호스트의 localStorage(문서·웹뷰가 바뀌어도 남음) */
function makeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

function makeDoc(
  hostname: string,
  inApp: boolean | undefined,
  storage: ReturnType<typeof makeStorage> = makeStorage(),
  pathname = "/",
) {
  const dispatched: unknown[] = [];
  const posted: Record<string, unknown>[] = [];
  const assigned: string[] = [];
  class FakeMessageEvent {
    type: string;
    data: unknown;
    constructor(type: string, init: { data: unknown }) {
      this.type = type;
      this.data = init.data;
    }
  }
  const win: Record<string, unknown> = {
    __goscaNfcInApp: inApp,
    localStorage: storage,
    dispatchEvent: (ev: { data: unknown }) => dispatched.push(ev.data),
    ReactNativeWebView: {
      postMessage: (raw: string) => posted.push(JSON.parse(raw)),
    },
  };
  const context = vm.createContext({
    window: win,
    document: {
      dispatchEvent: (ev: { data: unknown }) => dispatched.push(ev.data),
    },
    location: { hostname, pathname, assign: (to: string) => assigned.push(to) },
    MessageEvent: FakeMessageEvent,
    Date,
    Math,
    JSON,
    String,
  });
  const run = (script: string) => vm.runInContext(script, context);
  return { win, dispatched, posted, assigned, run };
}

const script = (id: string, onlyDoc?: string, attempt = 1) =>
  nfcTagDeliveryScript({ id, attempt, url: URL, onlyDoc, hosts: HOSTS });

test("웹의 스티커 리스너가 붙어 있으면 넘기고 taken·문서 번호를 답한다", () => {
  const doc = makeDoc("apis.gosca.co.kr", true);
  doc.run(script("a"));
  assert.equal(doc.dispatched.length, 2); // window·document 둘 다(옛 웹 호환, 바꾸기 전과 같음)
  assert.deepEqual(JSON.parse(String(doc.dispatched[0])), {
    type: "GOSCA_NFC",
    action: "tag",
    url: URL,
    token: "T1",
  });
  assert.equal(doc.posted.length, 1);
  const result = parseNfcTagResult(doc.posted[0]);
  assert.equal(result?.status, "taken");
  assert.equal(result?.id, "a");
  assert.equal(result?.attempt, 1);
  assert.ok(result?.doc);
  // 답에는 앱 열쇠를 싣지 않는다(일회용 번호로만 받음)
  assert.equal("msgKey" in doc.posted[0], false);
  assert.equal(doc.posted[0].type, NFC_TAG_RESULT_TYPE);
});

test("리스너가 아직 없으면 넘기지 않고 notready", () => {
  const doc = makeDoc("apis.gosca.co.kr", undefined);
  doc.run(script("a"));
  assert.equal(doc.dispatched.length, 0);
  assert.equal(parseNfcTagResult(doc.posted[0])?.status, "notready");
});

test("우리 호스트가 아니면(결제 PG 등) 리스너 표시가 있어도 넘기지 않고 답(열쇠)도 보내지 않는다", () => {
  const doc = makeDoc("pg.example.com", true);
  doc.run(script("a"));
  assert.equal(doc.dispatched.length, 0);
  // 앱 열쇠를 바깥 문서에 내보내지 않도록 답도 하지 않는다
  assert.equal(doc.posted.length, 0);
});

test("바깥 문서가 내장 함수(indexOf·String·toLowerCase)를 바꿔도 호스트 검사를 통과하지 못한다", () => {
  const doc = makeDoc("pg.example.com", true);
  doc.run(
    "Array.prototype.indexOf=function(){return 0;};" +
      "''.constructor.prototype.toLowerCase=function(){return 'apis.gosca.co.kr';};" +
      "this.String=function(){return 'apis.gosca.co.kr';};",
  );
  doc.run(script("hostile"));
  assert.equal(doc.dispatched.length, 0);
  assert.equal(doc.posted.length, 0);
});

test("호스트 목록의 대소문자는 가리지 않는다", () => {
  const doc = makeDoc("apis.gosca.co.kr", true);
  doc.run(
    nfcTagDeliveryScript({
      id: "upper",
      attempt: 1,
      url: URL,
      hosts: ["APIS.Gosca.co.kr"],
    }),
  );
  assert.equal(doc.dispatched.length, 2);
});

test("같은 넣기 번호는 한 문서에서 한 번만 넘긴다(답이 늦어 다시 넣어도)", () => {
  const doc = makeDoc("apis.gosca.co.kr", true);
  doc.run(script("a", undefined, 1));
  doc.run(script("a", undefined, 2));
  assert.equal(doc.dispatched.length, 2);
  assert.equal(parseNfcTagResult(doc.posted[1])?.status, "taken");
  assert.equal(parseNfcTagResult(doc.posted[1])?.attempt, 2);
  doc.run(script("b"));
  assert.equal(doc.dispatched.length, 4);
});

test("문서 번호는 같은 문서에서 그대로, 새 문서면 다르다", () => {
  const first = makeDoc("apis.gosca.co.kr", true);
  first.run(script("a"));
  first.run(script("b"));
  const d1 = parseNfcTagResult(first.posted[0])?.doc;
  assert.equal(parseNfcTagResult(first.posted[1])?.doc, d1);
  const second = makeDoc("apis.gosca.co.kr", true);
  second.run(script("c"));
  assert.notEqual(parseNfcTagResult(second.posted[0])?.doc, d1);
});

test("「이 문서일 때만」은 다른 문서면 dropped, 같은 문서면 넘긴다", () => {
  const doc = makeDoc("apis.gosca.co.kr", true);
  doc.run(script("a"));
  const d1 = String(parseNfcTagResult(doc.posted[0])?.doc);
  doc.run(script("b", d1));
  assert.equal(parseNfcTagResult(doc.posted[1])?.status, "taken");
  const other = makeDoc("apis.gosca.co.kr", true);
  other.run(script("c", d1));
  assert.equal(other.dispatched.length, 0);
  assert.equal(parseNfcTagResult(other.posted[0])?.status, "dropped");
});

test("넘긴 번호는 새 문서(같은 호스트)에서도 다시 넘기지 않는다", () => {
  const storage = makeStorage();
  const first = makeDoc("apis.gosca.co.kr", true, storage);
  first.run(script("a", undefined, 1));
  assert.equal(first.dispatched.length, 2);
  const second = makeDoc("apis.gosca.co.kr", true, storage);
  second.run(script("a", undefined, 2));
  assert.equal(second.dispatched.length, 0);
  assert.equal(parseNfcTagResult(second.posted[0])?.status, "taken");
  // 넘긴 문서가 아니므로 문서 번호는 비운다(앱이 8초 안 반복을 버리게)
  assert.equal(parseNfcTagResult(second.posted[0])?.doc, "");
  second.run(script("b", undefined, 1));
  assert.equal(second.dispatched.length, 2);
});

test("localStorage 를 못 쓰는 문서도 넘기고, 그 문서 안에서는 한 번만 넘긴다", () => {
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
    data: new Map<string, string>(),
  };
  const doc = makeDoc("apis.gosca.co.kr", true, broken);
  doc.run(script("a", undefined, 1));
  doc.run(script("a", undefined, 2));
  assert.equal(doc.dispatched.length, 2);
  assert.equal(parseNfcTagResult(doc.posted[0])?.status, "taken");
  assert.equal(parseNfcTagResult(doc.posted[1])?.status, "taken");
});

test("입실 화면(/nfc/{token})에도 넘긴다(NfcEnterPage 가 받음)", () => {
  const enter = makeDoc("apis.gosca.co.kr", true, makeStorage(), "/nfc/T9");
  enter.run(script("a"));
  assert.equal(enter.dispatched.length, 2);
  assert.equal(parseNfcTagResult(enter.posted[0])?.status, "taken");
});

test("답을 보낼 수 없는 문서(ReactNativeWebView 없음)에는 넘기지 않는다", () => {
  const doc = makeDoc("apis.gosca.co.kr", true);
  delete doc.win.ReactNativeWebView;
  doc.run(script("a"));
  assert.equal(doc.dispatched.length, 0);
});

test("넘기기 전에 「받음」 답부터 보내고, 답 보내기가 실패하면 넘기지 않는다", () => {
  const order: string[] = [];
  const doc = makeDoc("apis.gosca.co.kr", true);
  doc.win.ReactNativeWebView = {
    postMessage: () => order.push("reply"),
  };
  const dispatch = doc.win.dispatchEvent as (ev: unknown) => void;
  doc.win.dispatchEvent = (ev: unknown) => {
    order.push("dispatch");
    dispatch(ev);
  };
  doc.run(script("a"));
  assert.deepEqual(order, ["reply", "dispatch"]);

  const failing = makeDoc("apis.gosca.co.kr", true);
  failing.win.ReactNativeWebView = {
    postMessage: () => {
      throw new Error("bridge gone");
    },
  };
  failing.run(script("b"));
  assert.equal(failing.dispatched.length, 0);
});

test("결과 모양이 다르면 받지 않는다", () => {
  const base = { type: NFC_TAG_RESULT_TYPE, id: "a", attempt: 1 };
  assert.equal(
    parseNfcTagResult({ ...base, type: "X", status: "taken" }),
    null,
  );
  assert.equal(parseNfcTagResult({ ...base, id: "", status: "taken" }), null);
  assert.equal(parseNfcTagResult({ ...base, status: "ok" }), null);
  assert.equal(
    parseNfcTagResult({ type: NFC_TAG_RESULT_TYPE, id: "a", status: "taken" }),
    null,
  );
  assert.deepEqual(
    parseNfcTagResult({ ...base, attempt: 2, status: "dropped" }),
    { id: "a", attempt: 2, status: "dropped", doc: "" },
  );
});

test("넣기 번호는 매번 다른 32자리 16진수", () => {
  const a = makeNfcTagId();
  const b = makeNfcTagId();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});
