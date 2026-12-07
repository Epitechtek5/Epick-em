const { AndroidConfig, withGradleProperties } = require('expo/config-plugins');

const gradleProperties = {
  // Windows release builds run Kotlin in the Gradle JVM alongside AGP.
  'org.gradle.jvmargs': '-Xmx3072m -XX:MaxMetaspaceSize=1536m',
  'org.gradle.workers.max': '4',
};

module.exports = function withAndroidBuildResources(config) {
  return withGradleProperties(config, (mod) => {
    for (const [key, value] of Object.entries(gradleProperties)) {
      AndroidConfig.BuildProperties.updateAndroidBuildProperty(
        mod.modResults,
        key,
        value,
      );
    }
    return mod;
  });
};
