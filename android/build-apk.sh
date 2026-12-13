#!/usr/bin/env bash
# Builds a signed Meetline APK using only the command-line tools from Ubuntu's Android packages:
#   sudo apt-get install aapt apksigner dalvik-exchange zipalign android-sdk-platform-23 openjdk-21-jdk-headless
#
#   android/build-apk.sh test                      run the unit tests for the security rules, then stop
#   android/build-apk.sh                           APK that asks for the server address on first launch
#   android/build-apk.sh https://meet.example.com  APK locked to that server by default, and registers its /j/ invite links
#
# Output: android/build/meetline.apk. It is signed with android/debug.keystore (a DEBUG key: fine for installing on your
# own phone, not for Google Play). For Play, build with Android Studio (see android/README.md) and your own key.
set -euo pipefail
cd "$(dirname "$0")"

ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
SRC=app/src/main
OUT=build
for tool in aapt apksigner dalvik-exchange zipalign javac keytool; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool (see the install line at the top of this file)"; exit 1; }
done
[ -f "$ANDROID_JAR" ] || { echo "android.jar not found at $ANDROID_JAR (set ANDROID_JAR)"; exit 1; }

rm -rf "$OUT" && mkdir -p "$OUT/policy" "$OUT/gen" "$OUT/classes" "$OUT/res"

# ---- 1. the security rules: compile and test them with plain Java first
javac -d "$OUT/policy" "$SRC/java/app/meetline/android/ServerPolicy.java" test/ServerPolicyTest.java test/NormalizeCli.java
java -cp "$OUT/policy" ServerPolicyTest
[ "${1:-}" = "test" ] && exit 0

SERVER=""
if [ -n "${1:-}" ]; then SERVER="$(java -cp "$OUT/policy" NormalizeCli "$1")"; fi

# ---- 2. manifest and resources (copied so the source tree stays untouched)
VERSION_NAME="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$SRC/AndroidManifest.xml")"
grep -q "VERSION = \"$VERSION_NAME\"" "$SRC/java/app/meetline/android/BuildInfo.java" \
  || { echo "BuildInfo.VERSION does not match versionName $VERSION_NAME"; exit 1; }

cp -r "$SRC/res/." "$OUT/res/"
if [ -n "$SERVER" ]; then
  esc="$(printf '%s' "$SERVER" | sed 's/&/\&amp;/g; s/</\&lt;/g')"
  sed -i "s|<string name=\"default_server\"></string>|<string name=\"default_server\">$esc</string>|" "$OUT/res/values/strings.xml"
  HOST="${SERVER#https://}"; HOST="${HOST%%:*}"
  FILTER="<intent-filter><action android:name=\"android.intent.action.VIEW\" /><category android:name=\"android.intent.category.DEFAULT\" /><category android:name=\"android.intent.category.BROWSABLE\" /><data android:scheme=\"https\" android:host=\"$HOST\" android:pathPrefix=\"/j/\" /></intent-filter>"
else FILTER=""; fi
# aapt (the Ubuntu build) needs the package attribute in the manifest; Gradle forbids it, so it is added only here.
sed "s|<manifest |<manifest package=\"app.meetline.android\" |; s|<!--DEEPLINK_FILTER-->|$FILTER|" "$SRC/AndroidManifest.xml" > "$OUT/AndroidManifest.xml"

# ---- 3. resources + R.java
aapt package -f -m -J "$OUT/gen" -M "$OUT/AndroidManifest.xml" -S "$OUT/res" -I "$ANDROID_JAR" \
  --min-sdk-version 24 --target-sdk-version 34 -F "$OUT/app.unsigned.apk"

# ---- 4. compile. No lambdas or other constructs that need desugaring: the dex tool targets Java 8 bytecode.
javac -source 8 -target 8 -Xlint:-options -Xlint:deprecation -bootclasspath "$ANDROID_JAR" -d "$OUT/classes" \
  $(find "$SRC/java" "$OUT/gen" -name '*.java')

# ---- 5. dex, add to the APK, align, sign
dalvik-exchange --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
( cd "$OUT" && aapt add -k app.unsigned.apk classes.dex >/dev/null )
zipalign -f -p 4 "$OUT/app.unsigned.apk" "$OUT/app.aligned.apk"
[ -f debug.keystore ] || keytool -genkeypair -keystore debug.keystore -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android --min-sdk-version 24 --out "$OUT/meetline.apk" "$OUT/app.aligned.apk"

# ---- 6. assert what Android itself will check at install time
apksigner verify --verbose "$OUT/meetline.apk" | grep -E "Verifies|v2 scheme|v3 scheme" || true
zipalign -c -p 4 "$OUT/meetline.apk" || { echo "APK is not aligned"; exit 1; }
ARSC_METHOD="$(unzip -v "$OUT/meetline.apk" | awk '/ resources.arsc$/ { m = $2 } END { print m }')"
[ "$ARSC_METHOD" = "Stored" ] || { echo "resources.arsc must be stored uncompressed (required for apps targeting Android 11+), found: '$ARSC_METHOD'"; exit 1; }
echo "OK: $OUT/meetline.apk ($(du -k "$OUT/meetline.apk" | cut -f1) KB) ${SERVER:+server=$SERVER}"
