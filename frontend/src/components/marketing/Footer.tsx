import { Logo } from "@/components/brand/Logo";

export function Footer() {
  return (
    <footer className="border-t border-border py-12">
      <div className="max-w-marketing mx-auto px-8 flex flex-wrap items-center gap-6 text-[13px] text-ink-3">
        <Logo />
        <div className="flex gap-5">
          <a href="#features" className="hover:text-ink-1 transition-colors">Product</a>
          <a href="#how-it-works" className="hover:text-ink-1 transition-colors">How it works</a>
          <a href="#scenarios" className="hover:text-ink-1 transition-colors">Demos</a>
        </div>
        <div className="ml-auto text-ink-4">
          Built by Team Resolute Resolvers · BMSCE Athernex 2025
        </div>
      </div>
    </footer>
  );
}
