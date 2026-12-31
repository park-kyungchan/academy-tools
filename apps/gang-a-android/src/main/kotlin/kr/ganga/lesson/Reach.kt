package kr.ganga.lesson

enum class Away { LINE, TAILSCALE, SERVER, LOGIN }

/** Why the page is not there. [status] is the HTTP answer, or null when none came. */
fun why(status: Int?, line: Boolean, tailnet: Boolean) = when {
    status == 401 || status == 403 -> Away.LOGIN
    status != null -> Away.SERVER
    !line -> Away.LINE
    !tailnet -> Away.TAILSCALE
    else -> Away.SERVER
}

/**
 * Whether the page or the notice is on top. WebView also reports its own error page as "visible" and "finished", and it
 * reports failure and picture in no promised order; so a try that failed once stays failed until the next [begin].
 */
class Reach {
    var away: Away? = null
        private set
    /** The page and all its parts are there. Until then a missing part counts as a missing page: it would stand there empty. */
    var whole = false
        private set
    private var failed = false
    private var started = false
    private var since = 0L

    /** A try of ours. What WebView still reports of the last one does not count for it: that comes before [started]. */
    fun begin(now: Long) {
        started = false
        whole = false
        failed = false
        since = now
    }

    /** A new document has taken the place of the old one, by our try or because the page loads itself anew. */
    fun started(now: Long) {
        started = true
        whole = false
        since = now
    }

    /** Something came in: a slow line is not a dead one. */
    fun moved(now: Long) {
        since = now
    }

    fun failed(reason: Away) {
        failed = true
        away = reason
    }

    fun visible() {
        if (started && !failed) away = null
    }

    fun finished() {
        if (!started || failed) return
        whole = true
        away = null
    }

    /** A try in which nothing moves any more, as when Tailscale is off: the notice comes, but the try may still win. */
    fun tick(now: Long, reason: Away) {
        if (!whole && away == null && now - since >= PATIENCE) away = reason
    }

    /** A try that is still on its way is left alone for a while, or a slow line would never get through. */
    fun mayRetry(now: Long) = away != null && (failed || now - since >= HANGS)

    companion object {
        const val PATIENCE = 8_000L
        const val HANGS = 30_000L
    }
}
