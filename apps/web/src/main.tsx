import { browserErrors } from "./browser-errors";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppProviders } from "./app/providers";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root");
createRoot(root, {
  onCaughtError: browserErrors.report,
  onUncaughtError: browserErrors.report,
}).render(
  <StrictMode>
    <AppProviders />
  </StrictMode>,
);
