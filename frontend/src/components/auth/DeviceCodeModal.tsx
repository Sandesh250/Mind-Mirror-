import { AnimatePresence, motion } from "framer-motion";
import { Copy, ExternalLink, Github, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/lib/auth";

/**
 * Shown while the Device Flow is in progress.
 *
 * Opens automatically when auth.status is "awaiting_device" or "polling",
 * and again briefly while "error" is set so the user can retry or cancel.
 */
export function DeviceCodeModal() {
  const { status, deviceCode, errorMessage, cancelDeviceFlow, signIn } = useAuth();
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const open =
    status === "awaiting_device" ||
    status === "polling" ||
    (status === "error" && Boolean(errorMessage));

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);

  const handleCopy = async () => {
    if (!deviceCode) return;
    try {
      await navigator.clipboard.writeText(deviceCode.user_code);
      setCopied(true);
      toast.push("Code copied.");
    } catch {
      toast.push("Could not access clipboard.");
    }
  };

  const handleOpenGithub = () => {
    if (!deviceCode) return;
    const url = deviceCode.verification_uri_complete || deviceCode.verification_uri;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-ink-1/35 backdrop-blur-sm z-[55]"
            onClick={cancelDeviceFlow}
          />
          <motion.div
            role="dialog"
            aria-modal
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
            exit={{ opacity: 0, scale: 0.98, y: 4, transition: { duration: 0.18 } }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[60] w-[min(92vw,440px)] bg-surface border border-border rounded-xl shadow-xl"
          >
            <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
              <div className="w-9 h-9 rounded-md bg-ink-1 text-ink-inv grid place-items-center">
                <Github className="w-4 h-4" strokeWidth={1.75} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium">
                  Device authorization
                </div>
                <div className="text-[15px] font-semibold text-ink-1">
                  Sign in with GitHub
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="px-2"
                onClick={cancelDeviceFlow}
                aria-label="Close"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </Button>
            </div>

            {deviceCode && status !== "error" && (
              <div className="px-5 py-5 flex flex-col gap-4">
                <div>
                  <div className="text-[12px] text-ink-3 mb-2">
                    Copy this code, then open GitHub and paste it to approve.
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 font-mono text-[28px] tracking-[0.25em] font-semibold text-ink-1 bg-surface-2 border border-border rounded-lg px-4 py-3 text-center select-all">
                      {deviceCode.user_code}
                    </code>
                    <Button variant="secondary" size="md" onClick={handleCopy} title="Copy code">
                      <Copy className="w-4 h-4" strokeWidth={1.75} />
                      {copied ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button size="md" onClick={handleOpenGithub} className="flex-1 justify-center">
                    Open GitHub to approve
                    <ExternalLink className="w-4 h-4" strokeWidth={1.75} />
                  </Button>
                </div>

                <div className="flex items-center gap-2.5 text-[12px] text-ink-3">
                  <span className="h-3 w-3 rounded-pill border-2 border-amber-500 border-t-transparent animate-spin" />
                  <span>
                    Waiting for you to authorize in GitHub…
                    {deviceCode.expires_in > 0 ? ` (code expires in ${Math.round(deviceCode.expires_in / 60)} min)` : ""}
                  </span>
                </div>

                <div className="text-[11px] text-ink-4 leading-[1.5]">
                  Verification URL:{" "}
                  <span className="font-mono text-ink-3">{deviceCode.verification_uri}</span>
                </div>
              </div>
            )}

            {status === "error" && (
              <div className="px-5 py-5 flex flex-col gap-4">
                <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)]">
                  {errorMessage ?? "Something went wrong with GitHub sign-in."}
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <Button variant="ghost" size="sm" onClick={cancelDeviceFlow}>
                    Close
                  </Button>
                  <Button size="sm" onClick={signIn}>
                    Try again
                  </Button>
                </div>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
