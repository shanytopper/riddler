import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { App } from "./App.tsx";
import "./styles.css";

// A data router lets the editor guard unsaved changes on Back as well as internal links.
const router = createBrowserRouter([{ path: "*", element: <App /> }], { basename: "/console" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
