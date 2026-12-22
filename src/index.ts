import dotenv from "dotenv";
dotenv.config({ override: true });

import express from "express";
import cors from "cors";
import { createCorsOptions } from "./config/cors-policy";
import helmet from "helmet";
import morgan from "morgan";
import compression from "compression";
import { createServer } from "http";


// Fails fast if JWT_SECRET / ENCRYPTION_KEY are missing — must run before any
// module that signs/verifies tokens or encrypts data is imported.
import "./config/env";
import { healthCheck } from "./controllers/health-controller";


import { errorHandler, requestLogger } from "./middleware";
import { prisma as readerDatabase } from "./services/database";
import { assignmentMcp, assignmentAccess } from "./workspace/assignment-reader";
import { NativeAssignmentService } from "./workspace/native-assignment";
import { authenticateToken } from "./middleware/auth";
import {companyDesk} from './services/companyDesk';
import {startPeople,workReferences,linkReference} from "./services/people-bridge";
import { requireRole } from "./middleware/rbac";
import aiRoutes from "./routes/ai-routes";
import authRoutes from "./routes/auth-routes";
import adminRoutes from "./routes/admin-routes";
import projectRoutes from "./routes/project-routes";
import inviteRoutes from "./routes/invite-routes";
import notificationRoutes from "./routes/notification-routes";
import rulesRoutes from "./routes/rules-routes";
import departmentsRoutes from "./routes/departments-routes";

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet());
app.use(compression());
app.use(morgan("combined"));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger);

// Narrow cross-origin entry point. Authenticate every request with a single-use grant.
app.use('/api/company-desk',cors({origin:'https://anka-os.vercel.app',methods:['POST'],allowedHeaders:['Content-Type']}));
app.post('/api/company-desk',companyDesk);

// CORS configuration
app.use(cors(createCorsOptions()));

// Health check
app.get("/health", healthCheck);

// API Routes
// authRoutes and inviteRoutes contain their own public endpoints (signup,
// login, invite validate/accept) and apply authenticateToken internally
// where needed — everything else requires a valid JWT.
app.use("/api/ai", authenticateToken, aiRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", authenticateToken, requireRole("admin"), adminRoutes);
app.get("/api/people/work", authenticateToken, workReferences);
app.post("/api/people/link",authenticateToken,requireRole("admin"),linkReference);
app.post("/api/engineering/mcp",assignmentMcp(assignmentAccess(readerDatabase,new NativeAssignmentService(readerDatabase)).resolve));
app.get("/api/engineering/mcp",(_req,res)=>{res.set("Allow","POST").sendStatus(405)});
app.use("/api/projects", authenticateToken, projectRoutes);
app.use("/api/invites", inviteRoutes);
app.use("/api/notifications", authenticateToken, notificationRoutes);
app.use("/api/admin/rules", authenticateToken, requireRole("admin"), rulesRoutes);
app.use("/api/admin/departments", authenticateToken, requireRole("admin"), departmentsRoutes);

// Error handler
app.use(errorHandler);

// ── HTTP server ───────────────────────────────────────────────────────────────
// WebSocket terminal is DISABLED. All upgrade requests are rejected.

const httpServer = createServer(app);

// Security: reject every WebSocket upgrade attempt — no shell access allowed.
httpServer.on("upgrade", (_req, socket) => {
  socket.destroy();
});

import { WasmASTParserEngine } from "./services/ast-parser.engine";
import { GitWorktreeService } from "./services/git-worktree.service";
import { RepositoryCacheManager } from "./services/repository-cache.manager";
import { TerminalSessionManager } from "./services/terminal-session-manager";

process.on("SIGTERM", () => {
  TerminalSessionManager.getInstance().shutdownAll();
});
process.on("SIGINT", () => {
  TerminalSessionManager.getInstance().shutdownAll();
});

// Initialize WebAssembly Tree-Sitter AST Engine on server boot
WasmASTParserEngine.initialize()
  .then(() => console.log("  ✓ WebAssembly Tree-Sitter AST Engine initialized"))
  .catch((err) => console.warn(`[WasmAST Engine Warning] Initialization warning: ${err?.message || err}`));

// Execute startup sweep across repository cache mirrors and orphan run directories
RepositoryCacheManager.performStartupSweep()
  .then((res) => console.log(`  ✓ Startup sweep completed: ${res.sweptCaches} cache(s), ${res.sweptRuns} run(s), reclaimed ${res.reclaimedBytes} bytes`))
  .catch((err) => console.warn(`[StartupSweep Warning] Startup sweep warning: ${err?.message || err}`));

httpServer.listen(PORT, () => {
  startPeople();
  console.log(`🚀 Anka OS Backend server running on port ${PORT}`);
  console.log(`📊 Health check: http://localhost:${PORT}/health`);
  console.log(`🤖 AI API: http://localhost:${PORT}/api/ai`);
});

httpServer.timeout = 300000; // 5 minutes for long-running AI agent tasks
httpServer.keepAliveTimeout = 120000; // 2 minutes keep-alive
export default app;
