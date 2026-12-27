/**
 * Inline version of /icons/ui/genie-chat.svg so stroke="currentColor"
 * inherits active/inactive text colors.
 */
export function GenieChatIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 4H5a2 2 0 0 0-2 2v15l4-4h12a2 2 0 0 0 2-2v-3" />
      <path d="M7.5 9h5" />
      <path d="M7.5 13h8" />
      <path d="M18 1c.5 2.4 1.6 3.5 4 4-2.4.5-3.5 1.6-4 4-.5-2.4-1.6-3.5-4-4 2.4-.5 3.5-1.6 4-4z" />
    </svg>
  );
}
