#!/usr/bin/env bash
# Builds the trial app `kr.ganga.lesson.test` and signs it with a key that lives only as long as this script. Gradle is never
# told of that key, so neither is the release bundle. Then it reads the finished file, not the build script, and prints what the
# installing side compares. `trial.sh --look <apk>` only reads.
set -euo pipefail
export LC_ALL=C.UTF-8 # one order when sorting, on every machine
cd "$(dirname "$0")"
tools=${ANDROID_HOME:?}/build-tools/36.0.0
origin=http://127.0.0.1:18444
rights='android.permission.ACCESS_NETWORK_STATE android.permission.INTERNET android.permission.RECORD_AUDIO kr.ganga.lesson.test.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'

is() { [[ $2 == "$3" ]] || { echo "$1 is '$2' and must be '$3'" >&2; exit 1; }; }

look() {
  local apk=$1 badge tree signers has addresses out parts
  badge=$("$tools/aapt2" dump badging "$apk")
  tree=$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$apk")
  signers=$("$tools/apksigner" verify --print-certs "$apk" | sed -n 's/.*certificate SHA-256 digest: //p' | sort -u)
  is 'the number of signers' "$(grep -c . <<<"$signers")" 1
  is 'the package' "$(sed -n "s/^package: name='\([^']*\)'.*/\1/p" <<<"$badge")" kr.ganga.lesson.test
  is 'the label' "$(sed -n "s/^application-label:'\(.*\)'$/\1/p" <<<"$badge")" 'Gang-A 시험'
  has=$(sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" <<<"$badge" | sort | paste -sd' ')
  is 'the permissions' "$has" "$rights"
  if grep -E ':(debuggable|testOnly|usesCleartextTraffic|allowBackup)\([^)]*\)=true|sharedUserId' <<<"$tree"; then echo 'the manifest says what it must not' >&2; exit 1; fi
  parts=$(awk '/:name\(/ { split($0, q, "\""); name = q[2] } /:exported\([^)]*\)=true/ { print name }' <<<"$tree" | paste -sd' ')
  is 'what other apps can call' "$parts" kr.ganga.lesson.Lesson
  # Every address with a port that the code knows. The address of the release would stand here too.
  addresses=$(unzip -p "$apk" 'classes*.dex' | LC_ALL=C grep -aoE 'https?://[A-Za-z0-9.-]+:[0-9]+' | sort -u | paste -sd' ')
  is 'the origin' "$addresses" "$origin"
  out="sha256 of the APK          $(sha256sum "$apk" | cut -d' ' -f1)
sha256 of the certificate  $signers
package                    kr.ganga.lesson.test
versionCode                $(sed -n "s/.* versionCode='\([0-9]*\)'.*/\1/p" <<<"$badge")
permissions                $has
origin                     $addresses
exported                   $parts"
  echo "$out"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then printf '### The trial app\n```\n%s\n```\n' "$out" >>"$GITHUB_STEP_SUMMARY"; fi
}

if [[ ${1:-} == --look ]]; then look "$2"; exit; fi

./gradlew assembleTrial
raw=(build/outputs/apk/trial/*-unsigned.apk)
apk=build/outputs/trial/gang-a-trial.apk
mkdir -p "$(dirname "$apk")"
key=$(mktemp -d)
trap 'rm -rf "$key"' EXIT
openssl rand -hex 32 >"$key/word"
"$JAVA_HOME/bin/keytool" -genkeypair -keystore "$key/key.p12" -storetype PKCS12 -storepass:file "$key/word" -alias trial \
  -keyalg RSA -keysize 3072 -validity 365 -dname 'CN=Gang-A trial'
"$tools/apksigner" sign --ks "$key/key.p12" --ks-pass "file:$key/word" --ks-key-alias trial --v4-signing-enabled false --out "$apk" "${raw[0]}"
rm -rf "$key"
look "$apk"
