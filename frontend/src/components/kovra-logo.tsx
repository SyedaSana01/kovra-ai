import React from "react";
import { cn } from "@/lib/utils";

export function KovraLogo({
  className,
  showText = true,
  size = "md",
}: {
  className?: string;
  showText?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const iconSize = size === "sm" ? "h-6 w-6" : size === "lg" ? "h-9 w-9" : "h-7 w-7";
  const textSize = size === "sm" ? "text-sm" : size === "lg" ? "text-xl" : "text-base";

  return (
    <span className={cn("inline-flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <span
        className={cn(
          "inline-flex items-center justify-center rounded-lg bg-foreground text-background shadow-sm",
          iconSize
        )}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 4v16" />
          <path d="M19 5L9 12l10 7" />
          <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      </span>
      {showText && (
        <span className={cn("text-foreground", textSize)}>
          Kovra <span className="font-normal text-muted-foreground">AI</span>
        </span>
      )}
    </span>
  );
}
