/** The MindMap logo. The same drawing as public/favicon.svg and extension/icon.svg. */
export function AppLogo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="23" fill="#0f5f6b" />
      <path
        d="M34 50C54 50 48 26 70 26M34 50H72M34 50C54 50 48 74 70 74"
        fill="none"
        stroke="#bfe6e4"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <circle cx="31" cy="50" r="12" fill="#ffffff" />
      <circle cx="72" cy="26" r="8" fill="#bfe6e4" />
      <circle cx="74" cy="50" r="8" fill="#ff8a6b" />
      <circle cx="72" cy="74" r="8" fill="#bfe6e4" />
    </svg>
  )
}
