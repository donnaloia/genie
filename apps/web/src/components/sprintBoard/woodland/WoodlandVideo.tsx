import { observeVisibleAnimation } from "../../../lib/visibleAnimation";
import camoLoop from "./woodland.webm";
import camoPoster from "./woodland.webp";

export function WoodlandVideo() {
  return (
    <video
      ref={observeVisibleAnimation}
      aria-hidden
      className="woodland-video pointer-events-none absolute -z-10 object-cover"
      muted
      playsInline
      loop
      preload="none"
      poster={camoPoster}
      src={camoLoop}
    />
  );
}

export function WoodlandChatBackground() {
  return (
    <div
      aria-hidden
      className="woodland-chat pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    >
      <WoodlandVideo />
    </div>
  );
}
