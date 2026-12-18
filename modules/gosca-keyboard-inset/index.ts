import { requireOptionalNativeModule } from "expo";

type Subscription = { remove: () => void };
type GoscaKeyboardInsetNative = {
  addListener: (
    event: "onKeyboardInset",
    listener: (e: { height?: number }) => void,
  ) => Subscription;
};

const native = requireOptionalNativeModule<GoscaKeyboardInsetNative>("GoscaKeyboardInset");

/**
 * 안드로이드 키보드 높이(dp, 내비게이션 바 제외)가 바뀔 때마다 알린다. 열린 채 높이만 바뀌어도(이모지 패널·툴바·회전) 알린다.
 * 모듈이 없으면(아이폰·옛 빌드) null 을 돌려준다 → 부른 쪽이 RN Keyboard 이벤트로 대신한다.
 */
export function subscribeKeyboardInset(listener: (height: number) => void): (() => void) | null {
  if (!native) return null;
  const sub = native.addListener("onKeyboardInset", (e) => listener(Number(e?.height) || 0));
  return () => sub.remove();
}
