// /src/app/chat-insights/page.tsx
import { ChatInterfaceInsights } from "@/features/financials/components/chat/chat-interface-insights";

export default function ChatInsightsPage() {
  return (
    <div
      data-tip="chat-insights-panel"
      className="flex-1 p-2 sm:p-6 md:p-8 h-[calc(100dvh-7.75rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-3.75rem)]"
    >
      <ChatInterfaceInsights />
    </div>
  );
}
