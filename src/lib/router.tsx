// Tiny adapter so pages can navigate without a framework
import { forwardRef, useMemo, type AnchorHTMLAttributes } from "react"
import { Link as WLink, useLocation, useParams as useWParams, useSearch } from "wouter"

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ href, ...props }, ref) {
  if (/^(https?:|mailto:|\/api\/)/.test(href)) return <a ref={ref} href={href} {...props} />
  return <WLink ref={ref} href={href} {...(props as any)} />
})

export function useRouter() {
  const [, go] = useLocation()
  return useMemo(() => ({
    push: (to: string, opts?: { scroll?: boolean }) => { go(to); if (opts?.scroll !== false) window.scrollTo(0, 0) },
    replace: (to: string, _opts?: { scroll?: boolean }) => go(to, { replace: true }),
    back: () => history.back(),
    refresh: () => location.reload(),
  }), [go])
}

export const usePathname = () => useLocation()[0]
export const useParams = <T = Record<string, string>,>() => useWParams() as T
export const useSearchParams = () => new URLSearchParams(useSearch())
