import type { Live } from "./liveCard";

/**
 * 아이폰 라이브 액티비티 값 (약속 8-3).
 * ContentState 키 = live 에서 v, pstore 를 뺀 것. 시각은 epoch 초(Double).
 * Swift `GoscaUseAttributes.ContentState` 와 키가 같아야 한다(utils/liveCard.test.ts 가 검사).
 *
 * 이 파일은 React Native 를 쓰지 않는다.
 */
export type GoscaUseContentState = {
  state: string;
  storeName: string;
  seat: string;
  passName: string;
  startAt: number;
  endAt?: number;
  todayStartAt?: number;
  updatedAt: number;
};

export const CONTENT_STATE_KEYS = [
  "state",
  "storeName",
  "seat",
  "passName",
  "startAt",
  "endAt",
  "todayStartAt",
  "updatedAt",
] as const;

/** END 거나 시작 시각을 모르면 null */
export function toContentState(
  live: Live,
  nowSec: number,
): GoscaUseContentState | null {
  if (live.state === "END") return null;
  const startAt = live.startAt ?? live.updatedAt ?? nowSec;
  const state: GoscaUseContentState = {
    state: live.state,
    storeName: live.storeName ?? "",
    seat: live.seat ?? "",
    passName: live.passName ?? "",
    startAt,
    updatedAt: live.updatedAt ?? nowSec,
  };
  if (live.endAt) state.endAt = live.endAt;
  if (live.todayStartAt) state.todayStartAt = live.todayStartAt;
  return state;
}

/**
 * 라이브 액티비티를 누르면 오는 주소 `<scheme>://live?pstore=<pstore>` 에서 pstore 를 꺼낸다.
 * 약속은 goscauser:// 이지만 앱 변형마다 scheme 이 달라(gosca·lchayim·andingspace) scheme 은 가리지 않는다.
 * live 주소가 아니면 null, pstore 가 비면 "".
 */
export function parseLiveDeepLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const matched = url.match(/^[a-z][a-z0-9+.-]*:\/\/live\/?(?:\?([^#]*))?/i);
  if (!matched) return null;
  const query = matched[1] ?? "";
  for (const part of query.split("&")) {
    const [key, value = ""] = part.split("=");
    if (key === "pstore") {
      try {
        return decodeURIComponent(value.replace(/\+/g, " "));
      } catch {
        return value;
      }
    }
  }
  return "";
}

/** 웹 이용 현황 주소 (약속 8-3) */
export function liveWebPath(pstore: string): string {
  return `/storeMain/G/${encodeURIComponent(pstore)}?tab=my`;
}
