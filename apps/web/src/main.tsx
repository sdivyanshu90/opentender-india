import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { initWorkspace } from "./lib/store";
import "./index.css";

void initWorkspace().then(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      {/* URL-backed controls need the latest filters for consecutive input events. */}
      <BrowserRouter useTransitions={false} basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
});
