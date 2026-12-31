#!/usr/bin/env bash
# emulator.sh <apk> <directory for pictures>: starts one emulated phone on GitHub's hosted machine and runs emulator.py on it.
# The phone is the highest Android that Google offers as finished (no beta) and without an account. The size is that of the Z Flip6.
set -euo pipefail
api=37.2
apk=$(realpath "$1")
mkdir -p "$2" && out=$(realpath "$2")
cd "$(dirname "$0")"

[[ -e /dev/kvm ]] || { echo 'This machine has no /dev/kvm: without it Android needs far longer than the job may take.' >&2; exit 1; }
sudo chmod 666 /dev/kvm
echo "$(nproc) processors, $(free -m | awk '/Mem:/ { print $2 }') MB"

# No answer is given to a question for a licence: what the makers of the image have not accepted is not installed.
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --install emulator "system-images;android-$api;google_apis;x86_64" </dev/null 2>&1 | tr '\r' '\n' | grep -v '^\[' | tail -n 15 || true
image=system-images/android-$api/google_apis/x86_64
[[ -x $ANDROID_HOME/emulator/emulator && -f $ANDROID_HOME/$image/system.img ]] || { echo 'The emulator or its Android was not installed; the reason stands above.' >&2; exit 1; }

# The emulator refuses to start with less than 7.4 GB for the phone's storage. This machine lives for one job, and nobody builds
# native code on it: what is not needed makes room.
room() { df --output=avail -BG "$RUNNER_TEMP" | tail -n 1 | tr -dc 0-9; }
if (($(room) < 10)); then sudo rm -rf "$ANDROID_HOME/ndk" /usr/share/swift /usr/local/.ghcup; fi
echo "$(room) GB free"

export ANDROID_AVD_HOME
ANDROID_AVD_HOME=$(mktemp -d -p "$RUNNER_TEMP")
avd=$ANDROID_AVD_HOME/phone.avd
mkdir "$avd"
printf '%s\n' avd.ini.encoding=UTF-8 "path=$avd" "target=android-$api" >"$ANDROID_AVD_HOME/phone.ini"
printf '%s\n' avd.ini.encoding=UTF-8 AvdId=phone PlayStore.enabled=false abi.type=x86_64 hw.cpu.arch=x86_64 "hw.cpu.ncore=$(nproc)" \
  hw.ramSize=3072 disk.dataPartition.size=4G hw.gpu.enabled=yes hw.gpu.mode=swiftshader_indirect hw.keyboard=no hw.mainKeys=no \
  hw.lcd.width=1080 hw.lcd.height=2640 hw.lcd.density=420 hw.initialOrientation=portrait hw.audioInput=no hw.audioOutput=no \
  hw.camera.back=none hw.camera.front=none tag.id=google_apis "image.sysdir.1=$image/" >"$avd/config.ini"

"$ANDROID_HOME/emulator/emulator" -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect >"$out/emulator.log" 2>&1 &
phone=$!
trap 'kill $phone 2>/dev/null || true' EXIT
adb=$ANDROID_HOME/platform-tools/adb
for ((i = 0; i < 210; i++)); do
  kill -0 $phone 2>/dev/null || { tail -n 30 "$out/emulator.log" >&2; echo 'The emulator ended by itself.' >&2; exit 1; }
  [[ $(timeout 10 "$adb" shell getprop sys.boot_completed 2>/dev/null || true) == 1* ]] && break
  sleep 2
done
((i < 210)) || { tail -n 30 "$out/emulator.log" >&2; echo 'Android did not start within the time.' >&2; exit 1; }
echo "Android $("$adb" shell getprop ro.build.version.release) (API $("$adb" shell getprop ro.build.version.sdk)) after $SECONDS seconds"

PATH=$(dirname "$adb"):$PATH python3 -I emulator.py "$apk" "$out"
