import { expect, test } from "bun:test";
import { configuredImages } from "~/features/event-images/storage";

const binding = {
  S3_BUCKET: "csk-bookie",
  S3_REGION: "garage",
  S3_ACCESS_KEY_ID: "test-key",
  S3_SECRET_ACCESS_KEY: "test-secret",
};

test("deployed Bookie requires an environment-specific private Garage binding", () => {
  for (const [environment, prefix] of [
    ["development", "dev-"],
    ["staging", "staging-"],
    ["production", ""],
  ]) {
    const env = {
      ...binding,
      NODE_ENV: "production",
      ENVIRONMENT: environment,
      S3_ENDPOINT: `https://${prefix}s3.chalmerssangkor.se`,
    };
    expect(configuredImages(env)).toBeDefined();
    expect(() => configuredImages({ ...env, S3_BUCKET: "klokkylen" })).toThrow();
    expect(() => configuredImages({ ...env, S3_SECRET_ACCESS_KEY: "" })).toThrow();
    expect(() => configuredImages({ ...env, S3_REGION: "wrong" })).toThrow();
    expect(() => configuredImages({ ...env, S3_ENDPOINT: "https://wrong.example.test" })).toThrow();
  }
  expect(() => configuredImages({ NODE_ENV: "production", ENVIRONMENT: "development" })).toThrow();
});

test("local Bookie can omit storage or bind to a loopback fixture, never accept partial settings", () => {
  expect(configuredImages({ ENVIRONMENT: "development" })).toBeUndefined();
  expect(
    configuredImages({ ...binding, ENVIRONMENT: "test", S3_ENDPOINT: "http://127.0.0.1:3900" }),
  ).toBeDefined();
  expect(() =>
    configuredImages({ ENVIRONMENT: "development", S3_BUCKET: binding.S3_BUCKET }),
  ).toThrow();
  expect(() =>
    configuredImages({
      ...binding,
      ENVIRONMENT: "development",
      S3_ENDPOINT: "http://example.test:3900",
    }),
  ).toThrow();
});
