# From the unsigned bundle to the teacher's phone

He does this by hand, on his PC. No key and no password ever goes into this repository, a workflow, a chat or a log.
Two keys exist: the **upload key** is his and only proves to Google that the bundle comes from him; the **app signing key**
is made and kept by Google and signs what the phone installs. Names of pages below: Play Console Help, read on 2026-12-25
([signing](https://support.google.com/googleplay/android-developer/answer/9842756),
[internal test](https://support.google.com/googleplay/android-developer/answer/9845334),
[release](https://support.google.com/googleplay/android-developer/answer/9859348)). His console may show them in Korean.

## Where the bundle for the phone is built
Not by a workflow of this repository: it is public, so whoever is signed in to GitHub can download what a run uploads, and whoever
has a bundle can read the address in it. The address leads nowhere outside the tailnet, but it names the owner's network. So there is
no secret `GANGA_ORIGIN` here, in an environment or elsewhere, and there must never be one; a hosted run refuses every address that
is not below `.invalid`. The bundle is built on a machine of his own that has the Android tools (`build.gradle.kts` names the
versions; their licences are his to accept) or in a private repository of his.

## Once: the upload key
1. A Java development kit gives `keytool` and `jarsigner`; Android Studio is not needed. Its licence is his to accept.
2. In a folder that is in no repository and in no shared drive:
   `keytool -genkeypair -keystore gang-a-upload.p12 -storetype PKCS12 -alias upload -keyalg RSA -keysize 4096 -validity 10000`
   It asks for a password and a name. Google asks for RSA of 2048 bits or more.
3. Keep the file and its password in his password manager, and a second copy of the file on another device.

## Each time
1. **Get it.** On that machine, in a clean checkout of `main`, below `apps/gang-a-android`:
   `GANGA_ORIGIN=https://<host>:8444 GANGA_BUILD=<number> ./bundle.sh`, the address in small letters and without a slash at the end.
   The number must be higher than the last one that Play took. The bundle is `build/outputs/bundle/release/gang-a-android-release.aab`.
   (`gang-a-unsigned-invented-address` of the runs here opens nothing.)
2. **Sign it:** `jarsigner -keystore gang-a-upload.p12 -sigalg SHA256withRSA -digestalg SHA-256 gang-a-android-release.aab upload`
3. **Look:** `jarsigner -verify gang-a-android-release.aab` says `jar verified.` A warning that the certificate is self-signed is right.
4. **Upload:** Play Console > Gang-A > Test and release > Testing > Internal testing > **Create new release**. The first time,
   follow the page for Play App Signing and leave the key to Google. Drop the `.aab` under "App bundles", then **Next**, look at
   the errors, and roll the release out.
   Turn "Automatic protection" off if the page offers it: it would add checks of Google's to an app that needs none.
5. **Tester, once:** the same page, tab **Testers** > **Create email list** > his own Google address > tick the list > save >
   **Copy link**. Open the link on the phone, accept, install from Google Play. The first link can take hours; later releases minutes.

An internal test needs no Data safety form. Should Play ask for a privacy policy because of the microphone, that is his to
answer: the app keeps nothing; the phone's speech service, its own or its maker's, hears a talk while it is being spoken.

## The trial app, without Google Play
`kr.ganga.lesson.test`, "Gang-A 시험" (reading: "Gang-A test"), red icon: the same app, but it opens only `http://127.0.0.1:18444`, a page
with an invented class at the other end of the cable (`adb reverse tcp:18444 tcp:18444`). It stands beside the real app and shares
nothing with it. Artifact `gang-a-trial` of any green run, kept for 5 days; the summary of the run names the digests to compare.
Its key was thrown away, so the next trial app goes on only after this one was removed. It never goes to Play.

## First minutes on the phone
What no test here can show. Each line: do it, and what he should see.
1. **Talk**, say two sentences with a pause between: the phone asks once for the microphone, then both sentences stand there as text.
2. Say nothing after "Talk"; then again in flight mode: each time a word on why nothing is written, never a silent key.
3. Talk, and press Home while speaking: the green microphone dot of the phone goes out at once.
4. Write a thought, open and on the cover: the field stands just above the keyboard, no empty strip between, none below afterwards.
5. **Photo** of a sheet: the camera opens, and the sheet stands in the page. In the recent apps there is no picture of the page.
6. Turn Tailscale off and open the app: "Tailscale is off". Turn it on and come back: the page opens by itself.
7. Fold, unfold, turn: the same pupil, the same words half written, nothing under the bars or the camera hole.
8. Swipe back in a pupil's page: one step back. On the first page: home, with the phone's own preview.
9. Developer options, "Don't keep activities" on, take a photo: the same pupil again, and "The photo was lost". Then turn it off.
10. Press a link to another site, if a page has one: it opens in the browser, not in the app.

## When the upload key is lost, or somebody else may have it
Nothing is lost on the phone: the app signing key is with Google.
1. Make a new upload key as above, under a new file name.
2. `keytool -export -rfc -keystore gang-a-upload-2.p12 -alias upload -file upload_certificate.pem`
3. Play Console > Gang-A > Protected with Play > Play Store protection > **Manage Play app signing** > "Upload key certificate" >
   **Request upload key reset**: give the reason, upload `upload_certificate.pem`, **Request**.
4. Wait until Google confirms, then sign with the new key. The old one is refused from then on.

If the Google account itself is lost, so is the app: 2-Step Verification, and recovery codes on paper.
