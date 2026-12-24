
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync("./data/twiggy.db");

const checks = [
  ["Official restaurants", "SELECT COUNT(*) AS total FROM restaurants WHERE id GLOB 'R[0-9][0-9][0-9]'"],
  ["Synthetic restaurants", "SELECT COUNT(*) AS total FROM restaurants WHERE id GLOB 'rest-*'"],
  ["Official dishes", "SELECT COUNT(*) AS total FROM dishes WHERE id GLOB 'D[0-9][0-9][0-9][0-9]'"],
  ["Synthetic dishes", "SELECT COUNT(*) AS total FROM dishes WHERE id GLOB 'dish-*'"]
];

for (const [label, sql] of checks) {
  console.log(label + ":", db.prepare(sql).get().total);
}

db.close();
