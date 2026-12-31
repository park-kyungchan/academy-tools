package kr.ganga.lesson

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReachTest {
    private val reach = Reach().apply { begin(0) }

    private fun comes(now: Long) = reach.run { started(now); visible(); finished() }

    @Test fun a4_eachReasonHasItsOwnWords() {
        assertEquals(Away.LINE, why(null, line = false, tailnet = false))
        assertEquals(Away.TAILSCALE, why(null, line = true, tailnet = false))
        assertEquals(Away.SERVER, why(null, line = true, tailnet = true))
        assertEquals(Away.SERVER, why(502, line = true, tailnet = true))
        assertEquals(Away.LOGIN, why(403, line = true, tailnet = true))
    }

    @Test fun a5_theErrorPageOfWebViewIsNotThePage() {
        reach.started(0)
        reach.failed(Away.SERVER)
        reach.visible()
        reach.finished()
        assertEquals(Away.SERVER, reach.away)
        reach.begin(5_000)
        assertEquals("the notice stays until the page is there", Away.SERVER, reach.away)
        reach.visible()
        reach.finished()
        assertEquals("a late word of the last try is not this one's", Away.SERVER, reach.away)
        comes(5_100)
        assertNull(reach.away)
        reach.begin(6_000)
        reach.failed(Away.LINE)
        comes(6_100)
        assertEquals("the failure may be told before the start", Away.LINE, reach.away)
    }

    @Test fun a6_aTryThatHangsBringsTheNoticeAndMayStillWin() {
        reach.tick(Reach.PATIENCE - 1, Away.TAILSCALE)
        assertNull(reach.away)
        reach.tick(Reach.PATIENCE, Away.TAILSCALE)
        assertEquals(Away.TAILSCALE, reach.away)
        comes(Reach.PATIENCE)
        assertNull(reach.away)
        reach.tick(10 * Reach.HANGS, Away.TAILSCALE)
        assertNull("the open page is never covered by the clock", reach.away)
    }

    @Test fun a7_aFailedTryIsRepeatedAndOneOnItsWayIsNot() {
        assertFalse(reach.mayRetry(Reach.HANGS))
        reach.failed(Away.LINE)
        assertTrue(reach.mayRetry(1))
        reach.begin(1_000)
        assertFalse(reach.mayRetry(1_000 + Reach.HANGS - 1))
        assertTrue(reach.mayRetry(1_000 + Reach.HANGS))
    }

    @Test fun a16_aPageIsThereOnlyWhenItsPartsAre() {
        reach.started(100)
        reach.visible()
        assertFalse(reach.whole)
        reach.tick(100 + Reach.PATIENCE, Away.SERVER)
        assertEquals("cut half-way, nothing moves", Away.SERVER, reach.away)
        assertTrue(reach.mayRetry(100 + Reach.HANGS))
        reach.finished()
        assertTrue(reach.whole)
        assertNull(reach.away)
        reach.started(50_000)
        assertFalse("a page that loads itself anew begins again", reach.whole)
    }

    @Test fun a16_aSlowLineIsNotADeadOne() {
        reach.started(0)
        for (now in 5_000L..60_000L step 5_000) {
            reach.moved(now)
            reach.tick(now + 4_999, Away.SERVER)
        }
        assertNull(reach.away)
    }
}
