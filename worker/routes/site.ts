// The public site settings (name, logo, prices and limits) that every page reads
import { config, publicConfig } from "../config"
import { json, router } from "../lib"

export const site = router()

site.get("/site", async (c) => json(publicConfig(await config(c.env.DB))))
