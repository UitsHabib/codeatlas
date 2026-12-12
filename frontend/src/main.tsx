import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import "./index.css";
import Repos from "./pages/Repos";
import RepoPage from "./pages/RepoPage";
import DiagramPage from "./pages/DiagramPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <header className="border-b border-slate-200 bg-white px-6 py-3">
        <Link to="/" className="text-lg font-semibold">CodeAtlas</Link>
        <span className="ml-3 text-sm text-slate-500">on-demand architecture explorer</span>
      </header>
      <main className="mx-auto max-w-7xl p-6">
        <Routes>
          <Route path="/" element={<Repos />} />
          <Route path="/repos/:id" element={<RepoPage />} />
          <Route path="/repos/:id/components/:cid" element={<DiagramPage />} />
        </Routes>
      </main>
    </BrowserRouter>
  </StrictMode>,
);
