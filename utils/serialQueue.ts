/**
 * 넣은 차례대로 하나씩 돌리는 줄. 앞 작업이 실패해도 다음 작업은 돈다.
 * 라이브 카드 반영(푸시·웹·1분 갱신·예약)이 같은 저장값을 읽고 쓰므로 겹치지 않게 한다(2026-12-19).
 */
export function createSerialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}
