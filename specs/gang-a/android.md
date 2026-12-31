# `[draft]` Palantir Gang-A: the Android shell

## Purpose

`apps/gang-a-android/` is the app `Gang-A` (`kr.ganga.lesson`) on the internal testing track of Google Play. One tap opens the page of the service
(`service.md`) on the whole screen. It has no screen of its own but one notice, no key, and it keeps no data of a pupil itself; what the page keeps
(waiting taps) lies in the app's own storage and leaves the phone in no backup.

## Decision: an own WebView, not a Trusted Web Activity

- The reason first supposed is wrong. Chrome fetches `<origin>/.well-known/assetlinks.json` **from the phone itself**, without cookies, and not through Google's servers ([source](https://github.com/chromium/chromium/blob/main/components/content_relationship_verification/digital_asset_links_handler.cc), `GetUrlForAssetLinks`). In the tailnet it could be verified, so no address bar would stay.
- It loses for other reasons. Its window belongs to Chrome: the shell cannot keep the page out of the recent apps, cannot put its own notice over a failed load, and another origin opens inside with a bar ([guide](https://developer.chrome.com/docs/android/trusted-web-activity/multi-origin)). It would also tie the service to Google's signing key through that file.
- Whether speech runs inside a WebView was read in Chromium's source only; nobody has heard it. So the shell brings its own, the platform's `SpeechRecognizer` ([reference](https://developer.android.com/reference/android/speech/SpeechRecognizer)), over a bridge that stands in our origin alone ([`addWebMessageListener`](https://developer.android.com/reference/androidx/webkit/WebViewCompat)); `addJavascriptInterface` would stand in every frame. That bridge is the reason for the library `androidx.webkit`.
- What WebView costs: no `Notification` and no `devicePosture`. The device port then says "not here" and `fold: "unknown"`, so the page does not know the half fold.

## Requirements

- R1: The app opens the one origin it was built with; an address of that origin stays inside. Tests: `a1_oneTapOpensThePage`, `a1_onlyTheOneOriginStaysInside`.
- R2: Another `http(s)` link goes to the browser; any other scheme, goes nowhere. Whatever the page fetches from another `http(s)` address, another port or a frame too, gets an empty 403 from the shell and never leaves the phone. WebView does not ask the app about a web socket or the target of a redirect; there the service's content security policy stands alone (`service/gate.ts`, `default-src 'none'`). Tests: `a2_anotherLinkGoesToTheBrowserAndNothingElseLeaves`, `a2_onlyAWebAddressGoesToTheBrowser`, `a2_nothingIsFetchedFromAnotherAddress`.
- R3: WebView gets no device: each of its requests is denied. Only the page itself, no frame in it, starts the microphone, over the bridge. The phone's question comes at the first use, and his no reaches the page. Tests: `a3_theMicrophoneIsAskedForAtItsFirstUseAndOnlyForThePage`, `a3_onlyThePageItselfIsHeard`, `a3_heIsAskedAtTheFirstWordAndHisNoIsSaid`, `a3_eachTalkGetsHisNoAlsoWhenAndroidSaysItAtOnce`.
- R4: The notice names one of four reasons in Korean and English: no internet, Tailscale is off, the server is away, this login may not enter (401, 403). Tests: `a4_theNoticeSaysWhatIsAway`, `a4_eachReasonHasItsOwnWords`.
- R5: It comes when the page itself fails, never for a call of the page (`/api/`), covers WebView's own error page, also when that is told late, and goes when the page is visible. "Again" tries at once. Tests: `a5_theNoticeComesOnlyForThePageItselfAndGoesWithIt`, `a5_theErrorPageOfWebViewIsNotThePage`.
- R6: A try in which nothing moves for 8 seconds brings the notice and may still succeed. Tests: `a6_aTryThatHangsBringsTheNoticeAndMayStillWin`.
- R7: While the notice is seen, the app tries again every 5 seconds and when he comes back to it; a try under way is left alone until nothing has moved for 30 seconds; an open page is never loaded anew. Tests: `a7_itComesBackByItself`, `a7_aFailedTryIsRepeatedAndOneOnItsWayIsNot`.
- R8: Folding, turning, another size, dark colours and larger letters keep the page as it is. Tests: `a8_aFoldATurnAndTheNightKeepThePage`.
- R9: Back goes one step back in the page; without such a step, and on the notice, it is the system's own gesture home. Tests: `a9_backIsHeldOnlyWhileThePageHasAStep`.
- R10: The recent apps show no picture of the page, and what the page writes to its console does not reach the phone's log. Tests: `a10_noPupilInTheRecentAppsOrTheLog`.
- R11: A photo comes from the camera app when the page asks for the camera, else from his choice; giving up is an answer too. Tests: `a11_thePhotoComesFromTheCameraOrHisChoice`.
- R12: Rights: internet, network state, microphone; no camera, no notification. No backup, no clear text, no debugging, no file or content address; other apps can start the one activity and call nothing else; target API 36. Tests: `a12_theAppHasNoMoreRightsThanItNeeds`.
- R13: A certificate that does not hold is never passed over, and he sees the notice wherever in the page he stands. Tests: `a13_aBrokenCertificateIsNeverPassedOver`, `a13_thePageIsKnownWhereverInItHeStands`.
- R14: A photo lies in the app's cache only, never in the gallery; it goes at the next fresh start and, once it is an hour old, at the next photo or when he comes back to the app. Tests: `a14_aPhotoDoesNotStayOnThePhone`.
- R15: The build refuses an address that is not `https://host[:port]` and does not print it. Test: `apps/gang-a-android/refuses.sh`, a step of the workflow.
- R24: No run of a workflow makes, prints or uploads the real address of the page: the workflow names no secret, and the build refuses in a hosted run (`GITHUB_ACTIONS`) every address that is not below `.invalid`. The bundle for his phone is built outside this repository (`sign.md`). Test: `apps/gang-a-android/refuses.sh`.
- R16: The page is there only when its parts are (every file of the origin outside `/api/`): a part that fails before then brings the notice as R5; a whole page is never covered for a part. WebView's "finished" waits for the last picture and font, so every 5 seconds the shell also asks the page itself: once its scripts have run and text stands on it, it is whole. So the page must show some text as soon as its script has run. Tests: `a16_aPageThatStandsIsNotCoveredHoweverLateItsLastFileIs`, `a16_aPageCutHalfWayIsNotThePage`, `a16_aLoadThatStandsStillBringsTheNoticeAndASlowOneDoesNot`, `a16_aPageIsThereOnlyWhenItsPartsAre`, `a16_aSlowLineIsNotADeadOne`, `a16_aFileOfThePageIsAPartOfItAndACallIsNot`.
- R17: When Android ended the app, or the process that draws the page died, the page opens at the address where he stood; a photo that came back to nobody is deleted, and he is told to take it again. Tests: `a17_hisPlaceComesBackAfterAndroidEndedTheApp`, `a17_aLostPhotoIsSaid`.
- R18: The keyboard makes the page smaller by its own height, once, with every version of WebView; so the page must keep its text field at a small height. Tests: `a18_theKeyboardMakesThePageSmallerOnce`.
- R19 to R22: The bridge for his voice, below. Tests: `a19_theBridgeStandsInOurPageAlone`, `a20_*`, `a21_*`, `a22_*`.
- R23: The trial app `kr.ganga.lesson.test` ("Gang-A 시험", reading "Gang-A test"; red icon) is the release but for its name, its icon, its origin `http://127.0.0.1:18444` and one rule: clear text to 127.0.0.1 and no other host. The release allows none. Both go through all tests. Tests: `a23_onlyTheTrialSpeaksInTheClearAndOnlyWithItsOneHost`; `trial.sh` reads the finished APK and fails when it is more than this.

## The bridge for his voice

- R19: In our origin, and nowhere else, `window.gangaVoice` exists before the first script of the page runs; it has `postMessage(text)` and `onmessage` (`event.data` is text). Where it does not exist (a browser, a very old WebView) the page stays as it is. Where it exists, `webkitSpeechRecognition` is not used: the shell denies it the microphone. Each message is one JSON object as text.
- R20: The page sends `{"do":"start","talk":1,"language":"ko-KR"}` (or `"en-US"`) and `{"do":"stop","talk":1}`. `talk` is a whole number the page raises by one at each start; every answer carries it, and the page ignores answers with another number than its present one. The shell answers with any number of
  `{"talk":1,"is":"partial","text":"…"}`, the present piece as heard so far, which replaces the partial before it, and `{"talk":1,"is":"final","text":"…"}`, the piece as it stays, which replaces the partial too; the next piece begins empty. Then exactly one last message, after which this talk says nothing more: `{"talk":1,"is":"end"}` or `{"talk":1,"is":"error","kind":"…"}`.
  A talk goes on over his pauses, piece by piece, until `stop` or a silence, which is an `end` when words came before. After `stop` a last `final` may still come, and the last message within about 4 seconds. A partial without its final stays as text: it was heard. A new `start` ends the talk before it (`end`). A message of another form is ignored without an answer.
- R21: `kind` is one of: `refused` (he or the phone does not allow the microphone; he can change it in the settings of the app), `no_line` (the recogniser needs the internet), `nothing_heard`, `busy` (another app or call has the microphone or the recogniser; try again), `not_here` (no recogniser, not this language, or unknown: he types). Text that came before an error stays. In `port.ts`: `refused` is `not_allowed`, `not_here` is `no_such_thing`, the others `failed`; since they come after `voice()` has returned, the page needs a way to be told late.
- R22: The shell hears nobody while the page is hidden (then it says `end`), after a new document or at the end of the app (then nobody is left to tell). It keeps no sound and logs no text. The recogniser on the phone itself is used where there is one that knows the language; otherwise the phone's ordinary one, which may send the sound to its maker, so the page's word on that (R72 of `jobs.md`) stays.

## Interface

- `GANGA_ORIGIN` or `-PgangaOrigin`: the address, by default `https://gang-a.invalid:8444`, which is invented. `GANGA_BUILD` or `-PgangaBuild`: the version number.
- `.github/workflows/gang-a-android.yml` runs lint and the tests, then builds the unsigned bundle in a separate job, because Robolectric fetches an Android image that has no digest here; all else is pinned by digest (`gradle/verification-metadata.xml`). Every run gets the invented address (R24). `sign.md` says how the bundle for his phone is made and signed.
- The same job makes the trial app (`trial.sh`): its key is made in that step and thrown away, so each run has another certificate, and an older trial app must be removed first. The run prints the digests of APK and certificate, package, version, permissions and origin.
- With the label `gang-a-emulator` on the pull request, or by hand, that APK runs on an emulated phone (`trial/emulator.py`): R1, R2, R5, R7, R8, R16, R17, R18, each with a picture.
- The recent apps use `setRecentsScreenshotEnabled(false)` (API 33) instead of `FLAG_SECURE`: his own screenshots and screen sharing go on working and show what he sees; only the small picture in the recent apps is gone.
- Test files: `apps/gang-a-android/src/test/kotlin/kr/ganga/lesson/{Door,Reach,Lesson,Voice}Test.kt`.

## Not included

- Signing, uploading, and any key. A notice on the phone, the half fold, downloads and PDF files inside the app. Android below 13.
