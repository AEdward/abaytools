import "@fontsource-variable/manrope";
import "@fontsource/jetbrains-mono/500.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import App from "./App";
import { Overlay } from "./capture/Overlay";
import { Preview } from "./capture/Preview";
import { RecBar } from "./capture/RecBar";
import { CursorRing } from "./capture/CursorRing";
import "./index.css";
import { watchTheme } from "./theme";

watchTheme();

/** Overlay and preview windows load the same page; the window label picks the UI. */
const label = isTauri() ? getCurrentWindow().label : "main";
const root = label.startsWith("overlay-") ? <Overlay index={Number(label.slice("overlay-".length))} /> : label === "preview" ? <Preview /> : label === "recbar" ? <RecBar /> : label === "cursor-ring" ? <CursorRing /> : <App />;
if (label !== "main") document.documentElement.classList.add("capture-window");
if (label === "cursor-ring") document.documentElement.classList.add("transparent-window");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<React.StrictMode>{root}</React.StrictMode>);
