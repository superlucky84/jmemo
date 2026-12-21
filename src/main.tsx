import { render } from "lithent";
import { AppRouter } from "./app/app-router";
import "./styles/app.css";

const rootElement = document.getElementById("app");

if (!rootElement) {
  throw new Error("Missing #app root element");
}

render(<AppRouter />, rootElement);
