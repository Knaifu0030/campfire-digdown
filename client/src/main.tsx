import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { initNative } from "./game/native";

createRoot(document.getElementById("root")!).render(<App />);
initNative();
