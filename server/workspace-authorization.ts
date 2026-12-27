import type { Role } from "../shared/types.ts";
import { accountFor, type DB } from "./db.ts";
import { check } from "./security.ts";

export const canAdmin = (role: Role) => role === "admin" || role === "owner";

// Call again after asynchronous work. The request's initial role is only a snapshot.
export function requireWorkspacePermission(
  db: DB,
  scope: { workspace: string; user: string },
  session: string | undefined,
  minimumRole?: "admin" | "owner",
) {
  const account = accountFor(db, session);
  check(account?.id === scope.user, 401, "Your session has ended.");
  check(!account.mustChange, 403, "Change the temporary password first.");
  const membership = db
    .prepare("SELECT role FROM memberships WHERE workspaceId=? AND userId=?")
    .get(scope.workspace, scope.user);
  check(membership, 404, "Workspace not found.");
  if (minimumRole === "owner") {
    check(
      membership.role === "owner",
      403,
      "This action requires the workspace owner role.",
    );
  }
  if (minimumRole === "admin") {
    check(
      canAdmin(membership.role as Role),
      403,
      "This action requires workspace administrator access.",
    );
  }
}
