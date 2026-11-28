"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

/** Cycled through the placeholder while the field is empty, like the reference's rotating prompt. */
const PROMPTS = [
  "Search campaigns",
  "Highest paying CPM campaigns",
  "Campaigns you can post to on TikTok",
  "Campaigns with budget left",
];

const ROTATE_MS = 3500;

/**
 * The floating search bar pinned to the bottom of Discover. Filtering is live and local — the
 * campaign list is small and already on the client, so there is no round-trip to debounce.
 */
export function CommandBar({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState(0);
  const [focused, setFocused] = useState(false);

  // Rotate the placeholder only while it is actually visible.
  useEffect(() => {
    if (value || focused) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const t = setInterval(() => setPrompt((p) => (p + 1) % PROMPTS.length), ROTATE_MS);
    return () => clearInterval(t);
  }, [value, focused]);

  // "/" and Cmd/Ctrl-K focus the field; Escape clears and releases it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if ((e.key === "/" && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === "Escape" && typing && el === inputRef.current) {
        onChange("");
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChange]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-4 sm:pb-6">
      <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2.5 rounded-full border border-white/10 bg-black/85 px-4 py-2.5 shadow-2xl shadow-black/60 backdrop-blur-xl transition focus-within:border-gold-border/50">
        <Search className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
        <input
          ref={inputRef}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={focused ? "Search campaigns" : PROMPTS[prompt]}
          aria-label="Search campaigns"
          data-testid="explore-search"
          className="min-w-0 flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-secondary/80 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear search"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-text-secondary transition hover:bg-white/10 hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : (
          <kbd className="hidden shrink-0 rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-text-secondary sm:block">
            /
          </kbd>
        )}
      </div>
    </div>
  );
}
