/**
 * 안드로이드 키보드가 올라왔을 때 웹뷰 아래에 줄 여백(2026-12-19 에뮬레이터 확인).
 * 앱은 edge-to-edge(targetSdk 36)라 `adjustResize` 가 창 크기를 줄이지 않아, 키보드가 웹의 답장 칸·채팅 입력 칸을 가렸다
 * (웹 innerHeight 가 그대로라 웹에서는 알 수 없다). 키보드 높이에서 SafeAreaView 가 이미 둔 아래 여백을 뺀 만큼 웹뷰를 줄인다.
 */
export function keyboardBottomPadding(keyboardHeight: number, bottomInset: number): number {
  if (!Number.isFinite(keyboardHeight) || keyboardHeight <= 0) return 0;
  const inset = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  return Math.max(0, Math.round(keyboardHeight - inset));
}
