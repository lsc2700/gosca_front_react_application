import { tokenFromNfcTagUrl } from "./nfcTagToken";

/**
 * 읽은 스티커('tag')를 회원 웹에 넘기는 스크립트와 그 결과.
 *
 * 앱은 웹이 받을 준비가 됐는지 로드 이벤트로 짐작하지 않는다(안드로이드 화면 안 이동·오류 순서·아이폰 취소된 이동마다
 * 예외가 생김). 대신 넣는 스크립트가 그 순간 떠 있는 문서 안에서 직접 본다:
 * - 우리 회원 웹 호스트이고 웹의 스티커 리스너가 붙어 있으면(`window.__goscaNfcInApp === true`, 회원 웹 index 의
 *   NfcInAppSheet 가 붙임) 넘기고 "taken". 「받음」은 리스너에 넘겼다는 뜻이다 — 시트가 다른 스티커를 처리하느라 바빠
 *   무시한 것까지는 밖에서 알 수 없다(웹 모듈 안 상태, 웹 기존 동작).
 * - 아직이면 넘기지 않고 "notready" → 앱이 들고 있다가 다시 시도. 입실 화면(/nfc/{token})은 시트 대신 NfcEnterPage 가
 *   같은 이벤트를 받아 처리한다(같은 스티커면 다시 입실, 다른 스티커면 그 화면으로 이동).
 * - 우리 호스트가 아니면 넘기지도 답하지도 않는다 → 앱은 답이 없으면 다시 시도
 * 답에는 앱 열쇠를 싣지 않고, 앱은 스티커마다 새로 만든 일회용 번호(id)와 넣기 차수(attempt)로만 답을 받는다.
 * - 앱이 「이 문서일 때만」(onlyDoc)이라고 했는데 다른 문서면 "dropped"
 * 문서 번호는 스크립트가 그 문서의 window 에 붙인다(화면 안 이동은 같은 번호, 새 문서·다시 띄움은 새 번호).
 * 같은 넣기 번호(id)는 한 번만 넘긴다(답이 늦어 다시 넣어도 두 번 처리되지 않게). 넘긴 번호는 그 문서와 같은 호스트의
 * localStorage 에 2분 적어 두므로 문서가 바뀌거나 웹뷰를 새로 띄워도 다시 넘기지 않는다(저장소에 못 적으면 그 문서 안에서만).
 *
 * 넘길 때는 넘기기 전에 「받음」 답부터 보내고, 답을 보낼 수 없는 문서(ReactNativeWebView 없음)에는 넘기지 않는다.
 * 그래서 앱은 「답이 없으면 넘어가지 않았다」고 본다: 바깥 문서·빈 문서·실행되지 못한 넣기·리스너 전 문서 모두 넘기지 않았고,
 * 넘긴 문서는 반드시 먼저 답했다. 앱이 같은 번호로 다시 넣거나 붙여 둔 링크를 여는 판단은 이 약속에 기댄다.
 */
export const NFC_TAG_RESULT_TYPE = "GOSCA_NFC_TAG_RESULT";
/** 넘긴 넣기 번호를 적어 두는 localStorage 열쇠와 남겨 두는 시간 */
export const NFC_TAG_DONE_STORAGE_KEY = "__goscaNfcDone";
export const NFC_TAG_DONE_KEEP_MS = 120_000;

export type NfcTagStatus = "taken" | "dropped" | "notready";
/** attempt: 그 답을 낸 넣기 차수(같은 번호로 다시 넣을 때마다 올림) */
export type NfcTagResult = {
  id: string;
  attempt: number;
  status: NfcTagStatus;
  doc: string;
};

