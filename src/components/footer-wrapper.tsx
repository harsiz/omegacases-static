"use client"

import { usePathname } from "@/lib/router"
import Footer from "./footer"

const FOOTER_ROUTES = ["/", "/trade", "/leaderboard", "/plus", "/games", "/portfolio", "/stats"]

export default function FooterWrapper() {
  const pathname = usePathname()

  // Show on exact routes + /user/* pages
  const show =
    FOOTER_ROUTES.includes(pathname) ||
    pathname.startsWith("/user/")

  if (!show) return null
  return <Footer />
}
