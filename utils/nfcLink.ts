/**
 * 스티커 링크(`…/nfc/{token}`, `gosca://nfc/{token}`)에서 입실 토큰을 꺼낸다. 아니면 null.
 * 등록 화면(/nfc/register)은 입실 링크가 아니다.
 */
export function nfcLinkToken(incoming: string | null | undefined): string | null {
  if (!incoming) return null;
  const matched = incoming.match(/\/nfc\/([^/?#]+)/);
  if (!matched || matched[1] === "register") return null;
  try {
    return decodeURIComponent(matched[1]);
  } catch {
    return matched[1];
  }
}

/** 같은 스티커 링크를 이 시간 안에 다시 받으면 무시한다(처음 실행 때 같은 링크가 두 번 옴, 입실·퇴실 뒤집힘 방지). */
export const NFC_LINK_DEDUPE_MS = 10_000;

export type RecentNfcLink = { token: string; at: number } | null;

/** 이번 링크를 열지. 열면 기록할 값을 돌려주고, 무시하면 null. */
export function acceptNfcLink(
  recent: RecentNfcLink,
  token: string,
  now: number,
): RecentNfcLink {
  if (recent && recent.token === token && now - recent.at < NFC_LINK_DEDUPE_MS) return null;
  return { token, at: now };
}
