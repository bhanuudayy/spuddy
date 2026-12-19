export function SpuddyLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Spuddy logo"
    >
      <rect width="32" height="32" rx="8" fill="#111827" />
      <path
        d="M22 9V17C22 18.6569 20.6569 20 19 20H11M11 20L15 16M11 20L15 24"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
