#!/usr/bin/env bash
# Build and sign the Android app without Gradle: javac → d8 → aapt2 → zipalign → apksigner.
# Output: android/out/dsh-mobile.apk
# The signing key lives outside the repo: ~/.config/dsh-mobile/android/release.jks (+ release.pass).
# Keep it: Android only installs updates signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
JAR="$SDK/platforms/android-35/android.jar"
KEYDIR="$HOME/.config/dsh-mobile/android"
OUT=out
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/res" "$OUT/dex"

# launcher icons from the app icon
ICON=../packages/app/public/icon-512.png
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "res/mipmap-${d%%:*}"
  sips -z "${d##*:}" "${d##*:}" "$ICON" --out "res/mipmap-${d%%:*}/ic_launcher.png" >/dev/null
done

"$BT/aapt2" compile --dir res -o "$OUT/res/compiled.zip"
"$BT/aapt2" link -o "$OUT/unsigned.apk" -I "$JAR" --manifest AndroidManifest.xml "$OUT/res/compiled.zip" --min-sdk-version 24 --target-sdk-version 34
javac --release 11 -nowarn -Xlint:-options -classpath "$JAR" -d "$OUT/classes" $(find src -name '*.java') || { echo "javac failed" >&2; exit 1; }
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
(cd "$OUT/dex" && zip -q -u ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ ! -f "$KEYDIR/release.jks" ]; then
  mkdir -p "$KEYDIR" && chmod 700 "$KEYDIR"
  openssl rand -hex 24 > "$KEYDIR/release.pass" && chmod 600 "$KEYDIR/release.pass"
  keytool -genkeypair -keystore "$KEYDIR/release.jks" -alias dshmobile -keyalg RSA -keysize 3072 -validity 36500 \
    -storepass "$(cat "$KEYDIR/release.pass")" -keypass "$(cat "$KEYDIR/release.pass")" \
    -dname "CN=DSH Mobile, O=niuwancheng.cn, C=CN" >/dev/null 2>&1
  chmod 600 "$KEYDIR/release.jks"
  echo "created signing key $KEYDIR/release.jks"
fi
"$BT/apksigner" sign --ks "$KEYDIR/release.jks" --ks-key-alias dshmobile --ks-pass "file:$KEYDIR/release.pass" --out "$OUT/dsh-mobile.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/dsh-mobile.apk"
ls -l "$OUT/dsh-mobile.apk"
