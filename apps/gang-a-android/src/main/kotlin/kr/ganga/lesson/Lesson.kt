package kr.ganga.lesson

import android.Manifest.permission.RECORD_AUDIO
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Insets
import android.net.ConnectivityManager
import android.net.NetworkCapabilities.TRANSPORT_VPN
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock.uptimeMillis
import android.provider.MediaStore
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsets.Type
import android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
import android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT
import androidx.core.content.FileProvider
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.File

/** The page of the service on the whole screen, and a notice over it while the page is not there. Nothing else. */
class Lesson : Activity() {
    private val door = Door(BuildConfig.ORIGIN)
    private val reach = Reach()
    private lateinit var page: WebView
    private lateinit var notice: View

    /** Where he stood when Android ended the app behind the camera, or when the process that draws the page died. */
    private var place = "${BuildConfig.ORIGIN}/"

    private var asking = false
    private val voice = Voice(this) {
        if (!asking) {
            asking = true // before the question: while an older one is open, Android says no within the call
            requestPermissions(arrayOf(RECORD_AUDIO), HEAR)
        }
    }
    private var chosen: ValueCallback<Array<Uri>>? = null
    private var shot: Uri? = null

    private val back = OnBackInvokedCallback { page.goBack() }
    /** Held only while the page has a step to go back; otherwise the system shows its own way home (predictive back). */
    internal var holdsBack = false
        private set

