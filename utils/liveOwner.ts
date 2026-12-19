/**
 * 이용 현황 카드의 주인(로그인한 사용자) 상태. 로그아웃·계정 바꿈 때 앞 사용자의 카드를 남기지 않는다(2026-12-19).
 * - 로그아웃(웹 GOSCA_LIVE_CLEAR): 카드를 닫고, 다시 로그인하거나 로그인한 웹이 이용 현황을 보낼 때까지 푸시로 온 카드 값을 버린다
 *   (서버는 로그아웃 뒤에도 이 기기로 앞 사용자의 상태 변경 푸시를 보낼 수 있다).
 * - 로그인(웹 GOSCA_LIVE_OWNER {uid}): 앞 주인과 다를 때만 카드를 닫는다(같은 사람이 다시 로그인하면 그대로).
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

/** 로그인: 새 상태와 카드를 닫아야 하는지 */
export function ownerOnLogin(
  prev: LiveOwnerState,
  uid: unknown,
): { next: LiveOwnerState; clear: boolean } {
  const id =
    typeof uid === "number" || typeof uid === "string" ? String(uid) : "";
  if (!id) return { next: { ...prev, blocked: false }, clear: false };
  // 로그아웃으로 이미 닫았으면(blocked) 다시 닫을 것이 없다
  const clear = !prev.blocked && !!prev.uid && prev.uid !== id;
  return { next: { uid: id, blocked: false }, clear };
}

/** 로그아웃 */
export function ownerOnLogout(): LiveOwnerState {
  return { uid: "", blocked: true };
}

/** 카드 값을 받을지. 로그인한 웹이 보낸 값이면 막힘을 푼다. */
export function ownerAcceptLive(
  prev: LiveOwnerState,
  source: "push" | "web",
): { accept: boolean; next: LiveOwnerState } {
  if (source === "web")
    return { accept: true, next: { ...prev, blocked: false } };
  return { accept: !prev.blocked, next: prev };
}
