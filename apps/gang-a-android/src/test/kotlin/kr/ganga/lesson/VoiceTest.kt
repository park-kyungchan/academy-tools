package kr.ganga.lesson

import android.Manifest.permission.RECORD_AUDIO
import android.content.ComponentName
import android.content.IntentFilter
import android.os.Bundle
import android.os.Looper
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowSpeechRecognizer

private const val END = """{"talk":1,"is":"end"}"""
private fun partial(text: String) = """{"talk":1,"is":"partial","text":"$text"}"""
private fun last(text: String) = """{"talk":1,"is":"final","text":"$text"}"""
private fun failure(kind: String) = """{"talk":1,"is":"error","kind":"$kind"}"""

/** What each error of the phone means for him. */
private val KINDS = mapOf(
    "refused" to listOf(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS),
    "no_line" to listOf(SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER),
    "nothing_heard" to listOf(SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT),
    "busy" to listOf(SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_AUDIO),
    "not_here" to listOf(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE, 99),
)

@RunWith(RobolectricTestRunner::class)
class VoiceTest {
    private val phone = RuntimeEnvironment.getApplication()
    private val told = mutableListOf<String>()
    private var asked = 0
    private val voice = Voice(phone) { asked++ }.apply { seen = true }

    private fun ear(): SpeechRecognizer? = ShadowSpeechRecognizer.getLatestSpeechRecognizer()
    private fun page(message: String) {
        voice.message(message) { told += it }
        settle()
    }
    private fun settle() = shadowOf(Looper.getMainLooper()).idle()
    private fun start(talk: Int = 1) = page("""{"do":"start","talk":$talk,"language":"ko-KR"}""")
    private fun stop(talk: Int = 1) = page("""{"do":"stop","talk":$talk}""")
    private fun words(text: String) = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(text, "another reading")) }
    private fun hears(text: String) = shadowOf(ear()).triggerOnPartialResults(words(text))
    private fun understands(text: String) = shadowOf(ear()).triggerOnResults(words(text)).also { settle() }
    private fun fails(code: Int) = shadowOf(ear()).triggerOnError(code).also { settle() }

    /** The recogniser that may ask its maker, beside the one of the phone itself. */
    private fun alsoTheOrdinaryOne() {
        val service = ComponentName("com.invented", "com.invented.Ears")
        shadowOf(phone.packageManager).addServiceIfNotPresent(service)
        shadowOf(phone.packageManager).addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
    }

    @Before fun heMayBeHeard() = shadowOf(phone).grantPermissions(RECORD_AUDIO)

    @Test fun a20_aTalkGoesOnThroughAPauseUntilHeStopsIt() {
        start()
        val first = shadowOf(ear()).lastRecognizerIntent
        assertEquals("ko-KR", first.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE))
        assertTrue(first.getBooleanExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false))
        hears("shorter")
        understands("shorter homework")
        assertNotSame("after a pause it listens again", first, shadowOf(ear()).lastRecognizerIntent)
        hears("until")
        stop()
        understands("until Friday")
        assertEquals(listOf(partial("shorter"), last("shorter homework"), partial("until"), last("until Friday"), END), told)
        assertTrue(shadowOf(ear()).isDestroyed)
    }

    @Test fun a20_silenceEndsATalkAndEachTalkEndsOnce() {
        start()
        understands("shorter homework")
        fails(SpeechRecognizer.ERROR_NO_MATCH)
        fails(SpeechRecognizer.ERROR_NO_MATCH)
        stop()
        assertEquals(listOf(last("shorter homework"), END), told)
    }

    @Test fun a20_aRecogniserThatDoesNotAnswerTheStopIsNotWaitedForForever() {
        start()
        stop()
        assertEquals(listOf<String>(), told)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(Voice.LAST_WORDS))
        assertEquals(listOf(END), told)
        assertTrue(shadowOf(ear()).isDestroyed)
    }

    @Test fun a20_aNewTalkEndsTheOneBefore() {
        start(1)
        val before = ear()
        start(2)
        shadowOf(before).triggerOnResults(words("late"))
        stop(1)
        understands("new")
        assertEquals(listOf(END, """{"talk":2,"is":"final","text":"new"}"""), told)
        assertFalse(shadowOf(ear()).isDestroyed)
    }

    @Test fun a20_whatIsNoMessageOfThePageDoesNothing() {
        listOf("", "x", "[]", "{}", """{"do":"dance","talk":1}""", """{"do":"stop","talk":1}""").forEach(::page)
        assertEquals(listOf<String>(), told)
        assertNull(ear())
    }

    @Test fun a21_eachFailureHasItsKind() {
        for ((kind, errors) in KINDS) for (code in errors) {
            told.clear()
            start()
            fails(code)
            assertEquals("error $code", listOf(failure(kind)), told)
            assertTrue(shadowOf(ear()).isDestroyed)
        }
    }

    @Test fun a21_aPhoneWithoutARecogniserSaysSo() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(false)
        start()
        assertEquals(listOf(failure("not_here")), told)
        told.clear()
        alsoTheOrdinaryOne()
        start()
        understands("shorter homework")
        assertEquals(listOf(last("shorter homework")), told)
    }

    @Test fun a21_whenThePhoneItselfLacksTheLanguageTheOrdinaryOneIsAsked() {
        alsoTheOrdinaryOne()
        start()
        val own = ear()
        fails(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
        assertNotSame(own, ear())
        assertEquals(listOf<String>(), told)
        fails(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
        assertEquals("and only once", listOf(failure("not_here")), told)
    }

    @Test fun a22_nobodyIsHeardWhileThePageIsNotSeen() {
        start()
        val open = ear()
        voice.seen = false
        shadowOf(open).triggerOnResults(words("a pupil beside him"))
        assertEquals(listOf(END), told)
        assertTrue(shadowOf(open).isDestroyed)
        start()
        assertEquals(listOf(END, END), told)
        assertSame("no new one was opened", open, ear())
    }

    @Test fun a22_aPageThatIsGoneIsToldNothing() {
        start()
        voice.drop()
        shadowOf(ear()).triggerOnResults(words("late"))
        assertEquals(listOf<String>(), told)
        assertTrue(shadowOf(ear()).isDestroyed)
    }

    @Test fun a3_heIsAskedAtTheFirstWordAndHisNoIsSaid() {
        shadowOf(phone).denyPermissions(RECORD_AUDIO)
        start()
        assertEquals(1, asked)
        assertNull("nothing listens before he allows it", ear())
        voice.answered(false)
        assertEquals(listOf(failure("refused")), told)
        voice.answered(true)
        assertNull("an answer without a question opens nothing", ear())
        start()
        voice.answered(true)
        settle()
        understands("shorter homework")
        assertEquals(last("shorter homework"), told.last())
    }
}
