package kr.ganga.lesson

import android.Manifest.permission.RECORD_AUDIO
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONException
import org.json.JSONObject

/**
 * His spoken words as text, through the phone's own recogniser. The messages are those of specs/gang-a/android.md.
 * One talk at a time, and each talk ends with exactly one "end" or "error". No sound is kept, no word is logged.
 * [ask] puts the phone's question for the microphone; its answer comes back through [answered].
 */
class Voice(private val phone: Context, private val ask: () -> Unit) {
    private class Talk(val number: Int, val language: String, val tell: (String) -> Unit) {
        var heard = false
        var stopped = false

        fun say(what: String, more: String = "", value: String = "") {
            val message = JSONObject().put("talk", number).put("is", what)
            if (more != "") message.put(more, value)
            tell(message.toString())
        }
    }

    private var talk: Talk? = null
    private var ear: SpeechRecognizer? = null
    private val clock = Handler(Looper.getMainLooper())
    private val enough = Runnable { end() }

    /** He sees the page. Nobody is heard while he does not, whatever the page asks. */
    var seen = false
        set(value) {
            field = value
            if (!value) end()
        }

    fun message(text: String, tell: (String) -> Unit) {
        val said = try { JSONObject(text) } catch (_: JSONException) { return }
        val number = said.optInt("talk")
        when (said.optString("do")) {
            "start" -> start(Talk(number, said.optString("language"), tell))
            "stop" -> talk?.let { if (it.number == number) stop(it) }
        }
    }

    fun answered(may: Boolean) {
        val now = talk ?: return
        if (ear != null) return
        if (may) open(now, wide = false) else fail(now, REFUSED)
    }

    /** Hears nothing from now on, and says so. */
    fun end() {
        close()?.say("end")
    }

    /** The same without a word: the page that asked is gone. */
    fun drop() {
        close()
    }

    private fun start(now: Talk) {
        end()
        talk = now
        if (!seen) return end()
        if (phone.checkSelfPermission(RECORD_AUDIO) == PERMISSION_GRANTED) open(now, wide = false) else ask()
    }

    /** The last words are still on their way; but not every recogniser answers, so the wait has an end. */
    private fun stop(now: Talk) {
        now.stopped = true
        val listening = ear ?: return end()
        listening.stopListening()
        clock.postDelayed(enough, LAST_WORDS)
    }

    private fun close(): Talk? {
        clock.removeCallbacks(enough)
        ear?.run { cancel(); destroy() }
        ear = null
        return talk.also { talk = null }
    }

    private fun fail(now: Talk, kind: String) {
        close()
        // Silence after his words, or after he pressed stop, is how a talk ends and no failure.
        val natural = if (now.stopped) kind != NO_LINE else now.heard && kind == NOTHING_HEARD
        if (natural) now.say("end") else now.say("error", "kind", kind)
    }

    /** On the phone itself when it can, so that the sound stays there; [wide] is the ordinary recogniser, which may ask its maker. */
    private fun open(now: Talk, wide: Boolean) {
        ear?.destroy()
        ear = null
        val here = !wide && SpeechRecognizer.isOnDeviceRecognitionAvailable(phone)
        val new = when {
            here -> SpeechRecognizer.createOnDeviceSpeechRecognizer(phone)
            SpeechRecognizer.isRecognitionAvailable(phone) -> SpeechRecognizer.createSpeechRecognizer(phone)
            else -> return fail(now, NOT_HERE)
        }
        ear = new
        new.setRecognitionListener(Ear(now, new, here))
        listen(now, new)
    }

    private fun listen(now: Talk, with: SpeechRecognizer) = with.startListening(
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, now.language)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true),
    )

    private inner class Ear(private val now: Talk, private val own: SpeechRecognizer, private val here: Boolean) : RecognitionListener {
        /** A recogniser that was let go may still have a word on its way. */
        private fun late() = ear !== own

        private fun words(results: Bundle?) =
            results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.ifBlank { null }

        override fun onPartialResults(partialResults: Bundle?) {
            if (!late()) words(partialResults)?.let { now.say("partial", "text", it) }
        }

        /** The recogniser stops at every pause; a talk does not. So it listens again until he stops it or nothing more comes. */
        override fun onResults(results: Bundle?) {
            if (late()) return
            val words = words(results) ?: return fail(now, NOTHING_HEARD)
            now.heard = true
            now.say("final", "text", words)
            if (now.stopped) end() else listen(now, own)
        }

        override fun onError(error: Int) {
            if (late()) return
            // The phone's own recogniser may lack his language, or its files; the ordinary one often has it.
            val unknown = error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
            if (here && unknown && !now.stopped) open(now, wide = true) else fail(now, kindOf(error))
        }

        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    companion object {
        /** The name under which the page finds the bridge. */
        const val NAME = "gangaVoice"

        const val REFUSED = "refused"
        const val NO_LINE = "no_line"
        const val NOTHING_HEARD = "nothing_heard"
        const val BUSY = "busy"
        const val NOT_HERE = "not_here"
        const val LAST_WORDS = 4_000L

        /** What is unknown counts as "not here": then he types, and that always works. */
        fun kindOf(error: Int) = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> REFUSED
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> NO_LINE
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> NOTHING_HEARD
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS,
            SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> BUSY
            else -> NOT_HERE
        }
    }
}
