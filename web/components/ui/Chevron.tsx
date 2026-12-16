/**
 * The expand/collapse marker: a › that turns to point down when open, about its own center (a text ›
 * sits off-center in its line box, so rotating the glyph swung it sideways and down). Sized to the
 * text around it. `open` turns it; inside a <details className="group">, pass className
 * "group-open:rotate-90" instead.
 */
export default function Chevron({ open, className = '' }: { open?: boolean; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block h-[1em] w-[1em] shrink-0 transition-transform ${open ? 'rotate-90' : ''} ${className}`}
    >
      <path d="M6.25 4.5 9.75 8 6.25 11.5" />
    </svg>
  );
}
