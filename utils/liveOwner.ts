/**
 * 이용 현황 카드의 주인(로그인한 사용자) 상태. 로그아웃·계정 바꿈 때 앞 사용자의 카드를 남기지 않는다(2026-12-19).
 * - 로그아웃(웹 GOSCA_LIVE_CLEAR): 카드를 닫고, 다시 로그인(GOSCA_LIVE_OWNER)할 때까지 푸시·웹으로 온 카드 값을 버린다
 *   (로그아웃 직후 늦게 끝난 웹 조회가 앞 사용자 카드를 되살리지 않게. 웹은 로그인 확인 응답마다 주인을 알린다)
 *   (서버는 로그아웃 뒤에도 이 기기로 앞 사용자의 상태 변경 푸시를 보낼 수 있다).
 * - 로그인(웹 GOSCA_LIVE_OWNER {uid}, 로그인 확인 응답마다 옴. uid 는 "siteType:uid" 처럼 사람을 가리는 문자열): 앞 주인과 다르거나 로그아웃 상태였으면 카드를 닫는다
 *   (같은 사람이 로그인 상태를 이어 가면 그대로).
 */
export type LiveOwnerState = { uid: string; blocked: boolean };

export const EMPTY_OWNER: LiveOwnerState = { uid: "", blocked: false };

export function parseLiveOwner(raw: string | null | undefined): LiveOwnerState {
  if (!raw) return EMPTY_OWNER;
  try {
    const v = JSON.parse(raw) as { uid?: unknown; blocked?: unknown };
    return {
      uid: typeof v.uid === "string" ? v.uid : "",
      blocked: v.blocked === true,
    };
  } catch {
    return EMPTY_OWNER;
  }
}

/**
 * 로그인: 새 상태와 카드를 닫아야 하는지. 카드는 계정 단위라(서버 갱신도 계정 단위) 다른 계정이면 닫는다
 * (분리 회원 지점으로 옮겨 다른 회원 표 계정으로 들어온 같은 사람도 앞 계정 카드는 닫힌다).
 */
export function ownerOnLogin(
  prev: LiveOwnerState,
  uid: unknown,
): { next: LiveOwnerState; clear: boolean } {
  const id =
    typeof uid === "number" || typeof uid === "string" ? String(uid) : "";
  if (!id) return { next: { ...prev, blocked: false }, clear: false };
  // 로그아웃 상태(blocked)에서 로그인하면 언제나 닫는다: 그 사이 서버 push-to-start(아이폰)로 앞 사용자 카드가 떴을 수 있다
  const clear = prev.blocked || (!!prev.uid && prev.uid !== id);
  return { next: { uid: id, blocked: false }, clear };
}

/** 로그아웃 */
export function ownerOnLogout(): LiveOwnerState {
  return { uid: "", blocked: true };
}

/** 카드 값을 받을지. 로그아웃 뒤(blocked)에는 로그인 신호가 올 때까지 어디서 온 값이든 버린다. */
export function ownerAcceptLive(
  prev: LiveOwnerState,
  _source: "push" | "web",
): { accept: boolean; next: LiveOwnerState } {
  return { accept: !prev.blocked, next: prev };
}
