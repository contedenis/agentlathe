export function Logo() {
  return (
    <>
      <svg
        className="size-6 shrink-0 text-primary"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        aria-hidden="true"
      >
        <circle cx="11" cy="12" r="7" />
        <circle cx="11" cy="12" r="2.4" fill="currentColor" stroke="none" />
        <path d="M18.5 12H23M20 9.5 23 8M20 14.5 23 16" strokeLinecap="round" />
      </svg>
      <span>
        agent<span className="text-primary">lathe</span>
      </span>
    </>
  );
}
