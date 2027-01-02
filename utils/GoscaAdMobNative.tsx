import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Image, Text, View } from "react-native";
import {
  NativeAd,
  NativeAdView,
  NativeAsset,
  NativeAssetType,
} from "react-native-google-mobile-ads";
import { ADMOB_NATIVE_UNIT_ID } from "./adMobConfig";
import { createNativeAdRotator } from "./nativeAdRotator";

export type NativeFeedFrame = {
  slot: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type NativeAdController = {
  /** 웹뷰를 다시 그리지 않고 광고 칸만 옮기거나 화면 밖으로 치운다. */
  place: (frame: NativeFeedFrame | null) => void;
};

/**
 * 화면 밖에 두되 구글 최소(32)보다 크게 잡아 둔다.
 * 8px로 만들면 광고가 그 크기에 묶여, 나중에 칸으로 옮겨도 내용이 비어 있다.
 */
const parked = {
  opacity: 1,
  left: 0,
  top: -4000,
  width: 360,
  height: 50,
};

/** 구글 기준: 광고 표시는 가로세로 15px 이상이고 늘 보여야 한다. */
function AdLabel() {
  return (
    <Text
      allowFontScaling={false}
      style={{
        fontSize: 15,
        lineHeight: 20,
        fontWeight: "600",
        color: "#334155",
      }}
    >
      광고
    </Text>
  );
}

/**
 * 목록 칸 위에 네이티브 고급형을 겹친다.
 * 가로는 웹이 준 칸을 꽉 채우고, 세로는 웹이 준 72px 안팎에 광고 표시·아이콘·제목 두 줄·행동 글자를 한 줄로 놓는다.
 * 테두리 상자 대신 위아래 선만 두어 지점 카드나 메뉴 단추로 보이지 않게 한다.
 * 영상 미디어는 넣지 않는다. 50px 칸 밖으로 뚫고 나와 버튼을 가리기 때문이다.
 * 광고가 켜졌다 꺼질 때 뷰를 없애지 않는다. 없애면 웹뷰 레이아웃이 같이 멈추기 때문이다.
 * 앱을 열 때 뜨는 앱 오프닝 광고는 쓰지 않는다.
 */
export const GoscaAdMobNative = forwardRef<
  NativeAdController,
  { onStatus: (status: "loading" | "ok" | "fail") => void }
>(function GoscaAdMobNative({ onStatus }, ref) {
  const hostRef = useRef<View>(null);
  const [ad, setAd] = useState<NativeAd | null>(null);
  const [box, setBox] = useState(parked);
  const slotRef = useRef<string | null>(null);
  const rotatorRef = useRef<ReturnType<
    typeof createNativeAdRotator<NativeAd, NativeFeedFrame>
  > | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      place: (frame) => {
        const usable = frame && frame.width >= 32 && frame.height >= 32;
        // 앞 칸의 숨김보다 새 칸이 먼저 오면, 앞 칸을 닫은 것으로 쳐야 광고를 바꾸고 만료도 본다.
        if (usable && slotRef.current && slotRef.current !== frame.slot) {
          rotatorRef.current?.place(null);
        }
        slotRef.current = usable ? frame.slot : null;
        rotatorRef.current?.place(usable ? frame : null);
      },
    }),
    [],
  );

  useEffect(() => {
    if (!ADMOB_NATIVE_UNIT_ID) {
      onStatus("fail");
      return undefined;
    }
    const rotator = createNativeAdRotator<NativeAd, NativeFeedFrame>({
      load: () => NativeAd.createForAdRequest(ADMOB_NATIVE_UNIT_ID),
      onAd: setAd,
      onFrame: (frame) => {
        setBox(
          frame
            ? {
                opacity: 1,
                left: frame.x,
                top: frame.y,
                width: frame.width,
                height: frame.height,
              }
            : parked,
        );
      },
      onStatus,
    });
    rotatorRef.current = rotator;
    rotator.start();
    return () => {
      rotatorRef.current = null;
      rotator.dispose();
    };
  }, [onStatus]);

  // 새 광고로 바뀌어 화면에서 빠진 뒤에 앞 광고를 정리한다.
  useEffect(() => () => ad?.destroy(), [ad]);

  return (
    <View
      ref={hostRef}
      pointerEvents={box.top < 0 ? "none" : "box-none"}
      collapsable={false}
      style={{ position: "absolute", overflow: "hidden", ...box }}
    >
      {ad ? (
        <NativeAdView
          nativeAd={ad}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: "#fff",
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: "#D5DEE9",
            paddingLeft: 6,
            // 오른쪽 위 24px 은 구글이 광고 선택 표시를 겹치는 자리라 비워 둔다.
            paddingRight: 24,
            overflow: "hidden",
          }}
        >
          <AdLabel />
          {/* 아이콘이 없는 광고로 바뀌어도 칸을 없애지 않는다. 없애면 광고 뷰가 앞 광고의 아이콘 칸을 계속 들고 있다. */}
          <View style={{ marginLeft: 10, marginRight: ad.icon ? 10 : 0 }}>
            <NativeAsset assetType={NativeAssetType.ICON}>
              <Image
                source={ad.icon ? { uri: ad.icon.url } : undefined}
                resizeMode="contain"
                style={{ width: ad.icon ? 32 : 0, height: 32, borderRadius: 8 }}
              />
            </NativeAsset>
          </View>
          <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
            <NativeAsset assetType={NativeAssetType.HEADLINE}>
              <Text
                allowFontScaling={false}
                numberOfLines={2}
                style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: "#26364D" }}
              >
                {ad.headline}
              </Text>
            </NativeAsset>
          </View>
          <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
            <Text
              allowFontScaling={false}
              numberOfLines={2}
              style={{
                maxWidth: 88,
                textAlign: "center",
                fontSize: 13,
                lineHeight: 20,
                fontWeight: "500",
                color: "#465B76",
              }}
            >
              {ad.callToAction}
            </Text>
          </NativeAsset>
        </NativeAdView>
      ) : null}
    </View>
  );
});
