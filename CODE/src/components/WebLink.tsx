import type { AnchorHTMLAttributes } from "react";
import { webLink } from "@/lib/webLink";

type WebLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target" | "rel"> & { href: string | null | undefined };

/** A link to another site, in a new tab. Its address comes from the API: anything but http(s) is shown as plain text. */
export function WebLink({ href, children, ...rest }: WebLinkProps) {
  const url = webLink(href);
  return url ? <a {...rest} href={url} target="_blank" rel="noopener noreferrer">{children}</a> : <span className={rest.className}>{children}</span>;
}
