"use client"

import { useSite, BrandName } from "@/lib/site"
import { useState } from "react"
import { Link as NextLink } from "@/lib/router"
import { useRouter } from "@/lib/router"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Card, CardContent } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useAuth } from "@/lib/auth-context"

export default function LoginPage() {
  const site = useSite()
  const { login } = useAuth()
  const router = useRouter()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)
    const { error: err } = await login(username, password)
    setLoading(false)
    if (err) { setError(err); return }
    router.push("/")
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-16">
      <div className="text-center mb-6">
        <img src={site.logo_url} alt={site.site_name} className="w-16 h-16 mx-auto mb-3 object-contain" />
        <h1 className="text-2xl font-bold">Sign in to {site.site_name}</h1>
      </div>
      <Card>
        <CardContent className="p-6">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label>Username</Label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Password</Label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <Button type="submit" size="lg" disabled={loading} className="gap-2">
              {loading && <Loader2 size={16} className="animate-spin" />}
              {loading ? "Signing in…" : "Sign In"}
            </Button>
          </form>
          <Separator className="my-4" />
          <p className="text-sm text-center text-muted-foreground">
            No account?{" "}
            <NextLink href="/register" className="text-primary font-semibold hover:underline">Register</NextLink>
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
