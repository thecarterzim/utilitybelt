import { Camera, Music2 } from "lucide-react";
import { socialSource } from "@/lib/helpers";

// A small "TikTok" / "Instagram" pill for recipes that came from a reel.
// Renders nothing for any other source.
export function SourceBadge({ url, className = "" }: { url: string | null | undefined; className?: string }) {
  const source = socialSource(url);
  if (!source) return null;
  const Icon = source === "TikTok" ? Music2 : Camera;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-black/75 text-white text-[10.5px] font-semibold tracking-wide px-2 py-[3px] backdrop-blur-sm ${className}`}
    >
      <Icon size={11} strokeWidth={2.5} />
      {source}
    </span>
  );
}
