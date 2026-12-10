import React from "react";
import ReactDOM from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App";
import "./style.css";
import "leaflet/dist/leaflet.css";

const convex = new ConvexReactClient("https://trustworthy-oyster-725.eu-west-1.convex.cloud");
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><ConvexProvider client={convex}><App /></ConvexProvider></React.StrictMode>
);
