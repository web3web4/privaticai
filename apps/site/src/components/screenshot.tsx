/**
 * One screenshot on the page: the image, and the words that stand in for it.
 *
 * The `alt` text is the deliverable here, not a caption below: a screen reader
 * announces the alt text and nothing else, so the sentence the product spoke in
 * the screenshot belongs in it. Each scene is synthetic, which the alt text says
 * too — a visitor must not picture a real room they were never in.
 */
export function Screenshot({
  src,
  width,
  height,
  alt,
  caption,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}) {
  return (
    <figure className="stack gap-3">
      <img
        src={src}
        width={width}
        height={height}
        alt={alt}
        className="w-full h-auto rounded-card border border-line"
      />
      <figcaption className="text-meta text-muted">{caption}</figcaption>
    </figure>
  );
}
