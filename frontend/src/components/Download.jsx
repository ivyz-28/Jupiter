/** A download link; shown greyed out (and inert) until there is something to download. */
export default function Download({ href, className, children }) {
  if (!href) return <span className={`${className} is-disabled`} aria-disabled="true">⤓ {children}</span>;
  return <a className={className} href={href} target="_blank" rel="noreferrer">⤓ {children}</a>;
}
