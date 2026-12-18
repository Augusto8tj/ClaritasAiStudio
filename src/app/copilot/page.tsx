
import { AICopilotDashboard } from "@/features/ai-copilot/components/ai-copilot-dashboard";

export const metadata = {
  title: 'AI Copilot | Claritas',
  description: 'Seu consultor de inteligência artificial para finanças e trading.',
};

export default function AICopilotPage() {
  return (
    <div data-tip="copilot-dashboard" className="flex-1 space-y-4 px-3.5 sm:px-8 py-4 sm:py-6">
      <AICopilotDashboard />
    </div>
  );
}
