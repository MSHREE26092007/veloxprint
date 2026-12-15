import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const path = new URL("../.env.local", import.meta.url);
let existing = "";
try { existing = await readFile(path, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
if (!/^ADMIN_SECRET=.+$/m.test(existing)) {
  const additions = "\n# Operator login: keep this local secret private.\nADMIN_SECRET=" + randomBytes(32).toString("hex") + "\n";
  await writeFile(path, existing + additions, { mode: 0o600 });
  console.log("Created a private ADMIN_SECRET in .env.local. Use that value to unlock Shop Queue.");
} else {
  console.log("Existing ADMIN_SECRET kept in .env.local.");
}
console.log("Run npm run dev. For hosted use, follow the deployment section in README.md.");
