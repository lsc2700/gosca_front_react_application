/**
 * 스티커 넘기기의 시각을 재는 시계. 들고 있는 시간(10초·30초)과 거르기 창(8초·10초)을 여기에 맞춘다.
 *
 * 기기 부팅 시계(네이티브 bootClockMs: 잠든 시간 포함, 기기 시계 변경에 흔들리지 않음)가 있으면 그것을 쓴다.
 * 없는 옛 빌드에서만 아래 짐작 시계(makeNfcClock)를 쓴다:
 * - 단조 시계(performance.now)만 쓰면 기기가 잠든 동안 흐르지 않아, 잠들었다 깬 뒤 창이 몇 시간까지 늘어난다
 *   (늦은 입실·문 열림, 또는 다시 댄 스티커가 걸러짐).
 * - 벽시계(Date.now)만 쓰면 기기 시계를 뒤로 돌릴 때 창이 늘어난다.
 * 그래서 단조 시계를 기준으로 하되, 부를 때마다 벽시계가 단조 시계보다 1초 넘게 더 갔으면 그만큼을
 * 잠든 시간으로 보고 더한다. 벽시계가 뒤로 가면 무시한다(줄지 않음).
 * 한계: 망 시간 동기화·수동 변경으로 벽시계가 앞으로 건너뛰면 잠든 시간으로 잘못 보아 거르기 창이 풀린다
 * (같은 스티커가 두 번 처리될 수 있음). 시계를 뒤로 돌린 채 잠들면 잠든 시간을 덜 센다.
 */
export type NfcClockSources = { mono: () => number; wall: () => number };

const SLEEP_GAP_MS = 1_000;

export function makeNfcClock(sources: NfcClockSources): () => number {
  let lastMono = 0;
  let lastWall = 0;
  let offset = 0;
  let started = false;
  return () => {
    const mono = sources.mono();
    const wall = sources.wall();
    if (started) {
      const gap = wall - lastWall - (mono - lastMono);
      if (gap > SLEEP_GAP_MS) offset += gap;
    }
    started = true;
    lastMono = mono;
    lastWall = wall;
    return mono + offset;
  };
}

function monoNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } })
    .performance;
  return typeof perf?.now === "function" ? perf.now() : Date.now();
}

/**
 * 부팅 시계를 처음 부를 때 한 번 골라 둔다. 부팅 시계가 없거나 숫자를 못 주면 짐작 시계(fallback).
 * 실행 중에 시계를 바꾸지 않는다(두 시계의 값은 서로 비교할 수 없음).
 */
export function makeAppNfcClock(
  getBoot: () => (() => number) | null,
  fallback: () => number,
): () => number {
  let chosen: (() => number) | null = null;
  return () => {
    if (!chosen) {
      chosen = fallback;
      try {
        const boot = getBoot();
        if (boot && Number.isFinite(boot())) chosen = boot;
      } catch {
        chosen = fallback;
      }
    }
    return chosen();
  };
}

/** 부팅 시계가 없는 빌드에서 쓰는 짐작 시계(실행 동안 하나) */
export const fallbackNfcClock = makeNfcClock({
  mono: monoNow,
  wall: () => Date.now(),
});
