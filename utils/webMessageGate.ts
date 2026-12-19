import { isOwnWebUrl } from "./reloadBase";

/**
 * 회원 웹만 보낼 수 있는 웹 → 앱 메시지. 결제 PG 같은 바깥 페이지(같은 웹뷰에 뜸)나
 * 회원 웹 안의 광고·결제 iframe 이 보내면 무시한다(2026-12-19).
 */
const OWN_WEB_ONLY_TYPES = new Set([
  "GOSCA_NFC",
  "GOSCA_WEB_READY",
  "GOSCA_PUSH_OPEN_ACK",
  "GOSCA_LIVE_SYNC",
  "GOSCA_LIVE_CLEAR",
  "GOSCA_LIVE_OWNER",
  "GOSCA_HARD_RELOAD",
  "GOSCA_SYNC_URL",
]);

/**
 * 앱 기능을 부르는 예전 메시지(위치·스토어 열기·영수증 공유·알림 권한·FCM 토큰·광고).
 * 보낸 주소는 최상위 문서 주소라(아이폰·안드로이드 모두) iframe 을 가리지 못한다 → 새 웹은 열쇠를 싣는다.
 * 열쇠가 있으면 맞아야 받고, 없으면 옛 웹(이 실행에서 아직 열쇠를 실은 메시지를 보낸 적 없음)일 때만 받는다.
 */
const OWN_WEB_SENDER_TYPES = new Set([
  "getLocation",
  "GOSCA_OPEN_STORE",
  "GOSCA_SHARE_RECEIPT_IMAGE",
  "GOSCA_REQUEST_NOTIFICATION_PERMISSION",
  "GOSCA_REQUEST_NATIVE_FCM",
  "GOSCA_ADMOB_BANNER",
  "GOSCA_ADMOB_NATIVE",
]);

function makeKey(): string {
  let out = "";
  for (let i = 0; i < 4; i += 1) out += Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${out}`;
}

/**
 * 이 앱 실행 동안 쓰는 메시지 열쇠. 회원 웹 최상위 문서에만 넣는다(`window.__GOSCA_APP_MSG_KEY__`).
 * 안드로이드는 보낸 주소로 iframe 을 가릴 수 없다(최상위 주소가 실림, ReactNativeWebView 는 iframe 에도 있음).
 * 다른 출처 iframe 은 부모 문서의 열쇠를 읽지 못하므로, 회원 웹 전용 메시지는 언제나 열쇠가 맞아야 받는다.
 * 회원 웹은 열쇠가 아직 없고 새 앱 표시(__GOSCA_NATIVE_APP__.msgKey)도 없으면 잠깐 기다렸다 보낸다(웹 appMsgKey.ts).
 */
export const APP_MSG_KEY = makeKey();

/**
 * 열쇠를 넣는 스크립트 조각. 회원 웹 호스트일 때만 넣는다(결제 PG·광고 착지 같은 바깥 최상위 문서에는 넣지 않음).
 */
export function appMsgKeyScript(
  hosts: readonly string[],
  key: string = APP_MSG_KEY,
): string {
  return `try { if (${JSON.stringify(hosts)}.indexOf(String(location.hostname).toLowerCase()) >= 0) { window.__GOSCA_APP_MSG_KEY__ = ${JSON.stringify(key)}; } } catch (e) {}`;
}

/**
 * 지금 문서에서 회원 웹이 맞는 열쇠를 실은 메시지를 보낸 적이 있는지(새 웹). 그 뒤로 앱 기능 메시지도 열쇠를 요구한다.
 * 새 문서를 읽기 시작하면(onLoadStart) 다시 판단한다: 새 문서는 열쇠가 늦게 들어와 처음 몇 초는 열쇠 없이 보낼 수 있고,
 * 웹은 앱 기능 메시지(위치·알림 권한·광고·스토어)를 두 번 실행하지 않으려고 늦은 열쇠로 다시 보내지 않는다.
 */
let webUsesKey = false;

/** 맞는 열쇠를 실은 메시지를 받았다고 적는다 */
export function noteKeyedWebMessage(
  msgKey: unknown,
  appKey: string = APP_MSG_KEY,
): void {
  if (msgKey === appKey) webUsesKey = true;
}

/** 새 문서를 읽기 시작할 때 부른다 */
export function resetWebUsesKey(): void {
  webUsesKey = false;
}

/** 시험용 */
export const resetWebUsesKeyForTest = resetWebUsesKey;

/** 이 메시지를 받을지. 보낸 페이지 주소를 모르면(일부 안드로이드 초기 시점) 주소 검사는 넘어간다. */
export function acceptWebMessage(
  type: unknown,
  senderUrl: string | null | undefined,
  startUrl: string,
  msgKey: unknown,
  appKey: string = APP_MSG_KEY,
): boolean {
  if (typeof type !== "string") return true;
  if (OWN_WEB_SENDER_TYPES.has(type)) {
    if (senderUrl && !isOwnWebUrl(senderUrl, startUrl)) return false;
    if (msgKey !== undefined && msgKey !== null && msgKey !== "") {
      return msgKey === appKey;
    }
    return !webUsesKey;
  }
  if (!OWN_WEB_ONLY_TYPES.has(type)) return true;
  if (senderUrl && !isOwnWebUrl(senderUrl, startUrl)) return false;
  return msgKey === appKey;
}
