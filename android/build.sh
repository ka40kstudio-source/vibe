#!/usr/bin/env bash
# Сборка Pulse.apk. Нужны пакеты: aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 и JDK.
# Ключ подписи берётся из $KEYSTORE (пароль $KEYSTORE_PASS) и в репозиторий не кладётся.
set -euo pipefail
cd "$(dirname "$0")"
JAR=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
: "${KEYSTORE:?укажите путь к ключу подписи}" "${KEYSTORE_PASS:?укажите пароль ключа}"
out=$(mktemp -d)
mkdir -p "$out/gen" "$out/classes" "$out/dex"
aapt package -f -m -J "$out/gen" -M AndroidManifest.xml -S res -I "$JAR"
javac -source 8 -target 8 -nowarn -encoding utf-8 -bootclasspath "$JAR" -d "$out/classes" $(find src "$out/gen" -name '*.java')
dalvik-exchange --dex --output="$out/dex/classes.dex" "$out/classes"
aapt package -f -M AndroidManifest.xml -S res -I "$JAR" -F "$out/unsigned.apk"
(cd "$out/dex" && aapt add "$out/unsigned.apk" classes.dex >/dev/null)
zipalign -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --min-sdk-version 24 --out "${1:-../web/public/Pulse.apk}" "$out/aligned.apk"
echo "Готово: ${1:-../web/public/Pulse.apk}"
