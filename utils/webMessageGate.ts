import { isOwnWebUrl } from "./reloadBase";

/**
 * 회원 웹만 보낼 수 있는 웹 → 앱 메시지. 결제 PG 같은 바깥 페이지(같은 웹뷰에 뜸)가 보내면 무시한다.
 * (가짜 이용 현황 카드, 새로고침 주소 바꾸기, 웹뷰 다시 띄우기, NFC 읽기 요청 등을 막음, 2026-12-19)
 */
const OWN_WEB_ONLY_TYPES = new Set([
  "GOSCA_NFC",
  "GOSCA_WEB_READY",
  "GOSCA_PUSH_OPEN_ACK",
  "GOSCA_LIVE_SYNC",
  "GOSCA_HARD_RELOAD",
  "GOSCA_SYNC_URL",
]);

/**
 * 앱이 넣은 열쇠(`window.__GOSCA_APP_MSG_KEY__`)를 함께 실어야 받는 메시지.
 * 안드로이드는 보낸 주소로 iframe(광고·결제 위젯)을 가릴 수 없다(최상위 주소가 실림, ReactNativeWebView 는 iframe 에도 있음).
 * 열쇠는 최상위 문서에만 넣으므로 다른 출처 iframe 은 읽지 못한다.
 * 옛 웹(열쇠를 안 실음)의 이 메시지는 받지 않는다: 카드 동기화·주소 동기화·강제 새로고침 요청만 빠지고 웹은 스스로 새로고침한다.
 */
const KEYED_TYPES = new Set([
  "GOSCA_LIVE_SYNC",
  "GOSCA_HARD_RELOAD",
  "GOSCA_SYNC_URL",
]);

function makeKey(): string {
  let out = "";
  for (let i = 0; i < 4; i += 1) out += Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${out}`;
}

/** 이 앱 실행 동안 쓰는 메시지 열쇠 */
export const APP_MSG_KEY = makeKey();

/** 최상위 문서에 열쇠를 넣는 스크립트 조각(injectedJavaScriptBeforeContentLoaded 안에서 씀) */
export function appMsgKeyScript(key: string = APP_MSG_KEY): string {
  return `try { window.__GOSCA_APP_MSG_KEY__ = ${JSON.stringify(key)}; } catch (e) {}`;
}

/** 이 메시지를 받을지. 보낸 페이지 주소를 모르면(일부 안드로이드 초기 시점) 주소 검사는 넘어간다. */
export function acceptWebMessage(
  type: unknown,
  senderUrl: string | null | undefined,
  startUrl: string,
  msgKey?: unknown,
  appKey: string = APP_MSG_KEY,
): boolean {
  if (typeof type !== "string" || !OWN_WEB_ONLY_TYPES.has(type)) return true;
  if (senderUrl && !isOwnWebUrl(senderUrl, startUrl)) return false;
  if (KEYED_TYPES.has(type)) return msgKey === appKey;
  return true;
}
