import { connectDatabase } from "../src/db/client";
import { configuredImages, copyImages } from "../src/features/event-images/garage";
const mode = process.argv[2];
if (!process.env.DATABASE_URL || !["--verify", "--copy-quiesced"].includes(mode ?? ""))
  throw Error("Require DATABASE_URL and --verify or --copy-quiesced");
const objects = configuredImages(process.env);
const { db, close } = connectDatabase(process.env.DATABASE_URL);
try {
  console.log(await copyImages(db, objects, mode === "--copy-quiesced"));
} finally {
  await close();
}
