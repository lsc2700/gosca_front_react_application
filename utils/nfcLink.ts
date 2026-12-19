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

/**
 * 같은 스티커가 이 시간 안에 링크로 다시 오면 무시한다(처음 실행 때 같은 링크가 두 번 옴,
 * 읽기 모드로 처리한 직후 같은 스티커가 링크로 다시 옴 → 입실·퇴실 뒤집힘 방지). 링크가 낀 경우는 모두 이 시간.
 */
export const NFC_LINK_DEDUPE_MS = 10_000;
/**
 * 읽기 모드끼리(tag → tag) 같은 스티커 반복을 보는 시간. 옛 네이티브 모듈(QUIET_MS)과 같은 8초.
 * 같은 문서면 웹 claimNfcToken(8초)이 거르고 입실 실패 때는 웹이 풀어 바로 다시 댈 수 있으므로 넘기고,
 * 문서가 바뀌었으면(웹의 기록이 사라짐) 앱이 버린다.
 */
export const NFC_TAG_REPEAT_MS = 8_000;
/** link: 링크(Linking, 꺼진·뒤에 있던 앱에 댄 스티커), tag: 앞에 있는 앱의 읽기 모드·문열기 버튼 */
export type NfcSource = "link" | "tag";

/** 마지막으로 처리한 스티커. at 은 처리한(넘긴) 시각, doc 은 'tag' 를 받은 웹 문서 번호. */
export type RecentNfcLink = { token: string; at: number; source: NfcSource; doc?: string } | null;

/** 이번 링크를 열지. 열면 기록할 값을 돌려주고, 무시하면 null. */
export function acceptNfcLink(recent: RecentNfcLink, token: string, now: number): RecentNfcLink {
  if (recent && recent.token === token && now - recent.at < NFC_LINK_DEDUPE_MS) return null;
  return { token, at: now, source: "link" };
}

/** 읽은 스티커('tag')를 넘길지: 버림, 넘김, 「이 문서일 때만」 넘김. */
export type NfcTagPlan = { send: false } | { send: true; onlyDoc?: string };

/** readAt 은 스티커를 읽은 시각(웹을 기다려 늦게 넘겨도 읽은 시각으로 판정). */
export function planNfcTag(recent: RecentNfcLink, token: string, readAt: number): NfcTagPlan {
  if (!recent || recent.token !== token) return { send: true };
  const age = readAt - recent.at;
  if (recent.source !== "tag") return age < NFC_LINK_DEDUPE_MS ? { send: false } : { send: true };
  if (age >= NFC_TAG_REPEAT_MS) return { send: true };
  // 읽기 모드 반복: 넘긴 그 문서가 아직 떠 있을 때만 넘긴다(웹이 거르거나 실패 뒤 다시 받음). 문서를 모르면 버린다.
  return recent.doc ? { send: true, onlyDoc: recent.doc } : { send: false };
}

/** 웹이 'tag' 를 받았을 때 남길 기록(at 은 넘긴 시각). */
export function nfcTagTaken(token: string, now: number, doc: string): RecentNfcLink {
  return doc ? { token, at: now, source: "tag", doc } : { token, at: now, source: "tag" };
}
