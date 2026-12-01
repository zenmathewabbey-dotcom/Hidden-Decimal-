import { Router, type IRouter } from "express";
import healthRouter from "./health";
import quoteRouter from "./quote";
import journalRouter from "./journal";
import ledgerRouter from "./ledger";
import estimatesRouter from "./estimates";
import marketRouter from "./market";
import companyIdentityRouter from "./company-identity";
import economicConditionsRouter from "./economic-conditions";

const router: IRouter = Router();

router.use(healthRouter);
router.use(quoteRouter);
router.use(companyIdentityRouter);
router.use(journalRouter);
router.use(ledgerRouter);
router.use(estimatesRouter);
router.use(marketRouter);
router.use(economicConditionsRouter);

export default router;
