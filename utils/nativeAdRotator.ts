/**
 * 네이티브 광고를 언제 새로 받고 언제 바꿔 끼울지 정한다. 화면 그리기는 GoscaAdMobNative 가 맡는다.
 *
 * - 한 번 보여 준 광고는 칸이 사라진 뒤(다른 화면으로 옮길 때) 새로 받아 둔다.
 * - 보이는 동안에는 바꾸지 않는다. 누르려던 광고가 바뀌면 잘못 눌린다.
 * - 구글은 받은 지 1시간이 지난 광고를 만료로 본다. 만료된 광고는 다시 보여 주지 않는다.
 * - 요청은 1분에 한 번까지다. 실패하면 간격을 늘리고, 칸이 보이는 동안에만 다시 요청한다.
 * - 답이 오지 않는 요청은 15초 뒤 실패로 본다. 안드로이드는 광고가 없을 때 답이 아예 안 오기도 한다.
 */
export const NATIVE_AD_MIN_INTERVAL_MS = 60 * 1000;
export const NATIVE_AD_MAX_AGE_MS = 55 * 60 * 1000;
export const NATIVE_AD_LOAD_TIMEOUT_MS = 15 * 1000;
const MAX_BACKOFF_MS = 10 * 60 * 1000;

export type RotatorStatus = "loading" | "ok" | "fail";

export type NativeAdRotatorDeps<Ad extends { destroy: () => void }, Frame> = {
  load: () => Promise<Ad>;
  /** 화면에 끼울 광고. 앞 광고는 받는 쪽이 화면에서 뺀 뒤 destroy 한다. */
  onAd: (ad: Ad | null) => void;
  onFrame: (frame: Frame | null) => void;
  onStatus: (status: RotatorStatus) => void;
  now?: () => number;
  /** 시험에서 시간을 손으로 돌리려고 밖에서 넣는다. 돌려준 함수는 예약을 취소한다. */
  delay?: (run: () => void, ms: number) => () => void;
};

export function createNativeAdRotator<
  Ad extends { destroy: () => void },
  Frame,
>({
  load,
  onAd,
  onFrame,
  onStatus,
  now = Date.now,
  delay = (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
}: NativeAdRotatorDeps<Ad, Frame>) {
  type Held = { ad: Ad; loadedAt: number };
  let current: Held | null = null;
  /** 보이는 동안 도착한 다음 광고. 칸이 사라지면 끼운다. */
  let pending: Held | null = null;
  let currentShown = false;
  let frame: Frame | null = null;
  let loading = false;
  let lastRequestAt: number | null = null;
  let failCount = 0;
  let disposed = false;
  let cancelTimeout: (() => void) | null = null;
  let cancelRetry: (() => void) | null = null;

  const expired = (held: Held) => now() - held.loadedAt >= NATIVE_AD_MAX_AGE_MS;

  /** 다음 요청까지 남은 시간. 0 이면 지금 요청할 수 있다. */
  const waitMs = () => {
    if (lastRequestAt == null) return 0;
    const gap =
      failCount > 0
        ? Math.min(
            NATIVE_AD_MIN_INTERVAL_MS * 2 ** (failCount - 1),
            MAX_BACKOFF_MS,
          )
        : NATIVE_AD_MIN_INTERVAL_MS;
    return Math.max(0, gap - (now() - lastRequestAt));
  };

  const use = (held: Held) => {
    current = held;
    currentShown = frame != null;
    onAd(held.ad);
  };

  const dropCurrent = () => {
    if (!current) return;
    current = null;
    currentShown = false;
    onAd(null);
  };

  const stopRetry = () => {
    cancelRetry?.();
    cancelRetry = null;
  };

  const request = (): boolean => {
    if (loading || disposed || waitMs() > 0) return false;
    stopRetry();
    loading = true;
    lastRequestAt = now();
    let settled = false;
    const finish = () => {
      if (settled) return false;
      settled = true;
      loading = false;
      cancelTimeout?.();
      cancelTimeout = null;
      return true;
    };
    const fail = () => {
      if (!finish() || disposed) return;
      failCount += 1;
      // 아직 쓸 광고가 있으면 그대로 쓴다.
      if (current) return;
      onStatus("fail");
      fillEmptySlot();
    };
    cancelTimeout = delay(fail, NATIVE_AD_LOAD_TIMEOUT_MS);
    void load().then((ad) => {
      // 시간이 지나 실패로 본 뒤에 온 광고는 쓰지 않는다. 그사이 다시 요청했을 수 있다.
      if (!finish() || disposed) {
        ad.destroy();
        return;
      }
      failCount = 0;
      const held = { ad, loadedAt: now() };
      if (current && frame != null) {
        pending?.ad.destroy();
        pending = held;
        return;
      }
      use(held);
      onStatus("ok");
    }, fail);
    return true;
  };

  /** 칸은 보이는데 광고가 없을 때. 지금 요청하거나, 간격이 찰 때 요청하도록 예약한다. */
  const fillEmptySlot = () => {
    if (disposed || frame == null || current || loading || cancelRetry) return;
    if (request()) {
      onStatus("loading");
      return;
    }
    cancelRetry = delay(() => {
      cancelRetry = null;
      fillEmptySlot();
    }, waitMs());
  };

  return {
    start() {
      request();
    },
    place(next: Frame | null) {
      if (disposed) return;
      if (next == null) {
        frame = null;
        stopRetry();
        onFrame(null);
        if (pending) {
          const held = pending;
          pending = null;
          if (expired(held)) held.ad.destroy();
          else {
            use(held);
            return;
          }
        }
        if (current && currentShown) request();
        return;
      }
      const dropped = frame == null && current != null && expired(current);
      if (dropped) dropCurrent();
      frame = next;
      if (current) currentShown = true;
      onFrame(next);
      fillEmptySlot();
      // 버린 광고의 「받음」 상태가 남으면 빈 칸을 성공으로 알리게 된다.
      if (dropped) onStatus(loading ? "loading" : "fail");
    },
    dispose() {
      disposed = true;
      stopRetry();
      cancelTimeout?.();
      cancelTimeout = null;
      pending?.ad.destroy();
      pending = null;
      dropCurrent();
    },
  };
}
