/** The Konto logo, inline and without the icon's dark tile: as an <img>, the tile could show up white. */
export default function KontoMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="118 112 284 284" aria-hidden="true" className={className}>
      <path d="M172 143V369M240 256L342 369" fill="none" stroke="#F5F5F4" strokeWidth="54" strokeLinecap="round" />
      <circle cx="334" cy="154" r="42" fill="#E8BE24" />
    </svg>
  );
}
