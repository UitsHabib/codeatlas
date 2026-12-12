import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import AppShell from "./components/AppShell";
import Repos from "./pages/Repos";
import RepoPage from "./pages/RepoPage";
import DiagramPage from "./pages/DiagramPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Repos />} />
          <Route path="/repos/:id" element={<RepoPage />} />
          <Route path="/repos/:id/components/:cid" element={<DiagramPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
