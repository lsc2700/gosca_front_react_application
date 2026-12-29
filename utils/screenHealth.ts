export const interval = 6000;
export type Page = "login" | "stores" | "store";
export type State = "ok" | "blank" | "offline" | "silent" | "boot" | "script";
export type Fault = Exclude<State, "ok"> | "load" | "renderer";

export function memberPage(address: string, start: string): Page | null {
  try {
    const u = new URL(address);
    if (u.protocol !== "https:" || u.origin !== new URL(start).origin)
      return null;
    if (/^\/login\/gosca\/?$/.test(u.pathname)) return "login";
    if (/^\/storelists\/gosca\/?$/i.test(u.pathname)) return "stores";
    if (/^\/storeMain\/gosca\/[^/]+(?:\/gauth)?\/?$/.test(u.pathname)) return "store";
  } catch {
    /* URL 미확정 */
  }
  return null;
}

// 화면 내용은 WebView 밖으로 보내지 않는다. 로딩 진행률은 렌더링 증거가 아니다.
export function probe(seq: number) {
  return (
    "(function(){try{" +
    "if(window!==window.top||!window.ReactNativeWebView)return;" +
    "var root=document.getElementById('root'),state='ok';" +
    "if(navigator.onLine===false)state='offline';" +
    "else if(!root||document.getElementById('gosca-boot-fallback'))state=window.__gsBundleFailed?'script':'boot';" +
    "else if(!root.childElementCount&&!root.textContent.trim())state='blank';" +
    "else if(!root.querySelector('input,button,canvas,svg,img,iframe,video')&&!root.innerText.trim())state='blank';" +
    "window.ReactNativeWebView.postMessage(JSON.stringify({type:'GOSCA_SCREEN_STATE',msgKey:window.__GOSCA_APP_MSG_KEY__,seq:" +
    seq +
    ",state:state}));}catch(e){}})();true;"
  );
}
export const watchBundle =
  "if(window===window.top&&!window.__gsWatch){window.__gsWatch=1;window.addEventListener('error',function(e){try{if(e.target&&e.target.tagName==='SCRIPT'&&new URL(e.target.src).origin===location.origin)window.__gsBundleFailed=1;}catch(_){}},true);}";

export function makeMonitor(
  fault: (state: Fault) => void,
  healthy: () => void,
) {
  let sequence = 0;
  let waiting = false;
  let strikes = 0;
  let reported = false;
  let responsive = false;
  let since = Date.now();
  const record = (value: State) => {
    if (value === "ok") {
      responsive = true;
      strikes = 0;
      if (reported) healthy();
      reported = false;
    } else if (
      ++strikes >= 2 &&
      !reported &&
      (responsive || value === "offline" || Date.now() - since >= 20000)
    ) {
      reported = true;
      fault(value);
    }
  };
  return {
    reset() {
      since = Date.now();
      responsive = false;
      ++sequence;
      waiting = false;
      strikes = 0;
      reported = false;
    },
    tick() {
      if (waiting) record("silent");
      waiting = true;
      return ++sequence;
    },
    accept(seq: unknown, state: unknown) {
      if (
        !waiting ||
        sequence !== seq ||
        typeof state !== "string" ||
        !["ok", "offline", "boot", "blank", "script"].includes(state)
      )
        return;
      waiting = false;
      record(state as State);
      return true;
    },
  };
}

// 화면 복구는 로그 서버 상태와 관계없이 동작한다. 전송은 빌드 환경별 고정 주소만 허용한다.
export function recoveryConfig(start: string, liveReports: boolean) {
  if (start === "https://apis.gosca-1.co.kr/login/gosca") {
    return { enabled: true, origin: "https://apis.gosca-1.co.kr", test: true };
  }
  if (start === "https://apis.gosca.co.kr/login/gosca") {
    return {
      enabled: true,
      origin: liveReports ? "https://apis.gosca.co.kr" : null,
      test: false,
    };
  }
  return { enabled: false, origin: null, test: false };
}
