import { drainDiagnostics, previousExit } from "../modules/gosca-launch-intent";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  recoveryConfig,
  interval,
  makeMonitor,
  memberPage,
  probe,
  type Fault,
} from "./screenHealth";
import {
  accepted,
  iosReason,
  makeQueue,
  report,
  incident,
  type Incident,
} from "./screenReports";

function createReporter({ origin, test }: ReturnType<typeof recoveryConfig>) {
  if (!origin) return async (_value?: string, _startup?: boolean) => {};
  const key = test ? "gosca.screen.test.v1" : "gosca.screen.live.v1";
  return makeQueue(
    () => AsyncStorage.getItem(key),
    (v) => AsyncStorage.setItem(key, v),
    async (value) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(origin + "/api/app/screen-health", {
          method: "POST",
          credentials: "omit",
          headers: { "X-Gosca-Health": value },
          signal: controller.signal,
        });
        if (response.status === 400) return "discard";
        const receipt = response.headers.get("X-Gosca-Receipt");
        const ok = accepted(value, response.status, receipt);
        if (ok && test)
          console.info(
            "[gosca-test] screen-health received",
            receipt,
            value.split("/")[4],
            value.split("/")[5],
          );
        return ok;
      } finally {
        clearTimeout(timer);
      }
    },
  );
}

export function useScreenHealth(
  start: string,
  version: string,
  session: number,
  uri: string,
  view: { current: null | { injectJavaScript: (script: string) => void } },
) {
  const [connectionLost, setConnectionLost] = useState(false);
  const [warning, setWarning] = useState<Fault | null>(null);
  const [config] = useState(() =>
    recoveryConfig(start, process.env.EXPO_PUBLIC_GOSCA_LIVE_REPORTS === "1"),
  );
  const { enabled } = config;
  const [enqueue] = useState(() => createReporter(config));
  const [maintenance] = useState(() => {
    let current: Incident | undefined;
    let address = uri;
    let errorPage = false;
    let showingError = false;
    let retrySent = false;
    let active = false;
    const send = (event: Incident, action: "seen" | "retry" | "restored") => {
      if (config.origin)
        void enqueue(
          report(
            Platform.OS,
            String(Platform.Version).split(".")[0],
            version,
            event,
            action,
          ),
        );
    };
    const fail = (cause: Fault) => {
      if (!enabled) return;
      if (cause === "load") {
        errorPage = true;
        setWarning(null);
      }
      const page = memberPage(address, start);
      if (!active || !page) return;
      if (!current) {
        current = incident(page, cause);
        retrySent = false;
        send(current, "seen");
      }
      if (!showingError && !errorPage && cause !== "renderer")
        setWarning(cause);
    };
    const monitor = makeMonitor(fail, () => {});
    function reset() {
      monitor.reset();
      setWarning(null);
    }
    return {
      fail,
      showConnectionError(visible: boolean) {
        showingError = visible;
        setConnectionLost(visible);
        reset();
      },
      start(next: string) {
        address = next;
        errorPage = false;
        reset();
      },
      move(next: string) {
        if (next === address) return;
        address = next;
        reset();
        if (!memberPage(address, start)) current = undefined;
      },
      focus(value: boolean) {
        active = value;
        reset();
      },
      tick() {
        if (
          !enabled ||
          !active ||
          !memberPage(address, start) ||
          showingError ||
          errorPage
        )
          return;
        try {
          view.current?.injectJavaScript(probe(monitor.tick()));
        } catch {
          /* 다음 점검에서 응답 여부 확인 */
        }
      },
      answer(seq: unknown, state: unknown) {
        if (
          !enabled ||
          !active ||
          showingError ||
          errorPage ||
          !memberPage(address, start)
        )
          return;
        if (monitor.accept(seq, state) && state === "ok") {
          if (current) send(current, "restored");
          current = undefined;
          setWarning(null);
        }
      },
      retry() {
        if (current && !retrySent) {
          send(current, "retry");
          retrySent = true;
        }
        reset();
      },
      allowed() {
        return Boolean(memberPage(address, start));
      },
    };
  });
  useEffect(() => {
    if (!config.origin || Platform.OS !== "android") return;
    void previousExit().then((reason) => {
      if (reason)
        void enqueue(
          report(
            "android",
            String(Platform.Version),
            version,
            incident("process", reason),
            "seen",
          ),
        );
    });
  }, [config, enqueue, version]);
  useEffect(() => {
    if (!enabled) return;
    const collect = () => {
      if (!config.origin || Platform.OS !== "ios") return;
      void drainDiagnostics().then((items) => {
        for (const raw of items) {
          const cause = iosReason(raw);
          if (cause)
            void enqueue(
              report(
                "ios",
                String(Platform.Version).split(".")[0],
                version,
                incident("process", cause),
                "seen",
              ),
            );
        }
      });
    };
    maintenance.start(uri);
    let timer: ReturnType<typeof setInterval> | undefined;
    function focus(active: boolean) {
      if (timer) clearInterval(timer);
      maintenance.focus(active);
      if (active) {
        collect();
        timer = setInterval(maintenance.tick, interval);
        if (config.origin) void enqueue(undefined, true);
      }
    }
    focus(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", (s) =>
      focus(s === "active"),
    );
    const flush = config.origin
      ? setInterval(() => {
          if (AppState.currentState === "active") {
            collect();
            void enqueue();
          }
        }, 60000)
      : undefined;
    return () => {
      subscription.remove();
      if (timer) clearInterval(timer);
      if (flush) clearInterval(flush);
    };
  }, [maintenance, session, uri, enabled, version, config, enqueue]);
  return { connectionLost, warning, maintenance, enabled };
}
