// /src/components/icons.tsx
import type { SVGProps } from "react";

export const Logo = (props: SVGProps<SVGSVGElement>) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 28 28"
    fill="none"
    aria-hidden="true"
    {...props}
  >
    <rect
      x="2"
      y="2"
      width="24"
      height="24"
      rx="6"
      stroke="currentColor"
      strokeWidth="1.75"
      className="opacity-25"
    />
    <path
      d="M14 5.5L21.5 14L14 22.5L6.5 14L14 5.5Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M14 9.5L17.8 14L14 18.5L10.2 14L14 9.5Z"
      fill="currentColor"
    />
  </svg>
);
