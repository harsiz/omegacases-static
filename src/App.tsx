import { lazy, Suspense } from "react"
import { Route, Switch } from "wouter"
import { ThemeProvider } from "next-themes"
import AppProvider from "@/components/app-provider"
import Navbar from "@/components/navbar"
import LiveRollsFeed from "@/components/live-rolls-feed"
import DiscountBanner from "@/components/discount-banner"
import FooterWrapper from "@/components/footer-wrapper"
import PullToRefresh from "@/components/pull-to-refresh"
import SupportWidget from "@/components/support-widget"
import DocsLayout from "@/pages/developer/docs/layout"

// every page is its own chunk, so the first load only downloads what it shows
const page = (load: () => Promise<{ default: React.ComponentType }>) => lazy(load)

const routes: [string, React.ComponentType][] = [
  ["/", page(() => import("@/pages/page"))],
  ["/admin", page(() => import("@/pages/admin/page"))],
  ["/battles", page(() => import("@/pages/battles/page"))],
  ["/battles/:id", page(() => import("@/pages/battles/[id]/page"))],
  ["/chat", page(() => import("@/pages/chat/page"))],
  ["/chat/public", page(() => import("@/pages/chat/public/page"))],
  ["/developer", page(() => import("@/pages/developer/page"))],
  ["/item/:name", page(() => import("@/pages/item/[name]/page"))],
  ["/leaderboard", page(() => import("@/pages/leaderboard/page"))],
  ["/listing/:id", page(() => import("@/pages/listing/[id]/page"))],
  ["/games", page(() => import("@/pages/games/page"))],
  ["/portfolio", page(() => import("@/pages/portfolio/page"))],
  ["/stats", page(() => import("@/pages/stats/page"))],
  ["/login", page(() => import("@/pages/login/page"))],
  ["/marketplace", page(() => import("@/pages/marketplace/page"))],
  ["/mine", page(() => import("@/pages/mine/page"))],
  ["/mining", page(() => import("@/pages/mining/page"))],
  ["/mining/pools/create", page(() => import("@/pages/mining/pools/create/page"))],
  ["/mining/pools/:id", page(() => import("@/pages/mining/pools/[id]/page"))],
  ["/oauth/authorize", page(() => import("@/pages/oauth/authorize/page"))],
  ["/open", page(() => import("@/pages/open/page"))],
  ["/plus", page(() => import("@/pages/plus/page"))],
  ["/register", page(() => import("@/pages/register/page"))],
  ["/search", page(() => import("@/pages/search/page"))],
  ["/settings", page(() => import("@/pages/settings/page"))],
  ["/trade", page(() => import("@/pages/trade/page"))],
  ["/user/:username", page(() => import("@/pages/user/[username]/page"))],
  ["/zites", page(() => import("@/pages/zites/page"))],
]
const DocsSection = page(() => import("@/pages/developer/docs/[section]/page"))

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <AppProvider>
        <div className="min-h-screen flex flex-col">
          <Navbar />
          <DiscountBanner />
          <div className="flex flex-1 items-start">
            <main className="flex-1 min-w-0 pb-[44px] lg:pb-0">
              <Suspense fallback={null}>
                <Switch>
                  {routes.map(([path, Page]) => <Route key={path} path={path} component={Page} />)}
                  <Route path="/developer/docs/:section?">
                    <DocsLayout><DocsSection /></DocsLayout>
                  </Route>
                  <Route><p className="py-24 text-center text-muted-foreground">Page not found</p></Route>
                </Switch>
              </Suspense>
            </main>
            <LiveRollsFeed />
          </div>
          <FooterWrapper />
        </div>
        <SupportWidget />
      </AppProvider>
      <PullToRefresh />
    </ThemeProvider>
  )
}