export function nfcTagDeliveryScript(opts: {
  id: string;
  attempt: number;
  url: string | undefined;
  /** 이 문서 번호일 때만 넘긴다(다른 문서면 dropped). 없으면 조건 없음. */
  onlyDoc?: string;
  hosts: readonly string[];
}): string {
  const j = (value: unknown) => JSON.stringify(value);
  const token = tokenFromNfcTagUrl(opts.url);
  const payload = j({ type: "GOSCA_NFC", action: "tag", url: opts.url, token });
  const onlyDoc = opts.onlyDoc ?? "";
  // 답에는 앱 열쇠를 싣지 않는다(문서가 전역 함수를 바꿔 가로챌 수 있음). 앱은 일회용 넣기 번호로만 답을 받는다.
  // 우리 회원 웹 호스트가 아닌 문서에는 넘기지도 답하지도 않는다. 호스트 검사는 그 문서가 바꿀 수 있는 내장 함수
  // (Array.prototype.indexOf·String·toLowerCase 등)를 쓰지 않고 === 반복문으로 한다(바깥 문서가 미리 바꿔 통과하지 못하게).
  // location.hostname 은 문서가 바꿀 수 없고 이미 소문자다.
  const hosts = opts.hosts.map((h) => h.toLowerCase());
  return (
    `(function(){try{var w=window;` +
    `var H=${j(hosts)},h=location.hostname,ok=false;for(var i=0;i<H.length;i++){if(H[i]===h){ok=true;}}if(!ok){return;}` +
    `var B=w.ReactNativeWebView;if(!B||!B.postMessage){return;}` +
    `var r={type:${j(NFC_TAG_RESULT_TYPE)},id:${j(opts.id)},attempt:${j(opts.attempt)},status:'notready',doc:''};` +
    `if(!w.__goscaNfcDocId){w.__goscaNfcDocId=Date.now().toString(36)+Math.random().toString(36).slice(2,10);}` +
    `r.doc=String(w.__goscaNfcDocId);` +
    // 넘긴 번호는 이 문서(window)와 같은 호스트의 localStorage 에 적는다 → 문서가 바뀌거나 웹뷰를 새로 띄워도 다시 넘기지 않음(되도록).
    `var mem=w.__goscaNfcDone||(w.__goscaNfcDone={});var K=${j(NFC_TAG_DONE_STORAGE_KEY)};var st=null;var kept={};` +
    `try{st=w.localStorage;kept=JSON.parse(st.getItem(K)||'{}')||{};}catch(e){kept={};}` +
    // 다른 문서가 넘긴 번호면(저장소 기록만 있음) 문서 번호를 비워 답한다 → 앱이 8초 안 반복을 「그 문서에만」이 아니라 버리게.
    `if(mem[r.id]){r.status='taken';}else if(kept[r.id]){r.status='taken';r.doc='';}` +
    `else if(${j(onlyDoc)}&&${j(onlyDoc)}!==r.doc){r.status='dropped';}` +
    `else if(w.__goscaNfcInApp===true){` +
    // 넘기기 전에 「받음」 답부터 보낸다. 보내지 못하면 넘기지 않는다 → 답이 없으면 넘어가지 않은 것이 확정된다.
    `r.status='taken';B.postMessage(JSON.stringify(r));mem[r.id]=1;var now=Date.now();kept[r.id]=now;` +
    `for(var k in kept){if(!(now-kept[k]<${NFC_TAG_DONE_KEEP_MS})){delete kept[k];}}` +
    `try{if(st){st.setItem(K,JSON.stringify(kept));}}catch(e){}` +
    `var ev=new MessageEvent('message',{data:${j(payload)}});w.dispatchEvent(ev);document.dispatchEvent(ev);return;}` +
    `B.postMessage(JSON.stringify(r));` +
    `}catch(e){}})();true;`
  );
}

/**
 * 들고 있는 스티커마다 새로 만드는 일회용 번호(답을 이 번호로만 받는다).
 * 암호용 난수(crypto.getRandomValues)가 있으면 쓰고, 없으면(이 앱의 Hermes 는 기본으로 없음) Math.random 이다.
 * 위조된 답이 할 수 있는 일은 그 스티커 하나를 「받음」·「버림」으로 끝내는 정도라 앱 열쇠만큼 강할 필요는 없다.
 */
export function makeNfcTagId(): string {
  const bytes = new Uint8Array(16);
  const cryptoApi = (
    globalThis as {
      crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array };
    }
  ).crypto;
  if (typeof cryptoApi?.getRandomValues === "function") {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1)
      bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

const STATUSES: readonly NfcTagStatus[] = ["taken", "dropped", "notready"];

/** 웹에서 온 넘기기 결과. 모양이 다르면 null. */
export function parseNfcTagResult(
  message: Record<string, unknown>,
): NfcTagResult | null {
  if (message.type !== NFC_TAG_RESULT_TYPE) return null;
  const { id, attempt, status, doc } = message;
  if (typeof id !== "string" || !id) return null;
  if (typeof attempt !== "number" || !Number.isFinite(attempt)) return null;
  if (!STATUSES.includes(status as NfcTagStatus)) return null;
  return {
    id,
    attempt,
    status: status as NfcTagStatus,
    doc: typeof doc === "string" ? doc : "",
  };
}
