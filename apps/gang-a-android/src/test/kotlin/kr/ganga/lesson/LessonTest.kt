package kr.ganga.lesson

import android.Manifest.permission.RECORD_AUDIO
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.ComponentInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.graphics.Insets
import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Bundle
import android.os.Looper
import android.provider.MediaStore
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsets.Type
import android.view.WindowManager.LayoutParams
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.TextView
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptExecutionException
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.WebViewOutcomeReceiver
import java.io.File
import java.time.Duration
import java.util.Date
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowActivity
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.shadows.ShadowToast
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

private const val HOME = "${BuildConfig.ORIGIN}/"
private const val TRIAL = BuildConfig.BUILD_TYPE == "trial"

/** Keeps what the app told the system about the recent apps; Robolectric itself forgets it. */
@Implements(Activity::class)
class SeesRecents : ShadowActivity() {
    var pictured = true

    @Implementation fun setRecentsScreenshotEnabled(enabled: Boolean) { pictured = enabled }
}

/** Robolectric's WebView has no bridge of its own: here it has one, and what the app hands to it is kept. */
@Implements(WebViewFeature::class, isInAndroidSdk = false)
class HasBridge {
    companion object {
        @JvmStatic @Implementation fun isFeatureSupported(feature: String): Boolean = feature == WebViewFeature.WEB_MESSAGE_LISTENER
    }
}

@Implements(WebViewCompat::class, isInAndroidSdk = false)
class KeepsBridge {
    companion object {
        var called = ""
        var rules = setOf<String>()
        var app: WebViewCompat.WebMessageListener? = null

        @JvmStatic @Implementation
        fun addWebMessageListener(view: WebView, jsObjectName: String, allowedOriginRules: Set<String>, listener: WebViewCompat.WebMessageListener) {
            called = jsObjectName
            rules = allowedOriginRules
            app = listener
        }
    }
}

private class Answers : JavaScriptReplyProxy() {
    val told = mutableListOf<String>()
    override fun postMessage(message: String) { told += message }
    override fun postMessage(arrayBuffer: ByteArray) = Unit
    override fun executeJavaScript(script: String, receiver: WebViewOutcomeReceiver<String, JavaScriptExecutionException>?) = Unit
}

private class Request(private val url: String, private val main: Boolean = true) : WebResourceRequest {
    override fun getUrl(): Uri = Uri.parse(url)
    override fun isForMainFrame() = main
    override fun isRedirect() = false
    override fun hasGesture() = true
    override fun getMethod() = "GET"
    override fun getRequestHeaders() = emptyMap<String, String>()
}

private class Hear(private val who: String, private vararg val what: String = arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) : PermissionRequest() {
    var answer: String? = null
    override fun getOrigin(): Uri = Uri.parse(who)
    override fun getResources() = arrayOf(*what)
    override fun grant(resources: Array<out String>) { answer = "granted" }
    override fun deny() { answer = "denied" }
}

private class Wish(private val camera: Boolean) : FileChooserParams() {
    override fun getMode() = FileChooserParams.MODE_OPEN
    override fun getAcceptTypes() = arrayOf("image/*")
    override fun isCaptureEnabled() = camera
    override fun getTitle() = null
    override fun getFilenameHint() = null
    override fun createIntent() = Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
}

@RunWith(RobolectricTestRunner::class)
@Config(shadows = [HasBridge::class, KeepsBridge::class], instrumentedPackages = ["androidx.webkit"])
class LessonTest {
    private val run = Robolectric.buildActivity(Lesson::class.java).setup()
    private val lesson = run.get()
    private val page = lesson.findViewById<WebView>(R.id.page)
    private val notice = lesson.findViewById<View>(R.id.notice)
    private val way = shadowOf(page).webViewClient
    private val device = shadowOf(page).webChromeClient

