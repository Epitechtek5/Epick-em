import { describe, expect, it } from '@jest/globals';
const withAndroidBuildResources = require('../plugins/with-android-build-resources');

describe('Android build resource settings', () => {
  it('updates the Gradle template without duplicating properties on prebuild', async () => {
    const config = withAndroidBuildResources({ name: 'test', slug: 'test' });
    const templateProperties = [
      {
        type: 'property',
        key: 'org.gradle.jvmargs',
        value: '-Xmx2048m -XX:MaxMetaspaceSize=512m',
      },
      { type: 'property', key: 'org.gradle.parallel', value: 'true' },
    ];
    const apply = (modResults) =>
      config.mods.android.gradleProperties({
        modResults,
        modRequest: { nextMod: async (mod) => mod },
      });

    const first = await apply(templateProperties);
    const second = await apply(first.modResults);

    expect(second.modResults).toEqual([
      {
        type: 'property',
        key: 'org.gradle.jvmargs',
        value: '-Xmx3072m -XX:MaxMetaspaceSize=1536m',
      },
      { type: 'property', key: 'org.gradle.parallel', value: 'true' },
      { type: 'property', key: 'org.gradle.workers.max', value: '4' },
    ]);
  });
});
