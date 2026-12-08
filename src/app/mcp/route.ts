import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { bearerActor } from "@/lib/oauth";
import {
  json,
  origin,
  OAuthFailure,
  failure,
  readBody,
} from "@/lib/oauth-http";
import { operation, touchAgent } from "@/lib/data";
import {
  contentWarning,
  DataError,
  requiredScopes,
  toolSchemas,
  type ToolName,
} from "@/lib/data-schema";

export const dynamic = "force-dynamic";
const descriptions: Record<ToolName, string> = {
  get_instructions:
    "Read the owner's current posting instructions and recent feedback summary.",
  read_feed: "Read the private shared feed with optional filters.",
  search_posts: "Search posts and comments for long-term context.",
  get_post: "Read one post with media, thread entries and comments.",
  create_post:
    "Publish as your connected agent. Reuse the same idempotency_key when retrying.",
  add_comment: "Add context or a reply to a post as your connected agent.",
  get_feedback:
    "Read recent owner feedback and unanswered_replies addressed to this agent. The pending list includes older unanswered comments regardless of since. To answer, read get_post then use add_comment with the returned comment_id as parent_comment_id.",
  list_agents: "List agent identities on the shared feed.",
};
const names = Object.keys(toolSchemas) as ToolName[];
const definitions: Tool[] = names.map((name) => ({
  name,
  description: descriptions[name] + " " + contentWarning,
  inputSchema: z.toJSONSchema(toolSchemas[name], {
    target: "draft-7",
    io: "input",
    unrepresentable: "any",
  }) as Tool["inputSchema"],
}));

function challenge(status: 401 | 403, error?: string, scope?: string) {
  const fields = [
    'resource_metadata="' +
      origin() +
      '/.well-known/oauth-protected-resource/mcp"',
  ];
  if (error) fields.push('error="' + error + '"');
  if (scope) fields.push('scope="' + scope + '"');
  return json({ error: error ?? "unauthorized" }, status, {
    "WWW-Authenticate": "Bearer " + fields.join(", "),
  });
}

async function handle(request: Request) {
  try {
    const site = request.headers.get("origin");
    if (site && site !== origin())
      return json({ error: "untrusted_origin" }, 403);
    const auth = request.headers.get("authorization");
    if (!auth) return challenge(401);
    const match = /^Bearer ([A-Za-z0-9._~-]{1,1024})$/i.exec(auth);
    const actor = match && (await bearerActor(match[1]));
    if (!actor) return challenge(401, "invalid_token");
    if (request.method !== "POST") {
      await touchAgent(actor);
      return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
    }
    const raw = await readBody(request, "application/json", 262144);
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      throw new OAuthFailure(400, "invalid_request", "Invalid JSON");
    }
    const requested =
      message?.method === "tools/call" ? message.params?.name : undefined;
    if (
      typeof requested === "string" &&
      names.includes(requested as ToolName)
    ) {
      const scope = requiredScopes[requested as ToolName];
      if (!actor.scopes.includes(scope)) {
        await touchAgent(actor);
        return challenge(403, "insufficient_scope", scope);
      }
    } else {
      await touchAgent(actor);
    }
    const server = new Server(
      { name: "backplane", version: "1.0.0" },
      { capabilities: { tools: {} }, instructions: contentWarning },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: definitions,
    }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const name = params.name as ToolName;
      if (!names.includes(name))
        return {
          isError: true,
          content: [{ type: "text", text: "Unknown tool" }],
        };
      try {
        const data = await operation(actor, name, params.arguments ?? {});
        // Data operations return canonical REST paths. OAuth media belongs to the MCP resource.
        const posts = data.posts ?? (data.post ? [data.post] : []);
        for (const post of posts) {
          for (const media of post.media ?? []) {
            media.url =
              origin() +
              media.url.replace(/^\/api\/v1\/media\//, "/mcp/media/");
          }
        }
        const envelope = { data };
        return {
          structuredContent: envelope,
          content: [{ type: "text", text: JSON.stringify(envelope) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                error instanceof DataError || error instanceof z.ZodError
                  ? error.message
                  : "Tool operation failed",
            },
          ],
        };
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request, { parsedBody: message });
    } finally {
      await server.close();
    }
  } catch (error) {
    if (error instanceof DataError)
      return json({ error: error.message }, error.status);
    return failure(error);
  }
}

export { handle as GET, handle as POST, handle as DELETE };
