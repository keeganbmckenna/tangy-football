'use client';

// Apart from the Ask tab, so the button shows without loading the chat's code

/** The Ask shortcut, bottom right on every other tab: opens a new chat */
export function AskButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-white shadow-lg ring-1 ring-black/10 hover:bg-[var(--primary-hover)]"
      aria-label="Ask about the league"
    >
      <span aria-hidden>💬</span> Ask
    </button>
  );
}
