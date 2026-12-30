import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";

const router: IRouter = Router();

declare const __MICM_BUILD_SHA__: string | null;

function getCommitMetadata() {
  return typeof __MICM_BUILD_SHA__ === "string" ? __MICM_BUILD_SHA__.slice(0, 12) : null;
}

router.get("/healthz", async (req: any, res) => {
  let databaseStatus: "ok" | "degraded" = "ok";

  try {
    await pool.query("select 1");
  } catch (err) {
    databaseStatus = "degraded";
    req.log?.warn({ err }, "Health check database ping failed");
  }

  const data = HealthCheckResponse.parse({
    status: databaseStatus === "ok" ? "ok" : "degraded",
    checkedAt: new Date().toISOString(),
    version: process.env.npm_package_version ?? null,
    commit: getCommitMetadata(),
    database: {
      status: databaseStatus,
    },
  });

  res.set("Cache-Control", "no-store").status(databaseStatus === "ok" ? 200 : 503).json(data);
});

export default router;
