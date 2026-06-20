import { Route, Routes } from "react-router-dom";
import { lazy, Suspense } from "react";
import { DeviceCodeModal } from "./components/auth/DeviceCodeModal";

const Marketing = lazy(() => import("./pages/Marketing"));
const Analyzer = lazy(() => import("./pages/Analyzer"));

function PageFallback() {
  return (
    <div className="min-h-[60vh] grid place-items-center">
      <div className="h-1 w-32 rounded-pill bg-accent-soft overflow-hidden">
        <div className="h-full bg-accent animate-shimmer bg-[linear-gradient(90deg,transparent,var(--dds-accent),transparent)] bg-[length:200%_100%]" />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<Marketing />} />
          <Route path="/app" element={<Analyzer />} />
          <Route path="/app/*" element={<Analyzer />} />
          <Route path="*" element={<Marketing />} />
        </Routes>
      </Suspense>
      <DeviceCodeModal />
    </>
  );
}
