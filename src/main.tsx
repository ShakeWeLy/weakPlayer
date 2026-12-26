import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PopoutPlayer from "./components/PopoutPlayer";
import "./styles.css";

const params = new URLSearchParams(window.location.search);
const isPopout = params.get("popout") === "1";
const popPath = params.get("path") ?? "";
const popTitle = params.get("title") ?? "独立播放";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isPopout && popPath ? <PopoutPlayer path={popPath} title={popTitle} /> : <App />}
  </StrictMode>,
);
