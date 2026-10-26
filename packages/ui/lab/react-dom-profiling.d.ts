// react-dom/profiling is react-dom/client with React's Profiler switched on in production builds
// (what the lab measures commits with); @types/react-dom doesn't describe it.
declare module "react-dom/profiling" {
  export { createRoot, hydrateRoot } from "react-dom/client";
}
