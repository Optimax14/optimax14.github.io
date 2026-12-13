import { createRoot, hydrateRoot } from "react-dom/client";
import { StrictMode } from "react";
import App from "./App";
import "./index.css";
const root = document.getElementById("root")!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);

// dev only: frame telemetry from the real browser (never in a production build)
if (import.meta.env.DEV) import("./lib/devtelemetry").then(m => m.startTelemetry());
