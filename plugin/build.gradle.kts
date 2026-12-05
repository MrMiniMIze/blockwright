// Paper plugin that turns /build, /improve, /undo, /stop, /stage into console log lines the bot reads.
// Build: `gradle jar` -> build/libs/architect-bridge-<version>.jar. Also guards trial plots (PlotGuard).
plugins { java }

group = "dev.architect"
version = "0.2.0"

repositories {
    mavenCentral()
    maven("https://repo.papermc.io/repository/maven-public/")
}

dependencies {
    compileOnly("io.papermc.paper:paper-api:26.3.build.189-stable")
}

// Paper 26.x needs Java 25+. Compile with the installed JDK (26 here) and target Java 25 bytecode.
java { toolchain.languageVersion.set(JavaLanguageVersion.of(26)) }
tasks.withType<JavaCompile> { options.release.set(25) }
