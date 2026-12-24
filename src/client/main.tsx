import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import {
  ProductDetailSheetPrototypeHost,
  readPrototypeVariantParam,
} from "./components/ProductDetailSheet.prototype.js";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Mangler #root-element i index.html");
}

const isVariantsPrototype = readPrototypeVariantParam() !== null;

createRoot(rootElement).render(
  <StrictMode>
    {isVariantsPrototype ? <ProductDetailSheetPrototypeHost /> : <App />}
  </StrictMode>,
);
