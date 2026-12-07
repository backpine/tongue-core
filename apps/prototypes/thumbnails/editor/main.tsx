import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createRoot } from "react-dom/client";
import { Studio } from "./studio.tsx";

const element = document.getElementById("root");
if (!element) throw new Error("Missing Studio root");

const registry = AtomRegistry.make();
createRoot(element).render(<RegistryContext.Provider value={registry}><Studio/></RegistryContext.Provider>);
