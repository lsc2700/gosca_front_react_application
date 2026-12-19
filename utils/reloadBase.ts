/**
 * 새로고침(아이폰 위 띠·GOSCA_HARD_RELOAD)으로 다시 열 주소.
 * 우리 회원 웹(시작 주소와 같은 호스트, apis.gosca.co.kr·apis.gosca-1.co.kr)이면 지금 주소, 아니면 시작 주소.
 * www·acapay 같은 다른 고스카 서브도메인은 회원 웹이 아니라(NFC 시트·회원 화면 없음) 바깥 화면으로 본다.
 * 결제 중 PG·카드사 화면을 GET 으로 다시 열어 결제가 깨지는 일을 막는다(2026-12-19).
 */
const MEMBER_WEB_HOSTS = ["apis.gosca.co.kr", "apis.gosca-1.co.kr"];

/** 회원 웹 호스트 목록(시작 주소 호스트 + 고스카 회원 웹). isOwnWebUrl 과 같은 기준. */
export function memberWebHosts(startUrl: string): string[] {
  const hosts = [...MEMBER_WEB_HOSTS];
  try {
    const startHost = new URL(startUrl).hostname.toLowerCase();
    if (startHost && !hosts.includes(startHost)) hosts.push(startHost);
  } catch {
    /* 시작 주소를 못 읽으면 도메인만 */
  }
  return hosts;
}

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
    return MEMBER_WEB_HOSTS.includes(host);
  } catch {
    return false;
  }
}

/**
 * 다시 열 수 있는 화면 주소인지. 우리 도메인이어도 서버 API(/api/…, PG 결제 결과 POST 등)는
 * 데이터 없이 GET 으로 다시 열면 실패 화면이 되므로 시작 주소로 연다.
 */
function isReloadablePage(href: string): boolean {
  try {
    const path = new URL(href).pathname;
    // 스티커 입실 화면(/nfc/{token})은 다시 열면 입실 요청이 또 나가 입실·퇴실이 뒤집힐 수 있다(등록 화면은 괜찮음).
    if (/^\/nfc\//i.test(path) && !/^\/nfc\/register(\/|$)/i.test(path))
      return false;
    return !/^\/api(\/|$)/i.test(path);
  } catch {
    return false;
  }
}

/**
 * 앱이 직접 열 우리 웹의 출처(scheme://host). 지금 화면이 우리 웹이면 그 출처, 아니면(결제 PG 화면 등)
 * 시작 주소의 출처. gosca-1 빌드·USB 디버그 빌드도 그 빌드의 웹으로 연다(2026-12-19).
 */
export function ownWebOrigin(
  current: string | null | undefined,
  startUrl: string,
): string {
  const base = current && isOwnWebUrl(current, startUrl) ? current : startUrl;
  const matched = base.match(/^(https?:\/\/[^/?#]+)/i);
  return matched ? matched[1] : "https://apis.gosca.co.kr";
}

/**
 * 앱이 화면 안에서 옮겨도 되는 회원 웹 화면인지(우리 회원 웹이고, 서버 API·결제 결과·입실 화면이 아님).
 * 아니면 링크(스티커·라이브 카드)는 우리 웹을 새로 띄워 연다.
 */
export function isMemberWebPage(
  current: string | null | undefined,
  startUrl: string,
): boolean {
  return (
    !!current && isOwnWebUrl(current, startUrl) && isReloadablePage(current)
  );
}

export function pickReloadBase(
  current: string | null | undefined,
  startUrl: string,
): string {
  if (current && isOwnWebUrl(current, startUrl) && isReloadablePage(current))
    return current;
  return startUrl;
}

/**
 * 새로고침할 때만 주소를 바꿔 캐시된 화면 대신 최신 묶음을 받게 한다.
 * RN 의 URL 폴리필은 searchParams 를 건드리면 쿼리를 두 번 붙이므로 문자열로 다룬다(2026-12-19).
 * 기존 _gosca_reload 는 지우고, 해시(#) 앞에 하나만 붙인다.
 */
export function withReloadToken(
  href: string,
  now: number = Date.now(),
): string {
  const hashAt = href.indexOf("#");
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const qAt = base.indexOf("?");
  const path = qAt >= 0 ? base.slice(0, qAt) : base;
  const kept = (qAt >= 0 ? base.slice(qAt + 1) : "")
    .split("&")
    .filter((part) => part !== "" && !/^_gosca_reload(=|$)/.test(part));
  kept.push(`_gosca_reload=${now}`);
  return `${path}?${kept.join("&")}${hash}`;
}