    private fun pass(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))
    private fun fails() = way.onReceivedError(page, Request(HOME), null)
    private fun misses(part: String) = way.onReceivedError(page, Request(HOME + part, main = false), null)
    private fun comes() { way.onPageStarted(page, HOME, null); way.onPageCommitVisible(page, HOME); way.onPageFinished(page, HOME) }
    private val answers = Answers()
    private fun says(message: String, from: String = BuildConfig.ORIGIN, main: Boolean = true) {
        KeepsBridge.app!!.onPostMessage(page, WebMessageCompat(message), Uri.parse(from), main, answers)
        pass(0)
    }
    private fun speaks(talk: Int) = says("""{"do":"start","talk":$talk,"language":"ko-KR"}""")
    /** What the page says when the app asks it whether it stands. */
    private fun stands(answer: String) = shadowOf(page).lastEvaluatedJavascriptCallback?.onReceiveValue(answer)
    /** Android's own reader of the rules for clear text, on the manifest that is built into the app. */
    private fun clear(host: String): Boolean {
        val given = ReflectionHelpers.callConstructor(Class.forName("android.security.net.config.ManifestConfigSource"), ClassParameter.from(Context::class.java, lesson))
        val rules = ReflectionHelpers.callConstructor(Class.forName("android.security.net.config.ApplicationConfig"), ClassParameter(Class.forName("android.security.net.config.ConfigSource"), given))
        return ReflectionHelpers.callInstanceMethod(rules, "isCleartextTrafficPermitted", ClassParameter.from(String::class.java, host))
    }
    private fun words() = lesson.findViewById<TextView>(R.id.what).text.toString()

    /** FileProvider keeps its folder for the life of the process; here each test is a new phone with a folder of its own. */
    @Before fun aNewPhone() = ReflectionHelpers.getStaticField<HashMap<*, *>>(FileProvider::class.java, "sCache").clear()

    @Test fun a1_oneTapOpensThePage() {
        assertEquals(HOME, shadowOf(page).lastLoadedUrl)
        assertFalse(way.shouldOverrideUrlLoading(page, Request("$HOME#/3")))
    }

    @Test fun a2_anotherLinkGoesToTheBrowserAndNothingElseLeaves() {
        assertTrue(way.shouldOverrideUrlLoading(page, Request("https://other.invalid/a")))
        val sent = shadowOf(lesson).nextStartedActivity
        assertEquals("https://other.invalid/a", sent.dataString)
        assertEquals(Intent.ACTION_VIEW, sent.action)
        assertTrue(way.shouldOverrideUrlLoading(page, Request("intent://x#Intent;end")))
        assertTrue(way.shouldOverrideUrlLoading(page, Request("https://other.invalid/frame", main = false)))
        assertNull(shadowOf(lesson).nextStartedActivity)
    }

    @Test fun a2_nothingIsFetchedFromAnotherAddress() {
        fun answer(url: String) = way.shouldInterceptRequest(page, Request(url, main = false))?.statusCode
        val port = BuildConfig.ORIGIN.dropLast(1) + "5/x.js"
        val other = listOf("https://other.invalid/x.js", "http://other.invalid/x.png", "http://10.0.2.2:18444/x.png", port)
        assertEquals(other.map { 403 }, other.map(::answer))
        assertEquals("a sheet he photographed is a blob", listOf(null, null, null, null), listOf(HOME, "${HOME}page.js", "blob:${HOME}1", "data:,x").map(::answer))
    }

    @Test fun a3_theMicrophoneIsAskedForAtItsFirstUseAndOnlyForThePage() {
        val asked = listOf(Hear("https://other.invalid/"), Hear(HOME), Hear(HOME, PermissionRequest.RESOURCE_VIDEO_CAPTURE)).onEach(device::onPermissionRequest)
        assertEquals("WebView itself gets no device, not even for the page", listOf("denied", "denied", "denied"), asked.map { it.answer })
        val start = """{"do":"start","talk":1,"language":"ko-KR"}"""
        says(start, from = "https://other.invalid")
        says(start, main = false)
        assertNull("nothing was asked of him yet", shadowOf(lesson).lastRequestedPermission)

        says(start)
        assertEquals(listOf(RECORD_AUDIO), shadowOf(lesson).lastRequestedPermission.requestedPermissions.toList())
        assertNull("nothing listens before he allows it", ShadowSpeechRecognizer.getLatestSpeechRecognizer())
        lesson.onRequestPermissionsResult(shadowOf(lesson).lastRequestedPermission.requestCode, arrayOf(RECORD_AUDIO), intArrayOf(PackageManager.PERMISSION_GRANTED))
        assertFalse(shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).isDestroyed)
    }

    @Test fun a3_eachTalkGetsHisNoAlsoWhenAndroidSaysItAtOnce() {
        speaks(1)
        lesson.onRequestPermissionsResult(shadowOf(lesson).lastRequestedPermission.requestCode, arrayOf(RECORD_AUDIO), intArrayOf(PackageManager.PERMISSION_DENIED))
        // For Android the first question is still open here, so it answers these two within the call.
        speaks(2)
        speaks(3)
        assertEquals((1..3).map { """{"talk":$it,"is":"error","kind":"refused"}""" }, answers.told)
    }

    @Test fun a4_theNoticeSaysWhatIsAway() {
        val lines = lesson.getSystemService(ConnectivityManager::class.java)
        fails()
        assertEquals(lesson.getString(R.string.tailscale), words())

        val on = ShadowNetworkCapabilities.newInstance()
        shadowOf(on).addTransportType(NetworkCapabilities.TRANSPORT_VPN)
        shadowOf(lines).setNetworkCapabilities(lines.activeNetwork, on)
        fails()
        assertEquals(lesson.getString(R.string.server), words())
        way.onReceivedHttpError(page, Request(HOME), WebResourceResponse("", "", 403, "no", emptyMap(), null))
        assertEquals(lesson.getString(R.string.login), words())

        shadowOf(lines).setActiveNetworkInfo(null)
        fails()
        assertEquals(lesson.getString(R.string.line), words())
    }

    @Test fun a5_theNoticeComesOnlyForThePageItselfAndGoesWithIt() {
        comes()
        misses("api/x")
        way.onReceivedHttpError(page, Request("${HOME}api/x", main = false), WebResourceResponse("", "", 500, "x", emptyMap(), null))
        assertEquals(View.GONE, notice.visibility)
        fails()
        way.onPageCommitVisible(page, HOME)
        assertEquals("the error page of WebView stays covered", View.VISIBLE, notice.visibility)
        assertEquals("WebView reports only a visible page", View.VISIBLE, page.visibility)
        lesson.findViewById<View>(R.id.again).performClick()
        assertEquals(1, shadowOf(page).reloadInvocations)
        way.onPageCommitVisible(page, HOME)
        way.onPageFinished(page, HOME)
        assertEquals("also when it is told late, after the next try began", View.VISIBLE, notice.visibility)
        comes()
        assertEquals(View.GONE, notice.visibility)
    }

    @Test fun a7_itComesBackByItself() {
        fails()
        pass(6)
        assertEquals(1, shadowOf(page).reloadInvocations)
        comes()
        assertEquals(View.GONE, notice.visibility)
        pass(60)
        assertEquals("an open page is left alone", 1, shadowOf(page).reloadInvocations)
        fails()
        run.pause().stop()
        pass(60)
        assertEquals("nothing runs while he does not look", 1, shadowOf(page).reloadInvocations)
        run.start()
        pass(0)
        assertEquals("back from the Tailscale app it tries at once", 2, shadowOf(page).reloadInvocations)
    }

    @Test fun a8_aFoldATurnAndTheNightKeepThePage() {
        comes()
        run.configurationChange(Configuration(lesson.resources.configuration).apply {
            screenWidthDp = 374; screenHeightDp = 360; smallestScreenWidthDp = 360; densityDpi = 340
            orientation = Configuration.ORIENTATION_LANDSCAPE
            uiMode = Configuration.UI_MODE_NIGHT_YES or Configuration.UI_MODE_TYPE_NORMAL
            fontScale = 1.3f
        })
        assertSame(lesson, run.get())
        assertSame(page, run.get().findViewById<WebView>(R.id.page))
        assertEquals(0, shadowOf(page).reloadInvocations)
        val kept = lesson.packageManager.getActivityInfo(lesson.componentName, 0).configChanges
        val fold = ActivityInfo.CONFIG_SCREEN_SIZE or ActivityInfo.CONFIG_SMALLEST_SCREEN_SIZE or ActivityInfo.CONFIG_SCREEN_LAYOUT or ActivityInfo.CONFIG_DENSITY or ActivityInfo.CONFIG_ORIENTATION or ActivityInfo.CONFIG_UI_MODE
        assertEquals(fold, kept and fold)
    }

    @Test fun a9_backIsHeldOnlyWhileThePageHasAStep() {
        comes()
        assertFalse(lesson.holdsBack)
        shadowOf(page).pushEntryToHistory(HOME)
        shadowOf(page).pushEntryToHistory("$HOME#/3")
        way.doUpdateVisitedHistory(page, "$HOME#/3", false)
        assertTrue(lesson.holdsBack)
        fails()
        assertFalse("from the notice, back leads home", lesson.holdsBack)
    }

    @Config(shadows = [SeesRecents::class])
    @Test fun a10_noPupilInTheRecentAppsOrTheLog() {
        assertFalse((shadowOf(lesson) as SeesRecents).pictured)
        assertTrue("the console stays out of the log", device.onConsoleMessage(null))
    }

    @Test fun a11_thePhotoComesFromTheCameraOrHisChoice() {
        val got = mutableListOf<List<Uri>?>()
        val answer = ValueCallback<Array<Uri>> { got += it?.toList() }

        assertTrue(device.onShowFileChooser(page, answer, Wish(camera = true)))
        val first = shadowOf(lesson).nextStartedActivityForResult
        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, first.intent.action)
        @Suppress("DEPRECATION") val place = first.intent.getParcelableExtra<Uri>(MediaStore.EXTRA_OUTPUT)!!
        assertEquals("content", place.scheme)
        shadowOf(lesson).receiveResult(first.intent, Activity.RESULT_OK, null)
        assertEquals(listOf(place), got.last())

        device.onShowFileChooser(page, answer, Wish(camera = true))
        shadowOf(lesson).receiveResult(shadowOf(lesson).nextStartedActivityForResult.intent, Activity.RESULT_CANCELED, null)
        assertEquals("given up is an answer too", listOf(listOf(place), null), got)

        device.onShowFileChooser(page, answer, Wish(camera = false))
        assertEquals(Intent.ACTION_GET_CONTENT, shadowOf(lesson).nextStartedActivityForResult.intent.action)
    }

    @Test fun a12_theAppHasNoMoreRightsThanItNeeds() {
        val app = lesson.packageManager.getPackageInfo(lesson.packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()))
        // The last one is AndroidX's own, held by this app towards itself.
        val rights = setOf("android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", RECORD_AUDIO, "${lesson.packageName}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
        assertEquals(rights, app.requestedPermissions!!.toSet())
        val flags = app.applicationInfo!!.flags
        assertEquals(0, flags and (ApplicationInfo.FLAG_ALLOW_BACKUP or ApplicationInfo.FLAG_DEBUGGABLE or ApplicationInfo.FLAG_USES_CLEARTEXT_TRAFFIC))
        assertEquals(36, app.applicationInfo!!.targetSdkVersion)
        val all = lesson.packageManager.getPackageInfo(lesson.packageName, PackageManager.PackageInfoFlags.of((PackageManager.GET_ACTIVITIES or PackageManager.GET_RECEIVERS or PackageManager.GET_SERVICES or PackageManager.GET_PROVIDERS).toLong()))
        val open = listOf<Array<out ComponentInfo>?>(all.activities, all.receivers, all.services, all.providers).flatMap { it?.toList().orEmpty() }.filter { it.exported }
        assertEquals("other apps can start the app and call nothing else", listOf("kr.ganga.lesson.Lesson"), open.map { it.name })
        assertEquals(if (TRIAL) "kr.ganga.lesson.test" else "kr.ganga.lesson", lesson.packageName)
        assertEquals(if (TRIAL) "Gang-A 시험" else "Gang-A", lesson.applicationInfo.loadLabel(lesson.packageManager).toString())
        assertFalse(page.settings.allowFileAccess)
        assertFalse(page.settings.allowContentAccess)
        assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, page.settings.mixedContentMode)
    }

    @Test fun a13_aBrokenCertificateIsNeverPassedOver() {
        comes()
        val handler = Shadow.newInstanceOf(SslErrorHandler::class.java)
        val old = SslCertificate("page.invalid", "nobody", Date(0), Date(1))
        way.onReceivedSslError(page, handler, SslError(SslError.SSL_EXPIRED, old, "${HOME}api/x"))
        assertTrue(shadowOf(handler).wasCancelCalled())
        assertEquals("a call of the page keeps the page", View.GONE, notice.visibility)
        way.onReceivedSslError(page, handler, SslError(SslError.SSL_EXPIRED, old, HOME))
        assertEquals(View.VISIBLE, notice.visibility)
        lesson.findViewById<View>(R.id.again).performClick()
        comes()
        assertEquals(View.GONE, notice.visibility)
        way.onReceivedSslError(page, handler, SslError(SslError.SSL_EXPIRED, old, "$HOME#/1/invented"))
        assertEquals("wherever in the page he stands", View.VISIBLE, notice.visibility)
        assertFalse(shadowOf(handler).wasProceedCalled())
    }

    @Test fun a14_aPhotoDoesNotStayOnThePhone() {
        val photos = File(lesson.cacheDir, "photo").apply { mkdirs() }
        val old = File(photos, "old.jpg").apply { writeText("x"); setLastModified(System.currentTimeMillis() - 3_700_000) }
        val sending = File(photos, "sending.jpg").apply { writeText("x") }
        device.onShowFileChooser(page, { }, Wish(camera = true))
        assertEquals("the page may still be sending the last one", listOf(false, true), listOf(old.exists(), sending.exists()))
        sending.setLastModified(System.currentTimeMillis() - 3_700_000)
        run.pause().stop().start()
        assertFalse("the app stayed alive, and he comes back to it", sending.exists())
        val last = File(photos, "last.jpg").apply { writeText("x") }
        Robolectric.buildActivity(Lesson::class.java).create()
        assertFalse(last.exists())
    }

    @Test fun a16_aPageCutHalfWayIsNotThePage() {
        for (part in listOf("page.js", "look.css")) {
            way.onPageStarted(page, HOME, null)
            way.onPageCommitVisible(page, HOME)
            misses("api/x")
            assertEquals("a call is the page's own business", View.GONE, notice.visibility)
            misses(part)
            assertEquals(part, View.VISIBLE, notice.visibility)
            way.onPageFinished(page, HOME)
            assertEquals("WebView calls the empty page finished too", View.VISIBLE, notice.visibility)
            val before = shadowOf(page).reloadInvocations
            pass(6)
            assertEquals("it tries again by itself", before + 1, shadowOf(page).reloadInvocations)
            comes()
            misses(part)
            assertEquals("a whole page is never covered for a part", View.GONE, notice.visibility)
        }
        way.onPageStarted(page, HOME, null)
        way.onReceivedHttpError(page, Request("${HOME}page.js", main = false), WebResourceResponse("", "", 502, "x", emptyMap(), null))
        assertEquals("the service restarts", View.VISIBLE, notice.visibility)
    }

    @Test fun a16_aLoadThatStandsStillBringsTheNoticeAndASlowOneDoesNot() {
        way.onPageStarted(page, HOME, null)
        way.onPageCommitVisible(page, HOME)
        repeat(6) {
            pass(6)
            device.onProgressChanged(page, 30 + it)
        }
        assertEquals("slow", View.GONE, notice.visibility)
        pass(15)
        assertEquals("the line went without a word", View.VISIBLE, notice.visibility)
    }

    @Test fun a16_aPageThatStandsIsNotCoveredHoweverLateItsLastFileIs() {
        way.onPageStarted(page, HOME, null)
        way.onPageCommitVisible(page, HOME)
        pass(6)
        stands("true")
        pass(60)
        assertEquals("he works on it already", View.GONE, notice.visibility)
        assertEquals("his unsent words are still there", 0, shadowOf(page).reloadInvocations)
        misses("fonts/a.woff2")
        assertEquals(View.GONE, notice.visibility)

        way.onPageStarted(page, HOME, null)
        pass(6)
        stands("false")
        pass(6)
        assertEquals("an empty page is none", View.VISIBLE, notice.visibility)
        fails()
        stands("true")
        assertEquals("nor is the error page of WebView", View.VISIBLE, notice.visibility)
    }

    @Test fun a17_hisPlaceComesBackAfterAndroidEndedTheApp() {
        comes()
        shadowOf(page).pushEntryToHistory("$HOME#/1/invented")
        val kept = Bundle()
        run.pause().stop().saveInstanceState(kept)
        fun placeAfter(saved: Bundle) = shadowOf(Robolectric.buildActivity(Lesson::class.java).setup(saved).get().findViewById<WebView>(R.id.page)).lastLoadedUrl
        assertEquals("$HOME#/1/invented", placeAfter(kept))
        assertEquals("only a place in the page", HOME, placeAfter(Bundle().apply { putString("place", "https://other.invalid/") }))
    }

    @Test fun a17_aLostPhotoIsSaid() {
        val photo = File(lesson.cacheDir, "photo").apply { mkdirs() }.let { File(it, "lost.jpg") }
        val anew = shadowOf(Robolectric.buildActivity(Lesson::class.java).setup(Bundle()).get())
        photo.writeText("x")
        anew.callOnActivityResult(1, Activity.RESULT_CANCELED, null)
        assertNull("he took none", ShadowToast.getTextOfLatestToast())
        anew.callOnActivityResult(1, Activity.RESULT_OK, null)
        assertEquals(lesson.getString(R.string.photo_lost), ShadowToast.getTextOfLatestToast())
        assertFalse("nobody will ever fetch it", photo.exists())
    }

    @Test fun a18_theKeyboardMakesThePageSmallerOnce() {
        val room = page.parent as View
        var seen: WindowInsets? = null
        page.setOnApplyWindowInsetsListener { _, insets -> insets.also { seen = it } }
        fun keyboard(height: Int) = room.dispatchApplyWindowInsets(
            WindowInsets.Builder().setInsets(Type.statusBars(), Insets.of(0, 80, 0, 0)).setInsets(Type.navigationBars(), Insets.of(0, 0, 0, 60)).setInsets(Type.ime(), Insets.of(0, 0, 0, height)).build(),
        )
        keyboard(900)
        assertEquals(900, room.paddingBottom)
        assertEquals("WebView is not told, or it would do it again", listOf(0, 0, 80), seen!!.run { listOf(getInsets(Type.ime()).bottom, getInsets(Type.navigationBars()).bottom, getInsets(Type.statusBars()).top) })
        keyboard(0)
        assertEquals(0, room.paddingBottom)
        assertEquals(60, seen!!.getInsets(Type.navigationBars()).bottom)
        val mode = lesson.packageManager.getActivityInfo(lesson.componentName, 0).softInputMode
        assertEquals(LayoutParams.SOFT_INPUT_ADJUST_RESIZE, mode and LayoutParams.SOFT_INPUT_MASK_ADJUST)
    }

    @Test fun a19_theBridgeStandsInOurPageAlone() {
        assertEquals("gangaVoice", KeepsBridge.called)
        assertEquals(setOf(BuildConfig.ORIGIN), KeepsBridge.rules)
    }

    @Test fun a23_onlyTheTrialSpeaksInTheClearAndOnlyWithItsOneHost() {
        val hosts = listOf("127.0.0.1", "127.0.0.2", "a.127.0.0.1", "localhost", "10.0.2.2", "other.invalid", "gang-a.invalid")
        assertEquals(if (TRIAL) listOf("127.0.0.1") else emptyList(), hosts.filter(::clear))
    }

    @Test fun a22_nobodyIsHeardOnceThePageIsHiddenOrGone() {
        shadowOf(lesson.application).grantPermissions(RECORD_AUDIO)
        fun open() = !shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).isDestroyed
        speaks(1)
        assertTrue(open())
        run.pause().stop()
        assertFalse("hidden", open())
        assertEquals(listOf("""{"talk":1,"is":"end"}"""), answers.told)

        run.start().resume()
        speaks(2)
        assertTrue(open())
        way.onPageStarted(page, HOME, null)
        assertFalse("a new document", open())

        speaks(3)
        assertTrue(open())
        run.pause().stop().destroy()
        assertFalse("the end of the app", open())
    }
}
