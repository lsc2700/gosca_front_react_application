import type { Fault, Page } from "./screenHealth";

// 허용된 값만 영속화한다. 사용자·지점·기기 식별자가 아닌 한 장애에만 쓰는 번호.
export const pattern =
  /^(ios|android)\/[0-9]{1,3}\/[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}\/(login|store|stores|process)\/(blank|silent|offline|boot|script|load|renderer|crash|native|anr|memory|updated|hang|watchdog|badaccess|abort|trap)\/(seen|retry|restored)\/[a-f0-9]{8}\/[0-9]{1,5}$/;
export type Incident = {
  page: Page | "process";
  cause:
    | Fault
    | "crash"
    | "native"
    | "anr"
    | "memory"
    | "updated"
    | "hang"
    | "watchdog"
    | "badaccess"
    | "abort"
    | "trap";
  id: string;
  since: number;
};
export function incident(
  page: Incident["page"],
  cause: Incident["cause"],
): Incident {
  return {
    page,
    cause,
    id: Math.floor(Math.random() * 4294967296)
      .toString(16)
      .padStart(8, "0"),
    since: Date.now(),
  };
}
export function report(
  os: string,
  major: string,
  app: string,
  event: Incident,
  action: "seen" | "retry" | "restored",
) {
  const dt = Math.max(
    0,
    Math.min(86400, Math.floor((Date.now() - event.since) / 1000)),
  );
  return [os, major, app, event.page, event.cause, action, event.id, dt].join(
    "/",
  );
}
type Item = { at: number; value: string };
export function makeQueue(
  read: () => Promise<string | null>,
  write: (v: string) => Promise<void>,
  send: (s: string) => Promise<boolean | "discard">,
) {
  let chain = Promise.resolve();
  let retryAt = 0;
  let count = 0;
  let queued = false;
  return (value?: string, startup = false) => {
    if (value && (!pattern.test(value) || ++count > 24)) return chain;
    if (!value && !startup && !queued) return chain;
    chain = chain
      .then(async () => {
        let raw: unknown;
        try {
          raw = JSON.parse((await read()) || "[]");
        } catch {
          raw = [];
        }
        const now = Date.now();
        const items: Item[] = (Array.isArray(raw) ? raw : [])
          .filter(
            (x) =>
              x &&
              Number.isSafeInteger(x.at) &&
              x.at <= now &&
              now - x.at < 86400000 &&
              typeof x.value === "string" &&
              pattern.test(x.value),
          )
          .slice(value ? -11 : -12)
          .map((x) => ({ at: x.at, value: x.value }));
        if (value) items.push({ at: now, value });
        queued = items.length > 0;
        if (value || startup) await write(JSON.stringify(items));
        if (now < retryAt) return;
        while (items.length) {
          let ok: boolean | "discard" = false;
          try {
            ok = await send(items[0].value);
          } catch {
            /* 연결이 돌아오면 다시 시도 */
          }
          if (!ok) {
            retryAt = now + 60000;
            return;
          }
          items.shift();
          await write(JSON.stringify(items));
        }
        queued = false;
      })
      .catch(() => {
        /* 진단 실패는 앱 사용을 막지 않는다 */
      });
    return chain;
  };
}

export function iosReason(raw: unknown) {
  if (
    raw === "crash" ||
    raw === "hang" ||
    raw === "watchdog" ||
    raw === "badaccess" ||
    raw === "abort" ||
    raw === "trap"
  )
    return raw;
  return null;
}

export function accepted(
  value: string,
  status: number,
  receipt: string | null,
) {
  return (
    status === 204 && pattern.test(value) && value.split("/")[6] === receipt
  );
}
