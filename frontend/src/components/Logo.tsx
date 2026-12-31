/** CodeAtlas compass mark: four colour-coded facets (amber / blue / emerald / plum) around a dark pivot. */
export function LogoMark({ className = "h-[22px] w-[22px]" }: { className?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" className={className} aria-hidden>
      <defs>
        <linearGradient id="ca-logo-top" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f7ce7c" /><stop offset="1" stopColor="#dc9f41" />
        </linearGradient>
        <linearGradient id="ca-logo-right" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#96bfff" /><stop offset="1" stopColor="#5b84da" />
        </linearGradient>
        <linearGradient id="ca-logo-bottom" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#93d9a7" /><stop offset="1" stopColor="#4fa978" />
        </linearGradient>
        <linearGradient id="ca-logo-left" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#b184cf" /><stop offset="1" stopColor="#d79dbe" />
        </linearGradient>
      </defs>
      <path d="M12 12 9.5 9.5 12 2.2 14.5 9.5Z" fill="url(#ca-logo-top)" />
      <path d="M12 12 14.5 9.5 21.8 12 14.5 14.5Z" fill="url(#ca-logo-right)" />
      <path d="M12 12 14.5 14.5 12 21.8 9.5 14.5Z" fill="url(#ca-logo-bottom)" />
      <path d="M12 12 9.5 14.5 2.2 12 9.5 9.5Z" fill="url(#ca-logo-left)" />
      <path d="M12 10.35 13.65 12 12 13.65 10.35 12Z" fill="#111814" />
      <circle cx="12" cy="12" r="0.95" fill="#f0bc5e" />
    </svg>
  );
}
