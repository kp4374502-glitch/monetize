import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** The brand mark (public/logo.png — no text in the image) plus the "Monetize" wordmark. */
export function LogoMark({ size = 36, className, priority = false }: { size?: number; className?: string; priority?: boolean }) {
  return (
    <Image
      src="/logo.png"
      alt=""
      width={size}
      height={size}
      priority={priority}
      className={cn("shrink-0 object-contain", className)}
      style={{ width: size, height: size }}
    />
  );
}

/**
 * `compact`: the wordmark is hidden below `sm` (phones), leaving just the mark — the header needs that
 * width for its controls. The link keeps its aria-label either way.
 */
export function Logo({
  className,
  href = "/",
  label = "Monetize home",
  compact = false,
}: {
  className?: string;
  href?: string;
  label?: string;
  compact?: boolean;
}) {
  return (
    <Link href={href} className={cn("group inline-flex shrink-0 items-center gap-2", className)} aria-label={label}>
      <LogoMark size={36} priority />
      <span className={cn("text-lg font-semibold tracking-tight", compact && "hidden sm:inline")}>Monetize</span>
    </Link>
  );
}
