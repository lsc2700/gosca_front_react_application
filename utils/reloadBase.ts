/**
 * 새로고침(아이폰 위 띠·GOSCA_HARD_RELOAD)으로 다시 열 주소.
 * 우리 웹(시작 주소와 같은 호스트, gosca.co.kr·gosca-1.co.kr 아래)이면 지금 주소, 아니면 시작 주소.
 * 결제 중 PG·카드사 화면을 GET 으로 다시 열어 결제가 깨지는 일을 막는다(2026-12-19).
 */
export function isOwnWebUrl(href: string, startUrl: string): boolean {
  try {
    const host = new URL(href).hostname.toLowerCase();
    let startHost = "";
    try {
      startHost = new URL(startUrl).hostname.toLowerCase();
    } catch {
      /* 시작 주소를 못 읽으면 도메인으로만 본다 */
    }
    if (startHost && host === startHost) return true;
    return ["gosca.co.kr", "gosca-1.co.kr"].some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

export function pickReloadBase(current: string | null | undefined, startUrl: string): string {
  if (current && isOwnWebUrl(current, startUrl)) return current;
  return startUrl;
}
