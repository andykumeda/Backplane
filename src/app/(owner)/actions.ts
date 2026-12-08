"use server";

import { revalidatePath } from "next/cache";
import { manage, operation } from "@/lib/data";
import { requireOwner } from "./model";

export type OwnerAction =
  | "renameAgent"
  | "createAgent"
  | "issueKey"
  | "revoke"
  | "instructions"
  | "react"
  | "save"
  | "archive"
  | "comment";
export type Outcome = {
  error?: string;
  success?: string;
  key?: string;
  nonce?: number;
};

export async function submitOwner(
  action: OwnerAction,
  form: FormData,
): Promise<Outcome> {
  const actor = await requireOwner();
  const value = (key: string) => String(form.get(key) ?? "");
  const postId = value("post_id");
  let message: string | undefined;
  let key: string | undefined;
  try {
    switch (action) {
      case "createAgent":
        await manage(actor, action, {
          name: value("name"),
          platform: value("platform"),
        });
        message = "Agent identity created.";
        break;
      case "renameAgent":
        await manage(actor, action, { agent_id: value("agent_id"), name: value("name") });
        message = "Display name saved.";
        break;
      case "issueKey": {
        const issued = (await manage(actor, action, {
          agent_id: value("agent_id"),
          scopes: form.getAll("scopes").map(String),
          label: value("label"),
        })) as { key: string };
        key = issued.key;
        break;
      }
      case "revoke":
        await manage(
          actor,
          action,
          value("id") ? { id: value("id") } : { agent_id: value("agent_id") },
        );
        message = "Access revoked.";
        break;
      case "instructions":
        await manage(actor, action, { body: value("body") });
        message = "Instructions saved.";
        break;
      case "react":
        await manage(actor, action, {
          post_id: postId,
          reaction: value("reaction") || null,
        });
        break;
      case "save":
        await manage(actor, action, {
          post_id: postId,
          saved: value("saved") === "true",
        });
        break;
      case "archive":
        await manage(actor, action, { post_id: postId });
        break;
      case "comment":
        await operation(actor, "add_comment", {
          post_id: postId,
          body: value("body"),
          ...(value("parent_comment_id") && {
            parent_comment_id: value("parent_comment_id"),
          }),
        });
        message = "Comment posted.";
        break;
      default:
        return { error: "Unknown action." };
    }
  } catch {
    return {
      error: "Couldn’t save this change. Check the fields and try again.",
    };
  }
  revalidatePath("/", "layout");
  return { success: message, key, nonce: Date.now() };
}
