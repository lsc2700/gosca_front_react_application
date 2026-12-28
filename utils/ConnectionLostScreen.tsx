import { useLayoutEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

/**
 * 웹 화면을 열지 못했을 때(인터넷 끊김 등) react-native-webview 기본 오류 화면
 * (「Error loading page」·오류 코드·net::ERR_…) 대신 보이는 앱 화면.
 * 「새로고침」은 웹뷰를 다시 띄운다. 회원 웹 docs/연결_불안정_새로고침.md 와 같은 문구.
 */
export function ConnectionLostScreen({ onRetry, onVisible }: { onRetry: () => void; onVisible: (visible: boolean) => void }) {
  useLayoutEffect(() => {
    onVisible(true);
    return () => onVisible(false);
  }, [onVisible]);
  return (
    <View style={styles.root} accessibilityRole="alert">
      <Text style={styles.icon} accessible={false}>
        📶
      </Text>
      <Text style={styles.title}>인터넷 연결이 불안정합니다</Text>
      <Text style={styles.text}>
        연결 상태를 확인한 뒤{"\n"}새로고침을 눌러 주세요.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Text style={styles.buttonText}>새로고침</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    backgroundColor: "#fff",
  },
  icon: { fontSize: 44, marginBottom: 16 },
  title: { fontSize: 20, fontWeight: "700", color: "#111", marginBottom: 10 },
  text: { fontSize: 15, lineHeight: 22, color: "#555", textAlign: "center" },
  button: {
    marginTop: 20,
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 8,
    backgroundColor: "#111",
  },
  pressed: { opacity: 0.7 },
  buttonText: { fontSize: 16, fontWeight: "600", color: "#fff" },
});
