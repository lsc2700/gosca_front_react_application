import { requireOptionalNativeModule } from "expo";

type GoscaLaunchIntentNative = { launchedFromHistory: () => boolean };

const native = requireOptionalNativeModule<GoscaLaunchIntentNative>("GoscaLaunchIntent");

/**
 * 안드로이드에서 최근 앱 목록으로 다시 연 실행이면 true. 이때 Linking.getInitialURL 은 예전 스티커·링크 주소를
 * 그대로 돌려주므로 처리하지 않는다. 모듈이 없거나(아이폰·옛 빌드) 읽지 못하면 false.
 */
export function launchedFromHistory(): boolean {
  try {
    return native?.launchedFromHistory() === true;
  } catch {
    return false;
  }
}
