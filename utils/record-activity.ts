import type { Types } from "mongoose";
import ActivityLog from "../model/activity-log.model";

interface ActivityActor {
  _id: Types.ObjectId | string;
  name: string;
  email: string;
  role: "user" | "admin";
}

interface ActivityEntry {
  actor: ActivityActor;
  category: "auth" | "commerce" | "admin";
  action: string;
  summary: string;
  resourceType?: string;
  resourceId?: unknown;
}

const recordActivity = ({
  actor,
  category,
  action,
  summary,
  resourceType,
  resourceId,
}: ActivityEntry) =>
  ActivityLog.create({
    actorId: actor._id,
    actorName: actor.name,
    actorEmail: actor.email,
    actorRole: actor.role,
    category,
    action,
    summary,
    ...(resourceType ? { resourceType } : {}),
    ...(resourceId !== undefined ? { resourceId: String(resourceId) } : {}),
  });

export default recordActivity;
