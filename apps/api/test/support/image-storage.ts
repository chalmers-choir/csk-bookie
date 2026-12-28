import { applicationStorage, memoryStorage } from "@chalmers-choir/storage";

export function testImageStorage() {
  if (process.env.TEST_IMAGE_GARAGE !== "1") return memoryStorage();
  if (
    !/^fixture-[a-f0-9]{16}$/.test(process.env.S3_BUCKET ?? "") ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.S3_ENDPOINT ?? "")
  )
    throw Error("Requires disposable Garage");
  return applicationStorage(
    "csk-bookie",
    { ...process.env, ENVIRONMENT: "test", NODE_ENV: "test", APP_ORIGIN: "" },
    { local: "required" },
  );
}
