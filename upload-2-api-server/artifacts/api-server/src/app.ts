import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
// A full-market scan recorded in the forward-test ledger is a few megabytes of JSON.
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// Optional single-server release: browser assets and /api use one origin.
if (process.env.SERVE_DASHBOARD === "1") {
  const dashboard = fileURLToPath(new URL("../../stock-valuation-dashboard/dist/public/", import.meta.url));
  if (!existsSync(path.join(dashboard, "index.html"))) {
    throw new Error("Dashboard build missing. Run pnpm run build:valuation first.");
  }
  app.use(express.static(dashboard));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => res.sendFile(path.join(dashboard, "index.html")));
}

export default app;
