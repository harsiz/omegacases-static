// Portfolio (your share of each item) and site-wide statistics
import { auth } from "../auth"
import { all, json, one, router } from "../lib"

export const insights = router()

insights.get("/portfolio", auth, async (c) => json(await all(c.env.DB,
  `SELECT i.id, i.name, i.image_url, i.rarity, i.rap, SUM(v.user_id = ?1) AS owned, COUNT(*) AS circulation
   FROM inventory v JOIN items i ON i.id = v.item_id
   GROUP BY i.id HAVING owned > 0 ORDER BY owned * i.rap DESC, owned DESC`, c.var.user.id)))

insights.get("/stats", async (c) => {
  const db = c.env.DB
  const totals = await one(db,
    `SELECT (SELECT COUNT(*) FROM users) AS players,
            (SELECT COALESCE(SUM(cases), 0) FROM users) AS cases_opened,
            (SELECT COUNT(*) FROM inventory) AS items_in_circulation,
            (SELECT ROUND(COALESCE(SUM(i.rap), 0), 2) FROM inventory v JOIN items i ON i.id = v.item_id) AS total_value,
            (SELECT COUNT(*) FROM sales) AS sales,
            (SELECT ROUND(COALESCE(SUM(price), 0), 2) FROM sales) AS sales_volume,
            (SELECT COALESCE(MAX(price), 0) FROM sales) AS biggest_sale,
            (SELECT COUNT(*) FROM battles WHERE status = 'completed') AS battles_played`)
  const items = await all(db,
    `SELECT i.id, i.name, i.image_url, i.rarity, i.rap, COUNT(v.id) AS circulation
     FROM items i LEFT JOIN inventory v ON v.item_id = i.id GROUP BY i.id ORDER BY circulation DESC, i.name`)
  return json({ totals, items })
})
