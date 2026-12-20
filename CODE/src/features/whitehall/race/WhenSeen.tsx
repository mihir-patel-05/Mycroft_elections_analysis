import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Holds a pane's place, with its heading, until it comes near the screen; then mounts it, which starts its reads.
 * A link straight to the pane (`#money`) mounts it at once.
 */
export function WhenSeen({ id, title, height = 240, children }: { id: string; title: string; height?: number; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined" || window.location.hash === `#${id}`);
  useEffect(() => {
    const element = box.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setSeen(true);
      observer.disconnect();
    }, { rootMargin: "400px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  if (seen) return <>{children}</>;
  return (
    <section ref={box} id={id} className="sec" aria-label={title} style={{ minHeight: height }}>
      <div className="sec-h"><h2 className="h2">{title}</h2></div>
      <p className="small">Loads as it comes into view.</p>
    </section>
  );
}
