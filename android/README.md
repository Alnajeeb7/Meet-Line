# Meetline for Android

A native Android app (Java, no libraries) that wraps the Meetline web app in the system WebView. All meeting logic lives on your server and in the page; the app adds what a browser tab would give you: camera and microphone permission, the back button, keep-screen-on during meetings, and a place to enter your server address.

**The server must be hosted first.** The app cannot contain the video server. It needs an HTTPS address that your phone can reach, with the LiveKit media server reachable too (`wss://` for signalling, plus its TCP/UDP ports or TURN). Android only allows camera and microphone on secure sites, so `http://` addresses are refused by design.

## Install on a phone

1. Get `meetline.apk` (prebuilt, or `android/build-apk.sh`).
2. Copy it to the phone and open it. Android asks you to allow "Install unknown apps" for the app you opened it from (Files, Chrome...). Or from a computer: `adb install meetline.apk`.
3. Open **Meetline**, enter your server address (for example `meet.example.com`), tap **Connect**. Allow camera and microphone when asked.
4. To switch servers later: in the app open **Settings** (top-right of the home page) → **Change server address**.

## Build it

```bash
sudo apt-get install aapt apksigner dalvik-exchange zipalign android-sdk-platform-23 openjdk-21-jdk-headless
android/build-apk.sh test                        # unit-tests the security rules (64 checks) and stops
android/build-apk.sh                             # APK that asks for the server on first launch
android/build-apk.sh https://meet.example.com    # APK locked to your server; tapped invite links (/j/...) open the app
```

The output is `android/build/meetline.apk`, signed with `android/debug.keystore`: a **debug key**, fine for your own phones, not for Google Play. The script fails the build unless the APK is aligned, signed (v2/v3) and keeps `resources.arsc` uncompressed (Android 11+ refuses to install it otherwise).

**Android Studio / Google Play.** Open the `android/` folder in Android Studio (File → Open) and use Build → Build Bundle(s)/APK(s). Sign with your own release key. Play requires a recent target SDK; change `compileSdk`/`targetSdk` in `app/build.gradle` as needed. The same source builds both ways. The Gradle files have not been run by the author.

## How it protects you

`ServerPolicy.java` holds the rules as plain Java with tests (`android/test/ServerPolicyTest.java`):

- One server, HTTPS only. Addresses with `user@`, ports out of range, IPv6 literals, `http://` and other schemes are refused. A pasted invite link is reduced to its origin, so a link's encryption key (`#k=...`) is never stored.
- Camera and microphone are granted **only to your server's origin** and only if Android's own permission is also granted. Camera and microphone are decided separately, so someone who allows only the microphone can still join.
- Other websites never load inside the app; they open in the system browser. `javascript:`, `intent:`, `file:`, `content:` and `data:` navigations are dropped.
- Certificate errors are refused, never bypassed. Mixed content is blocked. Third-party cookies and file access are off. There is **no JavaScript bridge**, so a web page cannot call into the app. Changing server wipes cookies and stored data from the old one.

The compiled APK was inspected with `aapt` and the independent `androguard` library to confirm these, e.g. `SslErrorHandler.proceed` and `addJavascriptInterface` are never called.

## What was and was not verified

Verified: the 64 policy checks pass; the APK builds, aligns, signs (v2 and v3) and parses cleanly with `aapt` and `androguard`; manifest permissions, SDK range (24 to 34), exported launcher activity and optional hardware features are as intended; the locked-server build registers exactly `https://<host>/j/` links; insecure addresses are refused at build time. The web app itself, which is what runs inside, was tested in real Chromium including phone-sized, touch, WebView-like user-agent sessions.

**Not verified: the app has never been installed or run.** No phone or emulator was available. In particular untested on a device: the permission dialogs, the camera and microphone inside a real WebView, audio routing, rotating the phone mid-call, the back-button prompt, deep links, and Android version differences (14 and 15 especially).

## Known limits

- **Screen sharing is not available** (Android WebView cannot capture the screen); the button is hidden.
- **Calls pause in the background.** Android stops camera and microphone access for apps that are not on screen unless they run a foreground service, which this app does not have yet. Keep the app open during a call.
- Full-screen and picture-in-picture are not offered in the app.
- A crashed WebView renderer would close the app (handling it needs an API 26 hook that the API 23 stubs used here do not have; add it when building in Android Studio).
- The APK targets Android 14 (API 34) but is compiled against API 23 stubs, so it only uses APIs available since Android 7.0. Rebuild with Android Studio for a current target.
