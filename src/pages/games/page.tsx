import { Cpu, Gift, Layers, Swords } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Link } from "@/lib/router"

const GAMES = [
  { href: "/open", icon: Layers, name: "Case Opening", text: "Open cases and unbox items. Every roll is provably fair." },
  { href: "/battles", icon: Swords, name: "Case Battles", text: "2 to 4 players open cases, the best total takes everything." },
  { href: "/open", icon: Gift, name: "Daily Free Case", text: "Claim free cases once a day." },
  { href: "/mining", icon: Cpu, name: "Mining", text: "Mine blocks to earn Zites." },
]

export default function GamesPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-3xl font-bold mb-5">Games</h1>
      <div className="grid sm:grid-cols-2 gap-3">
        {GAMES.map(({ href, icon: Icon, name, text }) => (
          <Link key={name} href={href}>
            <Card className="p-5 gap-2 h-full hover:border-primary transition-colors">
              <Icon size={26} className="text-primary" />
              <h2 className="font-bold">{name}</h2>
              <p className="text-sm text-muted-foreground">{text}</p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
