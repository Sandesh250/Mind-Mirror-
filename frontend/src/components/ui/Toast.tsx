import { AnimatePresence, motion } from "framer-motion";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { easing } from "@/lib/motion";

type ToastItem = { id: string; message: string; tone?: "success" | "amber" | "info" };

interface ToastAPI {
  push: (message: string, tone?: ToastItem["tone"]) => void;
}

const ToastCtx = createContext<ToastAPI>({ push: () => {} });

export function useToast() {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((message: string, tone?: ToastItem["tone"]) => {
    const id = Math.random().toString(36).slice(2);
    setItems((xs) => [...xs, { id, message, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((t) => t.id !== id)), 2800);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="fixed bottom-6 right-6 z-[60] flex flex-col gap-2 items-end pointer-events-none">
        <AnimatePresence>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.28, ease: easing.spring } }}
              exit={{ opacity: 0, y: 8, transition: { duration: 0.18 } }}
              className="pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-xl text-[13px] bg-ink-1 text-ink-inv shadow-xl"
            >
              <Check className="w-4 h-4 text-amber-400" strokeWidth={2.25} />
              <span>{t.message}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}
