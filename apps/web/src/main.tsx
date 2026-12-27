import React from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.js";

const container = document.querySelector("#root");
if (container === null) throw new Error("Missing #root element");
createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
