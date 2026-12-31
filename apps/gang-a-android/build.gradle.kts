plugins { id("com.android.application") version "9.5.3" }

/** `-P<property>` or the variable; an empty one, as a missing secret leaves it, counts as none. */
fun given(property: String, variable: String, otherwise: String): String =
    providers.gradleProperty(property).orElse(providers.environmentVariable(variable)).orNull?.ifBlank { null } ?: otherwise

// The address is never in the repository. The one here is invented and leads nowhere.
val origin = given("gangaOrigin", "GANGA_ORIGIN", "https://gang-a.invalid:8444")
// As Chromium writes an origin, because Door compares text. The value itself is not printed: a log is public sooner than one thinks.
require(Regex("https://[a-z0-9.-]+(:[0-9]{1,5})?").matches(origin) && !origin.endsWith(":443")) {
    "gangaOrigin must be https://host or https://host:port, in small letters, without a path and without :443"
}
// The log and the artifacts of a hosted run are open to everybody: no address of a real page goes into one.
require(!providers.environmentVariable("GITHUB_ACTIONS").isPresent || Regex("https://[a-z0-9.-]+\\.invalid(:[0-9]{1,5})?").matches(origin)) {
    "gangaOrigin of a hosted run must be an invented one, below .invalid"
}

android {
    namespace = "kr.ganga.lesson"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = "kr.ganga.lesson"
        minSdk = 33 // the first with setRecentsScreenshotEnabled and the new back gesture
        targetSdk = 36
        versionCode = given("gangaBuild", "GANGA_BUILD", "1").toInt()
        versionName = "1.$versionCode"
        buildConfigField("String", "ORIGIN", "\"$origin\"")
    }
    buildTypes {
        // The release once more under another name, for a phone that a cable leads to (`trial.sh`). Its address is fixed:
        // the page with the invented class, through `adb reverse`. Whatever else differs stands in src/trial.
        create("trial") {
            initWith(getByName("release"))
            applicationIdSuffix = ".test"
            buildConfigField("String", "ORIGIN", "\"http://127.0.0.1:18444\"")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // The tests read the manifest and the code that he gets, not those of a debug build.
    testBuildType = "release"
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all { it.testLogging.exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
        }
    }
}

// androidx.lifecycle brings it along and calls none of it. It would add a receiver that other programs can call.
configurations.configureEach { exclude(group = "androidx.profileinstaller") }

dependencies {
    implementation("androidx.core:core:1.17.0") // FileProvider alone: the camera app writes the photo through it
    implementation("androidx.webkit:webkit:1.18.0") // the bridge for his voice, bound to one origin; the platform has no such call
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
}
