package kr.ganga.lesson

/** Which address stays inside, and who may start the microphone. */
class Door(private val origin: String) {
    /**
     * WebView hands an address over as Chromium has written it anew, so the slash after the port decides alone:
     * neither `<origin>.other` nor `<origin>@other` has it.
     */
    fun inside(url: String) = url.startsWith("$origin/")

    /** Without this file the page may stand there empty. An answer under `/api/` is the page's own business. */
    fun part(url: String) = inside(url) && !url.startsWith("$origin/api/")

    /** The page itself, wherever in it he stands. */
    fun page(url: String) = url.substringBefore('#') == "$origin/"

    /** The rest goes to the browser, but never `intent:`, `file:` or the like: they would reach into the phone. */
    fun forBrowser(url: String) = !inside(url) && (url.startsWith("https://") || url.startsWith("http://"))

    /** The page, and no frame within it. */
    fun mayHear(asker: String, main: Boolean) = main && asker.removeSuffix("/") == origin
}
