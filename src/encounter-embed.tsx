import React from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App";
import "./style.css";
import "leaflet/dist/leaflet.css";

const CONVEX_URL = "https://trustworthy-oyster-725.eu-west-1.convex.cloud";
const ROOT_ID = "encounter-app-root";

function mount() {
  const host = document.getElementById(ROOT_ID);
  if (!host) {
    console.error("[Encounter] Не найден контейнер #" + ROOT_ID);
    return;
  }
  if ((host as any).__encounterMounted) return;
  (host as any).__encounterMounted = true;

  const gameId = new URLSearchParams(window.location.search).get("gameId") || "";
  const levelId = new URLSearchParams(window.location.search).get("levelId") || "";
  host.dataset.gameId = gameId;
  host.dataset.levelId = levelId;

  const client = new ConvexReactClient(CONVEX_URL);
  createRoot(host).render(
    <ConvexProvider client={client}>
      <App encounterMode />
    </ConvexProvider>
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount, { once: true });
} else {
  mount();
}
