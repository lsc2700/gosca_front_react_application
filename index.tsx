import { registerRootComponent } from "expo";
import messaging from "@react-native-firebase/messaging";
import * as SplashScreen from "expo-splash-screen";
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import notifee, { EventType } from "@notifee/react-native";
import App from "./App";
import { displayGroupedAndroidNotification } from "./utils/groupedNotifications";
import { LIVE_CARD_ID } from "./utils/liveCard";
import {
  scheduleNextLiveStageFromStore,
  syncLiveFromPush,
} from "./utils/liveSync";
import { pushDataFromNotifee, rememberPushOpen } from "./utils/pushOpenNative";

function Root() {
  SplashScreen.setOptions({
    duration: 1000,
    fade: true,
  });

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <App />
    </SafeAreaProvider>
  );
}

messaging().setBackgroundMessageHandler(async (remoteMessage) => {
  // 이용 현황 카드(data.live)를 먼저 맞춘다. silent="1" 이면 보이는 알림은 그리지 않는다(함수 안에서 거름).
  try {
    await syncLiveFromPush(remoteMessage.data, { fromBackground: true });
  } catch {
    /* 카드 실패가 알림 표시를 막지 않게 한다 */
  }
  await displayGroupedAndroidNotification(remoteMessage);
});

// 안드로이드: 앱이 뒤에 있거나 꺼져 있을 때 notifee 알림을 누른 것. 앱 화면이 받아 웹으로 넘긴다.
notifee.onBackgroundEvent(async ({ type, detail }) => {
  try {
    if (type === EventType.PRESS) {
      await rememberPushOpen(pushDataFromNotifee(detail.notification));
      return;
    }
    if (type === EventType.DELIVERED && detail.notification?.id === LIVE_CARD_ID) {
      await scheduleNextLiveStageFromStore();
    }
  } catch {
    /* noop */
  }
});

registerRootComponent(Root);
