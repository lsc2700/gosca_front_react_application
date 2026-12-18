const { withEntitlementsPlist, withInfoPlist } = require("expo/config-plugins");

/** 아이폰이 입실 스티커의 NDEF 주소를 읽도록 권한과 사용 문구를 넣는다. */
function withIosNfc(config) {
  config = withInfoPlist(config, (next) => {
    next.modResults.NFCReaderUsageDescription =
      next.modResults.NFCReaderUsageDescription ||
      "입실·퇴실 스티커를 읽기 위해 NFC를 사용합니다.";
    // 네이티브 모듈이 이 값으로 읽기 세션을 열지 정한다(권한이 있는 앱만).
    next.modResults.GoscaNfcEnabled = true;
    return next;
  });
  config = withEntitlementsPlist(config, (next) => {
    next.modResults["com.apple.developer.nfc.readersession.formats"] = ["TAG"];
    return next;
  });
  return config;
}

module.exports = withIosNfc;
