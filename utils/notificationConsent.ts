export type ConsentResult = "granted" | "deferred" | "blocked";
export const notificationTitle = "이용 알림을 받으시겠어요?";
export const notificationMessage =
  "이용권 사용 시작과 종료, 자동 퇴실, 지점에서 온 쪽지를 알려드려요.\n\n" +
  "지점과 이용권에 따라 안내가 달라질 수 있어요. 알림 없이도 앱을 이용할 수 있고, 나중에 메뉴의 ‘앱알림 설정’에서 켤 수 있어요.";

export function createNotificationConsent(ports: {
  status: () => Promise<"granted" | "blocked" | "denied" | "new">;
  postponed: () => Promise<boolean>;
  postpone: () => Promise<void>;
  explain: () => Promise<boolean | null>;
  request: () => Promise<boolean>;
}) {
  let pending: Promise<ConsentResult> | undefined;
  async function run(manual: boolean): Promise<ConsentResult> {
    const state = await ports.status();
    if (state === "granted" || state === "blocked") return state;
    if (!manual && (state === "denied" || await ports.postponed())) return "deferred";
    const choice = await ports.explain();
    if (choice === null) return "deferred";
    if (!choice) {
      await ports.postpone();
      return "deferred";
    }
    if (await ports.request()) return "granted";
    await ports.postpone();
    return "deferred";
  }
  return (manual: boolean) => {
    if (!pending) pending = run(manual).finally(() => { pending = undefined; });
    return pending;
  };
}

/** 네이티브 창이 응답 없이 사라져도 다음 요청을 잠그지 않는다. */
export function explainOnce(
  show: (finish: (answer: boolean | null) => void) => void,
  onBackground: (cancel: () => void) => () => void,
  timeoutMs = 120000,
) {
  return new Promise<boolean | null>((resolve, reject) => {
    let done = false;
    let unsubscribe = () => {};
    const finish = (answer: boolean | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(answer);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      unsubscribe = onBackground(() => finish(null));
      show(finish);
    } catch (error) {
      clearTimeout(timer);
      unsubscribe();
      reject(error);
    }
  });
}
