/**
 * A key, at the size of the text beside it — for a passkey whose provider we hold no logo for,
 * which is most security keys.
 */
export function KeyIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="5.2" cy="10.8" r="2.9" />
      <path d="M7.3 8.7 13.6 2.4" />
      <path d="M11.4 4.6l1.6 1.6M9.9 6.1l1.2 1.2" />
    </svg>
  );
}
