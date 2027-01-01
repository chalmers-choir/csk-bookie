import { installBrowserErrorReporting } from "@chalmers-choir/logging/browser";

// Start before the application modules, including the sign-in page.
export const browserErrors = installBrowserErrorReporting();
import.meta.hot?.dispose(browserErrors.dispose);
