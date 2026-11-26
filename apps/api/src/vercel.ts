import { createRuntime } from "./runtime";

const { app } = createRuntime(process.env);
export const fetch = app.fetch;
