/**
 * 네이티브 광고를 언제 새로 받고 언제 바꿔 끼울지 정한다. 화면 그리기는 GoscaAdMobNative 가 맡는다.
 *
 * - 한 번 보여 준 광고는 칸이 사라진 뒤(다른 화면으로 옮길 때) 새로 받아 둔다.
 * - 보이는 동안에는 바꾸지 않는다. 누르려던 광고가 바뀌면 잘못 눌린다.
 * - 구글은 받은 지 1시간이 지난 광고를 만료로 본다. 만료된 광고는 다시 보여 주지 않는다.
 * - 요청은 1분에 한 번까지다. 실패하면 간격을 늘리고, 칸이 다시 필요할 때만 요청한다.
 */
export const NATIVE_AD_MIN_INTERVAL_MS = 60 * 1000;
export const NATIVE_AD_MAX_AGE_MS = 55 * 60 * 1000;
const MAX_BACKOFF_MS = 10 * 60 * 1000;

export type RotatorStatus = "loading" | "ok" | "fail";

export type NativeAdRotatorDeps<Ad extends { destroy: () => void }, Frame> = {
  load: () => Promise<Ad>;
  /** 화면에 끼울 광고. 앞 광고는 받는 쪽이 화면에서 뺀 뒤 destroy 한다. */
  onAd: (ad: Ad | null) => void;
  onFrame: (frame: Frame | null) => void;
  onStatus: (status: RotatorStatus) => void;
  now?: () => number;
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

  const expired = (held: Held) => now() - held.loadedAt >= NATIVE_AD_MAX_AGE_MS;

  const canRequest = () => {
    if (loading || disposed) return false;
    if (lastRequestAt == null) return true;
    const wait =
      failCount > 0
        ? Math.min(
            NATIVE_AD_MIN_INTERVAL_MS * 2 ** (failCount - 1),
            MAX_BACKOFF_MS,
          )
        : NATIVE_AD_MIN_INTERVAL_MS;
    return now() - lastRequestAt >= wait;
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

  const request = (): boolean => {
    if (!canRequest()) return false;
    loading = true;
    lastRequestAt = now();
    void load().then(
      (ad) => {
        loading = false;
        if (disposed) {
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
      },
      () => {
        loading = false;
        if (disposed) return;
        failCount += 1;
        // 아직 쓸 광고가 있으면 그대로 쓴다.
        if (!current) onStatus("fail");
      },
    );
    return true;
  };

  return {
    start() {
      request();
    },
    /** 광고를 못 받은 상태에서 칸이 다시 필요할 때. 간격이 안 됐으면 아무것도 하지 않는다. */
    retry() {
      if (!current) request();
    },
    place(next: Frame | null) {
      if (disposed) return;
      if (next == null) {
        frame = null;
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
      const wasHidden = frame == null;
      if (wasHidden && current && expired(current)) {
        dropCurrent();
        onStatus("loading");
        if (!request() && !loading) {
          onFrame(null);
          onStatus("fail");
          return;
        }
      }
      frame = next;
      if (current) currentShown = true;
      onFrame(next);
    },
    dispose() {
      disposed = true;
      pending?.ad.destroy();
      pending = null;
      dropCurrent();
    },
  };
}
