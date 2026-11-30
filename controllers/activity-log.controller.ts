import ActivityLog from "../model/activity-log.model";
import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";
import { successResponse } from "../utils/response";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getActivityLogs = asyncHandlerMiddlware(async (req, res) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(
    Math.max(parseInt(String(req.query.limit), 10) || 10, 1),
    100,
  );
  const query = String(req.query.q || "").trim().slice(0, 100);
  const category = String(req.query.category || "");
  const filter: Record<string, unknown> = {};

  if (["auth", "commerce", "admin"].includes(category)) {
    filter.category = category;
  }

  if (query) {
    const search = new RegExp(escapeRegex(query), "i");
    filter.$or = [
      { actorName: search },
      { actorEmail: search },
      { action: search },
      { summary: search },
      { resourceType: search },
      { resourceId: search },
    ];
  }

  const [data, total] = await Promise.all([
    ActivityLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ActivityLog.countDocuments(filter),
  ]);

  return successResponse(res, {
    message: "Activity logs fetched successfully.",
    data,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

export { getActivityLogs };
