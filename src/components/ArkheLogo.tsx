import React from "react";

interface ArkheLogoProps {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

export default function ArkheLogo({
  size = 38,
  showWordmark = true,
  subtitle = "Make the work verifiable.",
}: ArkheLogoProps) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_0_12px_rgba(147,102,255,0.35)]"
        aria-hidden="true"
      >
        <rect
          width="120"
          height="120"
          rx="26"
          fill="#0B0D1D"
          stroke="#2A2652"
          strokeWidth="2.5"
        />
        <path
          d="M60 16L88 64H74.5L60 39L45.5 64H32L60 16Z"
          fill="url(#arkhePeakGrad)"
        />
        <circle cx="60" cy="49" r="3.5" stroke="#9B6BFF" strokeWidth="3" />
        <path
          d="M60 53V84"
          stroke="#9B6BFF"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M44 68C46 78 52 84 60 84C68 84 74 78 76 68"
          stroke="#9B6BFF"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M41 71L44 65L49 69"
          stroke="#9B6BFF"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M79 71L76 65L71 69"
          stroke="#9B6BFF"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M27 83L38 76L48 89L60 84L72 89L82 76L93 83"
          stroke="#8B5CF6"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="27" cy="83" r="4" fill="#9B6BFF" />
        <circle cx="38" cy="76" r="4" fill="#9B6BFF" />
        <circle cx="48" cy="89" r="4" fill="#9B6BFF" />
        <circle cx="60" cy="84" r="4.5" fill="#B692FF" />
        <circle cx="72" cy="89" r="4" fill="#9B6BFF" />
        <circle cx="82" cy="76" r="4" fill="#9B6BFF" />
        <circle cx="93" cy="83" r="4" fill="#9B6BFF" />
        <defs>
          <linearGradient
            id="arkhePeakGrad"
            x1="60"
            y1="16"
            x2="60"
            y2="64"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#B692FF" />
            <stop offset="1" stopColor="#7C3AED" />
          </linearGradient>
        </defs>
      </svg>

      {showWordmark && (
        <div className="leading-tight">
          <div className="text-sm font-bold tracking-[0.22em] uppercase">
            ARKHE
          </div>
          {subtitle && (
            <div className="text-[11px] text-slate-400 tracking-wide">
              {subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
