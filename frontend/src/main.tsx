import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import "./styles/globals.css";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { AnalyzerProvider } from "./lib/analyzerStore";
import { ToastProvider } from "./components/ui/Toast";

// Persisted dark-mode preference
const stored = localStorage.getItem("dds-theme");
if (stored === "dark") {
  document.documentElement.setAttribute("data-theme", "dark");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AnalyzerProvider>
            <App />
          </AnalyzerProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>
);
