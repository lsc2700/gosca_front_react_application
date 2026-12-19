import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import type { GoscaUseContentState } from "../../utils/liveActivityState";

export type LiveActivityTokenEvent = {
  kind: "START" | "ACTIVITY";
  token: string;
  pstore?: string;
};

type NativeLiveActivity = {
  isSupported: () => boolean;
  start: (pstore: string, state: GoscaUseContentState) => Promise<void>;
  update: (pstore: string | null, state: GoscaUseContentState) => Promise<void>;
  end: (pstore: string | null) => Promise<void>;
  addListener: (
    event: "onPushToStartToken" | "onActivityToken",
    listener: (event: LiveActivityTokenEvent) => void,
  ) => { remove: () => void };
};

function native(): NativeLiveActivity | null {
  if (Platform.OS !== "ios") return null;
  return requireOptionalNativeModule<NativeLiveActivity>("GoscaLiveActivity");
}

/** iOS 16.2 이상이고 사용자가 라이브 액티비티를 켜 두었을 때만 true. 안드로이드는 false. */
export function isSupported(): boolean {
  try {
    return native()?.isSupported() === true;
  } catch {
    return false;
  }
}

export async function start(
  pstore: string,
  state: GoscaUseContentState,
): Promise<void> {
  await native()?.start(pstore, state);
}

/** 그 지점 카드만 갱신한다. pstore 가 없으면 카드가 하나뿐일 때만 갱신한다. */
export async function update(
  pstore: string | null | undefined,
  state: GoscaUseContentState,
): Promise<void> {
  await native()?.update(pstore || null, state);
}

/** pstore 를 주면 그 지점 카드만, 없으면 모든 카드를 닫는다. */
export async function end(pstore?: string): Promise<void> {
  await native()?.end(pstore ?? null);
}

/** push-to-start 토큰(iOS 17.2+)·액티비티 토큰을 받는다. 안드로이드는 아무것도 안 한다. */
export function addTokenListener(
  listener: (event: LiveActivityTokenEvent) => void,
): () => void {
  const mod = native();
  if (!mod?.addListener) return () => {};
  const subs = [
    mod.addListener("onPushToStartToken", listener),
    mod.addListener("onActivityToken", listener),
  ];
  return () => subs.forEach((sub) => sub.remove());
}
