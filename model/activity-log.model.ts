import mongoose from "mongoose";

const activityLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    actorName: {
      type: String,
      required: true,
      maxlength: 50,
    },
    actorEmail: {
      type: String,
      required: true,
      maxlength: 254,
    },
    actorRole: {
      type: String,
      enum: ["user", "admin"],
      required: true,
    },
    category: {
      type: String,
      enum: ["auth", "commerce", "admin"],
      required: true,
    },
    action: {
      type: String,
      required: true,
      maxlength: 80,
    },
    summary: {
      type: String,
      required: true,
      maxlength: 200,
    },
    resourceType: {
      type: String,
      maxlength: 40,
    },
    resourceId: {
      type: String,
      maxlength: 100,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

activityLogSchema.index({ createdAt: -1 });
activityLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 365 * 24 * 60 * 60 },
);

export default mongoose.model("ActivityLog", activityLogSchema);
