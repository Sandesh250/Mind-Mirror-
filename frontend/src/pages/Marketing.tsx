import { MarketingNav } from "@/components/layout/MarketingNav";
import { Hero } from "@/components/marketing/Hero";
import { ProblemStrip } from "@/components/marketing/ProblemStrip";
import { FeaturesGrid } from "@/components/marketing/FeaturesGrid";
import { FlowDiagram } from "@/components/marketing/FlowDiagram";
import { ScenarioShowcase } from "@/components/marketing/ScenarioShowcase";
import { CTASection } from "@/components/marketing/CTASection";
import { Footer } from "@/components/marketing/Footer";

export default function Marketing() {
  return (
    <div className="min-h-screen bg-canvas text-ink-1">
      <MarketingNav />
      <Hero />
      <ProblemStrip />
      <FeaturesGrid />
      <FlowDiagram />
      <ScenarioShowcase />
      <CTASection />
      <Footer />
    </div>
  );
}
