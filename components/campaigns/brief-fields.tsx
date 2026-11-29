"use client";

import * as React from "react";
import { ImageUp, Link2, Plus, X } from "lucide-react";
import { MAX_DESCRIPTION_LENGTH, MAX_REFERENCE_LINKS } from "@/lib/campaigns/schemas";
import { checkThumbnailDimensions, THUMBNAIL_HINT, THUMBNAIL_MAX_BYTES } from "@/lib/campaigns/thumbnail";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const textareaClass =
  "w-full rounded-xl border border-subtle bg-bg-secondary px-3.5 py-2.5 text-sm text-text-primary " +
  "placeholder:text-text-secondary/70 transition focus:border-gold-border focus:outline-none focus:ring-2 focus:ring-gold-light/20";

/** Campaign description (required). */
export function DescriptionField({ defaultValue = "" }: { defaultValue?: string }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium text-text-secondary">Description</span>
      <textarea
        name="description"
        required
        rows={5}
        maxLength={MAX_DESCRIPTION_LENGTH}
        defaultValue={defaultValue}
        placeholder="What the campaign is about, what to post and what to avoid."
        className={textareaClass}
        data-testid="brief-description"
      />
      <span className="text-xs text-text-secondary/70">Shown to creators on the Join screen and the campaign page.</span>
    </label>
  );
}

/**
 * 16:9 thumbnail picker with a live, centre-cropped preview (how cards will show it). The browser checks
 * size and ratio up front so a wrong image is caught before uploading; the server checks again from the
 * file's own bytes (lib/campaigns/thumbnail.ts).
 */
export function ThumbnailField({ required, currentUrl }: { required: boolean; currentUrl?: string | null }) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [preview, setPreview] = React.useState<string | null>(currentUrl ?? null);
  const [info, setInfo] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  function reject(message: string) {
    setError(message);
    inputRef.current?.setCustomValidity(message);
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    input.setCustomValidity("");
    setError(null);
    setInfo(null);
    const file = input.files?.[0];
    if (!file) {
      setPreview(currentUrl ?? null);
      return;
    }
    if (file.size > THUMBNAIL_MAX_BYTES) return reject("The thumbnail must be 4 MB or smaller.");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setPreview(url);
      const problem = checkThumbnailDimensions(img.naturalWidth, img.naturalHeight);
      if (problem) reject(problem);
      else setInfo(`${img.naturalWidth}×${img.naturalHeight} · looks good`);
    };
    img.onerror = () => reject("The thumbnail must be a JPG, PNG or WebP image.");
    img.src = url;
  }

  return (
    <div className="grid gap-2 text-sm">
      <span className="font-medium text-text-secondary">Campaign thumbnail</span>
      <label
        className={cn(
          "relative flex aspect-video w-full cursor-pointer items-center justify-center overflow-hidden rounded-2xl border border-dashed transition",
          error ? "border-red-400/70" : "border-subtle hover:border-gold-border/60",
        )}
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
          <img src={preview} alt="Thumbnail preview" className="absolute inset-0 h-full w-full object-cover object-center" />
        ) : (
          <span className="flex flex-col items-center gap-2 px-4 text-center text-text-secondary">
            <ImageUp className="h-7 w-7 text-gold-light" />
            <span className="font-medium text-text-primary">Upload a 16:9 image</span>
            <span className="text-xs">JPG, PNG or WebP · up to 4 MB</span>
          </span>
        )}
        <input
          ref={inputRef}
          type="file"
          name="thumbnail"
          accept="image/jpeg,image/png,image/webp"
          required={required}
          onChange={onChange}
          className="absolute inset-0 cursor-pointer opacity-0"
          data-testid="brief-thumbnail"
        />
      </label>
      {error ? (
        <span role="alert" className="text-xs text-red-400">{error}</span>
      ) : info ? (
        <span className="text-xs text-gold-light">{info}</span>
      ) : null}
      <span className="text-xs text-text-secondary/70">{THUMBNAIL_HINT}</span>
      {!required && currentUrl && <span className="text-xs text-text-secondary/70">Leave empty to keep the current thumbnail.</span>}
    </div>
  );
}

/** Reference materials: 1 to 4 links (Google Docs, Drive, videos, images, brand assets). */
export function ReferenceLinksField({ defaultLinks = [] }: { defaultLinks?: string[] }) {
  const [links, setLinks] = React.useState<{ key: number; value: string }[]>(() =>
    (defaultLinks.length ? defaultLinks : [""]).map((value, key) => ({ key, value })),
  );
  const nextKey = React.useRef(links.length);

  return (
    <div className="grid gap-2 text-sm">
      <div>
        <p className="font-semibold text-text-primary">Reference materials</p>
        <p className="mt-0.5 text-xs text-text-secondary">
          Add links (Google Docs, Drive, etc.), videos, images, or brand assets for creators to reference. At least one is required.
        </p>
      </div>
      <span className="mt-1 font-medium text-text-secondary">Links</span>
      {links.map((l, i) => (
        <div key={l.key} className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
            <Input
              name="referenceLinks"
              type="url"
              inputMode="url"
              required={i === 0}
              placeholder="https://docs.google.com/…"
              value={l.value}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setLinks((all) => all.map((x) => (x.key === l.key ? { ...x, value } : x)));
              }}
              className="pl-9"
              aria-label={`Reference link ${i + 1}`}
              data-testid="brief-link"
            />
          </div>
          {links.length > 1 && (
            <button
              type="button"
              onClick={() => setLinks((all) => all.filter((x) => x.key !== l.key))}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-subtle text-text-secondary transition hover:border-red-400/60 hover:text-red-400"
              aria-label={`Remove link ${i + 1}`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
      {links.length < MAX_REFERENCE_LINKS && (
        <button
          type="button"
          onClick={() => setLinks((all) => [...all, { key: nextKey.current++, value: "" }])}
          className="inline-flex w-fit items-center gap-1.5 rounded-full border border-gold-border/60 px-3.5 py-1.5 text-xs font-semibold text-gold-light transition hover:bg-gold-light/10"
          data-testid="brief-add-link"
        >
          <Plus className="h-3.5 w-3.5" /> Add link ({links.length}/{MAX_REFERENCE_LINKS})
        </button>
      )}
    </div>
  );
}
