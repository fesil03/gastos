plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Signing. If CI provides a private key (repository secrets, see .github/workflows/companion.yml)
// it is used. Otherwise the build is signed with keystore/sideload.jks, which is committed on
// purpose: it is a sideload key with a public password, there only so that every CI build carries
// the same signature and installs over the previous one. Switching to a private key later means
// one uninstall/reinstall on the phone.
val keystorePath: String? = System.getenv("COMPANION_KEYSTORE_PATH")

android {
    namespace = "io.github.fesil03.gastoscompanion"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.fesil03.gastoscompanion"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "0.1.${System.getenv("GITHUB_RUN_NUMBER") ?: "0"}"
    }

    signingConfigs {
        create("release") {
            if (keystorePath != null) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("COMPANION_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("COMPANION_KEY_ALIAS")
                keyPassword = System.getenv("COMPANION_KEY_PASSWORD")
            } else {
                storeFile = rootProject.file("keystore/sideload.jks")
                storePassword = "gastos-sideload"
                keyAlias = "sideload"
                keyPassword = "gastos-sideload"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // real org.json for JVM unit tests (Android's is a stub there)
}
