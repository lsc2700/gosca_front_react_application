/**
 * 안드로이드 키보드가 올라왔을 때 웹뷰 아래에 줄 여백(dp, 2026-12-19 에뮬레이터 확인).
 * 앱은 edge-to-edge(targetSdk 36)라 `adjustResize` 가 창 크기를 줄이지 않아, 키보드가 웹의 답장 칸·채팅 입력 칸을 가렸다
 * (웹 innerHeight 가 그대로라 웹에서는 알 수 없다).
 * 받는 높이(RN Keyboard 이벤트·gosca-keyboard-inset)는 이미 내비게이션 바를 뺀 값이고, 그 바는 SafeAreaView 아래 여백이
 * 맡으므로 높이를 그대로 쓴다.
 */
export function keyboardBottomPadding(keyboardHeight: number): number {
  if (!Number.isFinite(keyboardHeight) || keyboardHeight <= 0) return 0;
  return Math.round(keyboardHeight);
}
