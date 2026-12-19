"use client"
import { useEffect } from "react"
import { useRouter } from "@/lib/router"

export default function PlusDocsRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace("/developer/docs") }, [router])
  return null
}
