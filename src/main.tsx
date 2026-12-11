import React from "react";
import ReactDOM from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App";
import EncounterLevel from "./EncounterLevel";
import "./style.css";
import "leaflet/dist/leaflet.css";

const configuredConvexUrl = (import.meta as ImportMeta & { env?: { VITE_CONVEX_URL?: string } }).env?.VITE_CONVEX_URL;
const convexUrl = configuredConvexUrl || "https://trustworthy-oyster-725.eu-west-1.convex.cloud";
const convex = new ConvexReactClient(convexUrl);
const isEncounterLevel = window.location.pathname.endsWith("/level/") || window.location.pathname.endsWith("/level");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConvexProvider client={convex}>
      {isEncounterLevel ? <EncounterLevel /> : <App />}
    </ConvexProvider>
  </React.StrictMode>
);
