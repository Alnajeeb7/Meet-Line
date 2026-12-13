#!/usr/bin/env python3
"""Independent audit of a built APK (needs `pip install androguard`). Exit 1 if any rule is violated.
   usage: python3 android/test/audit_apk.py android/build/meetline.apk"""
import logging, sys
logging.disable(logging.CRITICAL)
from loguru import logger
logger.remove()
from androguard.misc import AnalyzeAPK

apk, _, dx = AnalyzeAPK(sys.argv[1] if len(sys.argv) > 1 else "android/build/meetline.apk")
problems = []
def check(ok, what):
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: problems.append(what)

check(apk.is_valid_APK(), "APK parses as valid")
check(apk.is_signed_v2() and apk.is_signed_v3(), "signed with APK signature schemes v2 and v3")
check(apk.get_package() == "app.meetline.android", "package name")
check(apk.get_min_sdk_version() == "24" and apk.get_target_sdk_version() == "34", "SDK range 24 to 34")
check(apk.get_main_activity() == "app.meetline.android.MainActivity", "launcher activity")
check(sorted(p.split(".")[-1] for p in apk.get_permissions()) == ["ACCESS_NETWORK_STATE", "CAMERA", "INTERNET", "MODIFY_AUDIO_SETTINGS", "RECORD_AUDIO"],
      "exactly the five expected permissions")
check(apk.get_attribute_value("application", "usesCleartextTraffic") in ("false", "0", "False"), "cleartext (http) traffic disabled")
check(apk.get_attribute_value("application", "allowBackup") in ("false", "0", "False"), "backups disabled")
for a in apk.get_activities() + apk.get_services() + apk.get_receivers() + apk.get_providers():
    pass
check(not apk.get_services() and not apk.get_receivers() and not apk.get_providers(), "no services, receivers or content providers (smaller attack surface)")

called = set()
for m in dx.get_methods():
    if "meetline" in m.class_name and not m.is_external():
        for _c, callee, _o in m.get_xref_to():
            called.add(callee.name)
for bad in ["addJavascriptInterface", "proceed", "setAllowUniversalAccessFromFileURLs", "setAllowFileAccessFromFileURLs", "setWebContentsDebuggingEnabled", "evaluateJavascript", "loadDataWithBaseURL"]:
    check(bad not in called, f"never calls {bad}")
for need in ["cancel", "setMixedContentMode", "setAcceptThirdPartyCookies", "setAllowFileAccess", "setAllowContentAccess", "deny", "grant", "requestPermissions", "removeAllCookies", "isSameOrigin", "classify"]:
    check(need in called, f"calls {need}")
print("\nAUDIT " + ("FAILED: " + "; ".join(problems) if problems else "PASSED"))
sys.exit(1 if problems else 0)
