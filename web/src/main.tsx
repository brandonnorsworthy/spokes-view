import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { listServers } from "./api";
import { installLinkInterceptor, installRouter, resolveOnlyServer } from "./router";
import { Router } from "./Router";
import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "./styles.css";
import "./shell.css";
import "./graph.css";
import "./panel.css";
import "./crumbs.css";
import "./kanban.css";
import "./backlog.css";
import "./tracked.css";
import "./agent.css";
import "./doc.css";

const el = document.getElementById("root");
if (!el) throw new Error("missing #root");

installRouter();
installLinkInterceptor();
void resolveOnlyServer(listServers).then(() => {
  createRoot(el).render(
    <StrictMode>
      <Router />
    </StrictMode>,
  );
});
