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

/** 이 메시지를 받을지. 보낸 페이지 주소를 모르면(일부 안드로이드 초기 시점) 예전처럼 받는다. */
export function acceptWebMessage(
  type: unknown,
  senderUrl: string | null | undefined,
  startUrl: string,
): boolean {
  if (typeof type !== "string" || !OWN_WEB_ONLY_TYPES.has(type)) return true;
  if (!senderUrl) return true;
  return isOwnWebUrl(senderUrl, startUrl);
}
