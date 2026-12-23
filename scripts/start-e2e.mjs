import { rm, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const data = fileURLToPath(new URL("../.e2e-data/", import.meta.url));
await rm(data, { recursive: true, force: true });
await mkdir(data, { recursive: true });
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", "3100", "--hostname", "127.0.0.1"], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production", VELOX_DATA_DIR: data, VERCEL: "", VELOX_SEED_DEMO: "false",
    ADMIN_SECRET: "e2e-only-operator-secret-never-use-in-production",
    CRON_SECRET: "e2e-only-cron-secret-never-use-in-production",
    ADMIN_SITE_URL: process.env.E2E_SPLIT_SITES ? "http://127.0.0.1:3100" : "",
    NEXT_PUBLIC_CUSTOMER_SITE_URL: process.env.E2E_SPLIT_SITES ? "http://localhost:3100" : "",
    NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    SUPABASE_SECRET_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "",
    PAYMENTS_PROVIDER: "manual", PAYMENTS_MODE: "test", NEXT_PUBLIC_UPI_ID: "",
    NEXT_PUBLIC_UPI_PAYEE_NAME: "", NEXT_PUBLIC_UPI_QR_IMAGE: "",
    RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "", RAZORPAY_WEBHOOK_SECRET: "",
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", code => process.exit(code ?? 0));
