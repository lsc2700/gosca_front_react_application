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
  "GOSCA_LIVE_CLEAR",
  "GOSCA_HARD_RELOAD",
  "GOSCA_SYNC_URL",
]);

/**
 * 앱이 넣은 열쇠(`window.__GOSCA_APP_MSG_KEY__`, 최상위 문서에만 넣음 → 다른 출처 iframe 은 읽지 못함).
 * 안드로이드는 보낸 주소로 iframe(광고·결제 위젯)을 가릴 수 없다(최상위 주소가 실림, ReactNativeWebView 는 iframe 에도 있음).
 * 그래서 페이지가 맞는 열쇠를 한 번 보낸 뒤부터는 열쇠 없는 회원 웹 전용 메시지를 받지 않는다.
 * 그 전(열쇠가 늦게 들어간 경우·옛 웹)은 예전처럼 받는다: 열쇠가 늦어도 NFC·카드 동기화가 끊기지 않게.
 * 틀린 열쇠는 언제나 거절한다.
 */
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

/** 페이지마다 열쇠를 확인한다. 새 페이지를 읽기 시작하면(onLoadStart) reset. */
export class WebMessageGate {
  private proven = false;
  private readonly startUrl: string;
  private readonly appKey: string;

  constructor(startUrl: string, appKey: string = APP_MSG_KEY) {
    this.startUrl = startUrl;
    this.appKey = appKey;
  }

  reset(): void {
    this.proven = false;
  }

  /** 이 메시지를 받을지. 보낸 페이지 주소를 모르면(일부 안드로이드 초기 시점) 주소 검사는 넘어간다. */
  accept(
    type: unknown,
    senderUrl: string | null | undefined,
    msgKey?: unknown,
  ): boolean {
    if (typeof type !== "string" || !OWN_WEB_ONLY_TYPES.has(type)) return true;
    if (senderUrl && !isOwnWebUrl(senderUrl, this.startUrl)) return false;
    if (msgKey === undefined || msgKey === null || msgKey === "")
      return !this.proven;
    if (msgKey !== this.appKey) return false;
    this.proven = true;
    return true;
  }
}