    private val clock = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            reach.tick(uptimeMillis(), whyNow(null))
            ask()
            if (reach.mayRetry(uptimeMillis())) open() else show()
            clock.postDelayed(this, EVERY)
        }
    }

    @SuppressLint("SetJavaScriptEnabled") // one origin, his own page
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        // The recent apps show no pupil. FLAG_SECURE would also take his own screenshots and the sharing of his screen.
        setRecentsScreenshotEnabled(false)
        setContentView(R.layout.lesson)
        page = findViewById(R.id.page)
        notice = findViewById(R.id.notice)
        findViewById<View>(R.id.again).setOnClickListener { open() }
        WebView.setWebContentsDebuggingEnabled(false)
        page.setBackgroundColor(Color.TRANSPARENT) // the board until the first picture, no white flash
        page.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            // As in the browser: the page's own viewport counts, and two fingers enlarge a sheet.
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
        }
        page.webViewClient = Way()
        page.webChromeClient = Device()
        keepClear(page.parent as View)
        bridge()
        if (saved == null) sweep(0)
        saved?.getString(PLACE)?.let { if (door.inside(it)) place = it }
        open()
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putString(PLACE, page.url ?: place)
    }

    /**
     * The keyboard lies over the window, so the room is made smaller here, for every version of WebView. WebView is not
     * told of it: from version 139 it would make the page smaller by itself, a second time.
     */
    private fun keepClear(room: View) = room.setOnApplyWindowInsetsListener { _, insets ->
        val keys = insets.getInsets(Type.ime()).bottom
        room.setPadding(0, 0, 0, keys)
        if (keys == 0) return@setOnApplyWindowInsetsListener insets
        val bars = insets.getInsets(Type.navigationBars())
        WindowInsets.Builder(insets)
            .setInsets(Type.ime(), Insets.NONE)
            .setInsets(Type.navigationBars(), Insets.of(bars.left, bars.top, bars.right, 0)) // they lie under the keyboard
            .build()
    }

    /** An object in our page alone. `addJavascriptInterface` would hand one to every frame of every address. */
    private fun bridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(page, Voice.NAME, setOf(BuildConfig.ORIGIN)) { _, message, from, main, answer ->
            val text = if (message.type == WebMessageCompat.TYPE_STRING) message.data else null
            if (text != null && door.mayHear(from.toString(), main)) voice.message(text) { answer.postMessage(it) }
        }
    }

    override fun onStart() {
        super.onStart()
        voice.seen = true
        sweep(HOUR) // a marked sheet does not lie on the phone for days because the app stayed alive
        clock.post(tick)
    }

    override fun onStop() {
        clock.removeCallbacks(tick)
        voice.seen = false
        super.onStop()
    }

    override fun onDestroy() {
        voice.drop()
        page.destroy()
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        show()
    }

    /** Loading the same address again could end as a jump within an error page, because the address has a `#`; reload never does. */
    private fun open() {
        reach.begin(uptimeMillis())
        if (door.inside(page.url ?: "")) page.reload() else page.loadUrl(place)
    }

    /**
     * WebView calls a page finished only when its last picture and letter are there, and one of them may never come. So the page
     * itself is asked, more often than [Reach.PATIENCE] lasts: its scripts have run and something stands on it. Then he
     * works on it, and nothing may cover it any more.
     */
    private fun ask() {
        if (reach.whole) return
        page.evaluateJavascript(STANDS) {
            if (it != "true") return@evaluateJavascript
            reach.finished()
            show()
        }
    }

    private fun whyNow(status: Int?): Away {
        val lines = getSystemService(ConnectivityManager::class.java)
        val line = lines.activeNetwork
        return why(status, line != null, lines.getNetworkCapabilities(line)?.hasTransport(TRANSPORT_VPN) == true)
    }

    private fun away(status: Int?) {
        reach.failed(whyNow(status))
        show()
    }

    private fun show() {
        val away = reach.away
        notice.visibility = if (away == null) View.GONE else View.VISIBLE
        page.importantForAccessibility =
            if (away == null) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        val (what, todo) = when (away) {
            Away.LINE -> R.string.line to R.string.line_do
            Away.TAILSCALE -> R.string.tailscale to R.string.tailscale_do
            Away.LOGIN -> R.string.login to R.string.login_do
            Away.SERVER, null -> R.string.server to R.string.server_do
        }
        // Written only when it changes, or a screen reader would read it out at every tick.
        findViewById<TextView>(R.id.what).run { if (text != getString(what)) setText(what) }
        findViewById<TextView>(R.id.todo).setText(todo)

        val dark = away != null || resources.configuration.isNightModeActive
        val icons = APPEARANCE_LIGHT_STATUS_BARS or APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (dark) 0 else icons, icons)

        val hold = away == null && page.canGoBack()
        if (hold == holdsBack) return
        if (hold) onBackInvokedDispatcher.registerOnBackInvokedCallback(PRIORITY_DEFAULT, back)
        else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(back)
        holdsBack = hold
    }

    private inner class Way : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (door.inside(url)) return false
            if (request.isForMainFrame && door.forBrowser(url)) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
                } catch (_: ActivityNotFoundException) {
                    // No browser on this phone: the link does nothing.
                }
            }
            return true
        }

        /**
         * The whole phone lies behind this app, other apps' servers on 127.0.0.1 too, and the page needs none of it. The
         * service's own policy says the same; this holds also when that is missing. Not asked for a socket or a redirect.
         */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (!door.forBrowser(request.url.toString())) null
            else WebResourceResponse("text/plain", "utf-8", 403, "Not here", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        /**
         * A failure brings the notice when it is the page itself or, until the page is whole, one of its parts. Afterwards
         * the page is left alone, or his unsent words would go.
         */
        private fun counts(url: String, main: Boolean) = main || !reach.whole && door.part(url)

        override fun onPageStarted(view: WebView, url: String?, icon: Bitmap?) {
            voice.drop()
            reach.started(uptimeMillis())
        }

        override fun onPageFinished(view: WebView, url: String?) {
            reach.finished()
            show()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError?) {
            if (counts(request.url.toString(), request.isForMainFrame)) away(null)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, answer: WebResourceResponse) {
            if (counts(request.url.toString(), request.isForMainFrame)) away(answer.statusCode)
        }

        /** This one does not say whether it is the page, so its address must. */
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (counts(error.url, door.page(error.url))) away(null)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            reach.visible()
            show()
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) = show()

        /** The process that draws the page died: without this answer the whole app would go with it. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
            recreate()
            return true
        }
    }

    /** A request of the page for a device is denied by WebChromeClient itself: his voice has its bridge, his photo the camera app. */
    private inner class Device : WebChromeClient() {
        /** What the page writes to its console would otherwise stand in the phone's log, names too. */
        override fun onConsoleMessage(message: ConsoleMessage?) = true

        override fun onProgressChanged(view: WebView, percent: Int) = reach.moved(uptimeMillis())

        override fun onShowFileChooser(view: WebView, answer: ValueCallback<Array<Uri>>, wish: FileChooserParams): Boolean {
            chosen?.onReceiveValue(null) // every question gets its answer, or the page can never ask again
            chosen = answer
            shot = null
            val ask = if (wish.isCaptureEnabled) camera() else wish.createIntent()
            try {
                startActivityForResult(ask, PICK)
            } catch (_: ActivityNotFoundException) {
                chosen = null
                return false
            }
            return true
        }
    }

    /** Into our own cache and not into his gallery, which other apps read and the cloud copies. */
    private fun camera(): Intent {
        sweep(HOUR)
        val file = File(photos().apply { mkdirs() }, "${System.currentTimeMillis()}.jpg")
        shot = FileProvider.getUriForFile(this, "$packageName.photo", file)
        return Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot)
    }

    private fun photos() = File(cacheDir, "photo")

    /** The page may still be sending the last photo, so a new one takes away only what is older than an hour. */
    private fun sweep(age: Long) {
        photos().listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() >= age) it.delete() }
    }

    @Deprecated("The way of the plain Activity; the new one needs a library")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        if (request != PICK) return
        val answer = chosen
        chosen = null
        if (answer != null) {
            val given = shot?.let { arrayOf(it) } ?: WebChromeClient.FileChooserParams.parseResult(result, data)
            answer.onReceiveValue(if (result == RESULT_OK) given else null)
        } else if (result == RESULT_OK) {
            // The page that asked is gone with its process, and a new one cannot take the answer.
            sweep(0)
            Toast.makeText(this, R.string.photo_lost, Toast.LENGTH_LONG).show()
        }
    }

    override fun onRequestPermissionsResult(request: Int, names: Array<out String>, results: IntArray) {
        if (request != HEAR) return
        asking = false
        voice.answered(results.firstOrNull() == PERMISSION_GRANTED)
    }

    private companion object {
        const val PLACE = "place"
        const val PICK = 1
        const val HEAR = 2
        const val EVERY = 5_000L
        const val HOUR = 3_600_000L
        const val STANDS = "performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd > 0 && document.body.innerText.trim() !== ''"
    }
}
