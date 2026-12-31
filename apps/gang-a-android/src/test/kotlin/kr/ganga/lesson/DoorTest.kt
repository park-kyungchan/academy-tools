package kr.ganga.lesson

import org.junit.Assert.assertEquals
import org.junit.Test

class DoorTest {
    private val door = Door("https://page.invalid:8444")

    private val inside = listOf("https://page.invalid:8444/", "https://page.invalid:8444/#/3", "https://page.invalid:8444/api/photo?x=1")
    private val outside = listOf(
        "https://page.invalid:8444.other.invalid/", "https://page.invalid:8444@other.invalid/", "https://other.invalid/https://page.invalid:8444/",
        "https://page.invalid/", "https://page.invalid:84440/", "https://a.page.invalid:8444/", "http://page.invalid:8444/",
    )
    private val neither = listOf("intent://page.invalid:8444/#Intent;end", "file:///data/data/kr.ganga.lesson/", "content://media/1", "javascript:1", "market://details?id=x", "")

    @Test fun a1_onlyTheOneOriginStaysInside() {
        assertEquals(inside, (inside + outside + neither).filter(door::inside))
    }

    @Test fun a2_onlyAWebAddressGoesToTheBrowser() {
        assertEquals(outside, (inside + outside + neither).filter(door::forBrowser))
    }

    @Test fun a3_onlyThePageItselfIsHeard() {
        val asked = listOf(
            "https://page.invalid:8444" to true, "https://page.invalid:8444/" to true,
            "https://page.invalid:8444" to false, "https://other.invalid" to true, "https://page.invalid" to true, "http://page.invalid:8444" to true, "null" to true, "" to true,
        )
        assertEquals(asked.take(2), asked.filter { (who, main) -> door.mayHear(who, main) })
    }

    @Test fun a13_thePageIsKnownWhereverInItHeStands() {
        assertEquals(inside.take(2), (inside + outside + neither).filter(door::page))
    }

    @Test fun a16_aFileOfThePageIsAPartOfItAndACallIsNot() {
        val files = listOf("https://page.invalid:8444/page.js", "https://page.invalid:8444/look.css", "https://page.invalid:8444/fonts/a.woff2")
        assertEquals(files, (files + outside + neither + "https://page.invalid:8444/api/board" + "https://other.invalid/page.js").filter(door::part))
    }
}
