// The endpoint for agents. A thin adapter, see `server/mcp/endpoint.ts`.
import { handleMcpRequest } from "@/server/mcp/endpoint";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every method, so that each one checks origin and token. Next.js would answer
// `OPTIONS` by itself.
export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const PUT = handleMcpRequest;
export const PATCH = handleMcpRequest;
export const DELETE = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
