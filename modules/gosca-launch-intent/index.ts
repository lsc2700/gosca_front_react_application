import { requireOptionalNativeModule } from "expo";

type GoscaLaunchIntentNative = {
  drainDiagnostics?: () => Promise<string[]>;
  previousExit?: () => Promise<string | null>;
  launchedFromHistory: () => boolean;
};

const native =
  requireOptionalNativeModule<GoscaLaunchIntentNative>("GoscaLaunchIntent");

/**
 * 안드로이드에서 처음 실행 인텐트가 예전 것이면 true: 최근 앱 목록에서 다시 열었거나, 시스템이 프로세스만 정리한 뒤
 * 저장된 상태로 되살린 실행. 이때 getInitialURL·첫 알림은 예전 값이므로 처리하지 않는다(새로 누른 것은
 * onNewIntent 로 따로 온다). 모듈이 없거나(아이폰·옛 빌드) 읽지 못하면 false.
 */
export function launchedFromHistory(): boolean {
  try {
    return native?.launchedFromHistory() === true;
  } catch {
    return false;
  }
}

export async function previousExit() {
  try {
    const value = await native?.previousExit?.();
    if (
      value === "crash" ||
      value === "native" ||
      value === "anr" ||
      value === "memory" ||
      value === "updated"
    )
      return value;
  } catch {
    /* 이전 앱이거나 기록을 읽지 못하면 조회 생략 */
  }
  return null;
}

export async function drainDiagnostics() {
  try {
    return (await native?.drainDiagnostics?.()) ?? [];
  } catch {
    return [];
  }
}
