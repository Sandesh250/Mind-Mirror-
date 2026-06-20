import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { ArrowRight } from "lucide-react";

export function CTASection() {
  return (
    <section className="py-20">
      <div className="max-w-marketing mx-auto px-8">
        <div className="relative rounded-2xl p-14 md:p-20 text-center overflow-hidden bg-ink-1 text-ink-inv">
          <div
            aria-hidden
            className="absolute -top-[60%] left-1/2 -translate-x-1/2 w-[700px] h-[500px] pointer-events-none"
            style={{ background: "radial-gradient(ellipse at center, rgba(246,126,14,0.35), transparent 65%)" }}
          />
          <div className="relative">
            <h2 className="font-display text-[clamp(36px,5vw,56px)] leading-[1.05] tracking-[-0.035em] font-medium text-ink-inv m-0 text-balance">
              Stop watching alerts.
              <br />
              <span className="font-serif italic font-normal text-amber-400">Ship the decision.</span>
            </h2>
            <p className="mt-4 text-[17px] text-[color:var(--dds-ink-2)] m-0">
              Run the five scenarios above. Then point it at your own repos.
            </p>
            <div className="mt-8 flex items-center justify-center gap-2.5">
              <Link to="/app">
                <Button size="lg">
                  Analyze my repos <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                </Button>
              </Link>
              <a href="#scenarios">
                <Button size="lg" variant="ghost" className="text-ink-inv hover:bg-white/10">
                  Walk through the demos
                </Button>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
